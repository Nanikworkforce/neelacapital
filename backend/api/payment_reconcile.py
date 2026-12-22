"""
Keep the payment ledger from double-counting the same obligation.

Problems this addresses:
- Create Invoice + tenant proof = two Pending $X Rent rows
- Confirming proof leaves the Invoice row Submitted, so overview still "owes" $X
- Double proof submit creates duplicate under-review rows
"""
from __future__ import annotations

from decimal import Decimal
from typing import Iterable

from django.utils import timezone

from .rent_ledger import OPEN, covered_by_move_in, is_auto_bill, rent_ledger, settle_rent_bills


def _amt(value) -> Decimal:
    try:
        return Decimal(str(value or 0))
    except Exception:
        return Decimal('0')


def _nearly_equal(a: Decimal, b: Decimal, tol: Decimal = Decimal('0.01')) -> bool:
    return abs(_amt(a) - _amt(b)) <= tol


def _is_open_invoice(payment) -> bool:
    """Unpaid charge with no proof (Create Invoice / admin bill)."""
    if (payment.status or '') not in OPEN:
        return False
    if payment.proof_of_payment_files:
        return False
    method = (payment.method or '').strip().lower()
    if method == 'adjustment':
        return False
    return True


def _save_proof_entries(payment, proof_uploads) -> list:
    """Persist uploaded proof files onto a payment; return entry dicts."""
    from datetime import datetime

    from django.core.files.base import ContentFile
    from django.core.files.storage import default_storage

    entries = list(payment.proof_of_payment_files or [])
    for file in proof_uploads:
        timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
        safe_name = getattr(file, 'name', 'proof.bin') or 'proof.bin'
        filename = f"payments/tenant_{payment.tenant_id}/proof_{timestamp}_{safe_name}"
        path = default_storage.save(filename, ContentFile(file.read()))
        entry = {
            'filename': safe_name,
            'path': path,
            'size': getattr(file, 'size', None),
            'uploaded_at': datetime.now().isoformat(),
        }
        try:
            entry['url'] = default_storage.url(path)
        except Exception:
            pass
        entries.append(entry)
    return entries


def attach_proof_to_existing_charge(tenant, amount, proof_uploads, *, method=None, type_=None, reference=None):
    """
    Prefer attaching proof to an existing open invoice / pending charge instead of
    creating a second Rent row for the same dollars.

    Returns the updated Payment, or None if no suitable open charge exists.
    """
    from .models import Payment

    if not proof_uploads:
        return None

    target_amount = _amt(amount)
    candidates = list(
        Payment.objects.filter(tenant=tenant, status__in=OPEN)
        .order_by('date', 'id')  # oldest month first
    )

    # 1) Open invoice / charge (no proof) matching amount — best match
    open_invoices = [
        p for p in candidates
        if _is_open_invoice(p) and _nearly_equal(p.amount, target_amount)
    ]
    if not open_invoices and target_amount > 0:
        # Also match move-in invoice when tenant pays full balance
        try:
            move_in = tenant.move_in_total_due()
        except Exception:
            move_in = Decimal('0')
        if move_in > 0 and _nearly_equal(target_amount, move_in):
            open_invoices = [
                p for p in candidates
                if _is_open_invoice(p) and _nearly_equal(p.amount, move_in)
            ]

    # 2) Already-pending proof for same amount — refresh files (anti double-submit)
    pending_proofs = [
        p for p in candidates
        if bool(p.proof_of_payment_files) and _nearly_equal(p.amount, target_amount)
    ]

    payment = open_invoices[0] if open_invoices else (pending_proofs[-1] if pending_proofs else None)
    if not payment:
        return None

    entries = _save_proof_entries(payment, proof_uploads)
    payment.proof_of_payment_files = entries
    updates = ['proof_of_payment_files']
    if method:
        payment.method = method
        updates.append('method')
    if type_:
        payment.type = type_
        updates.append('type')
    if reference and not payment.reference:
        payment.reference = str(reference)[:100]
        updates.append('reference')
    # Clear prior reject state if re-submitting
    if getattr(payment, 'rejection_reason', None):
        payment.rejection_reason = ''
        updates.append('rejection_reason')
    payment.save(update_fields=updates)
    return payment


def _same_month(a, b) -> bool:
    return (a.date.year, a.date.month) == (b.date.year, b.date.month)


def clear_charges_covered_by_payment(tenant, confirmed_payment, *, actor=None) -> int:
    """
    After a payment is confirmed (or recorded as Paid), close leftover open
    invoices / duplicate pending proofs that represent the same money.

    Marks them Failed with an audit reason (keeps history; drops from balance).
    Monthly rent bills are left to settle_rent_bills, which counts dollars per month.
    Returns count cleared.
    """
    from .models import Payment

    covered = _amt(
        confirmed_payment.confirmed_amount
        if confirmed_payment.confirmed_amount is not None
        else confirmed_payment.amount
    )
    # Before move-in split, invoice amount may still be full move-in on the row
    original_invoice = _amt(confirmed_payment.amount)
    try:
        move_in = _amt(tenant.move_in_total_due())
    except Exception:
        move_in = Decimal('0')

    covered_targets = {covered, original_invoice}
    if move_in > 0 and (covered + Decimal('0.01') >= move_in or original_invoice + Decimal('0.01') >= move_in):
        covered_targets.add(move_in)

    cleared = 0
    qs = (
        Payment.objects.filter(tenant=tenant, status__in=OPEN)
        .exclude(pk=confirmed_payment.pk)
        .select_related('tenant')
        .order_by('id')
    )
    month_bills = {b.id for b in rent_ledger(tenant).open_bills}
    for p in qs:
        if is_auto_bill(p) or p.id in month_bills:
            continue
        # Proof for another month's rent is not a duplicate just because the amount is the same.
        if p.type == 'Rent' and p.proof_of_payment_files and not _same_month(p, confirmed_payment):
            continue
        amount = _amt(p.amount)
        matches = any(_nearly_equal(amount, t) for t in covered_targets if t > 0)
        if not matches:
            continue
        # Open invoice (no proof) OR duplicate pending proof for same dollars
        if _is_open_invoice(p) or bool(p.proof_of_payment_files):
            p.status = 'Failed'
            p.rejection_reason = (
                f'Cleared — covered by confirmed payment #{confirmed_payment.id}'
            )[:255]
            p.confirmed_amount = None
            p.confirmed_by = None
            p.confirmed_at = None
            p.save(update_fields=[
                'status', 'rejection_reason', 'confirmed_amount',
                'confirmed_by', 'confirmed_at',
            ])
            cleared += 1

    return cleared


def pending_charge_counts_toward_balance(
    payment,
    *,
    baseline: Decimal,
    total_paid: Decimal | None = None,
) -> bool:
    """
    Whether a Pending no-proof row should add to calculate_balance().

    Skips Create Invoice rows that restate the signing/move-in total, and
    invoices already covered by confirmed collections.
    """
    if (payment.status or '') not in OPEN:
        return False
    if payment.proof_of_payment_files:
        return False
    method = (payment.method or '').strip().lower()
    if method == 'adjustment':
        return True
    amount = _amt(payment.amount)
    if amount <= 0:
        return False
    if is_auto_bill(payment):
        return not covered_by_move_in(payment)
    if payment.type == 'Rent' and payment.id in {b.id for b in rent_ledger(payment.tenant).open_bills}:
        return True
    # Duplicate of built-in signing / rent+deposit obligation
    if method == 'invoice' and baseline > 0 and _nearly_equal(amount, baseline):
        return False
    paid = _amt(total_paid)
    if method == 'invoice' and paid + Decimal('0.01') >= amount:
        return False
    return True


def reconcile_tenant_payments(tenant) -> int:
    """
    Opportunistic cleanup: if Paid money already covers open invoices / dup proofs,
    clear those open rows. Safe to call from update_balance.
    """
    from .models import Payment

    paid = list(Payment.objects.filter(tenant=tenant, status='Paid').order_by('-id')[:20])
    if not paid:
        return 0
    total_cleared = settle_rent_bills(tenant)
    # Clear against each paid row (and use original amount, not just split rent portion)
    for payment in paid:
        total_cleared += clear_charges_covered_by_payment(tenant, payment)
    # Also clear open invoices when total paid covers signing total
    try:
        signing = _amt(tenant.signing_total_due())
        total_paid = _amt(tenant._total_confirmed_paid())
    except Exception:
        signing = Decimal('0')
        total_paid = Decimal('0')
    if signing > 0 and total_paid + Decimal('0.01') >= signing:
        try:
            first_rent = _amt(tenant.signing_first_rent())
            deposit = _amt(tenant.deposit)
        except Exception:
            first_rent = Decimal('0')
            deposit = Decimal('0')
        month_bills = {b.id for b in rent_ledger(tenant).open_bills}
        start = tenant.lease_start
        for p in Payment.objects.filter(
            tenant=tenant, status__in=OPEN,
        ).select_related('tenant').order_by('id'):
            if not _is_open_invoice(p) and not p.proof_of_payment_files:
                continue
            amount = _amt(p.amount)
            is_signing_dupe = (
                _nearly_equal(amount, signing)
                or (first_rent > 0 and _nearly_equal(amount, first_rent))
                or (deposit > 0 and _nearly_equal(amount, deposit))
            )
            if not is_signing_dupe:
                continue
            if p.id in month_bills or (is_auto_bill(p) and not covered_by_move_in(p)):
                continue
            # Proof of a later month's rent often equals the first month's amount.
            if p.type == 'Rent' and p.proof_of_payment_files and not (
                start and (p.date.year, p.date.month) <= (start.year, start.month)
            ):
                continue
            p.status = 'Failed'
            p.rejection_reason = 'Cleared — move-in / signing total already paid'[:255]
            p.confirmed_amount = None
            p.confirmed_by = None
            p.confirmed_at = None
            p.save(update_fields=[
                'status', 'rejection_reason', 'confirmed_amount',
                'confirmed_by', 'confirmed_at',
            ])
            total_cleared += 1
    return total_cleared

"""
Which months of rent are still owed.

Every month is its own bill, and rent money is applied to bills by dollars, oldest first. Matching
by amount alone made last month's $1,500 look like it had paid this month's $1,500 as well.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal

ZERO = Decimal('0')
CENT = Decimal('0.01')
OPEN = ('Pending', 'Overdue')


@dataclass
class RentLedger:
    open_bills: list = field(default_factory=list)  # unpaid, no proof waiting for review; oldest first
    credit: Decimal = ZERO                          # rent received that no month has used yet

    @property
    def open_total(self) -> Decimal:
        return sum((b.amount or ZERO for b in self.open_bills), ZERO)


def is_auto_bill(payment) -> bool:
    return (payment.reference or '').startswith('rent-auto-')


def covered_by_move_in(payment) -> bool:
    """True for the first month's rent bill, which the move-in total already includes."""
    tenant = payment.tenant
    # Existing residents added by staff never go through the move-in payment.
    if not is_auto_bill(payment) or (tenant.application_data or {}).get('addedByStaff'):
        return False
    start = tenant.lease_start
    return bool(start) and _month(payment) <= (start.year, start.month)


def _month(payment) -> tuple:
    return payment.date.year, payment.date.month


def _is_manual_bill(row, start) -> bool:
    """A rent invoice staff made for a month after move-in."""
    if (row.method or '').strip().lower() != 'invoice' or row.proof_of_payment_files or not start:
        return False
    if _month(row) <= (start.year, start.month):
        return False
    return row.status in OPEN or (
        row.status == 'Failed' and (row.rejection_reason or '').startswith('Cleared')
    )


def rent_ledger(tenant) -> RentLedger:
    from .models import Payment

    rows = list(Payment.objects.filter(tenant=tenant, type='Rent').order_by('date', 'id'))
    for row in rows:
        row.tenant = tenant

    bills = [r for r in rows if is_auto_bill(r) and not covered_by_move_in(r)]
    billed_months = {_month(b) for b in bills}
    for row in rows:
        # Only where there is no automatic bill, so one month is never billed twice.
        if not is_auto_bill(row) and _month(row) not in billed_months and _is_manual_bill(row, tenant.lease_start):
            bills.append(row)
            billed_months.add(_month(row))
    bill_ids = {b.id for b in bills}

    received = [r for r in rows if r.status == 'Paid' and r.id not in bill_ids]
    credit = _money_for_billed_months(tenant, received, billed_months)
    # A bill closed earlier without being paid itself still used up (or still needs) its amount.
    credit -= sum((b.amount or ZERO for b in bills if b.status == 'Failed'), ZERO)

    # Until move-in is paid, payments already count toward the move-in total instead.
    signing = tenant.signing_total_due()
    settled = signing > 0 and tenant._total_confirmed_paid() + CENT >= signing
    if not settled and not (tenant.application_data or {}).get('addedByStaff'):
        credit = ZERO

    return RentLedger(
        open_bills=sorted(
            (b for b in bills if b.status in OPEN and not b.proof_of_payment_files), key=lambda b: (b.date, b.id),
        ),
        credit=max(credit, ZERO),
    )


def _money_for_billed_months(tenant, received, billed_months) -> Decimal:
    """Rent received, less what paid for months that never had a bill (such as before automatic billing)."""
    deposit = tenant.deposit or ZERO
    move_in = tenant.move_in_total_due()
    deposit_recorded = tenant.payments.filter(status='Paid', type='Deposit').exists()
    rent = tenant.rent_amount or ZERO

    credit = ZERO
    used = defaultdict(lambda: ZERO)
    for payment in received:
        amount = tenant._collected_amount(payment)
        if deposit > 0 and not deposit_recorded and amount + CENT >= move_in:
            amount -= deposit  # one payment for rent and deposit together
            deposit_recorded = True
        month = _month(payment)
        if month not in billed_months and used[month] + CENT < max(rent, CENT * 2):
            used[month] += amount
            continue
        credit += amount
    return credit


def settle_rent_bills(tenant) -> int:
    """Close the oldest unpaid months that rent already received covers in full."""
    ledger = rent_ledger(tenant)
    closed = 0
    for bill in ledger.open_bills:
        amount = bill.amount or ZERO
        if ledger.credit + CENT < amount:
            break
        ledger.credit -= amount
        bill.status = 'Failed'
        bill.rejection_reason = 'Cleared — covered by rent already received'
        bill.confirmed_amount = bill.confirmed_by = bill.confirmed_at = None
        bill.save(update_fields=[
            'status', 'rejection_reason', 'confirmed_amount', 'confirmed_by', 'confirmed_at',
        ])
        closed += 1
    return closed

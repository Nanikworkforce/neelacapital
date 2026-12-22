"""Marking a payment as received. Used by staff confirmation and by online payments."""
from __future__ import annotations

import logging
from decimal import Decimal

from django.utils import timezone

logger = logging.getLogger(__name__)


def apply_confirmation(payment, confirmed: Decimal, *, actor=None, variance_notes: str = '') -> None:
    """
    Mark a locked, unpaid payment as Paid and settle what it covers.
    Call inside transaction.atomic() with the row already locked.
    """
    from .models import Payment
    from .payment_reconcile import clear_charges_covered_by_payment

    payment.status = 'Paid'
    payment.confirmed_amount = confirmed
    payment.confirmed_by = actor
    payment.confirmed_at = timezone.now()
    payment.variance_notes = variance_notes
    payment.rejection_reason = ''
    payment.save(update_fields=[
        'status', 'confirmed_amount', 'confirmed_by', 'confirmed_at',
        'variance_notes', 'rejection_reason',
    ])

    # Move-in total: if this Rent (or other) payment covers rent+deposit,
    # allocate a Paid Deposit row so the tenant dashboard clears "Deposit required".
    tenant = payment.tenant
    deposit_amt = tenant.deposit or Decimal('0')
    if (
        deposit_amt > 0
        and (payment.type or '') != 'Deposit'
        and not tenant.payments.filter(status='Paid', type='Deposit').exclude(pk=payment.pk).exists()
        and confirmed + Decimal('0.01') >= tenant.move_in_total_due()
    ):
        rent_portion = max(confirmed - deposit_amt, Decimal('0'))
        payment.confirmed_amount = rent_portion
        if variance_notes:
            payment.variance_notes = f'{variance_notes} | Split move-in: ${deposit_amt} marked Deposit.'
        else:
            payment.variance_notes = (
                f'Split move-in confirmation: ${rent_portion} rent / ${deposit_amt} deposit.'
            )
        payment.save(update_fields=['confirmed_amount', 'variance_notes'])
        Payment.objects.create(
            tenant=tenant,
            amount=deposit_amt,
            confirmed_amount=deposit_amt,
            date=payment.date,
            status='Paid',
            type='Deposit',
            method=payment.method or 'Zelle',
            reference=(payment.reference or f'Split from payment #{payment.id}')[:100],
            proof_of_payment_files=payment.proof_of_payment_files or [],
            confirmed_by=actor,
            confirmed_at=timezone.now(),
            variance_notes=f'Auto-allocated from move-in payment #{payment.id}.',
        )

    # Close leftover Create Invoice / duplicate proof rows for the same money
    try:
        clear_charges_covered_by_payment(tenant, payment, actor=actor)
    except Exception as e:
        logger.warning('clear_charges_covered_by_payment failed: %s', e)

    tenant.update_balance()


def announce_confirmation(payment, confirmed: Decimal, *, actor=None) -> None:
    """Activity entry, in-app notice and receipt email. Call after the transaction commits."""
    from .activity import log_activity, notify_tenant_user
    from .email_service import run_async, send_payment_receipt_to_tenant

    log_activity(
        action='payment_confirmed',
        summary=f'Payment #{payment.id} confirmed (${confirmed}) for {payment.tenant.name}',
        actor=actor,
        tenant=payment.tenant,
        metadata={
            'payment_id': payment.id,
            'amount': str(payment.amount),
            'confirmed_amount': str(payment.confirmed_amount or confirmed),
            'variance_notes': payment.variance_notes,
        },
    )
    notify_tenant_user(
        payment.tenant,
        title='Payment confirmed',
        body=f'Your payment of ${confirmed} was confirmed.',
        category='payment',
    )
    run_async(send_payment_receipt_to_tenant, payment.id)

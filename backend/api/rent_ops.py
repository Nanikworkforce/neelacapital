"""
Daily rent operations: monthly rent charges, reminders, and late fees.

Designed to run via Celery beat OR `manage.py run_rent_ops` / cron HTTP.
Per-tenant leaseOptions (lateFeeAmount, lateFeeDaily, rentDueDay) override portfolio defaults when set.
"""
from __future__ import annotations

import calendar
import logging
import re
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from django.db.models import Q
from django.utils import timezone

from . import sms

logger = logging.getLogger(__name__)


def _dec(value, default='0') -> Decimal:
    try:
        if value is None or value == '':
            return Decimal(default)
        return Decimal(str(value).replace('$', '').replace(',', '').strip())
    except (InvalidOperation, TypeError, ValueError):
        return Decimal(default)


def _parse_due_day(raw, fallback: int = 1) -> int:
    """Accept 1, '1', '1st', '3rd', etc."""
    if raw is None or raw == '':
        return max(1, min(28, int(fallback)))
    if isinstance(raw, int):
        return max(1, min(28, raw))
    s = str(raw).strip().lower()
    m = re.match(r'^(\d+)', s)
    if m:
        return max(1, min(28, int(m.group(1))))
    return max(1, min(28, int(fallback)))


def get_finance_settings():
    from .models import PortfolioFinanceSettings

    return PortfolioFinanceSettings.get_solo()


def finance_settings_dict(settings_obj=None) -> dict:
    s = settings_obj or get_finance_settings()
    return {
        'due_day': int(s.due_day),
        'grace_period_days': int(s.grace_period_days),
        'late_fee_initial': float(s.late_fee_initial),
        'late_fee_daily': float(s.late_fee_daily),
        'remind_days_before': int(s.remind_days_before),
        'auto_rent_charges': bool(s.auto_rent_charges),
        'auto_reminders': bool(s.auto_reminders),
        'auto_late_fees': bool(s.auto_late_fees),
        'updated_at': s.updated_at.isoformat() if s.updated_at else None,
    }


def tenant_rent_rules(tenant, portfolio=None) -> dict:
    """Effective due day / late fees for one tenant."""
    portfolio = portfolio or get_finance_settings()
    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    opts = app.get('leaseOptions') if isinstance(app.get('leaseOptions'), dict) else {}

    due_day = _parse_due_day(opts.get('rentDueDay'), portfolio.due_day)
    initial = opts.get('lateFeeAmount')
    if initial in (None, ''):
        initial = opts.get('lateFeeInitial')
    daily = opts.get('lateFeeDaily')
    # leaseOptions.lateFeeDaily is sometimes a boolean ("daily fees apply") for PDF checkboxes
    if isinstance(daily, bool):
        daily_amt = portfolio.late_fee_daily if daily else Decimal('0')
    elif daily in (None, ''):
        daily_amt = portfolio.late_fee_daily
    else:
        daily_amt = _dec(daily, str(portfolio.late_fee_daily))

    grace = int(portfolio.grace_period_days)
    # Set when a lease saying "late fee after the Nth day of the month" is signed
    after_day = opts.get('billLateFeeAfterDay')
    if after_day:
        grace = max(0, _parse_due_day(after_day, due_day) - due_day)

    return {
        'due_day': due_day,
        'grace_period_days': grace,
        'late_fee_initial': _dec(initial, str(portfolio.late_fee_initial)),
        'late_fee_daily': daily_amt,
        'remind_days_before': int(portfolio.remind_days_before),
    }


def due_date_for_month(year: int, month: int, due_day: int) -> date:
    last = calendar.monthrange(year, month)[1]
    day = min(max(1, int(due_day)), last, 28) if due_day <= 28 else min(due_day, last)
    return date(year, month, day)


def rent_reference(tenant_id: int, year: int, month: int) -> str:
    return f'rent-auto-{tenant_id}-{year:04d}-{month:02d}'


def late_fee_initial_reference(tenant_id: int, year: int, month: int) -> str:
    return f'late-fee-initial-{tenant_id}-{year:04d}-{month:02d}'


def late_fee_daily_reference(tenant_id: int, year: int, month: int, on: date) -> str:
    return f'late-fee-daily-{tenant_id}-{year:04d}-{month:02d}-{on.isoformat()}'


def _already_reminded(payment_id: int, stage: str, on: date) -> bool:
    from .models import EmailDeliveryLog

    # Deduplicate same calendar day + stage for a payment
    return EmailDeliveryLog.objects.filter(
        related_model='payment',
        related_id=payment_id,
        email_type__icontains=f'rent reminder ({stage}',
        created_at__date=on,
        status__in=[EmailDeliveryLog.STATUS_SENT, EmailDeliveryLog.STATUS_PENDING],
    ).exists()


def ensure_monthly_rent_charges(today: date | None = None, portfolio=None) -> dict:
    """Create Pending Rent rows for Active tenants for the current month if missing."""
    from .models import Payment, Tenant

    today = today or timezone.now().date()
    portfolio = portfolio or get_finance_settings()
    if not portfolio.auto_rent_charges:
        return {'created': 0, 'skipped': 0, 'disabled': True}

    created = 0
    skipped = 0
    tenants = Tenant.objects.filter(status='Active', archived_at__isnull=True).exclude(rent_amount__isnull=True)
    for tenant in tenants.iterator():
        rent_amt = tenant.rent_amount or Decimal('0')
        if rent_amt <= 0:
            skipped += 1
            continue
        rules = tenant_rent_rules(tenant, portfolio)
        due = due_date_for_month(today.year, today.month, rules['due_day'])
        # Don't bill before the lease starts or after it ends
        if tenant.lease_start and tenant.lease_start > due:
            skipped += 1
            continue
        if tenant.lease_end and tenant.lease_end < due:
            skipped += 1
            continue
        # Only create once we're in the bill month (or on/after due-remind window)
        if today < date(today.year, today.month, 1):
            skipped += 1
            continue

        ref = rent_reference(tenant.id, today.year, today.month)
        exists = Payment.objects.filter(
            Q(reference=ref)
            | Q(
                tenant=tenant,
                type='Rent',
                date__year=today.year,
                date__month=today.month,
            )
        ).exclude(status='Failed', reference__contains='Rejected:').exists()
        if exists:
            skipped += 1
            continue

        Payment.objects.create(
            tenant=tenant,
            amount=rent_amt,
            date=due,
            status='Pending',
            type='Rent',
            method='Invoice',
            reference=ref,
        )
        try:
            tenant.balance = tenant.calculate_balance()
            tenant.save(update_fields=['balance'])
        except Exception:
            pass
        created += 1
        logger.info('Created monthly rent charge for tenant %s (%s)', tenant.id, ref)

    return {'created': created, 'skipped': skipped, 'disabled': False}


def _tenants_with_rent_proof_waiting() -> set:
    """Residents who sent proof we have not reviewed. The delay is ours: no reminders or late fees."""
    from .models import Payment

    rows = Payment.objects.filter(type='Rent', status__in=['Pending', 'Overdue']).exclude(
        reference__startswith='rent-auto-',
    ).only('tenant_id', 'proof_of_payment_files')
    return {p.tenant_id for p in rows if p.proof_of_payment_files}


def refresh_balances() -> int:
    """Apply rent already received to unpaid months, so nobody is chased for a month they paid."""
    from .models import Tenant

    failed = 0
    for tenant in Tenant.objects.filter(archived_at__isnull=True).exclude(status='Applicant'):
        try:
            tenant.update_balance()
        except Exception:
            failed += 1
            logger.exception('Balance refresh failed for tenant %s', tenant.pk)
    return failed


def send_rent_reminders(today: date | None = None, portfolio=None) -> dict:
    """Email reminders for upcoming / due / overdue rent invoices."""
    from .models import Payment
    from .online_payments import in_flight_charge_ids

    today = today or timezone.now().date()
    portfolio = portfolio or get_finance_settings()
    if not portfolio.auto_reminders:
        return {'sent': 0, 'marked_overdue': 0, 'disabled': True}

    waiting = _tenants_with_rent_proof_waiting()
    sent = 0
    marked = 0
    remind_before = max(0, int(portfolio.remind_days_before))
    grace = max(0, int(portfolio.grace_period_days))

    open_rent = Payment.objects.filter(
        type='Rent',
        status__in=['Pending', 'Overdue'],
        tenant__archived_at__isnull=True,
    ).exclude(id__in=in_flight_charge_ids()).select_related('tenant')

    for payment in open_rent.iterator():
        tenant = payment.tenant
        if payment.proof_of_payment_files or payment.tenant_id in waiting:
            continue
        if not tenant or not (tenant.email or tenant.sms_opt_in):
            continue
        rules = tenant_rent_rules(tenant, portfolio)
        due = payment.date
        days_until = (due - today).days
        days_overdue = (today - due).days

        stage = None
        if days_until == remind_before and remind_before > 0 and payment.status == 'Pending':
            stage = 'upcoming'
        elif days_until == 0 and payment.status == 'Pending':
            stage = 'due'
        elif days_overdue == grace and grace >= 0:
            stage = 'late'
            if payment.status != 'Overdue':
                payment.status = 'Overdue'
                payment.save(update_fields=['status'])
                marked += 1
        elif days_overdue > grace and payment.status == 'Pending':
            # Catch-up: mark overdue even if we missed the exact grace day
            payment.status = 'Overdue'
            payment.save(update_fields=['status'])
            marked += 1

        if not stage:
            continue
        sms.rent_reminder(payment, stage)
        if not tenant.email or _already_reminded(payment.id, stage, today):
            continue
        try:
            # Tag stage into email_type via temporary monkey on send — email_service uses fixed type.
            # We pass through send_payment_reminder; dedupe uses email_type contains stage after wrap.
            _send_staged_reminder(payment.id, stage)
            sent += 1
        except Exception as e:
            logger.error('Rent reminder failed for payment %s: %s', payment.id, e)

    return {'sent': sent, 'marked_overdue': marked, 'disabled': False}


def _send_staged_reminder(payment_id: int, stage: str) -> None:
    """Send reminder and adjust EmailDeliveryLog email_type for dedupe."""
    from .email_service import send_payment_reminder_to_tenant
    from .models import EmailDeliveryLog

    send_payment_reminder_to_tenant(payment_id)
    # Relabel most recent log for this payment so same-day dedupe works next run
    log = (
        EmailDeliveryLog.objects.filter(related_model='payment', related_id=payment_id)
        .order_by('-created_at')
        .first()
    )
    if log:
        log.email_type = f'rent reminder ({stage}) payment {payment_id}'
        log.save(update_fields=['email_type', 'updated_at'])


def apply_late_fees(today: date | None = None, portfolio=None) -> dict:
    """Add initial + daily late fees for unpaid rent past grace period."""
    from .models import Payment
    from .online_payments import in_flight_charge_ids

    today = today or timezone.now().date()
    portfolio = portfolio or get_finance_settings()
    if not portfolio.auto_late_fees:
        return {'initial': 0, 'daily': 0, 'disabled': True}

    waiting = _tenants_with_rent_proof_waiting()
    initial_n = 0
    daily_n = 0
    open_rent = Payment.objects.filter(
        type='Rent',
        status__in=['Pending', 'Overdue'],
        tenant__archived_at__isnull=True,
    ).exclude(id__in=in_flight_charge_ids()).select_related('tenant')

    for payment in open_rent.iterator():
        tenant = payment.tenant
        if not tenant or payment.proof_of_payment_files or payment.tenant_id in waiting:
            continue
        rules = tenant_rent_rules(tenant, portfolio)
        grace = rules['grace_period_days']
        days_overdue = (today - payment.date).days
        if days_overdue <= grace:
            continue

        year, month = payment.date.year, payment.date.month
        init_amt = rules['late_fee_initial']
        daily_amt = rules['late_fee_daily']

        if init_amt > 0:
            init_ref = late_fee_initial_reference(tenant.id, year, month)
            if not Payment.objects.filter(reference=init_ref).exists():
                Payment.objects.create(
                    tenant=tenant,
                    amount=init_amt,
                    date=today,
                    status='Pending',
                    type='Late Fee',
                    method='Auto',
                    reference=init_ref,
                )
                initial_n += 1

        # Daily fees start the day after grace ends
        if daily_amt > 0 and days_overdue > grace:
            # Cap runaway dailies at 30 days past grace
            if days_overdue - grace > 30:
                continue
            day_ref = late_fee_daily_reference(tenant.id, year, month, today)
            if not Payment.objects.filter(reference=day_ref).exists():
                Payment.objects.create(
                    tenant=tenant,
                    amount=daily_amt,
                    date=today,
                    status='Pending',
                    type='Late Fee',
                    method='Auto',
                    reference=day_ref,
                )
                daily_n += 1

        try:
            tenant.balance = tenant.calculate_balance()
            tenant.save(update_fields=['balance'])
        except Exception:
            pass

    return {'initial': initial_n, 'daily': daily_n, 'disabled': False}


def run_daily_rent_ops(today: date | None = None) -> dict:
    """Full daily pipeline used by cron / Celery / staff Run now."""
    from .calendar_sync import sync_all
    from .online_payments import run_autopay

    today = today or timezone.now().date()
    portfolio = get_finance_settings()
    charges = ensure_monthly_rent_charges(today, portfolio)
    refresh_balances()
    # Before reminders and late fees, so nobody on autopay is chased for rent we are collecting.
    autopay = run_autopay(today)
    reminders = send_rent_reminders(today, portfolio)
    fees = apply_late_fees(today, portfolio)
    visits = sms.send_visit_reminders()
    try:
        calendars = sync_all()
    except Exception:
        logger.exception('Calendar sync failed')
        calendars = {'synced': 0, 'failed': -1}
    summary = {
        'date': today.isoformat(),
        'charges': charges,
        'autopay': autopay,
        'reminders': reminders,
        'late_fees': fees,
        'visit_texts': visits,
        'calendars': calendars,
    }
    logger.info('run_daily_rent_ops complete: %s', summary)
    return summary

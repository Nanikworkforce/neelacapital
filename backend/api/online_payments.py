"""
Card and bank payments through Stripe, with optional autopay.

Off until STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET are both set. Card and bank numbers are
typed on Stripe's own page and never reach this server. A charge is only marked paid when Stripe
itself says the money moved, through a signed message (or its direct reply for autopay).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import time
from datetime import timedelta
from decimal import Decimal

import requests
from django.conf import settings
from django.db import transaction
from django.utils import timezone

logger = logging.getLogger(__name__)

API = 'https://api.stripe.com/v1'
# Fixed so a change on Stripe's side cannot alter how these calls behave.
API_VERSION = '2024-06-20'
SIGNATURE_TOLERANCE_SECONDS = 300
METHOD_TYPES = ('card', 'us_bank_account')
MINIMUM = Decimal('0.50')
ZERO = Decimal('0')


class OnlinePaymentError(Exception):
    """Message is safe to show to the resident."""


class StripeError(Exception):
    def __init__(self, status: int, error: dict):
        self.status = status
        self.error = error or {}
        super().__init__(self.error.get('message') or f'Stripe replied {status}')


def is_enabled() -> bool:
    return bool(getattr(settings, 'STRIPE_SECRET_KEY', '') and getattr(settings, 'STRIPE_WEBHOOK_SECRET', ''))


def _flatten(data: dict, prefix: str = '') -> list[tuple[str, str]]:
    """Stripe takes nested values as a[b][0]=c form fields."""
    out: list[tuple[str, str]] = []
    for key, value in data.items():
        name = f'{prefix}[{key}]' if prefix else str(key)
        if value is None:
            continue
        if isinstance(value, dict):
            out += _flatten(value, name)
        elif isinstance(value, (list, tuple)):
            out += _flatten({i: v for i, v in enumerate(value)}, name)
        elif isinstance(value, bool):
            out.append((name, 'true' if value else 'false'))
        else:
            out.append((name, str(value)))
    return out


def stripe_call(method: str, path: str, data: dict | None = None, *, idempotency_key: str = '') -> dict:
    headers = {'Stripe-Version': API_VERSION}
    if idempotency_key:
        headers['Idempotency-Key'] = idempotency_key
    fields = _flatten(data or {})
    response = requests.request(
        method, f'{API}{path}',
        auth=(settings.STRIPE_SECRET_KEY, ''),
        headers=headers,
        params=fields if method == 'GET' else None,
        data=fields if method != 'GET' else None,
        timeout=20,
    )
    try:
        body = response.json()
    except ValueError:
        body = {}
    if response.status_code >= 400:
        raise StripeError(response.status_code, body.get('error') or {})
    return body


def _cents(amount: Decimal) -> int:
    return int((amount * 100).to_integral_value())


# ---------------------------------------------------------------- what is owed

def in_flight_charge_ids() -> set[int]:
    """Charges with a bank payment on its way: not late, and not payable a second time."""
    from .models import OnlinePayment

    return set(
        OnlinePayment.objects.filter(status='processing', charges__isnull=False)
        .values_list('charges', flat=True)
    )


def payable_items(tenant) -> dict:
    """Open charges plus any part of the move-in amount that has no charge row of its own."""
    from .payment_reconcile import pending_charge_counts_toward_balance
    from .rent_ledger import covered_by_move_in

    total_paid = tenant._total_confirmed_paid()
    signing = tenant.signing_total_due()
    settled = signing > 0 and total_paid + Decimal('0.01') >= signing
    baseline = signing if signing > 0 else (tenant.deposit or ZERO)
    in_flight = in_flight_charge_ids()

    charges, counted = [], ZERO
    rows = tenant.payments.filter(status__in=['Pending', 'Overdue'], amount__gt=0).order_by('date', 'id')
    for row in rows:
        counts = pending_charge_counts_toward_balance(row, baseline=baseline, total_paid=total_paid)
        if counts:
            counted += row.amount
        if row.proof_of_payment_files or row.id in in_flight or covered_by_move_in(row):
            continue
        # Before move-in is paid, an invoice restating the move-in total is the same money.
        if settled or counts:
            charges.append(row)

    move_in = ZERO
    if not settled:
        move_in = max(tenant.calculate_balance() - counted, ZERO)
        if tenant.online_payments.filter(status='processing', move_in_amount__gt=0).exists():
            move_in = ZERO
    return {'charges': charges, 'move_in': move_in}


def _charge_label(charge) -> str:
    if charge.type == 'Rent':
        return f'Rent for {charge.date:%B %Y}'
    return f'{charge.type} ({charge.date:%b} {charge.date.day}, {charge.date.year})'


def _profile(tenant):
    from .models import TenantPaymentProfile

    return TenantPaymentProfile.objects.get_or_create(tenant=tenant)[0]


def summary(tenant) -> dict:
    if not is_enabled():
        return {'enabled': False}
    items = payable_items(tenant)
    profile = _profile(tenant)
    return {
        'enabled': True,
        'charges': [
            {'id': c.id, 'label': _charge_label(c), 'amount': str(c.amount), 'due': c.date.isoformat()}
            for c in items['charges']
        ],
        'move_in_amount': str(items['move_in']),
        'processing': [
            {'amount': str(p.amount), 'started': p.created_at.isoformat()}
            for p in tenant.online_payments.filter(status='processing')
        ],
        'autopay': {
            'enabled': profile.autopay_enabled,
            'method': profile.method_label,
            'problem': profile.autopay_error,
        },
    }


# ---------------------------------------------------------------- paying now

def _customer_id(tenant, profile) -> str:
    if not profile.stripe_customer_id:
        customer = stripe_call('POST', '/customers', {
            'email': tenant.email, 'name': tenant.name, 'metadata': {'tenant_id': tenant.id},
        }, idempotency_key=f'neela-customer-{tenant.id}')
        profile.stripe_customer_id = customer['id']
        profile.save(update_fields=['stripe_customer_id', 'updated_at'])
    return profile.stripe_customer_id


def _return_url(result: str) -> str:
    from .email_service import get_frontend_url

    return f'{get_frontend_url()}/?online_payment={result}'


def _close_open_checkouts(tenant) -> None:
    """Only one checkout page may be open at a time, so the same rent is not paid twice."""
    for attempt in tenant.online_payments.filter(status='started', kind='checkout'):
        if attempt.stripe_session_id:
            try:
                stripe_call('POST', f'/checkout/sessions/{attempt.stripe_session_id}/expire')
            except StripeError:
                session = stripe_call('GET', f'/checkout/sessions/{attempt.stripe_session_id}')
                if session.get('status') == 'complete':
                    raise OnlinePaymentError(
                        'A payment you just made is still being recorded. Please wait a minute and refresh.'
                    )
        attempt.status = 'expired'
        attempt.save(update_fields=['status', 'updated_at'])


def start_checkout(tenant, charge_ids, include_move_in: bool, use_for_autopay: bool) -> str:
    """Returns the address of Stripe's payment page. Amounts always come from our own records."""
    from .models import OnlinePayment

    items = payable_items(tenant)
    wanted = {int(i) for i in charge_ids}
    charges = [c for c in items['charges'] if c.id in wanted]
    if len(charges) != len(wanted):
        raise OnlinePaymentError('What you owe has changed. Please refresh the page and try again.')
    move_in = items['move_in'] if include_move_in else ZERO
    total = sum((c.amount for c in charges), ZERO) + move_in
    if total < MINIMUM:
        raise OnlinePaymentError('Choose at least one charge to pay.')

    _close_open_checkouts(tenant)
    customer = _customer_id(tenant, _profile(tenant))
    attempt = OnlinePayment.objects.create(tenant=tenant, amount=total, move_in_amount=move_in)
    attempt.charges.set(charges)

    lines = [(_charge_label(c), c.amount) for c in charges]
    if move_in:
        lines.append(('Move-in balance', move_in))
    metadata = {'online_payment_id': attempt.id}
    session = stripe_call('POST', '/checkout/sessions', {
        'mode': 'payment',
        'customer': customer,
        'payment_method_types': METHOD_TYPES,
        'line_items': [
            {'quantity': 1, 'price_data': {
                'currency': 'usd', 'unit_amount': _cents(amount), 'product_data': {'name': label},
            }}
            for label, amount in lines
        ],
        'metadata': metadata,
        'payment_intent_data': {
            'metadata': metadata,
            'setup_future_usage': 'off_session' if use_for_autopay else None,
        },
        'success_url': _return_url('done'),
        'cancel_url': _return_url('cancelled'),
    }, idempotency_key=f'neela-checkout-{attempt.id}')
    attempt.stripe_session_id = session['id']
    attempt.save(update_fields=['stripe_session_id', 'updated_at'])
    return session['url']


# ---------------------------------------------------------------- autopay

def start_autopay(tenant) -> str | None:
    """Turn autopay on with the saved method, or return Stripe's page for saving one."""
    profile = _profile(tenant)
    if profile.stripe_payment_method_id:
        _enable_autopay(profile)
        return None
    session = stripe_call('POST', '/checkout/sessions', {
        'mode': 'setup',
        'customer': _customer_id(tenant, profile),
        'payment_method_types': METHOD_TYPES,
        'metadata': {'autopay_tenant_id': tenant.id},
        'success_url': _return_url('autopay'),
        'cancel_url': _return_url('cancelled'),
    })
    return session['url']


def _enable_autopay(profile) -> None:
    profile.autopay_enabled = True
    # Only charges due from today on: older ones are left for the resident to pay themselves.
    profile.autopay_since = timezone.localdate()
    profile.autopay_error = ''
    profile.save()


def stop_autopay(tenant) -> None:
    """Turn autopay off and forget the saved card or bank account."""
    profile = _profile(tenant)
    method = profile.stripe_payment_method_id
    profile.autopay_enabled = False
    profile.autopay_since = None
    profile.autopay_error = ''
    profile.stripe_payment_method_id = ''
    profile.method_label = ''
    profile.save()
    if method:
        try:
            stripe_call('POST', f'/payment_methods/{method}/detach')
        except (StripeError, requests.RequestException) as e:
            # Autopay is already off here; an unused method left at Stripe charges nobody.
            logger.warning('Could not detach payment method for tenant %s: %s', tenant.id, e)


def _method_details(payment_method_id: str) -> tuple[str, str]:
    """('Card' or 'Bank transfer', 'Visa ending 4242')"""
    pm = stripe_call('GET', f'/payment_methods/{payment_method_id}')
    if pm.get('type') == 'us_bank_account':
        bank = pm.get('us_bank_account') or {}
        return 'Bank transfer', f"{bank.get('bank_name') or 'Bank account'} ending {bank.get('last4', '')}"
    card = pm.get('card') or {}
    return 'Card', f"{str(card.get('brand') or 'Card').title()} ending {card.get('last4', '')}"


def _save_method(tenant, payment_method_id: str) -> None:
    profile = _profile(tenant)
    profile.stripe_payment_method_id = payment_method_id
    profile.method_label = _method_details(payment_method_id)[1][:80]
    _enable_autopay(profile)


def run_autopay(today=None) -> dict:
    """Charge rent that is due for everyone on autopay. Safe to run more than once a day."""
    from .models import OnlinePayment, Payment, TenantPaymentProfile
    from .rent_ledger import covered_by_move_in

    result = {'paid': 0, 'processing': 0, 'failed': 0, 'disabled': not is_enabled()}
    if result['disabled']:
        return result
    today = today or timezone.localdate()
    profiles = TenantPaymentProfile.objects.filter(
        autopay_enabled=True, tenant__archived_at__isnull=True,
        tenant__status__in=['Active', 'Moving Out', 'Eviction Pending'],
    ).exclude(stripe_payment_method_id='').select_related('tenant')

    for profile in profiles:
        in_flight = in_flight_charge_ids()
        # Monthly rent only, so the amount is never a surprise. One automatic try per charge.
        charges = Payment.objects.filter(
            tenant=profile.tenant, type='Rent', status__in=['Pending', 'Overdue'],
            reference__startswith='rent-auto-', date__gte=profile.autopay_since or today, date__lte=today,
        )
        for charge in charges:
            if charge.proof_of_payment_files or charge.id in in_flight or covered_by_move_in(charge):
                continue
            attempt = charge.online_attempts.filter(kind='autopay').first()
            if attempt and attempt.status != 'started':
                continue
            try:
                _close_open_checkouts(profile.tenant)
                if not attempt:
                    attempt = OnlinePayment.objects.create(
                        tenant=profile.tenant, amount=charge.amount, kind='autopay',
                    )
                    attempt.charges.set([charge])
                outcome = _charge_saved_method(profile, attempt)
            except Exception as e:
                # Nothing is assumed: the next run looks the attempt up at Stripe before trying again.
                logger.error('Autopay for charge %s is unresolved: %s', charge.id, e)
                continue
            result[outcome] += 1
    return result


def _find_intent(profile, attempt) -> dict | None:
    """The charge from an earlier try whose reply we never received, if there was one."""
    found = stripe_call('GET', '/payment_intents', {'customer': profile.stripe_customer_id, 'limit': 100})
    for intent in found.get('data', []):
        if str((intent.get('metadata') or {}).get('online_payment_id')) == str(attempt.id):
            return intent
    return None


def _charge_saved_method(profile, attempt) -> str:
    intent = None
    if attempt.created_at < timezone.now() - timedelta(minutes=5):
        intent = _find_intent(profile, attempt)
    if intent is None:
        try:
            intent = stripe_call('POST', '/payment_intents', {
                'amount': _cents(attempt.amount),
                'currency': 'usd',
                'customer': profile.stripe_customer_id,
                'payment_method': profile.stripe_payment_method_id,
                'payment_method_types': METHOD_TYPES,
                'off_session': True,
                'confirm': True,
                'description': 'Rent (autopay)',
                'metadata': {'online_payment_id': attempt.id},
            }, idempotency_key=f'neela-autopay-{attempt.id}')
        except StripeError as e:
            if e.status >= 500 or e.status in (401, 403, 409, 429):
                raise  # Our side or theirs, not the resident's card: try again next run.
            intent = e.error.get('payment_intent') or {}
            fail(attempt.id, str(e), intent.get('id', ''))
            return 'failed'
    return _apply_intent(attempt.id, intent)


def _apply_intent(attempt_id: int, intent: dict) -> str:
    status = intent.get('status')
    if status == 'succeeded':
        settle(attempt_id, intent)
        return 'paid'
    if status == 'processing':
        mark_processing(attempt_id, intent.get('id', ''))
        return 'processing'
    reason = (intent.get('last_payment_error') or {}).get('message') or 'The payment needs your approval.'
    fail(attempt_id, reason, intent.get('id', ''))
    return 'failed'


# ---------------------------------------------------------------- results

def mark_processing(attempt_id: int, intent_id: str) -> None:
    from .models import OnlinePayment

    OnlinePayment.objects.filter(pk=attempt_id, status__in=['started', 'expired']).update(
        status='processing', stripe_payment_intent_id=intent_id or '', updated_at=timezone.now(),
    )


def _tell_office(title: str, body: str, tenant=None) -> None:
    from django.contrib.auth import get_user_model

    from .activity import notify_user
    from .permissions import is_admin_user

    for user in get_user_model().objects.filter(is_active=True, is_staff=True)[:20]:
        if is_admin_user(user):
            notify_user(user, title=title, body=body, category='payment', tenant=tenant)


def fail(attempt_id: int, reason: str, intent_id: str = '') -> None:
    """The money did not move: say so, and leave the charge open."""
    from .activity import notify_tenant_user
    from .email_service import run_async, send_online_payment_failed

    from .models import OnlinePayment

    with transaction.atomic():
        attempt = OnlinePayment.objects.select_for_update().select_related('tenant').get(pk=attempt_id)
        if attempt.status in ('paid', 'failed'):
            return
        attempt.status = 'failed'
        attempt.error = reason[:255]
        if intent_id:
            attempt.stripe_payment_intent_id = intent_id
        attempt.save()
    tenant = attempt.tenant
    if attempt.kind == 'autopay':
        profile = _profile(tenant)
        profile.autopay_error = f'Your last automatic payment did not go through: {reason}'[:255]
        profile.save(update_fields=['autopay_error', 'updated_at'])
    notify_tenant_user(
        tenant, title='Payment did not go through',
        body=f'Your payment of ${attempt.amount} did not go through. {reason}', category='payment',
    )
    _tell_office('Online payment failed', f'{tenant.name}: ${attempt.amount}. {reason}', tenant)
    run_async(send_online_payment_failed, attempt.id)


def settle(attempt_id: int, intent: dict) -> None:
    """Record money that has really arrived. Running it twice changes nothing."""
    from .models import OnlinePayment, Payment
    from .payment_confirm import announce_confirmation, apply_confirmation

    received = Decimal(int(intent.get('amount_received') or 0)) / 100
    intent_id = intent.get('id', '')
    method = 'Card'
    try:
        if intent.get('payment_method'):
            method = _method_details(str(intent['payment_method']))[0]
    except (StripeError, requests.RequestException):
        logger.warning('Could not read the payment method for %s', intent_id)

    confirmed, already_paid = [], []
    with transaction.atomic():
        attempt = OnlinePayment.objects.select_for_update().select_related('tenant').get(pk=attempt_id)
        if attempt.status == 'paid':
            return
        attempt.stripe_payment_intent_id = intent_id
        if received != attempt.amount or intent.get('currency') != 'usd':
            attempt.error = f'Stripe received ${received}, expected ${attempt.amount}. Needs a person to check.'
            attempt.save()
            mismatch = True
        else:
            mismatch = False
            attempt.status = 'paid'
            attempt.error = ''
            attempt.save()
            note = f'Paid online ({intent_id})'
            today = timezone.localdate()
            for charge in attempt.charges.select_for_update().order_by('date', 'id'):
                if charge.status == 'Paid':
                    # Staff recorded it another way meanwhile, so this money is extra.
                    already_paid.append(charge)
                    Payment.objects.create(
                        tenant=attempt.tenant, amount=charge.amount, confirmed_amount=charge.amount,
                        date=today, status='Paid', type=charge.type, method=method,
                        reference=intent_id[:100], confirmed_at=timezone.now(),
                        variance_notes=f'{note}. Payment #{charge.id} was already marked paid: may need a refund.',
                    )
                    continue
                charge.method = method
                charge.save(update_fields=['method'])
                apply_confirmation(charge, charge.amount, variance_notes=note)
                confirmed.append((charge, charge.amount))
            if attempt.move_in_amount > 0:
                tenant = attempt.tenant
                only_deposit = attempt.move_in_amount == (tenant.deposit or ZERO) and not tenant.deposit_is_paid()
                row = Payment.objects.create(
                    tenant=tenant, amount=attempt.move_in_amount, date=today, status='Pending',
                    type='Deposit' if only_deposit else 'Rent', method=method, reference=intent_id[:100],
                )
                apply_confirmation(row, attempt.move_in_amount, variance_notes=note)
                confirmed.append((row, attempt.move_in_amount))
            attempt.tenant.update_balance()

    if mismatch:
        _tell_office('Online payment needs checking', f'{attempt.tenant.name}: {attempt.error}', attempt.tenant)
        return
    if already_paid:
        _tell_office(
            'Possible double payment',
            f'{attempt.tenant.name} paid ${sum(c.amount for c in already_paid)} online for something already marked paid.',
            attempt.tenant,
        )
    if attempt.kind == 'autopay':
        profile = _profile(attempt.tenant)
        if profile.autopay_error:
            profile.autopay_error = ''
            profile.save(update_fields=['autopay_error', 'updated_at'])
    for payment, amount in confirmed:
        announce_confirmation(payment, amount)


# ---------------------------------------------------------------- messages from Stripe

def verify_signature(payload: bytes, header: str, now: float | None = None) -> bool:
    secret = getattr(settings, 'STRIPE_WEBHOOK_SECRET', '')
    if not secret or not header:
        return False
    parts = [p.split('=', 1) for p in header.split(',') if '=' in p]
    stamp = next((v for k, v in parts if k.strip() == 't'), '')
    if not stamp.isdigit() or abs((now or time.time()) - int(stamp)) > SIGNATURE_TOLERANCE_SECONDS:
        return False
    expected = hmac.new(secret.encode(), stamp.encode() + b'.' + payload, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(expected, v.strip()) for k, v in parts if k.strip() == 'v1')


def _attempt_for(obj: dict):
    from .models import OnlinePayment

    attempt_id = str((obj.get('metadata') or {}).get('online_payment_id') or '')
    return OnlinePayment.objects.filter(pk=attempt_id).first() if attempt_id.isdigit() else None


def handle_event(payload: bytes) -> None:
    """Act on a verified message. An error here makes Stripe send it again later."""
    from .models import OnlinePayment, Tenant

    event = json.loads(payload)
    kind = event.get('type', '')
    obj = (event.get('data') or {}).get('object') or {}

    if kind.startswith('checkout.session.'):
        _handle_session(kind, obj, Tenant)
    elif kind in ('payment_intent.succeeded', 'payment_intent.processing', 'payment_intent.payment_failed'):
        attempt = _attempt_for(obj)
        if not attempt:
            return
        # On Stripe's page a declined card can simply be tried again, so only autopay ends here.
        if kind == 'payment_intent.payment_failed' and attempt.kind != 'autopay' and attempt.status != 'processing':
            return
        if kind == 'payment_intent.payment_failed':
            fail(attempt.id, (obj.get('last_payment_error') or {}).get('message') or 'The payment was declined.', obj.get('id', ''))
        elif kind == 'payment_intent.processing':
            mark_processing(attempt.id, obj.get('id', ''))
        else:
            settle(attempt.id, obj)
    elif kind in ('charge.refunded', 'charge.dispute.created'):
        attempt = OnlinePayment.objects.filter(
            stripe_payment_intent_id=obj.get('payment_intent') or '-',
        ).select_related('tenant').first()
        if attempt:
            what = 'was refunded' if kind == 'charge.refunded' else 'was returned or disputed by the bank'
            _tell_office(
                'Online payment reversed',
                f"{attempt.tenant.name}'s online payment of ${attempt.amount} {what}. Check Stripe and correct the ledger.",
                attempt.tenant,
            )


def _handle_session(kind: str, session: dict, Tenant) -> None:
    if session.get('mode') == 'setup':
        tenant_id = str((session.get('metadata') or {}).get('autopay_tenant_id') or '')
        tenant = Tenant.objects.filter(pk=tenant_id).first() if tenant_id.isdigit() else None
        if kind == 'checkout.session.completed' and tenant and session.get('setup_intent'):
            intent = stripe_call('GET', f"/setup_intents/{session['setup_intent']}")
            if intent.get('payment_method'):
                _save_method(tenant, intent['payment_method'])
        return

    attempt = _attempt_for(session)
    if not attempt:
        return
    if kind == 'checkout.session.expired':
        if attempt.status == 'started':
            attempt.status = 'expired'
            attempt.save(update_fields=['status', 'updated_at'])
        return
    if kind == 'checkout.session.async_payment_failed':
        fail(attempt.id, 'Your bank did not complete the payment.', session.get('payment_intent') or '')
        return
    if kind not in ('checkout.session.completed', 'checkout.session.async_payment_succeeded'):
        return
    intent = stripe_call('GET', f"/payment_intents/{session['payment_intent']}")
    if intent.get('status') == 'succeeded':
        settle(attempt.id, intent)
    else:
        mark_processing(attempt.id, intent.get('id', ''))
    if kind == 'checkout.session.completed' and intent.get('setup_future_usage') and intent.get('payment_method'):
        _save_method(attempt.tenant, intent['payment_method'])

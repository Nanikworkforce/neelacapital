"""
Text message reminders through Twilio.

Off until TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM are set. Only people who ticked
the box themselves are texted. Twilio handles STOP replies and refuses to text those numbers.
"""
from __future__ import annotations

import logging
import re
from datetime import timedelta
from zoneinfo import ZoneInfo

import requests
from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)

LOCAL_TIME = ZoneInfo('America/Chicago')
UNSUBSCRIBED = 21610
STOP_LINE = 'Reply STOP to opt out.'


def is_enabled() -> bool:
    return bool(
        getattr(settings, 'TWILIO_ACCOUNT_SID', '')
        and getattr(settings, 'TWILIO_AUTH_TOKEN', '')
        and getattr(settings, 'TWILIO_FROM', '')
    )


def normalize_phone(raw: str) -> str:
    """'(832) 555-0100' -> '+18325550100'. Empty when it is not a usable US number."""
    text = (raw or '').strip()
    digits = re.sub(r'\D', '', text)
    if len(digits) == 11 and digits.startswith('1'):
        digits = digits[1:]
    elif text.startswith('+') and not digits.startswith('1'):
        return ''
    return f'+1{digits}' if re.fullmatch(r'[2-9]\d{2}[2-9]\d{6}', digits) else ''


def send(*, key: str, kind: str, phone: str, body: str, tenant=None) -> bool:
    """Send once per key. Returns True only when Twilio accepted the message."""
    from .models import SmsLog, Tenant

    if not is_enabled():
        return False
    number = normalize_phone(phone)
    if not number:
        return False
    text = f'Neela Capital: {body} {STOP_LINE}'
    # The saved row is what stops a second copy, so it is written before anything is sent.
    log, created = SmsLog.objects.get_or_create(
        dedupe_key=key, defaults={'kind': kind, 'phone': number, 'body': text[:500], 'tenant': tenant},
    )
    if not created:
        return False
    sender = settings.TWILIO_FROM
    error, code = '', None
    try:
        response = requests.post(
            f'https://api.twilio.com/2010-04-01/Accounts/{settings.TWILIO_ACCOUNT_SID}/Messages.json',
            auth=(settings.TWILIO_ACCOUNT_SID, settings.TWILIO_AUTH_TOKEN),
            data={
                'To': number, 'Body': text,
                'MessagingServiceSid' if sender.startswith('MG') else 'From': sender,
            },
            timeout=15,
        )
        if response.status_code >= 400:
            try:
                details = response.json()
            except ValueError:
                details = {}
            code = details.get('code')
            error = details.get('message') or f'Twilio replied {response.status_code}'
    except requests.RequestException as e:
        error = f'Could not reach Twilio: {type(e).__name__}'
    log.status = 'failed' if error else 'sent'
    log.error = error[:255]
    log.save(update_fields=['status', 'error'])
    if error:
        logger.warning('Text %s was not sent: %s', key, error)
    if code == UNSUBSCRIBED and tenant is not None:
        Tenant.objects.filter(pk=tenant.pk).update(sms_opt_in=False)
    return not error


def _when(moment) -> str:
    local = moment.astimezone(LOCAL_TIME)
    return f"{local:%a %b} {local.day} at {local.strftime('%I:%M %p').lstrip('0')}"


def _is_today_or_tomorrow(moment) -> bool:
    today = timezone.now().astimezone(LOCAL_TIME).date()
    return moment > timezone.now() and moment.astimezone(LOCAL_TIME).date() <= today + timedelta(days=1)


def rent_reminder(payment, stage: str) -> bool:
    tenant = payment.tenant
    if not tenant.sms_opt_in or tenant.archived_at:
        return False
    day = f'{payment.date:%b} {payment.date.day}'
    body = {
        'upcoming': f'your rent of ${payment.amount} is due {day}.',
        'due': f'your rent of ${payment.amount} is due today.',
        'late': f'your rent of ${payment.amount}, due {day}, has not been received.',
    }[stage]
    return send(
        key=f'rent-{payment.id}-{stage}', kind='rent', phone=tenant.phone,
        body=f'{body} If you have already paid, thank you.', tenant=tenant,
    )


def tour_reminder(inquiry) -> bool:
    """For a confirmed tour today or tomorrow."""
    starts = inquiry.confirmed_starts_at
    if not (inquiry.sms_opt_in and starts and inquiry.tour_status in ('confirmed', 'rescheduled')):
        return False
    if not _is_today_or_tomorrow(starts):
        return False
    kind = 'virtual tour' if inquiry.tour_type == 'virtual' else 'tour'
    place = f' of {inquiry.property_address}' if inquiry.property_address else ''
    return send(
        key=f'tour-{inquiry.id}-{starts:%Y%m%d%H%M}', kind='tour', phone=inquiry.phone,
        body=f'reminder of your {kind}{place} on {_when(starts)} (Houston time).',
    )


def maintenance_reminder(ticket) -> bool:
    """For a maintenance visit today or tomorrow."""
    tenant, starts = ticket.tenant, ticket.scheduled_for
    if not (tenant.sms_opt_in and not tenant.archived_at and starts):
        return False
    if ticket.status in ('Completed', 'Resolved', 'Closed') or not _is_today_or_tomorrow(starts):
        return False
    return send(
        key=f'maintenance-{ticket.id}-{starts:%Y%m%d%H%M}', kind='maintenance', phone=tenant.phone,
        body=f'a maintenance visit ({ticket.category}) is scheduled for {_when(starts)} (Houston time).',
        tenant=tenant,
    )


def send_visit_reminders() -> dict:
    """Daily: everyone with a tour or a maintenance visit today or tomorrow."""
    from .models import Inquiry, MaintenanceRequest

    result = {'tours': 0, 'maintenance': 0, 'disabled': not is_enabled()}
    if result['disabled']:
        return result
    now = timezone.now()
    window = (now, now + timedelta(days=2))
    for inquiry in Inquiry.objects.filter(lead_category='tour', sms_opt_in=True, confirmed_starts_at__range=window):
        result['tours'] += tour_reminder(inquiry)
    for ticket in MaintenanceRequest.objects.filter(
        tenant__sms_opt_in=True, scheduled_for__range=window,
    ).select_related('tenant'):
        result['maintenance'] += maintenance_reminder(ticket)
    return result

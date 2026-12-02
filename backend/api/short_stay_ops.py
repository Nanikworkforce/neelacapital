"""Phase 3 short-stay helpers: guests, PIN lifecycle, turnover, pricing tips."""
from __future__ import annotations

import logging
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

from django.utils import timezone

logger = logging.getLogger(__name__)

DEFAULT_CLEANING_CHECKLIST = {
    'linens_changed': False,
    'bathrooms_cleaned': False,
    'kitchen_cleaned': False,
    'floors_vacuumed': False,
    'trash_removed': False,
    'supplies_restocked': False,
    'damages_checked': False,
    'photos_taken': False,
}


def upsert_guest_from_booking(booking):
    from .models import ShortStayGuest

    email = (booking.guest_email or '').strip().lower()
    if not email:
        return None
    guest, created = ShortStayGuest.objects.get_or_create(
        email=email,
        defaults={
            'full_name': booking.guest_name or '',
            'phone': booking.guest_phone or '',
        },
    )
    changed = []
    if booking.guest_name and guest.full_name != booking.guest_name:
        guest.full_name = booking.guest_name
        changed.append('full_name')
    if booking.guest_phone and guest.phone != booking.guest_phone:
        guest.phone = booking.guest_phone
        changed.append('phone')
    if created:
        guest.stay_count = 1
        changed.append('stay_count')
    elif booking.status in ('confirmed', 'checked_in', 'checked_out') and booking.guest_id != guest.id:
        guest.stay_count = (guest.stay_count or 0) + 1
        changed.append('stay_count')
    if changed:
        guest.save(update_fields=list(dict.fromkeys(changed + ['updated_at'])))
    if booking.guest_id != guest.id:
        booking.guest = guest
        booking.save(update_fields=['guest', 'updated_at'])
    return guest


def pin_is_valid_for_access(booking, on_date: date | None = None) -> tuple[bool, str]:
    """PIN usable only when confirmed/checked-in, not revoked, and within stay window."""
    today = on_date or timezone.localdate()
    if booking.pin_revoked_at:
        return False, 'Access code has been revoked.'
    if not booking.access_pin or not booking.pin_active:
        return False, 'Access code is not active.'
    if booking.status not in ('confirmed', 'checked_in'):
        return False, 'Stay is not active for portal access.'
    if today < booking.check_in:
        return False, 'Access code is not active until check-in day.'
    if today > booking.check_out:
        return False, 'Access code expired after checkout.'
    return True, ''


def activate_pin_on_confirm(booking):
    from .guest_portal import generate_short_stay_access_pin

    if not booking.access_pin:
        booking.access_pin = generate_short_stay_access_pin()
    booking.pin_active = True
    booking.pin_revoked_at = None
    booking.pin_delivered_at = timezone.now()
    booking.save(update_fields=[
        'access_pin', 'pin_active', 'pin_revoked_at', 'pin_delivered_at', 'updated_at',
    ])
    return booking


def revoke_pin(booking, actor=None):
    from .activity import log_activity

    booking.pin_active = False
    booking.pin_revoked_at = timezone.now()
    booking.save(update_fields=['pin_active', 'pin_revoked_at', 'updated_at'])
    log_activity(
        action='short_stay_pin_revoked',
        summary=f'Revoked PIN for {booking.guest_name} (booking #{booking.id})',
        actor=actor,
        property_obj=booking.property,
        metadata={'booking_id': booking.id},
    )
    return booking


def replace_pin(booking, actor=None):
    from .activity import log_activity
    from .guest_portal import generate_short_stay_access_pin
    from .email_service import run_async, send_short_stay_pin_update_to_guest

    booking.access_pin = generate_short_stay_access_pin()
    booking.pin_active = True
    booking.pin_revoked_at = None
    booking.pin_delivered_at = timezone.now()
    booking.save(update_fields=[
        'access_pin', 'pin_active', 'pin_revoked_at', 'pin_delivered_at', 'updated_at',
    ])
    log_activity(
        action='short_stay_pin_replaced',
        summary=f'Replaced PIN for {booking.guest_name} (booking #{booking.id})',
        actor=actor,
        property_obj=booking.property,
        metadata={'booking_id': booking.id},
    )
    try:
        run_async(send_short_stay_pin_update_to_guest, booking.id)
    except Exception as e:
        logger.warning('PIN replace email queue failed: %s', e)
    return booking


def expire_stale_pins(actor=None) -> int:
    """Revoke PINs for stays past checkout that were never checked out."""
    from .models import ShortStayBooking

    today = timezone.localdate()
    qs = ShortStayBooking.objects.filter(
        pin_active=True,
        check_out__lt=today,
    ).exclude(status='cancelled')
    count = 0
    for booking in qs:
        revoke_pin(booking, actor=actor)
        count += 1
    return count


def ensure_cleaning_task(booking, actor=None):
    """Create turnover task + cleaning block after checkout."""
    from .activity import log_activity, notify_user
    from .models import ShortStayBlockedDate, ShortStayCleaningTask
    from .permissions import is_admin_user
    from django.contrib.auth import get_user_model

    task, created = ShortStayCleaningTask.objects.get_or_create(
        booking=booking,
        defaults={
            'property': booking.property,
            'checkout_date': booking.check_out,
            'status': 'pending',
            'checklist': dict(DEFAULT_CLEANING_CHECKLIST),
        },
    )
    # Block checkout day for cleaning turnover (exclusive end = next day)
    clean_end = booking.check_out + timedelta(days=1)
    ShortStayBlockedDate.objects.get_or_create(
        property=booking.property,
        start_date=booking.check_out,
        end_date=clean_end,
        block_type='cleaning',
        defaults={'reason': f'Turnover after {booking.guest_name}'},
    )
    if created:
        log_activity(
            action='short_stay_cleaning_created',
            summary=f'Cleaning task created for {booking.property.name} after checkout',
            actor=actor,
            property_obj=booking.property,
            metadata={'booking_id': booking.id, 'task_id': task.id},
        )
        User = get_user_model()
        for user in User.objects.filter(is_staff=True, is_active=True)[:20]:
            if is_admin_user(user):
                notify_user(
                    user,
                    title='Short-stay cleaning needed',
                    body=f'{booking.property.name} — checkout {booking.check_out}',
                    category='short_stay',
                    link='/portal#short-stays',
                )
    return task


def mark_checked_in(booking, actor=None):
    from .activity import log_activity

    booking.status = 'checked_in'
    booking.checked_in_at = timezone.now()
    if booking.access_pin and not booking.pin_revoked_at:
        booking.pin_active = True
    booking.save(update_fields=['status', 'checked_in_at', 'pin_active', 'updated_at'])
    upsert_guest_from_booking(booking)
    log_activity(
        action='short_stay_checked_in',
        summary=f'{booking.guest_name} checked in at {booking.property.name}',
        actor=actor,
        property_obj=booking.property,
        metadata={'booking_id': booking.id},
    )
    return booking


def mark_checked_out(booking, actor=None):
    from .activity import log_activity

    booking.status = 'checked_out'
    booking.checked_out_at = timezone.now()
    booking.pin_active = False
    booking.save(update_fields=['status', 'checked_out_at', 'pin_active', 'updated_at'])
    task = ensure_cleaning_task(booking, actor=actor)
    log_activity(
        action='short_stay_checked_out',
        summary=f'{booking.guest_name} checked out of {booking.property.name}',
        actor=actor,
        property_obj=booking.property,
        metadata={'booking_id': booking.id, 'cleaning_task_id': task.id},
    )
    return booking


def pricing_recommendation(property_obj, check_in: date, check_out: date, num_guests: int = 1) -> dict:
    """Explainable pricing tip — never auto-applies to confirmed bookings."""
    from .serializers import calculate_short_stay_quote

    nights = max(1, (check_out - check_in).days)
    base = calculate_short_stay_quote(property_obj, nights, num_guests)
    base_nightly = Decimal(str(base['nightly_rate']))

    reasons = []
    uplift = Decimal('0')

    # Weekend nights (Fri/Sat)
    weekend_nights = 0
    d = check_in
    while d < check_out:
        if d.weekday() in (4, 5):
            weekend_nights += 1
        d += timedelta(days=1)
    if weekend_nights:
        weekend_boost = Decimal('0.10') * (Decimal(weekend_nights) / Decimal(nights))
        uplift += weekend_boost
        reasons.append(f'{weekend_nights} weekend night(s): +{int(weekend_boost * 100)}% blended')

    # Peak summer (Jun–Aug) and Dec holidays
    peak_nights = 0
    d = check_in
    while d < check_out:
        if d.month in (6, 7, 8) or (d.month == 12 and d.day >= 20) or (d.month == 1 and d.day <= 2):
            peak_nights += 1
        d += timedelta(days=1)
    if peak_nights:
        peak_boost = Decimal('0.08') * (Decimal(peak_nights) / Decimal(nights))
        uplift += peak_boost
        reasons.append(f'{peak_nights} peak-season night(s): +{int(peak_boost * 100)}% blended')

    # Longer stays: suggest slight discount beyond LOS table already applied
    if nights >= 7:
        reasons.append('7+ night stay already includes length-of-stay discount in base quote')

    # Occupancy pressure from nearby confirmed bookings on same property (next 60 days)
    from .models import ShortStayBooking

    window_end = timezone.localdate() + timedelta(days=60)
    busy = ShortStayBooking.objects.filter(
        property=property_obj,
        status__in=('confirmed', 'checked_in', 'proof_submitted'),
        check_in__lte=window_end,
        check_out__gte=timezone.localdate(),
    ).count()
    if busy >= 4:
        demand_boost = Decimal('0.05')
        uplift += demand_boost
        reasons.append(f'High upcoming occupancy ({busy} active stays): +5%')

    uplift = min(uplift, Decimal('0.25'))
    suggested_nightly = (base_nightly * (Decimal('1') + uplift)).quantize(
        Decimal('0.01'), rounding=ROUND_HALF_UP
    )
    if not reasons:
        reasons.append('No seasonal or demand uplift suggested — base rate looks appropriate')

    return {
        'base_nightly_rate': float(base_nightly),
        'suggested_nightly_rate': float(suggested_nightly),
        'uplift_percent': float((uplift * 100).quantize(Decimal('0.1'))),
        'nights': nights,
        'reasons': reasons,
        'base_total': float(base['total_amount']),
        'suggested_total': float(
            (
                suggested_nightly * nights
                - Decimal(str(base['discount_amount']))
                + Decimal(str(base['cleaning_fee']))
                + Decimal(str(base['extra_guest_fee']))
            ).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
        ),
        'staff_controls_final_price': True,
    }

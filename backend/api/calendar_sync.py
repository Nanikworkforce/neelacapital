"""
Two-way calendar links with Airbnb, Vrbo and similar sites, using their standard .ics addresses.

In:  dates reserved there become blocked dates here.
Out: each property has a private .ics address to paste into Airbnb, so our bookings block it there.
"""
from __future__ import annotations

import ipaddress
import logging
import re
import socket
from datetime import date, datetime, timedelta, timezone as dt_timezone
from urllib.parse import urljoin, urlsplit
from zoneinfo import ZoneInfo

import requests
from django.core.cache import cache
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from django.utils.crypto import constant_time_compare, salted_hmac

logger = logging.getLogger(__name__)

LOCAL_TIME = ZoneInfo('America/Chicago')
MAX_BYTES = 2 * 1024 * 1024
MAX_EVENTS = 2000
STALE_AFTER = timedelta(minutes=20)


class CalendarError(Exception):
    """Message is safe to show to staff."""


# ---------------------------------------------------------------- fetching

def check_address(url: str) -> str:
    """Only secure addresses on the public internet, never anything inside our own network."""
    parts = urlsplit((url or '').strip())
    try:
        port = parts.port
    except ValueError:
        port = -1
    if parts.scheme != 'https' or not parts.hostname or port not in (None, 443) or parts.username:
        raise CalendarError('Use the full calendar address. It starts with https://')
    try:
        found = {info[4][0] for info in socket.getaddrinfo(parts.hostname, 443, type=socket.SOCK_STREAM)}
    except (socket.gaierror, UnicodeError):
        raise CalendarError('That calendar address could not be found.')
    if not all(ipaddress.ip_address(ip.split('%')[0]).is_global for ip in found):
        raise CalendarError('That calendar address is not allowed.')
    return parts.geturl()


def download(url: str, timeout: int = 15) -> str:
    for _ in range(4):
        url = check_address(url)
        try:
            with requests.get(url, timeout=timeout, stream=True, allow_redirects=False,
                              headers={'User-Agent': 'calendar-sync', 'Accept': 'text/calendar'}) as response:
                if response.is_redirect:
                    url = urljoin(url, response.headers.get('Location', ''))
                    continue
                if response.status_code != 200:
                    raise CalendarError(f'The other calendar replied with an error ({response.status_code}).')
                body = b''
                for chunk in response.iter_content(65536):
                    body += chunk
                    if len(body) > MAX_BYTES:
                        raise CalendarError('That calendar is too large.')
                return body.decode('utf-8', errors='replace')
        except requests.RequestException:
            raise CalendarError('The other calendar could not be reached.')
    raise CalendarError('That calendar address redirects too many times.')


# ---------------------------------------------------------------- reading .ics

def _as_date(name: str, value: str) -> date | None:
    match = re.match(r'(\d{8})(?:T(\d{6})(Z?))?', value.strip())
    if not match:
        return None
    try:
        if not match[2]:
            return datetime.strptime(match[1], '%Y%m%d').date()
        moment = datetime.strptime(match[1] + match[2], '%Y%m%d%H%M%S')
    except ValueError:
        return None
    if match[3]:
        return moment.replace(tzinfo=dt_timezone.utc).astimezone(LOCAL_TIME).date()
    return moment.date()


def parse_events(text: str) -> list[dict]:
    """[{uid, start, end, summary}], where end is the checkout day (not itself blocked)."""
    if 'BEGIN:VCALENDAR' not in text or 'END:VCALENDAR' not in text:
        raise CalendarError('That address is not a calendar. Copy the calendar export link and try again.')
    lines = re.sub(r'\r?\n[ \t]', '', text).splitlines()
    events, current = [], None
    for line in lines:
        if line == 'BEGIN:VEVENT':
            current = {}
        elif line == 'END:VEVENT' and current is not None:
            start, end = current.get('start'), current.get('end')
            if start and current.get('status') != 'CANCELLED':
                if not end or end <= start:
                    end = start + timedelta(days=1)
                events.append({
                    'uid': (current.get('uid') or f'{start}/{end}')[:255],
                    'start': start, 'end': end, 'summary': current.get('summary', ''),
                })
            current = None
            if len(events) > MAX_EVENTS:
                raise CalendarError('That calendar has too many entries.')
        elif current is not None and ':' in line:
            name, value = line.split(':', 1)
            key = name.split(';')[0].upper()
            if key == 'DTSTART':
                current['start'] = _as_date(name, value)
            elif key == 'DTEND':
                current['end'] = _as_date(name, value)
            elif key == 'UID':
                current['uid'] = value.strip()
            elif key == 'SUMMARY':
                current['summary'] = value.strip()
            elif key == 'STATUS':
                current['status'] = value.strip().upper()
    return events


# ---------------------------------------------------------------- syncing in

def sync(calendar, timeout: int = 15) -> bool:
    """Bring in one calendar. If it cannot be read, the dates we already have stay blocked."""
    from .models import ExternalCalendar

    try:
        events = parse_events(download(calendar.url, timeout))
    except CalendarError as e:
        ExternalCalendar.objects.filter(pk=calendar.pk).update(last_error=str(e)[:255])
        return False
    for booking, event in _store(calendar.pk, events):
        _warn_double_booking(calendar, booking, event)
    return True


def _store(calendar_id: int, events: list[dict]) -> list:
    from .models import ExternalCalendar, ShortStayBlockedDate, ShortStayBooking
    from .serializers import ACTIVE_SHORT_STAY_STATUSES

    today = timezone.now().astimezone(LOCAL_TIME).date()
    clashes = []
    with transaction.atomic():
        calendar = ExternalCalendar.objects.select_for_update().filter(pk=calendar_id).first()
        if not calendar:
            return []
        ours = list(ShortStayBooking.objects.filter(
            property_id=calendar.property_id, status__in=ACTIVE_SHORT_STAY_STATUSES, check_out__gt=today,
        ))
        existing = {b.external_uid: b for b in calendar.blocks.all()}
        seen = set()
        for event in events:
            if event['end'] <= today:
                continue
            start, end = event['start'], event['end']
            # Our own booking coming back from Airbnb: it shows as "Not available", never "Reserved".
            if 'reserved' not in event['summary'].lower() and any(
                b.check_in == start and b.check_out == end for b in ours
            ):
                continue
            seen.add(event['uid'])
            block = existing.get(event['uid'])
            changed = not block or (block.start_date, block.end_date) != (start, end)
            if not changed:
                continue
            if not block:
                block = ShortStayBlockedDate(
                    property_id=calendar.property_id, external_calendar=calendar, external_uid=event['uid'],
                )
                existing[event['uid']] = block
            block.start_date, block.end_date = start, end
            block.reason = f'Booked on {calendar.name}'
            block.save()
            if 'reserved' in event['summary'].lower():
                clashes += [(b, event) for b in ours if b.check_in < end and b.check_out > start]
        # Gone from the other calendar means cancelled there. Past stays simply drop off, so keep those.
        for uid, block in existing.items():
            if uid not in seen and block.end_date > today:
                block.delete()
        calendar.last_synced_at = timezone.now()
        calendar.last_error = ''
        calendar.save(update_fields=['last_synced_at', 'last_error'])
    return clashes


def _warn_double_booking(calendar, booking, event) -> None:
    from django.contrib.auth import get_user_model

    from .activity import notify_user
    from .permissions import is_admin_user

    for user in get_user_model().objects.filter(is_active=True, is_staff=True)[:20]:
        if is_admin_user(user):
            notify_user(
                user, title='Double booking', category='short_stay',
                body=(
                    f'{calendar.property.name}: {calendar.name} is reserved {event["start"]} to {event["end"]}, '
                    f'which overlaps your booking for {booking.guest_name} ({booking.check_in} to {booking.check_out}).'
                ),
            )


def sync_all(older_than: timedelta | None = None) -> dict:
    from .models import ExternalCalendar

    calendars = ExternalCalendar.objects.select_related('property')
    if older_than:
        calendars = calendars.filter(Q(last_synced_at__isnull=True) | Q(last_synced_at__lt=timezone.now() - older_than))
    results = [sync(c) for c in calendars]
    return {'synced': sum(results), 'failed': len(results) - sum(results)}


def sync_in_background() -> None:
    """Called by the regular "are you up?" visits, so calendars stay fresh through the day."""
    from .email_service import run_async
    from .models import ExternalCalendar

    if not cache.add('calendar-sync-turn', 1, 600):
        return
    if ExternalCalendar.objects.exists():
        run_async(sync_all, STALE_AFTER)


def refresh_before_booking(property_id) -> None:
    """Last check just before accepting a booking. A slow or broken calendar does not stop it."""
    from .models import ExternalCalendar

    fresh = timezone.now() - timedelta(minutes=2)
    for calendar in ExternalCalendar.objects.filter(property_id=property_id).select_related('property')[:4]:
        if not calendar.last_synced_at or calendar.last_synced_at < fresh:
            try:
                sync(calendar, timeout=5)
            except Exception:
                logger.exception('Calendar %s could not be refreshed before a booking', calendar.id)


# ---------------------------------------------------------------- our calendar, for others

def feed_token(property_id) -> str:
    return salted_hmac('neela.short-stay-calendar', str(property_id), algorithm='sha256').hexdigest()[:40]


def token_matches(property_id, token: str) -> bool:
    return constant_time_compare(feed_token(property_id), token)


def build_feed(property_id) -> str:
    """Dates only: never guest names. Dates copied from other calendars are left out, or they would loop."""
    from .models import ShortStayBlockedDate, ShortStayBooking
    from .serializers import ACTIVE_SHORT_STAY_STATUSES

    since = timezone.now().date() - timedelta(days=1)
    rows = [
        (f'booking-{b.id}', b.check_in, b.check_out)
        for b in ShortStayBooking.objects.filter(
            property_id=property_id, status__in=ACTIVE_SHORT_STAY_STATUSES, check_out__gte=since,
        )
    ] + [
        (f'block-{b.id}', b.start_date, b.end_date)
        for b in ShortStayBlockedDate.objects.filter(
            property_id=property_id, external_calendar__isnull=True, end_date__gte=since,
        )
    ]
    stamp = timezone.now().strftime('%Y%m%dT%H%M%SZ')
    lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Neela Capital//Short stays//EN', 'CALSCALE:GREGORIAN']
    for uid, start, end in rows:
        lines += [
            'BEGIN:VEVENT', f'UID:{uid}@neelacapital.com', f'DTSTAMP:{stamp}',
            f'DTSTART;VALUE=DATE:{start:%Y%m%d}', f'DTEND;VALUE=DATE:{end:%Y%m%d}',
            'SUMMARY:Not available', 'END:VEVENT',
        ]
    return '\r\n'.join(lines + ['END:VCALENDAR', ''])

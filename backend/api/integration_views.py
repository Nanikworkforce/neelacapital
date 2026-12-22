"""Endpoints for online payments, texts, outside calendars and tenant screening."""
import logging

import requests
from django.conf import settings
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from . import calendar_sync, online_payments
from .activity import log_activity
from .models import ExternalCalendar, Property, ScreeningRequest, Tenant
from .permissions import (
    filter_properties_for_user,
    filter_tenants_for_user,
    get_user_tenant,
    is_staff_portal_user,
)

logger = logging.getLogger(__name__)

PAYMENTS_UNREACHABLE = 'Online payments are not available right now. Nothing was charged. Please try again shortly.'


def _resident(request):
    tenant = get_user_tenant(request.user)
    if not tenant:
        raise PermissionDenied('Only residents can use online payments.')
    return tenant


def _payment_action(action):
    """Run a Stripe call and turn any problem into a plain message."""
    if not online_payments.is_enabled():
        return Response({'error': 'Online payments are not switched on.'}, status=status.HTTP_404_NOT_FOUND)
    try:
        return Response(action())
    except online_payments.OnlinePaymentError as e:
        return Response({'error': str(e)}, status=status.HTTP_409_CONFLICT)
    except (online_payments.StripeError, requests.RequestException) as e:
        logger.error('Stripe call failed: %s', e)
        return Response({'error': PAYMENTS_UNREACHABLE}, status=status.HTTP_502_BAD_GATEWAY)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def online_payment_summary(request):
    return Response(online_payments.summary(_resident(request)))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def online_payment_checkout(request):
    tenant = _resident(request)
    charge_ids = request.data.get('charge_ids') or []
    if not isinstance(charge_ids, list) or not all(str(i).isdigit() for i in charge_ids):
        return Response({'error': 'Choose what you would like to pay.'}, status=status.HTTP_400_BAD_REQUEST)
    return _payment_action(lambda: {'url': online_payments.start_checkout(
        tenant, charge_ids,
        include_move_in=request.data.get('include_move_in') is True,
        use_for_autopay=request.data.get('use_for_autopay') is True,
    )})


@api_view(['POST', 'DELETE'])
@permission_classes([IsAuthenticated])
def online_payment_autopay(request):
    tenant = _resident(request)
    if request.method == 'DELETE':
        # Turning autopay off must work even if Stripe is down or has been switched off.
        online_payments.stop_autopay(tenant)
        return Response({'enabled': False})
    return _payment_action(lambda: {'url': online_payments.start_autopay(tenant)})


@api_view(['POST'])
@authentication_classes([])
@permission_classes([AllowAny])
def stripe_webhook(request):
    payload = request.body
    if not online_payments.verify_signature(payload, request.headers.get('Stripe-Signature', '')):
        return Response({'error': 'Bad signature'}, status=status.HTTP_400_BAD_REQUEST)
    try:
        online_payments.handle_event(payload)
    except Exception:
        logger.exception('Stripe message could not be processed; Stripe will send it again')
        return Response({'error': 'Try again'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    return Response({'ok': True})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def integrations(request):
    """Staff: which optional services are switched on. Never returns the keys themselves."""
    from . import screening, sms

    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Staff access required.')
    return Response({
        'online_payments': online_payments.is_enabled(),
        'texts': sms.is_enabled(),
        'screening': screening.is_enabled(),
    })


# ---------------------------------------------------------------- texts

@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def text_reminders(request):
    """The resident's own choice. Staff cannot agree to texts on someone's behalf."""
    from . import sms

    tenant = get_user_tenant(request.user)
    if not tenant:
        raise PermissionDenied('Only residents can choose their own text reminders.')
    if request.method == 'POST':
        wanted = request.data.get('opted_in') is True
        if wanted and not sms.normalize_phone(tenant.phone):
            return Response(
                {'error': 'We need a US mobile number on file first. Please contact the office to add it.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        tenant.sms_opt_in = wanted
        if wanted:
            tenant.sms_opt_in_at = timezone.now()
        tenant.save(update_fields=['sms_opt_in', 'sms_opt_in_at'])
    return Response({'enabled': sms.is_enabled(), 'opted_in': tenant.sms_opt_in, 'phone': tenant.phone or ''})


# ---------------------------------------------------------------- outside calendars

def _short_stay_property(request, property_id):
    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Staff access required.')
    return get_object_or_404(filter_properties_for_user(Property.objects.all(), request.user), pk=property_id)


def _calendar_state(request, prop):
    path = reverse('calendar-feed', args=[prop.id, calendar_sync.feed_token(prop.id)])
    return {
        'export_url': request.build_absolute_uri(path),
        'calendars': [
            {
                'id': c.id, 'name': c.name, 'error': c.last_error,
                'last_synced_at': c.last_synced_at.isoformat() if c.last_synced_at else None,
            }
            for c in prop.external_calendars.all()
        ],
    }


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def property_calendars(request, property_id):
    """List the linked calendars, or link one more."""
    prop = _short_stay_property(request, property_id)
    if request.method == 'POST':
        name = (str(request.data.get('name') or '').strip() or 'Airbnb')[:60]
        url = str(request.data.get('url') or '').strip()
        if len(url) > 1000:
            return Response({'error': 'That address is too long.'}, status=status.HTTP_400_BAD_REQUEST)
        if url == _calendar_state(request, prop)['export_url']:
            return Response(
                {'error': "That is this property's own address. Paste the one from Airbnb here."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if prop.external_calendars.filter(url=url).exists():
            return Response({'error': 'That calendar is already linked.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            # Read it before saving, so a wrong address is caught now and not after a double booking.
            calendar_sync.parse_events(calendar_sync.download(url))
        except calendar_sync.CalendarError as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        calendar_sync.sync(ExternalCalendar.objects.create(property=prop, name=name, url=url))
    return Response(_calendar_state(request, prop))


@api_view(['POST', 'DELETE'])
@permission_classes([IsAuthenticated])
def property_calendar(request, property_id, calendar_id):
    """POST: sync now. DELETE: unlink, which also frees the dates it was blocking."""
    prop = _short_stay_property(request, property_id)
    calendar = get_object_or_404(ExternalCalendar, pk=calendar_id, property=prop)
    if request.method == 'DELETE':
        calendar.delete()
    else:
        calendar_sync.sync(calendar)
    return Response(_calendar_state(request, prop))


@api_view(['GET'])
@authentication_classes([])
@permission_classes([AllowAny])
def calendar_feed(request, property_id, token):
    """Our booked dates, for Airbnb to read. The long token in the address is the password."""
    if not calendar_sync.token_matches(property_id, token):
        return HttpResponse(status=404)
    response = HttpResponse(calendar_sync.build_feed(property_id), content_type='text/calendar; charset=utf-8')
    response['Cache-Control'] = 'no-store'
    return response


# ---------------------------------------------------------------- tenant screening

@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def tenant_screening(request, tenant_id):
    """GET: past checks. POST: email the applicant the screening company's link."""
    from . import screening

    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Staff access required.')
    tenant = get_object_or_404(filter_tenants_for_user(Tenant.objects.all(), request.user), pk=tenant_id)
    if request.method == 'POST':
        if not screening.is_enabled():
            return Response({'error': 'Tenant screening is not set up yet.'}, status=status.HTTP_404_NOT_FOUND)
        if tenant.screening_requests.filter(status='sent', email_sent=True).exists():
            return Response({'error': 'A check is already waiting for this person.'}, status=status.HTTP_409_CONFLICT)
        row = ScreeningRequest.objects.create(
            tenant=tenant, provider=settings.SCREENING_PROVIDER_NAME[:80], requested_by=request.user,
        )
        if not screening.email_applicant(row):
            row.delete()
            return Response(
                {'error': 'The email could not be sent. Please try again.'}, status=status.HTTP_502_BAD_GATEWAY,
            )
        row.email_sent = True
        row.save(update_fields=['email_sent'])
        log_activity(
            action='screening_requested', summary=f'Screening requested for {tenant.name}',
            actor=request.user, tenant=tenant,
        )
    return Response({
        'enabled': screening.is_enabled(),
        'provider': settings.SCREENING_PROVIDER_NAME,
        'requests': [screening.as_dict(r) for r in tenant.screening_requests.all()],
    })


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def screening_result(request, screening_id):
    """Staff type in what the screening company reported, or cancel the request."""
    from . import screening

    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Staff access required.')
    row = get_object_or_404(
        ScreeningRequest,
        pk=screening_id, tenant__in=filter_tenants_for_user(Tenant.objects.all(), request.user),
    )
    if row.status != 'sent':
        return Response({'error': 'This check is already closed.'}, status=status.HTTP_409_CONFLICT)
    if request.data.get('cancel') is True:
        row.status = 'cancelled'
        row.save(update_fields=['status'])
        return Response(screening.as_dict(row))

    raw_score, result = request.data.get('credit_score'), request.data.get('background_result')
    score = None
    if raw_score not in (None, ''):
        score = int(raw_score) if str(raw_score).isdigit() else 0
        if not 300 <= score <= 850:
            return Response({'error': 'A credit score is between 300 and 850.'}, status=status.HTTP_400_BAD_REQUEST)
    if result not in ('Clear', 'Flagged'):
        return Response({'error': 'Choose the background check result.'}, status=status.HTTP_400_BAD_REQUEST)
    row.credit_score = score
    row.background_result = result
    row.notes = str(request.data.get('notes') or '')[:2000]
    row.status = 'completed'
    row.completed_at = timezone.now()
    row.save()
    tenant = row.tenant
    if score is not None:
        tenant.credit_score = score
    tenant.background_check_status = result
    tenant.save(update_fields=['credit_score', 'background_check_status'])
    log_activity(
        action='screening_completed', summary=f'Screening result recorded for {tenant.name}',
        actor=request.user, tenant=tenant,
    )
    return Response(screening.as_dict(row))

from rest_framework import viewsets, parsers, status
from rest_framework.decorators import action, api_view, permission_classes, parser_classes
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from .models import *
from .serializers import *
from .lease_service import generate_lease_pdf, save_lease_document, stamp_signed_pdf
from .email_service import *
from accounts.user_service import *
from accounts import guess_limit
from django.utils import timezone
from datetime import timedelta
import threading
import time
from django.conf import settings
import logging
from io import BytesIO
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
from reportlab.lib import colors
from django.core.files.base import ContentFile
from django.http import HttpResponse
from django.http import FileResponse
from django.core.files.storage import default_storage
from django.db.models import Sum, Q, Case, When, IntegerField
from django.db.models.functions import ExtractMonth
from django.contrib.auth import get_user_model
import re
import cloudinary
import mimetypes
from decimal import Decimal
from collections import defaultdict

from api.management.commands.import_properties import (
    extract_unit_from_address,
    strip_city_state_from_address,
)
import cloudinary.api
import requests
from .pnl_service import compute_property_pnl, excel_portfolio_property_ids, portfolio_parent_property_ids
from .lease_signing import STATUS_VOIDED, VOIDED_LEASE_MESSAGE
from .permissions import (
    is_admin_user,
    is_property_manager,
    is_staff_portal_user,
    get_user_tenant,
    filter_properties_for_user,
    get_manager_property_ids,
    filter_tenants_for_user,
    get_tenant_queryset_for_user,
    filter_payments_for_user,
    filter_maintenance_for_user,
    filter_legal_documents_for_user,
    user_can_access_legal_document,
    user_can_manage_tenant_lease,
    get_valid_signing_token,
    MANAGER_EXPENSE_CATEGORIES,
    ADMIN_ONLY_EXPENSE_CATEGORIES,
    MANAGER_NOTICE_TYPES,
    MANAGER_TENANT_STATUS_TRANSITIONS,
    MANAGER_EDITABLE_TENANT_FIELDS,
    MANAGER_PAYMENT_METHODS,
    MANAGER_EDITABLE_PAYMENT_FIELDS,
)
from rest_framework.exceptions import PermissionDenied, ValidationError
from django.db import IntegrityError

# Cloudinary / FileField reads live in pdf_storage (short timeouts + storage-first).
from .pdf_storage import (  # noqa: E402
    download_cloudinary_file,
    pdf_cache_invalidate_prefix,
    read_filefield_bytes,
    read_legal_document_pdf_bytes,
)

# ==================== Contact Manager (Email-only) ====================

@api_view(['POST'])
@permission_classes([AllowAny])
def contact_manager(request):
    """
    Portal contact form:
    - Saves an Inquiry record for the admin dashboard
    - Also emails the landlord/manager inbox
    """
    message = (request.data.get('message') or '').strip()
    tenant_id = request.data.get('tenant_id')
    sender_name = (request.data.get('sender_name') or '').strip() or None
    sender_email = (request.data.get('sender_email') or '').strip() or None

    if not message:
        return Response({'error': 'message is required'}, status=status.HTTP_400_BAD_REQUEST)

    first_name = ''
    last_name = ''
    if sender_name:
        parts = sender_name.split(None, 1)
        first_name = parts[0]
        last_name = parts[1] if len(parts) > 1 else ''

    try:
        Inquiry.objects.create(
            first_name=first_name,
            last_name=last_name,
            email=sender_email or 'unknown@neelacapital.com',
            message=message,
            source='portal',
            status='new',
        )
    except Exception as e:
        logger.error(f"Failed to save portal inquiry: {e}", exc_info=True)
        return Response({'error': 'Failed to save inquiry'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    try:
        send_contact_message_to_manager(
            tenant_id=tenant_id,
            sender_name=sender_name,
            sender_email=sender_email,
            message=message,
        )
    except Exception as e:
        logger.warning(f"Inquiry saved but email failed: {e}", exc_info=True)

    return Response({'status': 'sent'}, status=status.HTTP_200_OK)


class InquiryViewSet(viewsets.ModelViewSet):
    """Main-site + portal contact inquiries for the admin dashboard."""

    queryset = Inquiry.objects.all()
    serializer_class = InquirySerializer

    def get_permissions(self):
        if self.action == 'create':
            return [AllowAny()]
        return [IsAuthenticated()]

    def get_queryset(self):
        # Website/portal/Zillow leads are for office staff, not tenants.
        if not is_staff_portal_user(self.request.user):
            return Inquiry.objects.none()
        if self.action == 'list':
            from .zillow_inquiries import sync_zillow_inquiries_throttled
            sync_zillow_inquiries_throttled()
        qs = Inquiry.objects.select_related(
            'property', 'assigned_to', 'calendar_event',
        ).all().order_by('-created_at')
        status_filter = self.request.query_params.get('status')
        if status_filter:
            qs = qs.filter(status=status_filter)
        source_filter = self.request.query_params.get('source')
        if source_filter:
            qs = qs.filter(source=source_filter)
        return qs

    def perform_update(self, serializer):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only staff can update inquiries.')
        serializer.save()

    def perform_destroy(self, instance):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only staff can delete inquiries.')
        instance.delete()

    @action(detail=False, methods=['get'], url_path='unread-count')
    def unread_count(self, request):
        """Lightweight badge count: inquiries still marked new."""
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Staff only.')
        count = Inquiry.objects.filter(status='new').count()
        return Response({'count': count, 'status': 'new'})

    @action(detail=False, methods=['post'], url_path='mark-all-read')
    def mark_all_read(self, request):
        """Clear the sidebar badge by marking every new inquiry as read."""
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Staff only.')
        updated = Inquiry.objects.filter(status='new').update(status='read')
        return Response({'updated': updated, 'count': 0})

    def create(self, request, *args, **kwargs):
        from django.utils.dateparse import parse_datetime
        from .email_service import (
            send_contact_message_to_manager,
            send_tour_request_ack_to_visitor,
            send_tour_request_notify_staff,
        )

        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
        first_name = (data.get('first_name') or data.get('firstName') or '').strip()
        last_name = (data.get('last_name') or data.get('lastName') or '').strip()
        email = (data.get('email') or '').strip()
        message = (data.get('message') or '').strip()
        phone = (data.get('phone') or '').strip()
        source = (data.get('source') or 'website').strip() or 'website'
        property_address = (data.get('property_address') or data.get('propertyAddress') or '').strip()
        lead_category_raw = (data.get('lead_category') or data.get('leadCategory') or '').strip()
        next_action = (data.get('next_action') or data.get('nextAction') or '').strip()
        tour_type = (data.get('tour_type') or data.get('tourType') or '').strip()
        preferred_times = data.get('preferred_times') or data.get('preferredTimes') or []
        if isinstance(preferred_times, str):
            preferred_times = [preferred_times] if preferred_times.strip() else []
        if not isinstance(preferred_times, list):
            preferred_times = []
        preferred_times = [str(p).strip() for p in preferred_times if str(p).strip()][:3]

        if not email:
            return Response({'error': 'email is required'}, status=status.HTTP_400_BAD_REQUEST)

        # Public create only allows the tour category; everything else stays rental.
        is_tour = lead_category_raw == 'tour'
        if is_tour:
            lead_category = 'tour'
            if not next_action:
                next_action = 'Confirm tour time'
            if tour_type not in ('in_person', 'virtual'):
                tour_type = 'in_person'
            if not preferred_times:
                return Response({'error': 'preferred_times is required'}, status=status.HTTP_400_BAD_REQUEST)
            if not message:
                message = (
                    f"Tour request ({'Virtual' if tour_type == 'virtual' else 'In-person'})\n"
                    f"Preferred times:\n" + '\n'.join(f'{i+1}. {p}' for i, p in enumerate(preferred_times))
                )
        else:
            lead_category = 'rental'
            tour_type = ''
            if not message:
                return Response({'error': 'message is required'}, status=status.HTTP_400_BAD_REQUEST)

        follow_up_at = None
        raw_follow = data.get('follow_up_at') or data.get('followUpAt')
        if raw_follow:
            parsed = parse_datetime(str(raw_follow).replace('Z', '+00:00'))
            if parsed is not None:
                if timezone.is_naive(parsed):
                    parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
                follow_up_at = parsed

        prop = None
        raw_prop = data.get('property') or data.get('property_id') or data.get('propertyId')
        if raw_prop not in (None, ''):
            try:
                prop = Property.objects.filter(id=int(raw_prop)).first()
            except (TypeError, ValueError):
                prop = None
        if prop and not property_address:
            property_address = ', '.join(
                b for b in [prop.name or '', prop.address or '', prop.city or ''] if b
            )

        inquiry = Inquiry.objects.create(
            first_name=first_name,
            last_name=last_name,
            email=email,
            phone=phone,
            message=message,
            property_address=property_address[:255],
            property=prop,
            source=source if source in ('website', 'portal') else 'website',
            status='new',
            stage='new',
            lead_category=lead_category,
            next_action=next_action[:500],
            follow_up_at=follow_up_at,
            tour_type=tour_type if is_tour else '',
            tour_status='new' if is_tour else '',
            preferred_times=preferred_times if is_tour else [],
            sms_opt_in=is_tour and bool(phone) and (data.get('sms_opt_in') is True),
        )
        if is_tour:
            inquiry.append_tour_history('requested', 'Tour request submitted by visitor')
            inquiry.save(update_fields=['tour_history'])

        if is_tour:
            try:
                send_tour_request_notify_staff(inquiry.id)
            except Exception as e:
                logger.warning(f'Tour staff notify failed: {e}', exc_info=True)
            try:
                send_tour_request_ack_to_visitor(inquiry.id)
            except Exception as e:
                logger.warning(f'Tour visitor ack failed: {e}', exc_info=True)
        else:
            try:
                send_contact_message_to_manager(
                    tenant_id=None,
                    sender_name=f'{first_name} {last_name}'.strip() or None,
                    sender_email=email,
                    message=message,
                )
            except Exception as e:
                logger.warning(f"Inquiry saved but email failed: {e}", exc_info=True)

        serializer = self.get_serializer(inquiry)
        return Response(serializer.data, status=status.HTTP_201_CREATED)

    def _parse_tour_datetime(self, raw):
        from django.utils.dateparse import parse_datetime
        if not raw:
            return None
        parsed = parse_datetime(str(raw).replace('Z', '+00:00'))
        if parsed is None:
            return None
        if timezone.is_naive(parsed):
            parsed = timezone.make_aware(parsed, timezone.get_current_timezone())
        return parsed

    def _require_tour_inquiry(self, inquiry):
        if inquiry.lead_category != 'tour':
            raise PermissionDenied('Not a tour request.')
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only staff can manage tours.')

    def _assignee_conflict(self, assignee_id, starts_at, ends_at, exclude_event_id=None):
        from datetime import timedelta
        if not assignee_id or not starts_at:
            return None
        end = ends_at or (starts_at + timedelta(hours=1))
        qs = CalendarEvent.objects.filter(assignee_id=assignee_id, event_type='showing')
        if exclude_event_id:
            qs = qs.exclude(id=exclude_event_id)
        for ev in qs:
            ev_end = ev.ends_at or (ev.starts_at + timedelta(hours=1))
            if ev.starts_at < end and ev_end > starts_at:
                return ev
        return None

    @action(detail=True, methods=['post'], url_path='confirm-tour')
    def confirm_tour(self, request, pk=None):
        from .email_service import send_tour_status_email_to_staff, send_tour_status_email_to_visitor

        inquiry = self.get_object()
        self._require_tour_inquiry(inquiry)
        starts_at = self._parse_tour_datetime(request.data.get('starts_at') or request.data.get('startsAt'))
        ends_at = self._parse_tour_datetime(request.data.get('ends_at') or request.data.get('endsAt'))
        if not starts_at:
            return Response({'error': 'starts_at is required'}, status=status.HTTP_400_BAD_REQUEST)
        if not ends_at:
            from datetime import timedelta
            ends_at = starts_at + timedelta(hours=1)

        tour_type = (request.data.get('tour_type') or request.data.get('tourType') or inquiry.tour_type or 'in_person').strip()
        if tour_type not in ('in_person', 'virtual'):
            tour_type = 'in_person'
        notes = (request.data.get('notes') or request.data.get('internal_notes') or '').strip()
        assignee_id = request.data.get('assigned_to') or request.data.get('assignedTo') or request.data.get('assignee')
        if assignee_id in ('', None):
            assignee_id = inquiry.assigned_to_id
        else:
            try:
                assignee_id = int(assignee_id)
            except (TypeError, ValueError):
                assignee_id = None

        conflict = self._assignee_conflict(assignee_id, starts_at, ends_at, inquiry.calendar_event_id)
        if conflict and not str(request.data.get('force') or '').lower() in ('1', 'true', 'yes'):
            return Response(
                {
                    'error': 'Property manager already has a showing in this window.',
                    'conflict_event_id': conflict.id,
                    'conflict_title': conflict.title,
                    'conflict_starts_at': conflict.starts_at,
                },
                status=status.HTTP_409_CONFLICT,
            )

        actor = getattr(request.user, 'email', '') or ''
        address = inquiry.property_address or (inquiry.property.name if inquiry.property_id else 'Property')
        visitor = f'{inquiry.first_name} {inquiry.last_name}'.strip() or inquiry.email
        event_notes = notes or '\n'.join(filter(None, [
            f'Visitor: {visitor}',
            f'Email: {inquiry.email}',
            f'Phone: {inquiry.phone}' if inquiry.phone else '',
            f'Tour type: {"Virtual" if tour_type == "virtual" else "In-person"}',
        ]))
        title = f'Tour — {address} ({visitor})'

        if inquiry.calendar_event_id:
            ev = inquiry.calendar_event
            ev.title = title
            ev.event_type = 'showing'
            ev.starts_at = starts_at
            ev.ends_at = ends_at
            ev.all_day = False
            ev.property_id = inquiry.property_id
            ev.assignee_id = assignee_id
            ev.notes = event_notes
            ev.save()
        else:
            ev = CalendarEvent.objects.create(
                title=title,
                event_type='showing',
                starts_at=starts_at,
                ends_at=ends_at,
                all_day=False,
                property_id=inquiry.property_id,
                assignee_id=assignee_id,
                notes=event_notes,
                created_by=request.user,
            )
            inquiry.calendar_event = ev

        was_confirmed = inquiry.tour_status in ('confirmed', 'rescheduled')
        inquiry.tour_type = tour_type
        inquiry.tour_status = 'rescheduled' if was_confirmed else 'confirmed'
        inquiry.confirmed_starts_at = starts_at
        inquiry.confirmed_ends_at = ends_at
        inquiry.follow_up_at = starts_at
        inquiry.assigned_to_id = assignee_id
        inquiry.stage = 'contacted'
        inquiry.next_action = 'Tour confirmed' if not was_confirmed else 'Tour rescheduled'
        if notes:
            inquiry.tour_internal_notes = notes
        inquiry.append_tour_history(
            'rescheduled' if was_confirmed else 'confirmed',
            f'{starts_at.isoformat()} ({tour_type})',
            actor=actor,
        )
        inquiry.save()

        kind = 'rescheduled' if was_confirmed else 'confirmed'
        try:
            send_tour_status_email_to_visitor(inquiry.id, kind=kind)
        except Exception as e:
            logger.warning('Tour visitor email failed: %s', e, exc_info=True)
        try:
            send_tour_status_email_to_staff(inquiry.id, kind=kind)
        except Exception as e:
            logger.warning('Tour staff email failed: %s', e, exc_info=True)
        # Tours further out are texted by the daily job the day before.
        from . import sms
        run_async(sms.tour_reminder, inquiry)

        return Response(self.get_serializer(inquiry).data)

    @action(detail=True, methods=['post'], url_path='cancel-tour')
    def cancel_tour(self, request, pk=None):
        from .email_service import send_tour_status_email_to_staff, send_tour_status_email_to_visitor

        inquiry = self.get_object()
        self._require_tour_inquiry(inquiry)
        reason = (request.data.get('reason') or request.data.get('cancel_reason') or '').strip()
        actor = getattr(request.user, 'email', '') or ''

        if inquiry.calendar_event_id:
            try:
                inquiry.calendar_event.delete()
            except Exception:
                pass
            inquiry.calendar_event = None

        inquiry.tour_status = 'cancelled'
        inquiry.cancel_reason = reason
        inquiry.next_action = 'Tour cancelled'
        inquiry.stage = 'lost'
        inquiry.append_tour_history('cancelled', reason or 'Cancelled', actor=actor)
        inquiry.save()

        try:
            send_tour_status_email_to_visitor(inquiry.id, kind='cancelled')
        except Exception as e:
            logger.warning('Tour cancel visitor email failed: %s', e, exc_info=True)
        try:
            send_tour_status_email_to_staff(inquiry.id, kind='cancelled')
        except Exception as e:
            logger.warning('Tour cancel staff email failed: %s', e, exc_info=True)

        return Response(self.get_serializer(inquiry).data)

    @action(detail=True, methods=['post'], url_path='update-tour-status')
    def update_tour_status(self, request, pk=None):
        inquiry = self.get_object()
        self._require_tour_inquiry(inquiry)
        new_status = (request.data.get('tour_status') or request.data.get('tourStatus') or '').strip()
        allowed = {c[0] for c in Inquiry.TOUR_STATUS_CHOICES}
        if new_status not in allowed:
            return Response({'error': 'Invalid tour_status'}, status=status.HTTP_400_BAD_REQUEST)
        notes = (request.data.get('notes') or '').strip()
        actor = getattr(request.user, 'email', '') or ''
        inquiry.tour_status = new_status
        if notes:
            inquiry.tour_internal_notes = notes
        if new_status == 'awaiting_response':
            inquiry.next_action = 'Waiting on visitor'
            inquiry.stage = 'follow_up'
        elif new_status == 'reviewing':
            inquiry.next_action = 'Checking availability'
            inquiry.stage = 'assigned'
        elif new_status == 'completed':
            inquiry.next_action = 'Tour completed'
            inquiry.stage = 'converted'
        inquiry.append_tour_history('status', new_status + (f' — {notes}' if notes else ''), actor=actor)
        inquiry.save()
        return Response(self.get_serializer(inquiry).data)


# Note: OAuth callback and token refresh functions removed - using JWT authentication instead
def _mark_tenant_property_occupied(tenant):
    """After Finalize Move-In, flag the applied-for property/unit Occupied."""
    app = tenant.application_data or {}
    prop = getattr(tenant, 'property', None)
    unit = getattr(tenant, 'unit', None)
    prop_id = app.get('propertyId')
    unit_id = app.get('unitId') or app.get('propertyUnitId')
    if prop is None and prop_id:
        prop = Property.objects.filter(pk=prop_id).first()
    if unit is None and unit_id:
        unit = PropertyUnit.objects.filter(pk=unit_id).first()
        if unit and prop is None:
            prop = unit.property
    if prop is None:
        wanted = (app.get('propertyAddress') or '').strip().lower()
        if wanted:
            candidates = [
                p for p in Property.objects.all()
                if f"{p.address}, {p.city}, {p.state}".strip().lower() == wanted
            ]
            unit_label = (tenant.property_unit or '').lower()
            named = [p for p in candidates if (p.name or '').strip().lower() in unit_label]
            if len(named) == 1:
                prop = named[0]
            elif len(candidates) == 1:
                prop = candidates[0]
    if prop is None:
        # Fall back to the unit label, e.g. "6707 Sherman St — Unit 3":
        # same street number + street name, and the property name is the unit.
        def _street_key(addr):
            m = re.match(r'\s*(\d+)\s+([a-z]+)', (addr or '').lower())
            return f"{m.group(1)} {m.group(2)}" if m else ''

        label = tenant.property_unit or ''
        addr_part, _, unit_part = label.partition('—')
        if not unit_part:
            addr_part, unit_part = app.get('propertyAddress') or '', label
        key = _street_key(addr_part) or _street_key(app.get('propertyAddress'))
        unit_l = unit_part.strip().lower()
        if key and unit_l:
            named = [
                p for p in Property.objects.all()
                if _street_key(p.address) == key
                and ((p.name or '').strip().lower() == unit_l
                     or (p.name or '').strip().lower().startswith(unit_l + ' '))
            ]
            if len(named) == 1:
                prop = named[0]
    if prop is None and unit is None:
        logger.info('Finalize move-in: no property match for tenant %s', tenant.id)
        return

    updates = []
    if prop and getattr(tenant, 'property_id', None) != prop.id:
        tenant.property = prop
        updates.append('property')
    if unit and getattr(tenant, 'unit_id', None) != unit.id:
        tenant.unit = unit
        updates.append('unit')
    if updates:
        tenant.save(update_fields=updates)

    if unit and unit.status != 'occupied':
        unit.status = 'occupied'
        unit.save(update_fields=['status'])
        logger.info('Unit %s marked occupied after move-in of tenant %s', unit.id, tenant.id)

    if prop and prop.status != 'occupied':
        prop.status = 'occupied'
        prop.save(update_fields=['status'])
        logger.info('Property %s marked occupied after move-in of tenant %s', prop.id, tenant.id)


def _mark_tenant_property_vacant(tenant):
    """On move-out completion, vacate linked unit and free the property when no other active tenants."""
    unit = getattr(tenant, 'unit', None)
    prop = getattr(tenant, 'property', None) or (unit.property if unit else None)
    if unit and unit.status != 'vacant':
        unit.status = 'vacant'
        unit.save(update_fields=['status'])
    if prop:
        still_active = Tenant.objects.filter(
            property=prop, status='Active', archived_at__isnull=True
        ).exclude(pk=tenant.pk).exists()
        if not still_active and prop.property_units.filter(status='occupied').exists() is False:
            if prop.status != 'vacant':
                prop.status = 'vacant'
                prop.save(update_fields=['status'])
        elif not still_active and not prop.property_units.exists():
            if prop.status != 'vacant':
                prop.status = 'vacant'
                prop.save(update_fields=['status'])


class TenantViewSet(viewsets.ModelViewSet):
    queryset = Tenant.objects.all()
    serializer_class = TenantSerializer
    permission_classes = [IsAuthenticated]
    parser_classes = [parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser]

    def get_permissions(self):
        # Public apply + status check only; everything else requires login.
        if self.action in ('create', 'check_status', 'resubmit'):
            return [AllowAny()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = Tenant.objects.all().select_related('property', 'unit').order_by('-id')
        qs = get_tenant_queryset_for_user(qs, self.request.user)
        # Archived tenants stay out of lists unless asked for; a single record can still be opened.
        if self.action in ('list', 'export_tenants'):
            wants_archived = str(self.request.query_params.get('archived', '')).lower() in ('1', 'true')
            qs = qs.filter(archived_at__isnull=not wants_archived)
        try:
            limit = int(self.request.query_params.get('limit', 0))
            offset = int(self.request.query_params.get('offset', 0))
            if limit > 0:
                qs = qs[offset:offset + limit]
        except (ValueError, TypeError):
            pass
        return qs

    def get_serializer_class(self):
        if self.action == 'list':
            return TenantListSerializer
        return TenantSerializer

    def perform_destroy(self, instance):
        """Archive instead of deleting: payments, leases and requests are kept."""
        from .activity import log_activity

        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can archive tenants.')
        if instance.archived_at:
            return
        instance.archived_at = timezone.now()
        instance.save(update_fields=['archived_at'])
        profile = getattr(instance, 'payment_profile', None)
        if profile and profile.autopay_enabled:
            profile.autopay_enabled = False
            profile.save(update_fields=['autopay_enabled', 'updated_at'])
        log_activity(
            action='tenant_archived',
            summary=f'{instance.name} archived',
            actor=self.request.user,
            tenant=instance,
        )

    @action(detail=True, methods=['post'], url_path='restore')
    def restore(self, request, pk=None):
        """Bring an archived tenant back with everything they had."""
        from .activity import log_activity

        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can restore tenants.')
        tenant = self.get_object()
        if tenant.archived_at:
            clash = Tenant.objects.filter(
                email__iexact=tenant.email, archived_at__isnull=True,
                status__in=['Active', 'Moving Out', 'Eviction Pending'],
            ).exists()
            if clash and tenant.status in ('Active', 'Moving Out', 'Eviction Pending'):
                raise ValidationError({'detail': 'Another current tenant already uses this email address.'})
            tenant.archived_at = None
            tenant.save(update_fields=['archived_at'])
            log_activity(
                action='tenant_restored', summary=f'{tenant.name} restored',
                actor=request.user, tenant=tenant,
            )
        return Response(TenantSerializer(tenant, context={'request': request}).data)

    def perform_create(self, serializer):
        email = (serializer.validated_data.get('email') or '').strip()
        if email and Tenant.objects.filter(
            email__iexact=email, status__in=['Active', 'Moving Out', 'Eviction Pending'],
            archived_at__isnull=True,
        ).exists():
            raise ValidationError({
                'email': ['This email already belongs to an active tenant. Please use a different email or contact the office.'],
            })
        tenant = serializer.save()
        # Persist a clear label (e.g. "6707 Sherman St — Unit 1") before emails fire
        try:
            from .property_units_service import normalize_tenant_property_unit
            updates = []
            if normalize_tenant_property_unit(tenant):
                updates.append('property_unit')
            app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
            prop_id = app.get('propertyId')
            unit_id = app.get('unitId') or app.get('propertyUnitId')
            if prop_id and not tenant.property_id:
                if Property.objects.filter(pk=prop_id).exists():
                    tenant.property_id = prop_id
                    updates.append('property')
            if unit_id and not tenant.unit_id:
                u = PropertyUnit.objects.filter(pk=unit_id).first()
                if u:
                    tenant.unit_id = u.id
                    if 'unit' not in updates:
                        updates.append('unit')
                    if not tenant.property_id:
                        tenant.property_id = u.property_id
                        if 'property' not in updates:
                            updates.append('property')
            if updates:
                tenant.save(update_fields=updates)
        except Exception as e:
            logger.warning(f"Could not normalize property_unit for tenant {tenant.id}: {e}")

        if tenant.status == 'Applicant':
            try:
                # Try async with Celery
                run_async(send_application_notification_to_admin, tenant.id)
                logger.info(f"Email task submitted to Celery: background-thread")
            except Exception as e:
                # Fallback to threading if Celery connection fails (non-blocking)
                logger.warning(f"Celery connection failed, using threading fallback: {e}")
                send_application_notification_to_admin(tenant.id)  # Will use threading internally
            
            # Send confirmation email to tenant
            try:
                run_async(send_application_received_email_to_tenant, tenant.id)
                logger.info(f"Application received email task submitted to Celery: background-thread")
            except Exception as e:
                logger.warning(f"Celery connection failed, using threading fallback for tenant email: {e}")
                send_application_received_email_to_tenant(tenant.id)

    
    def perform_update(self, serializer):
        """Override to handle status changes and send acceptance email."""
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can update tenants.')
        old_instance = self.get_object()
        old_status = old_instance.status
        
        tenant = serializer.save()
        new_status = tenant.status

        if old_status != 'Active' and new_status == 'Active':
            try:
                from .lease_service import ensure_tenant_lease_dates
                ensure_tenant_lease_dates(tenant)
            except Exception:
                logger.warning('Could not ensure lease dates on move-in for tenant %s', tenant.id, exc_info=True)
            _mark_tenant_property_occupied(tenant)
            try:
                from .activity import log_activity
                from .models import StaffTask
                log_activity(
                    action='move_in_finalized',
                    summary=f'Move-in finalized for {tenant.name}',
                    actor=self.request.user,
                    tenant=tenant,
                )
                StaffTask.objects.filter(
                    tenant=tenant,
                    status__in=('open', 'in_progress'),
                    title__icontains='Finalize Move-In',
                ).update(status='done', completed_at=timezone.now())
            except Exception:
                pass

        if old_status == 'Applicant' and new_status == 'Approved':
            try:
                from .activity import log_activity, notify_tenant_user
                log_activity(
                    action='application_approved',
                    summary=f'Application approved for {tenant.name}',
                    actor=self.request.user,
                    tenant=tenant,
                )
                notify_tenant_user(
                    tenant,
                    title='Application approved',
                    body='Your application was approved. Check your email to set up your account.',
                    category='application',
                )
            except Exception:
                pass
        
        # If status changed from 'Applicant' to 'Approved', OR from 'Approved'/'Signed' to 'Active' (Move-In)
        # Ensure user account exists and send setup email if they haven't set a password yet
        if (old_status == 'Applicant' and new_status == 'Approved') or \
           (old_status != 'Active' and new_status == 'Active'):
            
            # Send notification to Admin about the approval (only on first approval)
            if new_status == 'Approved':
                try:
                    run_async(send_application_approval_notification_to_admin, tenant.id)
                    logger.info(f"Admin approval notification task submitted to Celery: background-thread")
                except Exception as e:
                    logger.warning(f"Celery connection failed for admin approval notification: {e}")
                    send_application_approval_notification_to_admin(tenant.id)

            # Create user account if it doesn't exist
            user, created = create_user_from_tenant(tenant)
            
            # Auto-generate lease document (only on first approval)
            if new_status == 'Approved':
                try:
                    # Check if lease already exists to prevent duplicates
                    if not LegalDocument.objects.filter(tenant=tenant, type='Lease Agreement').exists():
                        pdf_buffer, filled_content = generate_lease_pdf(tenant)
                        save_lease_document(tenant, pdf_buffer, filled_content, template=None)
                        logger.info(f"Lease automatically generated for tenant {tenant.id}")
                except Exception as e:
                    logger.error(f"Failed to auto-generate lease for tenant {tenant.id}: {e}")

            # Generate password reset token if the user was just created or has no password
            if created or not user.has_usable_password():
                token, uidb64 = generate_password_reset_token(user)
                
                # Get frontend URL from settings
                frontend_url = get_frontend_url()
                reset_url = get_password_reset_url(uidb64, token, frontend_url)
                
                # Send acceptance email with password reset link
                try:
                    # Try async with Celery
                    run_async(send_acceptance_email_to_user, tenant.id, token, reset_url)
                    logger.info(f"Email task submitted to Celery: background-thread")
                except Exception as e:
                    # Fallback to threading if Celery connection fails (non-blocking)
                    logger.warning(f"Celery connection failed, using threading fallback: {e}")
                    send_acceptance_email_to_user(tenant.id, token, reset_url)  # Will use threading internally
        
        # If status changed to 'Declined' or similar rejection status, send declined email
        if old_status == 'Applicant' and new_status in ['Declined', 'Rejected', 'Denied']:
            try:
                run_async(send_application_declined_email_to_user, tenant.id)
                logger.info(f"Application declined email task submitted to Celery: background-thread")
            except Exception as e:
                logger.warning(f"Celery connection failed, using threading fallback for declined email: {e}")
                send_application_declined_email_to_user(tenant.id)

    @action(detail=False, methods=['post'], permission_classes=[IsAuthenticated], url_path='extract-from-lease')
    def extract_from_lease(self, request):
        """
        Staff: upload a signed lease PDF (or photo) and get autofill fields
        for Add Existing Tenant (name, email, phone, rent, deposit, dates, address).
        multipart: lease=<file>
        """
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can extract lease data.')
        upload = request.FILES.get('lease') or request.FILES.get('file')
        if not upload:
            return Response({'error': 'Upload a lease file as "lease".'}, status=status.HTTP_400_BAD_REQUEST)
        if upload.size and upload.size > 25 * 1024 * 1024:
            return Response({'error': 'File too large (max 25 MB).'}, status=status.HTTP_400_BAD_REQUEST)
        from .lease_extract import extract_lease_fields_from_bytes

        raw = upload.read()
        data = extract_lease_fields_from_bytes(raw, filename=getattr(upload, 'name', '') or '')
        return Response(data)

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated], url_path='export')
    def export_tenants(self, request):
        """
        Staff: CSV roster of all tenants in scope (?status=Active optional).
        """
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can export tenants.')
        from .tenant_export import build_tenants_roster_csv, export_filename_roster

        qs = self.get_queryset().select_related('property', 'unit')
        status_filter = (request.query_params.get('status') or '').strip()
        if status_filter:
            qs = qs.filter(status=status_filter)
        # Cap very large portfolios for a single response
        tenants = list(qs[:5000])
        body = build_tenants_roster_csv(tenants)
        resp = HttpResponse(body, content_type='text/csv; charset=utf-8')
        resp['Content-Disposition'] = f'attachment; filename="{export_filename_roster()}"'
        return resp

    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated], url_path='export')
    def export_tenant(self, request, pk=None):
        """
        Staff: ZIP packet for one tenant (profile + payments + docs index + PDFs when available).
        ?format=csv returns profile CSV only.
        """
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can export tenants.')
        tenant = self.get_object()
        from .tenant_export import (
            build_tenant_export_zip,
            build_tenants_roster_csv,
            export_filename_tenant_zip,
        )

        fmt = (request.query_params.get('format') or 'zip').lower()
        if fmt == 'csv':
            body = build_tenants_roster_csv([tenant])
            resp = HttpResponse(body, content_type='text/csv; charset=utf-8')
            resp['Content-Disposition'] = (
                f'attachment; filename="neela_tenant_{tenant.id}.csv"'
            )
            return resp

        include_files = (request.query_params.get('files') or '1') not in ('0', 'false', 'no')
        raw = build_tenant_export_zip(tenant, include_files=include_files)
        resp = HttpResponse(raw, content_type='application/zip')
        resp['Content-Disposition'] = f'attachment; filename="{export_filename_tenant_zip(tenant)}"'
        return resp

    @action(detail=False, methods=['post'], permission_classes=[IsAuthenticated], url_path='add-existing')
    def add_existing(self, request):
        """
        Admin/PM adds a tenant who already lives in a unit: full details,
        month-by-month payment history, and already-signed documents.
        multipart: data=<json>, signed_docs=<files>, doc_types=<json list>
        """
        import json
        from datetime import date as _date
        from django.db import transaction

        user = request.user
        if not is_staff_portal_user(user):
            raise PermissionDenied('Only admin or property manager can add tenants.')
        try:
            data = json.loads(request.data.get('data') or '{}')
        except (TypeError, ValueError):
            return Response({'error': 'Invalid data.'}, status=status.HTTP_400_BAD_REQUEST)

        t = data.get('tenant') or {}
        name = (t.get('name') or '').strip()
        email = (t.get('email') or '').strip()
        if not name or not email:
            return Response({'error': 'Name and email are required.'}, status=status.HTTP_400_BAD_REQUEST)
        if Tenant.objects.filter(
            email__iexact=email, status__in=['Active', 'Moving Out', 'Eviction Pending'], archived_at__isnull=True,
        ).exists():
            return Response(
                {'error': 'This email already belongs to an active tenant.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        app = dict(t.get('applicationData') or {})
        prop_id = app.get('propertyId')
        if prop_id and not is_admin_user(user):
            if not filter_properties_for_user(Property.objects.filter(id=prop_id), user).exists():
                raise PermissionDenied('You can only add tenants to your own properties.')
        app['addedByStaff'] = True
        app.setdefault('submissionDate', timezone.now().isoformat())

        def _dec(v):
            try:
                return Decimal(str(v or 0))
            except Exception:
                return Decimal('0')

        def _day(v):
            try:
                return _date.fromisoformat(str(v)[:10]) if v else None
            except ValueError:
                return None

        files = request.FILES.getlist('signed_docs')
        try:
            doc_types = json.loads(request.data.get('doc_types') or '[]')
        except (TypeError, ValueError):
            doc_types = []

        with transaction.atomic():
            tenant = Tenant.objects.create(
                name=name,
                email=email,
                phone=(t.get('phone') or '').strip(),
                status='Active',
                property_unit=(t.get('propertyUnit') or '').strip() or 'Unit',
                lease_start=_day(t.get('leaseStart')),
                lease_end=_day(t.get('leaseEnd')),
                rent_amount=_dec(t.get('rentAmount')),
                deposit=_dec(t.get('deposit')),
                application_data=app,
                lease_status='Signed' if files else None,
            )
            try:
                from .property_units_service import normalize_tenant_property_unit
                if normalize_tenant_property_unit(tenant):
                    tenant.save(update_fields=['property_unit'])
            except Exception as e:
                logger.warning(f"Could not normalize property_unit for tenant {tenant.id}: {e}")

            for p in data.get('payments') or []:
                amount = _dec(p.get('amount'))
                if amount <= 0:
                    continue
                paid = bool(p.get('paid'))
                ptype = 'Deposit' if p.get('type') == 'Deposit' else 'Rent'
                Payment.objects.create(
                    tenant=tenant,
                    amount=amount,
                    date=_day(p.get('date')) or _day(p.get('month')) or timezone.now().date(),
                    status='Paid' if paid else 'Pending',
                    type=ptype,
                    method=(p.get('method') or 'Cash') if paid else 'Pending',
                    reference=(p.get('label') or '')[:100] or None,
                )

        failed_docs = []
        for i, f in enumerate(files):
            doc_type = doc_types[i] if i < len(doc_types) and doc_types[i] else 'Signed Document'
            stamp = timezone.now().strftime('%Y%m%d_%H%M%S')
            base = re.sub(r'[^A-Za-z0-9._-]+', '_', f.name.rsplit('.', 1)[0])[:60] or 'document'
            try:
                raw = f.read()
                if not raw.startswith(b'%PDF'):
                    import fitz
                    img = fitz.open(stream=raw, filetype=(f.name.rsplit('.', 1)[-1] or 'png').lower())
                    raw = img.convert_to_pdf()
                doc = LegalDocument(
                    tenant=tenant,
                    type=doc_type,
                    generated_content=f'Uploaded signed document: {f.name}',
                    status='Signed',
                    signed_at=timezone.now(),
                    delivery_method='Uploaded',
                )
                doc.pdf_file.save(f"tenant_{tenant.id}_{stamp}_{i}_{base}.pdf", ContentFile(raw), save=False)
                doc.save()
            except Exception as e:
                logger.warning(f"Could not store uploaded document {f.name} for tenant {tenant.id}: {e}")
                failed_docs.append(f.name)

        tenant.update_balance()
        _mark_tenant_property_occupied(tenant)

        link_sent = False
        if data.get('sendProfileLink'):
            link_sent = self._send_profile_link(tenant)

        out = dict(self.get_serializer(tenant).data)
        out['profile_link_sent'] = link_sent
        out['failed_docs'] = failed_docs
        return Response(out, status=status.HTTP_201_CREATED)

    def _send_profile_link(self, tenant):
        from django.core import signing
        token = signing.dumps({'t': tenant.id}, salt='tenant-profile')
        url = f"{get_frontend_url()}/complete-profile?token={token}"
        first = (tenant.name or '').split(' ')[0] or 'there'
        unit = tenant.property_unit or 'your unit'
        subject = f'Finish your resident profile — {unit}'
        message = (
            f"Hi {first},\n\n"
            f"You're almost set for {unit}.\n\n"
            "Please open the secure link below to review what’s already on file "
            "(like your photo ID) and fill in anything still missing — for example "
            "date of birth, employment, or emergency contact.\n\n"
            f"{url}\n\n"
            "It only takes a couple of minutes. This link works for 30 days.\n\n"
            "Thank you,\nNeela Capital Investments"
        )
        html = (
            f"<div style=\"font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;\">"
            f"<p>Hi {first},</p>"
            f"<p>You're almost set for <strong>{unit}</strong>.</p>"
            "<p>Please review what’s already on file and fill in anything still missing "
            "(date of birth, employment, emergency contact, household, etc.). "
            "Photo ID already uploaded on your application will show as on file.</p>"
            f"<p style=\"margin:24px 0\">"
            f"<a href=\"{url}\" style=\"display:inline-block;background-color:#059669;color:#ffffff !important;"
            f"padding:14px 28px;text-decoration:none;border-radius:8px;font-weight:700;\">"
            f"Finish my profile</a></p>"
            "<p style=\"color:#64748b;font-size:12px\">Secure link · valid for 30 days</p>"
            "<p>Thank you,<br/>Neela Capital Investments</p>"
            "</div>"
        )
        try:
            send_email_with_logging(
                subject=subject,
                message=message,
                from_email=settings.DEFAULT_FROM_EMAIL,
                recipient_list=[tenant.email],
                html_message=html,
                email_type=f"resident profile link (tenant {tenant.id})",
            )
            return True
        except Exception as e:
            logger.error(f"Failed to send profile link to tenant {tenant.id}: {e}")
            return False

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='send-profile-link')
    def send_profile_link(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can send this link.')
        tenant = self.get_object()
        if not (tenant.email or '').strip():
            return Response({'error': 'This resident has no email on file.'}, status=status.HTTP_400_BAD_REQUEST)
        if not self._send_profile_link(tenant):
            return Response({'error': 'Could not send the email.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        return Response({'message': f'Profile link emailed to {tenant.email}.'})

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='send-message')
    def send_message(self, request, pk=None):
        """Send a direct email message from admin or property manager to a tenant."""
        tenant = self.get_object()
        if tenant.status == 'Applicant':
            return Response({'error': 'Cannot message applicants — approve or decline first.'}, status=status.HTTP_400_BAD_REQUEST)
        if not tenant.email:
            return Response({'error': 'Tenant has no email on file.'}, status=status.HTTP_400_BAD_REQUEST)

        message = (request.data.get('message') or '').strip()
        subject = (request.data.get('subject') or 'Message from your property manager').strip()
        if not message:
            return Response({'error': 'message is required'}, status=status.HTTP_400_BAD_REQUEST)

        if is_property_manager(request.user):
            pass  # tenant already scoped via get_queryset
        elif not is_admin_user(request.user):
            raise PermissionDenied('Admin or property manager access required.')

        manager_name = request.user.get_full_name() or request.user.email
        try:
            send_manager_message_to_tenant(tenant.id, manager_name, subject, message)
            return Response({
                'status': 'success',
                'message': f'Message sent to {tenant.name}.',
            }, status=status.HTTP_200_OK)
        except Exception as e:
            logger.error(f'Error sending tenant message: {e}')
            return Response({'error': 'Failed to send message'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    @action(detail=True, methods=['get', 'post'], permission_classes=[IsAuthenticated], url_path='share-payment-details')
    def share_payment_details(self, request, pk=None):
        """
        GET: editable draft for staff to preview.
        POST: email payment details (with staff edits in `details`) to the tenant and
        remind landlord + property manager that details were shared.
        """
        tenant = self.get_object()
        if not user_can_manage_tenant_lease(request.user, tenant):
            raise PermissionDenied('Admin or assigned property manager access required.')
        if not tenant.email:
            return Response({'error': 'Tenant has no email on file.'}, status=status.HTTP_400_BAD_REQUEST)

        lease_signed = (
            (getattr(tenant, 'lease_status', None) or '') == 'Signed'
            or LegalDocument.objects.filter(tenant=tenant, type='Lease Agreement', status='Signed').exists()
        )
        if not lease_signed:
            return Response(
                {'error': 'Share payment details only after both parties have signed the lease.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if request.method == 'GET':
            from .email_service import payment_details_defaults
            return Response({'sent_to': tenant.email, 'details': payment_details_defaults(tenant)})

        details = request.data.get('details')
        shared_by = request.user.get_full_name() or request.user.email or 'Property manager'
        try:
            send_lease_payment_details_to_tenant(tenant.id, overrides=details if isinstance(details, dict) else None)
            try:
                run_async(send_payment_details_shared_staff_notice, tenant.id, shared_by)
            except Exception:
                send_payment_details_shared_staff_notice(tenant.id, shared_by)
            return Response(
                {
                    'status': 'success',
                    'message': f'Payment details emailed to {tenant.email}. Landlord and property manager were reminded.',
                    'sent_to': tenant.email,
                },
                status=status.HTTP_200_OK,
            )
        except Exception as e:
            logger.error(f'Error sharing payment details for tenant {tenant.id}: {e}', exc_info=True)
            return Response({'error': str(e) or 'Failed to share payment details'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
    
    @action(detail=False, methods=['post'], permission_classes=[AllowAny])
    def check_status(self, request):
        """Check application status by email and phone."""
        try:
            email = request.data.get('email')
            phone = request.data.get('phone')
            
            if not email or not phone:
                return Response(
                    {"error": "Email and phone are required"}, 
                    status=status.HTTP_400_BAD_REQUEST
                )
                
            # Flexible phone matching (strip non-digits)
            clean_phone = ''.join(filter(str.isdigit, str(phone))) if phone else ''
            
            if not clean_phone:
                return Response(
                    {"error": "Invalid phone number provided"}, 
                    status=status.HTTP_400_BAD_REQUEST
                )
            
            # Try to find tenant
            tenants = Tenant.objects.filter(email__iexact=email, archived_at__isnull=True)
            
            matched_tenant = None
            for t in tenants:
                if not t.phone:
                    continue
                t_phone_clean = ''.join(filter(str.isdigit, str(t.phone)))
                if clean_phone in t_phone_clean or t_phone_clean in clean_phone:
                    matched_tenant = t
                    break
            
            if matched_tenant:
                app = matched_tenant.application_data if isinstance(matched_tenant.application_data, dict) else {}
                # Public status check — status + reopen flags only (no docs / credit).
                return Response({
                    "status": matched_tenant.status,
                    "tenant": {
                        "id": matched_tenant.id,
                        "name": matched_tenant.name,
                        "email": matched_tenant.email,
                        "phone": matched_tenant.phone,
                        "status": matched_tenant.status,
                        "property_unit": matched_tenant.property_unit,
                        "propertyUnit": matched_tenant.property_unit,
                        "lease_status": matched_tenant.lease_status,
                        "leaseStatus": matched_tenant.lease_status,
                        "application_data": {
                            "resubmitAllowed": bool(app.get("resubmitAllowed")),
                            "requestResubmitMessage": (app.get("requestResubmitMessage") or "")[:2000],
                            "incomeBelow3xRent": bool(app.get("incomeBelow3xRent")),
                            "resubmittedAt": app.get("resubmittedAt") or "",
                        },
                    },
                })
                
            return Response(
                {"error": "Application not found"}, 
                status=status.HTTP_404_NOT_FOUND
            )
        except Exception as e:
            logger.error(f"Error checking application status: {e}", exc_info=True)
            return Response(
                {"error": f"Failed to check status: {str(e)}"}, 
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=True, methods=['post'], url_path='request-resubmit')
    def request_resubmit(self, request, pk=None):
        """Staff: ask applicant for more income docs and reopen the application for edits."""
        from .activity import log_activity
        from .income_guideline import apply_income_guideline_flags

        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Staff only.')
        tenant = self.get_object()
        if tenant.status != 'Applicant':
            return Response(
                {'error': 'Only open applications (Applicant) can be reopened for updates.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        message = (request.data.get('message') or request.data.get('requestResubmitMessage') or '').strip()
        if not message:
            return Response({'error': 'message is required'}, status=status.HTTP_400_BAD_REQUEST)
        if len(message) > 2000:
            message = message[:2000]

        app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
        app = apply_income_guideline_flags(app, tenant.rent_amount)
        app['requestResubmitMessage'] = message
        app['resubmitAllowed'] = True
        app['resubmitRequestedAt'] = timezone.now().isoformat()
        tenant.application_data = app
        tenant.save(update_fields=['application_data'])

        try:
            log_activity(
                action='application_resubmit_requested',
                summary=f'Reopened application for more info: {tenant.name}',
                actor=request.user,
                tenant=tenant,
                metadata={'message': message[:500]},
            )
        except Exception:
            pass

        try:
            actor_name = (
                f'{(request.user.first_name or "").strip()} {(request.user.last_name or "").strip()}'.strip()
                or request.user.email
                or 'Neela Capital'
            )
            send_manager_message_to_tenant(
                tenant.id,
                actor_name,
                'Additional information needed for your rental application',
                (
                    f'Hello {tenant.name},\n\n'
                    f'We reviewed your application and need a bit more information before we can continue:\n\n'
                    f'{message}\n\n'
                    f'Please use Check Application Status on our website (same email and phone), '
                    f'then choose Update application to add income details or pay stubs '
                    f'(for example a co-applicant / second paycheck).\n\n'
                    f'Thank you,\nNeela Capital'
                ),
            )
        except Exception as e:
            logger.warning('Could not email resubmit request to %s: %s', tenant.email, e)

        return Response(TenantSerializer(tenant, context={'request': request}).data)

    @action(detail=True, methods=['post'], url_path='resubmit', permission_classes=[AllowAny])
    def resubmit(self, request, pk=None):
        """Applicant: update income / add docs after staff reopened the application."""
        from .activity import log_activity, notify_user
        from .income_guideline import apply_income_guideline_flags
        from django.contrib.auth import get_user_model

        try:
            tenant = Tenant.objects.get(pk=pk)
        except Tenant.DoesNotExist:
            return Response({'error': 'Application not found'}, status=status.HTTP_404_NOT_FOUND)

        if tenant.status != 'Applicant':
            return Response({'error': 'This application can no longer be updated.'}, status=status.HTTP_400_BAD_REQUEST)

        app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
        if not app.get('resubmitAllowed'):
            return Response(
                {'error': 'This application is not open for updates. Contact the office if you need to send more documents.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        email = (request.data.get('email') or '').strip()
        phone = (request.data.get('phone') or '').strip()
        if not email or not phone:
            return Response({'error': 'email and phone are required'}, status=status.HTTP_400_BAD_REQUEST)
        if email.lower() != (tenant.email or '').lower():
            return Response({'error': 'Email does not match this application.'}, status=status.HTTP_403_FORBIDDEN)
        clean_phone = ''.join(filter(str.isdigit, phone))
        tenant_phone = ''.join(filter(str.isdigit, str(tenant.phone or '')))
        if not clean_phone or not tenant_phone or (
            clean_phone not in tenant_phone and tenant_phone not in clean_phone
        ):
            return Response({'error': 'Phone does not match this application.'}, status=status.HTTP_403_FORBIDDEN)

        monthly_raw = request.data.get('monthlyIncome', request.data.get('monthly_income', None))
        employer = (request.data.get('currentEmployer') or request.data.get('current_employer') or '').strip()
        extra_note = (request.data.get('additionalIncomeNote') or request.data.get('note') or '').strip()[:2000]

        if monthly_raw not in (None, ''):
            try:
                app['monthlyIncome'] = float(str(monthly_raw).replace('$', '').replace(',', '').strip() or '0')
            except (TypeError, ValueError):
                return Response({'error': 'Invalid monthlyIncome'}, status=status.HTTP_400_BAD_REQUEST)
        if employer:
            app['currentEmployer'] = employer
        if extra_note:
            app['additionalIncomeNote'] = extra_note
            prior = (app.get('additionalNotes') or '').strip()
            stamp = f'[Income update] {extra_note}'
            app['additionalNotes'] = f'{prior}\n{stamp}'.strip() if prior else stamp

        income_uploads = request.FILES.getlist('income_verification_files_upload')
        new_income_files = []
        for file in income_uploads:
            stamp = timezone.now().strftime('%Y%m%d_%H%M%S')
            filename = f"applications/tenant_{tenant.id}/income_{stamp}_{file.name}"
            path = default_storage.save(filename, ContentFile(file.read()))
            new_income_files.append({
                'filename': file.name,
                'path': path,
                'size': file.size,
                'uploaded_at': timezone.now().isoformat(),
            })
        if new_income_files:
            existing = list(tenant.income_verification_files or [])
            existing.extend(new_income_files)
            tenant.income_verification_files = existing

        app = apply_income_guideline_flags(app, tenant.rent_amount)
        app['resubmitAllowed'] = False
        app['resubmittedAt'] = timezone.now().isoformat()
        app['requestResubmitMessage'] = app.get('requestResubmitMessage') or ''
        tenant.application_data = app
        update_fields = ['application_data']
        if new_income_files:
            update_fields.append('income_verification_files')
        tenant.save(update_fields=update_fields)

        try:
            log_activity(
                action='application_resubmitted',
                summary=f'{tenant.name} updated application income / documents',
                tenant=tenant,
                metadata={
                    'monthlyIncome': app.get('monthlyIncome'),
                    'incomeBelow3xRent': app.get('incomeBelow3xRent'),
                    'files_added': len(new_income_files),
                },
            )
            for staff in get_user_model().objects.filter(is_staff=True, is_active=True)[:25]:
                notify_user(
                    staff,
                    title=f'Application updated: {tenant.name}',
                    body='Applicant submitted more income information for review.',
                    category='application',
                    link='/portal/#tenants',
                    tenant=tenant,
                )
        except Exception as e:
            logger.warning('Could not notify staff of resubmit: %s', e)

        return Response({
            'ok': True,
            'incomeBelow3xRent': bool(app.get('incomeBelow3xRent')),
            'message': 'Thanks — your updates were received and will be reviewed.',
        })

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated], url_path='me', url_name='me')
    def me(self, request):
        
        user = request.user
        try:
            tenant = (
                Tenant.objects.filter(email__iexact=(user.email or '').strip(), archived_at__isnull=True)
                .order_by('-id')
                .first()
            )
            if not tenant:
                return Response(
                    {'error': 'No tenant found for this user'},
                    status=status.HTTP_404_NOT_FOUND
                )
            # Fast path for dashboard: refresh balance without full ledger reconcile
            # (reconcile still runs on payment confirm / admin updates).
            # Write only when it changed, and via .update() so a tenant opening the portal
            # does not fire the change signal that makes every admin dashboard refetch.
            try:
                new_balance = tenant.calculate_balance()
                if new_balance != tenant.balance:
                    Tenant.objects.filter(pk=tenant.pk).update(balance=new_balance)
                    tenant.balance = new_balance
            except Exception:
                pass
            if not tenant.lease_end or not tenant.lease_start:
                try:
                    from .lease_service import ensure_tenant_lease_dates
                    ensure_tenant_lease_dates(tenant)
                    tenant.refresh_from_db()
                except Exception:
                    pass
            serializer = self.get_serializer(tenant)
            return Response(serializer.data, status=status.HTTP_200_OK)
        except Exception as e:
            logger.error(f"Error fetching tenant for user {user.email}: {e}")
            return Response(
                {'error': 'Failed to fetch tenant data'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )

    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated], url_path='document')
    def document(self, request, pk=None):
        """
        Proxy tenant-uploaded documents through backend so preview/download works
        even when direct Cloudinary URLs are access-restricted.
        Requires login; queryset already scopes to admin / manager / owning tenant.
        """
        tenant = self.get_object()
        if not is_staff_portal_user(request.user):
            own = get_user_tenant(request.user)
            if not own or own.id != tenant.id:
                return Response({'error': 'Access denied'}, status=status.HTTP_403_FORBIDDEN)
        raw_path = (request.query_params.get('path') or '').strip()
        if not raw_path:
            return Response({'error': 'path is required'}, status=status.HTTP_400_BAD_REQUEST)

        normalized_path = raw_path.lstrip('/').replace('\\', '/')
        normalized_no_media = re.sub(r'^media/', '', normalized_path, flags=re.IGNORECASE)

        expected_prefix = f'applications/tenant_{tenant.id}/'
        if not normalized_no_media.startswith(expected_prefix):
            return Response({'error': 'Invalid document path'}, status=status.HTTP_403_FORBIDDEN)

        # Resolve original uploaded filename (keeps extension for downloads).
        original_filename = request.query_params.get('filename')
        if not original_filename:
            all_docs = []
            for arr in [tenant.photo_id_files or [], tenant.income_verification_files or [], tenant.background_check_files or []]:
                if isinstance(arr, list):
                    all_docs.extend([x for x in arr if isinstance(x, dict)])
            for doc in all_docs:
                doc_path = str(doc.get('path') or doc.get('file') or '').lstrip('/').replace('\\', '/')
                doc_no_media = re.sub(r'^media/', '', doc_path, flags=re.IGNORECASE)
                if doc_no_media == normalized_no_media and doc.get('filename'):
                    original_filename = str(doc.get('filename'))
                    break
        if not original_filename:
            original_filename = normalized_no_media.split('/')[-1]

        candidate_paths = [normalized_no_media, f"media/{normalized_no_media}"]
        file_handle = None
        try:
            for candidate in candidate_paths:
                try:
                    file_handle = default_storage.open(candidate, 'rb')
                    normalized_no_media = candidate
                    break
                except Exception:
                    continue
        except Exception:
            file_handle = None

        # Cloudinary fallback for private/restricted assets.
        if file_handle is None:
            cloudinary_path = f"media/{re.sub(r'^media/', '', normalized_no_media, flags=re.IGNORECASE)}"
            file_bytes = download_cloudinary_file(
                cloudinary_path,
                resource_types=['image', 'raw'],
                formats=['pdf', 'jpg', 'jpeg', 'png', 'webp'],
            )
            if not file_bytes:
                return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)
            content_type, _ = mimetypes.guess_type(original_filename)
            response = HttpResponse(file_bytes, content_type=content_type or 'application/octet-stream')
            if request.query_params.get('download') == '1':
                response['Content-Disposition'] = f'attachment; filename="{original_filename}"'
            return response

        content_type, _ = mimetypes.guess_type(original_filename)
        response = FileResponse(file_handle, content_type=content_type or 'application/octet-stream')
        if request.query_params.get('download') == '1':
            response['Content-Disposition'] = f'attachment; filename="{original_filename}"'
        return response

    def _account_statement_response(self, tenant, request):
        """Build PDF/CSV HttpResponse for a tenant account statement."""
        # Prefer `export=` — DRF steals `?format=` for content negotiation.
        fmt = (
            request.query_params.get('export')
            or request.query_params.get('file_format')
            or request.query_params.get('format')
            or 'pdf'
        ).lower()
        if fmt not in ('pdf', 'csv'):
            fmt = 'pdf'
        start_s = request.query_params.get('start')
        end_s = request.query_params.get('end')
        payments = list(tenant.payments.order_by('date', 'id'))
        if start_s:
            payments = [p for p in payments if str(p.date) >= start_s]
        if end_s:
            payments = [p for p in payments if str(p.date) <= end_s]

        rows = []
        for p in payments:
            amt = p.amount or Decimal('0')
            rows.append({
                'date': str(p.date),
                'type': p.type,
                'method': p.method or '',
                'status': p.status,
                'amount': float(amt),
                'reference': p.reference or '',
            })

        if fmt == 'csv':
            import csv
            from io import StringIO
            buf = StringIO()
            w = csv.writer(buf)
            w.writerow(['Date', 'Type', 'Method', 'Status', 'Amount', 'Reference'])
            for r in rows:
                w.writerow([r['date'], r['type'], r['method'], r['status'], r['amount'], r['reference']])
            w.writerow([])
            w.writerow(['Current balance', '', '', '', float(tenant.calculate_balance()), ''])
            resp = HttpResponse(buf.getvalue(), content_type='text/csv')
            resp['Content-Disposition'] = f'attachment; filename="statement_{tenant.id}.csv"'
            return resp

        buffer = BytesIO()
        doc = SimpleDocTemplate(buffer, pagesize=letter, topMargin=0.6 * inch, bottomMargin=0.6 * inch)
        styles = getSampleStyleSheet()
        unit_label = (tenant.property_unit or '').strip() or 'N/A'
        story = [
            Paragraph(f'Account Statement — {tenant.name}', styles['Title']),
            Paragraph(f'Unit: {unit_label}', styles['Normal']),
            Spacer(1, 0.2 * inch),
        ]
        if not rows:
            story.append(Paragraph('No payment activity on file yet.', styles['Normal']))
        for r in rows:
            story.append(
                Paragraph(
                    f"{r['date']} · {r['type']} · {r['status']} · ${r['amount']:.2f} · {r['method']}",
                    styles['Normal'],
                )
            )
        story.append(Spacer(1, 0.2 * inch))
        story.append(
            Paragraph(f"<b>Current balance: ${float(tenant.calculate_balance()):,.2f}</b>", styles['Normal'])
        )
        doc.build(story)
        pdf = buffer.getvalue()
        resp = HttpResponse(pdf, content_type='application/pdf')
        resp['Content-Disposition'] = f'attachment; filename="statement_{tenant.id}.pdf"'
        return resp

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated], url_path='my-account-statement')
    def my_account_statement(self, request):
        """Resident download — uses the logged-in user's tenant (no pk lookup)."""
        if is_staff_portal_user(request.user):
            return Response(
                {'error': 'Use /tenants/<id>/account-statement/ for staff downloads.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        tenant = get_user_tenant(request.user)
        if not tenant:
            return Response(
                {'error': 'No resident account found for this login.'},
                status=status.HTTP_404_NOT_FOUND,
            )
        return self._account_statement_response(tenant, request)

    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated], url_path='account-statement')
    def account_statement(self, request, pk=None):
        """Resident or staff: PDF/CSV statement of payments and running balance."""
        own = get_user_tenant(request.user)
        if not is_staff_portal_user(request.user):
            # Residents always get their own row — avoid get_object 404 from stale/mismatched ids.
            if not own:
                return Response(
                    {'error': 'No resident account found for this login.'},
                    status=status.HTTP_404_NOT_FOUND,
                )
            if pk is not None and str(own.id) != str(pk):
                raise PermissionDenied('You can only download your own statement.')
            tenant = own
        else:
            tenant = self.get_object()
        return self._account_statement_response(tenant, request)

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='start-move-out')
    def start_move_out(self, request, pk=None):
        from .activity import log_activity, notify_tenant_user

        tenant = self.get_object()
        if not user_can_manage_tenant_lease(request.user, tenant):
            raise PermissionDenied('You do not have access to this tenant.')
        if tenant.status not in ('Active', 'Approved'):
            return Response({'error': 'Move-out can only start for Active/Approved tenants.'}, status=status.HTTP_400_BAD_REQUEST)
        move_out_date = (request.data.get('move_out_date') or '').strip()
        reason = (request.data.get('reason') or '').strip()
        termination_kind = (request.data.get('termination_kind') or 'voluntary').strip().lower()
        if termination_kind not in ('voluntary', 'expiry', 'eviction'):
            termination_kind = 'voluntary'
        checklist = request.data.get('inspection_checklist') or {}
        if not isinstance(checklist, dict):
            checklist = {}
        photos = request.data.get('inspection_photos') or []
        if not isinstance(photos, list):
            photos = []
        app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
        app['moveOut'] = {
            'status': 'in_progress',
            'moveOutDate': move_out_date,
            'reason': reason,
            'terminationKind': termination_kind,
            'startedAt': timezone.now().isoformat(),
            'inspectionNotes': (request.data.get('inspection_notes') or ''),
            'depositNotes': (request.data.get('deposit_notes') or ''),
            'inspectionChecklist': checklist,
            'inspectionPhotos': photos,
            # Completing move-out does NOT refund deposit — reconcile separately.
            'depositReconcileRequired': True,
        }
        tenant.application_data = app
        # Eviction stays on Eviction Pending; expiry/voluntary use Moving Out.
        if termination_kind == 'eviction':
            tenant.status = 'Eviction Pending'
        else:
            tenant.status = 'Moving Out'
        tenant.save(update_fields=['application_data', 'status'])
        log_activity(
            action='move_out_started',
            summary=f'Move-out started ({termination_kind}) for {tenant.name}',
            actor=request.user,
            tenant=tenant,
            metadata=app['moveOut'],
        )
        notify_tenant_user(
            tenant,
            title='Move-out started',
            body=f'Your move-out is in progress. Target date: {move_out_date or "TBD"}.',
            category='move_out',
        )
        return Response(TenantSerializer(tenant, context={'request': request}).data)

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='renewal-decision')
    def renewal_decision(self, request, pk=None):
        """Record tenant/staff renewal intent: renew | not_renew | undecided."""
        from .activity import log_activity, notify_tenant_user

        tenant = self.get_object()
        user_email = (getattr(request.user, 'email', '') or '').strip().lower()
        is_self = user_email and user_email == (tenant.email or '').strip().lower()
        if not (is_self or user_can_manage_tenant_lease(request.user, tenant)):
            raise PermissionDenied('You do not have access to this tenant.')
        decision = (request.data.get('decision') or '').strip().lower()
        if decision not in ('renew', 'not_renew', 'undecided'):
            return Response(
                {'error': 'decision must be renew, not_renew, or undecided.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        notes = (request.data.get('notes') or '').strip()[:1000]
        app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
        app['renewalDecision'] = {
            'decision': decision,
            'notes': notes,
            'recordedAt': timezone.now().isoformat(),
            'recordedBy': getattr(request.user, 'email', '') or str(request.user.pk),
            'recordedByRole': 'tenant' if is_self and not is_staff_portal_user(request.user) else 'staff',
        }
        offer = dict(app.get('renewalOffer') or {})
        if offer and offer.get('status') in ('offered', 'draft', 'accepted'):
            if decision == 'renew':
                offer['status'] = 'accepted'
                offer['decidedAt'] = timezone.now().isoformat()
            elif decision == 'not_renew':
                offer['status'] = 'declined'
                offer['decidedAt'] = timezone.now().isoformat()
            app['renewalOffer'] = offer
        tenant.application_data = app
        tenant.save(update_fields=['application_data'])
        log_activity(
            action='renewal_decision',
            summary=f'Renewal decision ({decision}) for {tenant.name}',
            actor=request.user,
            tenant=tenant,
            metadata=app['renewalDecision'],
        )
        if is_self and decision in ('renew', 'not_renew'):
            try:
                from .email_service import notify_staff_renewal_decision
                notify_staff_renewal_decision(tenant.id, decision)
            except Exception:
                logger.warning('Could not notify staff of renewal decision', exc_info=True)
            try:
                notify_tenant_user(
                    tenant,
                    title='Renewal response saved',
                    body=(
                        'Thanks — we recorded that you want to renew. Staff will send the renewal lease to sign.'
                        if decision == 'renew'
                        else 'Thanks — we recorded that you do not plan to renew.'
                    ),
                    category='renewal',
                )
            except Exception:
                pass
        return Response(TenantSerializer(tenant, context={'request': request}).data)

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='offer-renewal')
    def offer_renewal(self, request, pk=None):
        """Staff: create renewal draft (without changing live lease dates) and email the tenant."""
        from .activity import log_activity, notify_tenant_user
        from datetime import datetime as dt

        tenant = self.get_object()
        if not user_can_manage_tenant_lease(request.user, tenant):
            raise PermissionDenied('You do not have access to this tenant.')
        if tenant.status not in ('Active', 'Approved'):
            return Response({'error': 'Renewals are only for current residents.'}, status=status.HTTP_400_BAD_REQUEST)

        parent = (
            LegalDocument.objects.filter(
                tenant=tenant, type__iexact='Lease Agreement', status='Signed'
            )
            .order_by('-signed_at', '-id')
            .first()
        )
        if not parent:
            return Response({'error': 'No signed lease found to renew.'}, status=status.HTTP_400_BAD_REQUEST)

        start_s = (request.data.get('lease_start') or '').strip()
        end_s = (request.data.get('lease_end') or '').strip()
        rent = request.data.get('rent_amount')
        try:
            new_start = (
                dt.strptime(start_s, '%Y-%m-%d').date()
                if start_s
                else (tenant.lease_end or timezone.now().date())
            )
        except ValueError:
            return Response({'error': 'lease_start must be YYYY-MM-DD'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            if end_s:
                new_end = dt.strptime(end_s, '%Y-%m-%d').date()
            else:
                new_end = new_start.replace(year=new_start.year + 1)
        except ValueError:
            return Response({'error': 'lease_end must be YYYY-MM-DD'}, status=status.HTTP_400_BAD_REQUEST)

        renewal = _create_renewal_draft(
            parent,
            new_start=new_start,
            new_end=new_end,
            rent=rent,
            actor=request.user,
            email_tenant=True,
        )
        log_activity(
            action='lease_renewal_offered',
            summary=f'Renewal offered to {tenant.name}',
            actor=request.user,
            tenant=tenant,
            legal_document=renewal,
            metadata={'lease_start': new_start.isoformat(), 'lease_end': new_end.isoformat()},
        )
        try:
            notify_tenant_user(
                tenant,
                title='Lease renewal offer',
                body=f'Your renewal offer is ready ({new_start} → {new_end}). Open the portal to accept or decline.',
                category='renewal',
            )
        except Exception:
            pass
        tenant.refresh_from_db()
        return Response(
            {
                'tenant': TenantSerializer(tenant, context={'request': request}).data,
                'legal_document': LegalDocumentSerializer(renewal, context={'request': request}).data,
            },
            status=status.HTTP_201_CREATED,
        )

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='complete-move-out')
    def complete_move_out(self, request, pk=None):
        from .activity import log_activity, notify_tenant_user

        tenant = self.get_object()
        if not user_can_manage_tenant_lease(request.user, tenant):
            raise PermissionDenied('You do not have access to this tenant.')
        app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
        move = dict(app.get('moveOut') or {})
        move['status'] = 'completed'
        move['completedAt'] = timezone.now().isoformat()
        if request.data.get('inspection_notes'):
            move['inspectionNotes'] = request.data.get('inspection_notes')
        if request.data.get('deposit_notes'):
            move['depositNotes'] = request.data.get('deposit_notes')
        app['moveOut'] = move
        tenant.application_data = app
        tenant.status = 'Past'
        tenant.save(update_fields=['application_data', 'status'])
        _mark_tenant_property_vacant(tenant)
        # Ensure a deposit ledger row exists for reconciliation.
        try:
            from .models import DepositRecord
            if tenant.deposit and float(tenant.deposit) > 0:
                DepositRecord.objects.get_or_create(
                    tenant=tenant,
                    defaults={
                        'property': tenant.property,
                        'unit': tenant.unit,
                        'amount_received': tenant.deposit,
                        'amount_held': tenant.deposit,
                        'status': DepositRecord.STATUS_HELD,
                        'deduction_notes': move.get('depositNotes') or 'Auto-created on move-out completion',
                    },
                )
        except Exception:
            pass
        log_activity(
            action='move_out_completed',
            summary=f'Move-out completed for {tenant.name}',
            actor=request.user,
            tenant=tenant,
            metadata=move,
        )
        notify_tenant_user(
            tenant,
            title='Move-out completed',
            body='Your tenancy has been marked as past. Contact the office with deposit questions.',
            category='move_out',
        )
        return Response(TenantSerializer(tenant, context={'request': request}).data)

    @action(detail=True, methods=['post'], permission_classes=[IsAuthenticated], url_path='send-rent-notice')
    def send_rent_notice(self, request, pk=None):
        """Send rent reminder or late notice email (with PDF) to a tenant."""
        tenant = self.get_object()
        notice_type = request.data.get('notice_type', 'Notice of Late Rent')

        if is_property_manager(request.user):
            if notice_type not in MANAGER_NOTICE_TYPES:
                raise PermissionDenied(
                    'Property managers may only send rent reminders and late rent notices.'
                )
        elif not is_admin_user(request.user):
            raise PermissionDenied('Admin or property manager access required.')

        if tenant.status == 'Applicant':
            return Response({'error': 'Notices cannot be sent to applicants.'}, status=status.HTTP_400_BAD_REQUEST)
        if not tenant.email:
            return Response({'error': 'Tenant has no email on file.'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            legal_doc, notice_email_sent = _create_and_send_notice(tenant, notice_type)
            return Response({
                'status': 'success' if notice_email_sent else 'error',
                'message': (
                    f'{notice_type} sent to {tenant.name}'
                    if notice_email_sent
                    else 'Notice could not be emailed.'
                ),
                'notice_email_sent': notice_email_sent,
                'document_id': legal_doc.id,
            }, status=status.HTTP_200_OK)
        except Exception as e:
            logger.error(f'Error sending rent notice: {e}')
            return Response(
                {'error': f'Failed to send notice: {str(e)}'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

class PaymentViewSet(viewsets.ModelViewSet):
    queryset = Payment.objects.all()
    serializer_class = PaymentSerializer
    permission_classes = [IsAuthenticated]  # Require authentication for payments

    def get_queryset(self):
        return filter_payments_for_user(
            Payment.objects.select_related('tenant', 'confirmed_by').order_by('-date', '-id'),
            self.request.user,
        )

    def get_serializer_class(self):
        if self.action == 'list':
            return PaymentListSerializer
        return PaymentSerializer

    # Ledger cleanup used to run inside every list request (~25 queries per tenant, up to 40
    # tenants, against remote MySQL), which made the payments list one of the slowest calls.
    # It now runs in the background, at most once every few minutes per server process.
    # Reconcile still also runs on payment confirm and balance updates.
    _reconcile_lock = threading.Lock()
    _reconcile_last_run = 0.0
    _RECONCILE_EVERY_SECONDS = 300

    @classmethod
    def _schedule_background_reconcile(cls, tenant_ids):
        with cls._reconcile_lock:
            now = time.monotonic()
            if now - cls._reconcile_last_run < cls._RECONCILE_EVERY_SECONDS:
                return
            cls._reconcile_last_run = now

        def _work():
            from django.db import close_old_connections
            from .models import Tenant
            from .payment_reconcile import reconcile_tenant_payments
            close_old_connections()
            try:
                for tenant in Tenant.objects.filter(pk__in=tenant_ids):
                    try:
                        if reconcile_tenant_payments(tenant):
                            tenant.balance = tenant.calculate_balance()
                            tenant.save(update_fields=['balance'])
                    except Exception as e:  # one bad ledger must not stop the rest
                        logger.warning('payment reconcile failed for tenant %s: %s', tenant.pk, e)
            finally:
                close_old_connections()

        threading.Thread(target=_work, daemon=True, name='payment-reconcile').start()

    def list(self, request, *args, **kwargs):
        # Opportunistically clear duplicate open invoices already covered by Paid rows
        # so the ledger/overview stop showing false "Submitted" move-in charges.
        if is_staff_portal_user(request.user):
            try:
                qs = self.filter_queryset(self.get_queryset())
                # .order_by() first: otherwise the -date/-id ordering leaks into DISTINCT.
                tenant_ids = list(
                    qs.order_by().values_list('tenant_id', flat=True).distinct()[:40]
                )
                if tenant_ids:
                    self._schedule_background_reconcile(tenant_ids)
            except Exception as e:
                logger.warning('payment list reconcile skipped: %s', e)
        return super().list(request, *args, **kwargs)

    def _deny_manager_write(self):
        if is_property_manager(self.request.user):
            raise PermissionDenied('Property managers can view payments but not record or edit them.')

    def _validate_manager_payment_data(self, data, payment=None):
        """Allow managers to mark rent received (cash/Zelle/check) for their tenants."""
        disallowed = set(data.keys()) - MANAGER_EDITABLE_PAYMENT_FIELDS
        if disallowed:
            raise PermissionDenied(
                f'Property managers may only set: {", ".join(sorted(MANAGER_EDITABLE_PAYMENT_FIELDS))}.'
            )
        new_status = data.get('status', getattr(payment, 'status', None))
        if new_status is not None and new_status != 'Paid':
            raise PermissionDenied('Property managers can only mark payments as Paid.')
        method = data.get('method', getattr(payment, 'method', None))
        if method is not None and method not in MANAGER_PAYMENT_METHODS:
            raise PermissionDenied(
                f'Allowed payment methods: {", ".join(sorted(MANAGER_PAYMENT_METHODS))}.'
            )
        tenant_id = data.get('tenant')
        if tenant_id is not None:
            from .models import Tenant
            if not filter_tenants_for_user(Tenant.objects.filter(id=tenant_id), self.request.user).exists():
                raise PermissionDenied('You cannot record payments for this tenant.')

    def create(self, request, *args, **kwargs):
        if is_property_manager(request.user):
            data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
            self._validate_manager_payment_data(data)
            if data.get('status', 'Paid') != 'Paid':
                data['status'] = 'Paid'
            serializer = self.get_serializer(data=data)
            serializer.is_valid(raise_exception=True)
            payment = serializer.save()
            payment.tenant.update_balance()
            self._log_adjustment_if_needed(payment)
            response_data = dict(serializer.data)
            headers = self.get_success_headers(serializer.data)
            return Response(response_data, status=status.HTTP_201_CREATED, headers=headers)

        # Residents may only submit proof against their own account (Pending).
        if not is_admin_user(request.user):
            own = get_user_tenant(request.user)
            if not own:
                raise PermissionDenied('Only admin, managers, or the resident may record payments.')
            data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
            data['tenant'] = own.id
            data['status'] = 'Pending'
            proof_files = request.FILES.getlist('proof_of_payment_files_upload')
            if proof_files:
                if hasattr(data, 'setlist'):
                    data.setlist('proof_of_payment_files_upload', proof_files)
                else:
                    data['proof_of_payment_files_upload'] = proof_files

            # Prefer attaching proof to an existing open invoice / pending charge
            # so Create Invoice + Pay Now do not create two $X Rent rows.
            from decimal import Decimal, InvalidOperation
            from .payment_reconcile import attach_proof_to_existing_charge

            try:
                amount = Decimal(str(data.get('amount') or 0))
            except (InvalidOperation, TypeError, ValueError):
                amount = Decimal('0')
            attached = None
            if proof_files and amount > 0:
                try:
                    attached = attach_proof_to_existing_charge(
                        own,
                        amount,
                        proof_files,
                        method=data.get('method'),
                        type_=data.get('type'),
                        reference=data.get('reference'),
                    )
                except Exception as e:
                    logger.warning(f'attach_proof_to_existing_charge failed: {e}')
                    attached = None
            if attached is not None:
                try:
                    run_async(send_proof_of_payment_notification_to_admin, attached.id)
                except Exception:
                    try:
                        send_proof_of_payment_notification_to_admin(attached.id)
                    except Exception as e:
                        logger.error(f"Failed to send proof-of-payment admin notification: {e}")
                response_data = dict(PaymentSerializer(attached, context={'request': request}).data)
                headers = self.get_success_headers(response_data)
                return Response(response_data, status=status.HTTP_200_OK, headers=headers)

            serializer = self.get_serializer(data=data)
            serializer.is_valid(raise_exception=True)
            payment = serializer.save()
            try:
                try:
                    run_async(send_proof_of_payment_notification_to_admin, payment.id)
                except Exception:
                    send_proof_of_payment_notification_to_admin(payment.id)
            except Exception as e:
                logger.error(f"Failed to send proof-of-payment admin notification: {e}")
            response_data = dict(serializer.data)
            headers = self.get_success_headers(serializer.data)
            return Response(response_data, status=status.HTTP_201_CREATED, headers=headers)

        self._deny_manager_write()
        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
        proof_files = request.FILES.getlist('proof_of_payment_files_upload')
        if proof_files:
            if hasattr(data, 'setlist'):
                data.setlist('proof_of_payment_files_upload', proof_files)
            else:
                data['proof_of_payment_files_upload'] = proof_files
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        payment = serializer.save()
        self._log_adjustment_if_needed(payment)
        invoice_email_sent = False
        has_proof = bool(payment.proof_of_payment_files)
        method = (payment.method or '').strip()
        is_admin_invoice = method.lower() == 'invoice' or (
            payment.status == 'Pending' and not has_proof and method.lower() != 'adjustment'
        )

        # Admin "Create Invoice" / Pending charges: email the tenant (async — don't block API).
        if is_admin_invoice and payment.tenant_id and (payment.tenant.email or '').strip():
            try:
                run_async(send_payment_invoice_to_tenant, payment.id)
                invoice_email_sent = True
                logger.info(
                    f"Queued invoice email to {payment.tenant.email} for payment {payment.id}"
                )
            except Exception as e:
                logger.error(f"Failed to queue invoice email for payment {payment.id}: {e}")
                invoice_email_sent = False

        # Recorded Paid payment: confirmation / receipt only (not the invoice path above).
        if payment.status == 'Paid' and method:
            try:
                from .payment_reconcile import clear_charges_covered_by_payment
                clear_charges_covered_by_payment(payment.tenant, payment, actor=request.user)
            except Exception as e:
                logger.warning('clear_charges_covered_by_payment on create failed: %s', e)
            try:
                payment.tenant.update_balance()
            except Exception:
                pass
            try:
                run_async(send_payment_confirmation_to_tenant, payment.id)
                logger.info(
                    f"Queued confirmation email to tenant "
                    f"{payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}"
                )
            except Exception as e:
                logger.error(f"Failed to queue confirmation email: {e}")

        # Tenant uploaded proof — notify admin asynchronously.
        if has_proof:
            try:
                run_async(send_proof_of_payment_notification_to_admin, payment.id)
                logger.info(f"Queued proof-of-payment admin notification for payment {payment.id}")
            except Exception as e:
                logger.error(f"Failed to queue proof-of-payment admin notification: {e}")

        response_data = dict(serializer.data)
        response_data['invoice_email_sent'] = invoice_email_sent
        headers = self.get_success_headers(serializer.data)
        return Response(response_data, status=status.HTTP_201_CREATED, headers=headers)
    
    def _log_adjustment_if_needed(self, payment):
        if (payment.method or '') == 'Adjustment' or (payment.reference or '').startswith('Adjustment:'):
            try:
                from .activity import log_activity
                log_activity(
                    action='balance_adjusted',
                    summary=f'Balance adjustment ${payment.amount} ({payment.status}) for {payment.tenant.name}',
                    actor=self.request.user,
                    tenant=payment.tenant,
                    metadata={
                        'payment_id': payment.id,
                        'amount': str(payment.amount),
                        'status': payment.status,
                        'reference': payment.reference or '',
                        'type': payment.type,
                    },
                )
            except Exception:
                pass

    def perform_update(self, serializer):
        if is_property_manager(self.request.user):
            self._validate_manager_payment_data(
                self.request.data,
                payment=self.get_object(),
            )
        elif not is_admin_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can update payments.')
        else:
            self._deny_manager_write()
        """Override to send receipt email when payment status changes to 'Paid'."""
        old_instance = self.get_object()
        old_status = old_instance.status
        
        payment = serializer.save()
        new_status = payment.status
        
        # If status changed to 'Paid', stamp confirm metadata + send receipt
        if old_status != 'Paid' and new_status == 'Paid':
            if payment.confirmed_amount is None:
                payment.confirmed_amount = payment.amount
            payment.confirmed_by = self.request.user
            payment.confirmed_at = timezone.now()
            payment.save(update_fields=['confirmed_amount', 'confirmed_by', 'confirmed_at'])
            payment.tenant.update_balance()
            try:
                from .activity import log_activity, notify_tenant_user
                log_activity(
                    action='payment_confirmed',
                    summary=f'Payment #{payment.id} confirmed for {payment.tenant.name}',
                    actor=self.request.user,
                    tenant=payment.tenant,
                    metadata={
                        'payment_id': payment.id,
                        'amount': str(payment.amount),
                        'confirmed_amount': str(payment.confirmed_amount),
                    },
                )
                notify_tenant_user(
                    payment.tenant,
                    title='Payment confirmed',
                    body=f'Your payment of ${payment.confirmed_amount} was confirmed.',
                    category='payment',
                )
            except Exception:
                pass
            try:
                run_async(send_payment_receipt_to_tenant, payment.id)
                logger.info(f"Payment receipt task submitted to Celery: background-thread")
            except Exception as e:
                logger.warning(f"Celery connection failed, using threading fallback for payment receipt: {e}")
                send_payment_receipt_to_tenant(payment.id)
    
    def perform_destroy(self, instance):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can delete payments.')
        instance.delete()

    @action(detail=True, methods=['post'], url_path='confirm', permission_classes=[IsAuthenticated])
    def confirm_payment(self, request, pk=None):
        """Idempotent confirm: marks Paid once, stores confirmed amount + actor."""
        from decimal import Decimal, InvalidOperation
        from django.db import transaction

        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can confirm payments.')

        with transaction.atomic():
            payment = (
                Payment.objects.select_for_update()
                .select_related('tenant')
                .filter(pk=pk)
                .first()
            )
            if not payment:
                return Response({'error': 'Payment not found.'}, status=status.HTTP_404_NOT_FOUND)
            # Ensure staff can only confirm payments in their scope
            if not filter_payments_for_user(Payment.objects.filter(pk=payment.pk), request.user).exists():
                raise PermissionDenied('You cannot confirm this payment.')

            if payment.status == 'Paid':
                return Response(
                    {
                        'error': 'This payment is already confirmed.',
                        'payment': PaymentSerializer(payment, context={'request': request}).data,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if payment.status == 'Failed':
                return Response(
                    {'error': 'Rejected payments cannot be confirmed. Create a new payment or restore proof first.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            raw_amount = request.data.get('confirmed_amount', None)
            if raw_amount is None or raw_amount == '':
                confirmed = payment.amount
            else:
                try:
                    confirmed = Decimal(str(raw_amount))
                except (InvalidOperation, TypeError, ValueError):
                    return Response({'error': 'Invalid confirmed_amount.'}, status=status.HTTP_400_BAD_REQUEST)
            if confirmed < 0:
                return Response({'error': 'confirmed_amount cannot be negative.'}, status=status.HTTP_400_BAD_REQUEST)

            variance_notes = (request.data.get('variance_notes') or '').strip()
            if confirmed != payment.amount and not variance_notes:
                return Response(
                    {'error': 'variance_notes is required when confirmed amount differs from the invoice amount.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )

            from .payment_confirm import announce_confirmation, apply_confirmation

            apply_confirmation(payment, confirmed, actor=request.user, variance_notes=variance_notes)

        announce_confirmation(payment, confirmed, actor=request.user)

        return Response(PaymentSerializer(payment, context={'request': request}).data)

    @action(detail=True, methods=['post'], url_path='reject-proof', permission_classes=[IsAuthenticated])
    def reject_proof(self, request, pk=None):
        """Reject pending proof-of-payment; clears proof and notifies tenant. Does not count as paid."""
        from .activity import log_activity, notify_tenant_user

        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can reject payment proof.')
        payment = self.get_object()
        if payment.status == 'Paid':
            return Response(
                {'error': 'Cannot reject a confirmed payment. Reverse it with an adjustment instead.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if payment.status not in ('Pending', 'Overdue') or not payment.proof_of_payment_files:
            return Response(
                {'error': 'Only unpaid payments with proof can be rejected.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        reason = (request.data.get('reason') or '').strip() or 'Proof could not be verified.'
        payment.proof_of_payment_files = []
        from .rent_ledger import is_auto_bill
        still_owed = is_auto_bill(payment)
        if not still_owed:
            payment.reference = ((payment.reference or '') + f' | Rejected: {reason}').strip(' |')
        payment.rejection_reason = reason[:500]
        payment.confirmed_amount = None
        payment.confirmed_by = None
        payment.confirmed_at = None
        # Failed = rejected; never counts toward paid balance. A monthly rent bill stays open: only
        # its proof was refused, and the month is still owed.
        if not still_owed:
            payment.status = 'Failed'
        payment.save(update_fields=[
            'proof_of_payment_files', 'reference', 'status', 'rejection_reason',
            'confirmed_amount', 'confirmed_by', 'confirmed_at',
        ])
        payment.tenant.update_balance()
        log_activity(
            action='payment_proof_rejected',
            summary=f'Payment proof rejected for {payment.tenant.name}',
            actor=request.user,
            tenant=payment.tenant,
            metadata={'payment_id': payment.id, 'reason': reason},
        )
        notify_tenant_user(
            payment.tenant,
            title='Payment proof rejected',
            body=reason,
            category='payment',
        )
        try:
            from django.core.mail import send_mail
            if payment.tenant.email:
                send_mail(
                    subject='Neela Capital — payment proof needs attention',
                    message=(
                        f'Hello {payment.tenant.name},\n\n'
                        f'We could not confirm your recent payment proof.\n'
                        f'Reason: {reason}\n\n'
                        f'Please upload a clearer proof or contact the office.\n\n'
                        f'Thank you,\nNeela Capital'
                    ),
                    from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', None),
                    recipient_list=[payment.tenant.email],
                    fail_silently=True,
                )
        except Exception as e:
            logger.warning('reject-proof email failed: %s', e)
        return Response(PaymentSerializer(payment, context={'request': request}).data)

    @action(detail=True, methods=['post'], url_path='send-receipt')
    def send_receipt(self, request, pk=None):
        """Send receipt email to tenant for a payment (same pattern as Legal & Compliance)."""
        self._deny_manager_write()
        payment = self.get_object()
        receipt_email_sent = False
        try:
            try:
                run_async(send_payment_receipt_to_tenant, payment.id)
                logger.info(f"Queued receipt email to tenant {payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}")
                receipt_email_sent = True
            except Exception:
                # Celery not available or misconfigured; run inline
                send_payment_receipt_to_tenant(payment.id)
                logger.info(f"Sent receipt email inline to tenant {payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}")
                receipt_email_sent = True
        except Exception as e:
            logger.error(f"Failed to send receipt email: {e}")
        return Response({
            'status': 'success',
            'message': f'Receipt email sent to {payment.tenant.name}' if receipt_email_sent else 'Receipt email could not be sent.',
            'receipt_email_sent': receipt_email_sent,
        }, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='document')
    def document(self, request, pk=None):
        """Download a real PDF invoice (open) or receipt (Paid)."""
        from .payment_documents import build_payment_pdf

        payment = self.get_object()
        pdf_bytes, kind = build_payment_pdf(payment)
        resp = HttpResponse(pdf_bytes, content_type='application/pdf')
        resp['Content-Disposition'] = f'attachment; filename="{kind}_{payment.id}.pdf"'
        return resp

    @action(detail=True, methods=['post'], url_path='send-reminder')
    def send_reminder(self, request, pk=None):
        """Send rent payment reminder email to tenant (property managers allowed)."""
        payment = self.get_object()
        if payment.status == 'Paid':
            return Response({'error': 'This payment is already marked paid.'}, status=status.HTTP_400_BAD_REQUEST)
        if not payment.tenant.email:
            return Response({'error': 'Tenant has no email on file.'}, status=status.HTTP_400_BAD_REQUEST)

        reminder_email_sent = False
        try:
            try:
                run_async(send_payment_reminder_to_tenant, payment.id)
                reminder_email_sent = True
            except Exception:
                send_payment_reminder_to_tenant(payment.id)
                reminder_email_sent = True
        except Exception as e:
            logger.error(f'Failed to send payment reminder: {e}')

        return Response({
            'status': 'success' if reminder_email_sent else 'error',
            'message': (
                f'Rent reminder sent to {payment.tenant.name}'
                if reminder_email_sent
                else 'Reminder email could not be sent.'
            ),
            'reminder_email_sent': reminder_email_sent,
        }, status=status.HTTP_200_OK)

    @action(detail=False, methods=['get'], url_path='aging')
    def aging(self, request):
        """Rent receivables aging buckets for admin and property managers."""
        from .phase4_views import build_rent_aging
        if not (is_admin_user(request.user) or is_property_manager(request.user)):
            raise PermissionDenied('Staff only.')
        return Response(build_rent_aging(request.user))

    @action(detail=False, methods=['get'], url_path='income-statement')
    def income_statement(self, request):
        """Live P&L / income statement by property, unit, and portfolio."""
        if is_property_manager(request.user):
            return Response(
                {'error': 'Income statement is available to admin only. Property managers use the Expenses tab.'},
                status=status.HTTP_403_FORBIDDEN,
            )
        year = timezone.now().year
        try:
            if request.query_params.get('year'):
                year = int(request.query_params.get('year'))
        except (TypeError, ValueError):
            return Response({'error': 'Invalid year'}, status=status.HTTP_400_BAD_REQUEST)

        admin_view = is_admin_user(request.user)
        summary_only = request.query_params.get('summary') in ('1', 'true', 'yes')
        properties_qs = filter_properties_for_user(
            Property.objects.select_related('financials').prefetch_related('property_units'),
            request.user,
        )
        properties = list(properties_qs)

        # Filter to Excel / portfolio parents in-memory (avoid extra DB round-trips).
        if admin_view:
            excel_ids = excel_portfolio_property_ids(year)
            portfolio_ids = portfolio_parent_property_ids(properties)
            keep_ids = excel_ids | portfolio_ids if (excel_ids or portfolio_ids) else None
            if keep_ids:
                properties = [p for p in properties if p.id in keep_ids]

        data = compute_property_pnl(
            year=year,
            properties=properties,
            admin_view=admin_view,
            request=request,
            summary_only=summary_only,
        )
        return Response(data)


class OperatingExpenseViewSet(viewsets.ModelViewSet):
    serializer_class = OperatingExpenseSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = OperatingExpense.objects.select_related('property', 'unit', 'created_by').all()
        user = self.request.user
        if not is_staff_portal_user(user):
            return OperatingExpense.objects.none()
        include_excel = self.request.query_params.get('include_excel') in ('1', 'true', 'yes')
        if is_property_manager(user):
            # Manager portal lists hand-entered costs only — not Excel P&L import rows.
            qs = qs.filter(created_by=user).exclude(notes__startswith='excel-import-')
        elif not include_excel:
            # Admin recent-expense feeds: show live entries (incl. manager) — Excel stays in P&L totals.
            qs = qs.exclude(notes__startswith='excel-import-')
        qs = qs.filter(
            Q(property__isnull=True)
            | Q(property__in=filter_properties_for_user(Property.objects.all(), user))
        )
        if not is_admin_user(user):
            qs = qs.exclude(visibility='admin_only').exclude(
                category__in=ADMIN_ONLY_EXPENSE_CATEGORIES
            )
        year = self.request.query_params.get('year')
        if year:
            try:
                qs = qs.filter(date__year=int(year))
            except (TypeError, ValueError):
                pass
        limit = self.request.query_params.get('limit')
        if limit:
            try:
                qs = qs.order_by('-created_at', '-id')[: max(1, int(limit))]
            except (TypeError, ValueError):
                pass
        else:
            qs = qs.order_by('-created_at', '-id')
        return qs

    def perform_create(self, serializer):
        user = self.request.user
        if not (is_admin_user(user) or is_property_manager(user)):
            raise PermissionDenied('Only admins and property managers can record expenses.')
        prop = serializer.validated_data.get('property')
        if prop:
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
            if not allowed.exists():
                raise PermissionDenied('You cannot record expenses for this property.')
        unit = serializer.validated_data.get('unit')
        if unit and prop and unit.property_id != prop.id:
            raise PermissionDenied('Selected unit does not belong to that property.')
        # Re-resolve unit by label if the row was recreated since the client loaded it.
        if unit and prop and not PropertyUnit.objects.filter(id=unit.id).exists():
            match = PropertyUnit.objects.filter(property_id=prop.id, label=unit.label).first()
            if match:
                serializer.validated_data['unit'] = match
            else:
                serializer.validated_data['unit'] = None
        try:
            approval = OperatingExpense.APPROVAL_APPROVED
            if is_property_manager(user) and not is_admin_user(user):
                approval = OperatingExpense.APPROVAL_PENDING
            serializer.save(created_by=user, approval_status=approval)
        except IntegrityError:
            raise ValidationError({
                'unit': 'That unit is no longer valid. Go back and pick the unit again.',
            })

    def perform_update(self, serializer):
        user = self.request.user
        if is_property_manager(user):
            prop = serializer.validated_data.get('property', serializer.instance.property)
            if prop:
                allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
                if not allowed.exists():
                    raise PermissionDenied('You cannot edit expenses for this property.')
        elif not is_admin_user(user):
            raise PermissionDenied('Only admins and property managers can edit expenses.')
        serializer.save()

    def perform_destroy(self, instance):
        if is_property_manager(self.request.user):
            raise PermissionDenied('Property managers cannot delete expense records.')
        instance.delete()

    @action(detail=True, methods=['post'], url_path='approve')
    def approve_expense(self, request, pk=None):
        if not is_admin_user(request.user):
            raise PermissionDenied('Only admin can approve expenses.')
        exp = self.get_object()
        decision = (request.data.get('decision') or 'approved').lower()
        notes = (request.data.get('notes') or '')[:500]
        if decision == 'rejected':
            exp.approval_status = OperatingExpense.APPROVAL_REJECTED
        else:
            exp.approval_status = OperatingExpense.APPROVAL_APPROVED
        exp.approved_by = request.user
        exp.approved_at = timezone.now()
        exp.approval_notes = notes
        exp.save(update_fields=['approval_status', 'approved_by', 'approved_at', 'approval_notes'])
        try:
            from .activity import log_activity
            log_activity(
                action='expense_approval',
                summary=f'Expense #{exp.id} {exp.approval_status}',
                actor=request.user,
                property_obj=exp.property,
                metadata={'expense_id': exp.id, 'status': exp.approval_status},
            )
        except Exception:
            pass
        return Response(OperatingExpenseSerializer(exp, context={'request': request}).data)

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context


class PropertyUnitViewSet(viewsets.ModelViewSet):
    serializer_class = PropertyUnitSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        from .property_units_service import (
            catalog_units_for_property,
            display_units_for_property,
            sync_units_for_property,
        )

        property_ids = filter_properties_for_user(Property.objects.all(), self.request.user)
        qs = PropertyUnit.objects.select_related('property').filter(property__in=property_ids)
        property_id = self.request.query_params.get('property')
        if property_id:
            try:
                prop = Property.objects.get(id=int(property_id))
            except (Property.DoesNotExist, TypeError, ValueError):
                return PropertyUnit.objects.none()
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), self.request.user)
            if not allowed.exists() and not is_admin_user(self.request.user):
                return PropertyUnit.objects.none()
            catalog = catalog_units_for_property(prop)
            # Known buildings: always re-sync labels to the canonical catalog.
            # Unknown: only sync when empty (avoid slow work on every open).
            if catalog is not None:
                sync_units_for_property(prop)
                if not catalog:
                    return PropertyUnit.objects.none()
                kept = display_units_for_property(prop)
                return PropertyUnit.objects.filter(id__in=[u.id for u in kept]).order_by('sort_order', 'id')
            if not PropertyUnit.objects.filter(property_id=prop.id).exists():
                sync_units_for_property(prop)
            qs = qs.filter(property_id=prop.id)
        return qs.order_by('sort_order', 'id')

    def perform_create(self, serializer):
        prop = serializer.validated_data['property']
        allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), self.request.user)
        if not allowed.exists() and not is_admin_user(self.request.user):
            from rest_framework.exceptions import PermissionDenied
            raise PermissionDenied('You cannot add units to this property.')
        serializer.save()


class PropertyManagerViewSet(viewsets.ModelViewSet):
    """Admin CRUD for property managers + public self-signup."""
    permission_classes = [IsAuthenticated]
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_permissions(self):
        if self.action == 'signup':
            return [AllowAny()]
        return [IsAuthenticated()]

    def get_queryset(self):
        if not is_admin_user(self.request.user):
            return PropertyManagerProfile.objects.none()
        return (
            PropertyManagerProfile.objects
            .select_related('user')
            .prefetch_related('properties')
            .order_by(
                Case(
                    When(status='pending', then=0),
                    When(status='approved', then=1),
                    default=2,
                    output_field=IntegerField(),
                ),
                '-created_at',
            )
        )

    def get_serializer_class(self):
        if self.action == 'create':
            return CreatePropertyManagerSerializer
        if self.action == 'signup':
            return PropertyManagerSignupSerializer
        return PropertyManagerProfileSerializer

    def _deny_non_admin(self):
        if not is_admin_user(self.request.user):
            raise PermissionDenied('Admin access required.')

    def list(self, request, *args, **kwargs):
        self._deny_non_admin()
        return super().list(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        self._deny_non_admin()
        return super().retrieve(request, *args, **kwargs)

    def create(self, request, *args, **kwargs):
        self._deny_non_admin()
        serializer = CreatePropertyManagerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        User = get_user_model()
        if User.objects.filter(email__iexact=data['email']).exists():
            return Response(
                {'email': ['A user with this email already exists.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = User.objects.create_user(
            email=data['email'].strip().lower(),
            password=data['password'],
            first_name=data['first_name'].strip(),
            last_name=data['last_name'].strip(),
            role='property_manager',
            is_staff=False,
            is_superuser=False,
            is_verified=True,
        )
        profile = PropertyManagerProfile.objects.create(
            user=user,
            phone=data.get('phone') or '',
            middle_name=(data.get('middle_name') or '').strip(),
            status='approved',
            reviewed_at=timezone.now(),
        )
        property_ids = data.get('property_ids') or []
        if property_ids:
            profile.properties.set(Property.objects.filter(id__in=property_ids))
        out = PropertyManagerProfileSerializer(profile, context={'request': request})
        return Response(out.data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'], url_path='signup')
    def signup(self, request):
        """Public property manager self-registration (starts as pending)."""
        serializer = PropertyManagerSignupSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        User = get_user_model()
        email = data['email'].strip().lower()
        if User.objects.filter(email__iexact=email).exists():
            return Response(
                {'email': ['An account with this email already exists. Please sign in instead.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = User.objects.create_user(
            email=email,
            password=data['password'],
            first_name=data['first_name'].strip(),
            last_name=data['last_name'].strip(),
            role='property_manager',
            is_staff=False,
            is_superuser=False,
            is_verified=True,
        )
        profile = PropertyManagerProfile.objects.create(
            user=user,
            phone=(data.get('phone') or '').strip(),
            middle_name=(data.get('middle_name') or '').strip(),
            status='pending',
        )
        try:
            from .email_service import send_manager_signup_notification_to_admin
            send_manager_signup_notification_to_admin(profile.id)
        except Exception as e:
            logger.warning(f"Manager signup saved but admin email failed: {e}", exc_info=True)

        return Response({
            'status': 'pending',
            'message': 'Account created. Your request is pending admin approval.',
            'email': user.email,
        }, status=status.HTTP_201_CREATED)

    def partial_update(self, request, *args, **kwargs):
        self._deny_non_admin()
        profile = self.get_object()
        old_status = profile.status

        phone = request.data.get('phone')
        if phone is not None:
            profile.phone = phone
        if 'middle_name' in request.data:
            profile.middle_name = (request.data.get('middle_name') or '').strip()

        new_status = request.data.get('status')
        if new_status is not None:
            if new_status not in ('pending', 'approved', 'declined'):
                return Response({'error': 'Invalid status.'}, status=status.HTTP_400_BAD_REQUEST)
            profile.status = new_status
            if new_status in ('approved', 'declined'):
                profile.reviewed_at = timezone.now()
            if new_status == 'declined':
                profile.properties.clear()

        profile.save()

        if 'property_ids' in request.data:
            raw_ids = request.data.get('property_ids') or []
            profile.properties.set(Property.objects.filter(id__in=raw_ids))

        user = profile.user
        for field in ('first_name', 'last_name'):
            if field in request.data:
                setattr(user, field, request.data[field])
        user.save()

        if old_status != 'approved' and profile.status == 'approved':
            try:
                from .email_service import send_manager_approved_email
                send_manager_approved_email(profile.id)
            except Exception as e:
                logger.warning(f"Manager approved but email failed: {e}", exc_info=True)

        out = PropertyManagerProfileSerializer(profile, context={'request': request})
        return Response(out.data)


class PropertyMonthInputViewSet(viewsets.ModelViewSet):
    """Admin + property manager shared monthly Income / OpEx input rows."""
    serializer_class = PropertyMonthInputSerializer
    permission_classes = [IsAuthenticated]
    http_method_names = ['get', 'post', 'put', 'patch', 'head', 'options']

    def get_queryset(self):
        user = self.request.user
        qs = PropertyMonthInput.objects.select_related('property', 'property__financials', 'unit', 'updated_by')
        if is_admin_user(user):
            pass
        elif is_property_manager(user):
            allowed = filter_properties_for_user(Property.objects.all(), user)
            qs = qs.filter(property__in=allowed)
        else:
            return PropertyMonthInput.objects.none()

        prop = self.request.query_params.get('property')
        year = self.request.query_params.get('year')
        month = self.request.query_params.get('month')
        unit_label = self.request.query_params.get('unit_label')
        if prop:
            qs = qs.filter(property_id=prop)
        if year:
            qs = qs.filter(year=int(year))
        if month:
            qs = qs.filter(month=int(month))
        if unit_label:
            qs = qs.filter(unit_label=unit_label)
        return qs.order_by('-year', '-month', 'unit_label')

    def perform_create(self, serializer):
        user = self.request.user
        prop = serializer.validated_data['property']
        if is_property_manager(user) and not is_admin_user(user):
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
            if not allowed.exists():
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied('You cannot edit this property.')
        obj = serializer.save(updated_by=user)
        from .pnl_formulas import compute_for_month_input
        obj.property = Property.objects.select_related('financials').get(id=obj.property_id)
        obj.computed = compute_for_month_input(obj, include_performance=True)
        obj.save(update_fields=['computed', 'updated_at'])

    def perform_update(self, serializer):
        user = self.request.user
        prop = serializer.instance.property
        if is_property_manager(user) and not is_admin_user(user):
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
            if not allowed.exists():
                from rest_framework.exceptions import PermissionDenied
                raise PermissionDenied('You cannot edit this property.')
        obj = serializer.save(updated_by=user)
        from .pnl_formulas import compute_for_month_input
        obj.property = Property.objects.select_related('financials').get(id=obj.property_id)
        obj.computed = compute_for_month_input(obj, include_performance=True)
        obj.save(update_fields=['computed', 'updated_at'])

    @action(detail=False, methods=['put'], url_path='upsert')
    def upsert(self, request):
        """Create or update the month input for property + year + month + unit_label."""
        user = request.user
        if not (is_admin_user(user) or is_property_manager(user)):
            return Response({'error': 'Forbidden'}, status=status.HTTP_403_FORBIDDEN)

        prop_id = request.data.get('property')
        year = request.data.get('year')
        month = request.data.get('month')
        unit_label = (request.data.get('unit_label') or 'Door 1').strip() or 'Door 1'
        if not prop_id or not year or not month:
            return Response({'error': 'property, year, and month are required'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            prop = Property.objects.get(id=prop_id)
        except Property.DoesNotExist:
            return Response({'error': 'Property not found'}, status=status.HTTP_404_NOT_FOUND)

        if is_property_manager(user) and not is_admin_user(user):
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
            if not allowed.exists():
                return Response({'error': 'You cannot edit this property.'}, status=status.HTTP_403_FORBIDDEN)

        obj, _created = PropertyMonthInput.objects.get_or_create(
            property=prop,
            unit_label=unit_label,
            year=int(year),
            month=int(month),
            defaults={
                'income_lines': request.data.get('income_lines') or [],
                'opex_lines': request.data.get('opex_lines') or [],
                'financing_lines': request.data.get('financing_lines') or [],
                'updated_by': user,
            },
        )
        if not _created:
            if 'income_lines' in request.data:
                obj.income_lines = request.data.get('income_lines') or []
            if 'opex_lines' in request.data:
                obj.opex_lines = request.data.get('opex_lines') or []
            if 'financing_lines' in request.data:
                obj.financing_lines = request.data.get('financing_lines') or []
            obj.updated_by = user

        # Always recompute formulas from saved lines + property financials.
        from .pnl_formulas import compute_for_month_input
        # Ensure financials are available without an extra round-trip when possible.
        if not hasattr(obj.property, '_state') or 'financials' not in getattr(obj.property, '_prefetched_objects_cache', {}):
            try:
                obj.property = Property.objects.select_related('financials').get(id=obj.property_id)
            except Property.DoesNotExist:
                pass
        obj.computed = compute_for_month_input(obj, include_performance=True)
        obj.save()

        return Response(
            PropertyMonthInputSerializer(obj, context={'request': request}).data
        )


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def manager_me(request):
    """Current property manager profile and assigned properties."""
    user = request.user
    if is_admin_user(user):
        return Response({
            'role': 'admin',
            'managed_property_ids': list(Property.objects.values_list('id', flat=True)),
        })
    if not is_property_manager(user):
        return Response({'error': 'Not a property manager'}, status=status.HTTP_403_FORBIDDEN)
    profile = getattr(user, 'manager_profile', None)
    if not profile:
        return Response({
            'role': 'property_manager',
            'status': 'pending',
            'managed_property_ids': [],
            'phone': '',
        })
    return Response({
        'role': 'property_manager',
        'status': profile.status,
        'middle_name': profile.middle_name,
        'managed_property_ids': list(profile.properties.values_list('id', flat=True)),
        'phone': profile.phone,
        'user': {
            'id': user.id,
            'email': user.email,
            'first_name': user.first_name,
            'last_name': user.last_name,
        },
    })

class MaintenanceRequestViewSet(viewsets.ModelViewSet):
    queryset = MaintenanceRequest.objects.all()
    serializer_class = MaintenanceRequestSerializer
    
    def get_queryset(self):
        # vendor is read per row by the serializer (vendor_name): preload it in the same query.
        qs = MaintenanceRequest.objects.select_related('vendor').order_by('-created_at')
        if self.action != 'create':
            qs = filter_maintenance_for_user(qs, self.request.user)
        return qs

    def get_permissions(self):
        """
        Tenants submit maintenance while logged in; list/update require auth.
        Anonymous create is no longer allowed (prevents spoofing another unit).
        """
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        """Override to send email notifications when maintenance request is created."""
        user = self.request.user
        if is_staff_portal_user(user):
            maintenance_request = serializer.save()
        else:
            own = get_user_tenant(user)
            if not own:
                raise PermissionDenied('Only residents with a tenant profile can open tickets.')
            maintenance_request = serializer.save(tenant=own)
        
        # Send email notification to 
        try:
            run_async(send_maintenance_ticket_notification_to_manager, maintenance_request.id)
            logger.info(f"Maintenance ticket notification task submitted to Celery: background-thread")
        except Exception as e:
            logger.warning(f"Celery connection failed, using threading fallback for maintenance notification: {e}")
            send_maintenance_ticket_notification_to_manager(maintenance_request.id)
        
        # Send confirmation email to tenant
        try:
            run_async(send_maintenance_ticket_confirmation_to_tenant, maintenance_request.id)
            logger.info(f"Maintenance ticket confirmation task submitted to Celery: background-thread")
        except Exception as e:
            logger.warning(f"Celery connection failed, using threading fallback for maintenance confirmation: {e}")
            send_maintenance_ticket_confirmation_to_tenant(maintenance_request.id)
    
    def perform_update(self, serializer):
        """Override to handle status changes and comments, sending appropriate emails."""
        old_instance = self.get_object()
        old_status = old_instance.status
        old_updates = old_instance.updates or []
        old_visit = old_instance.scheduled_for

        # Residents may only append ticket comments — not assign vendors / change status.
        if not is_staff_portal_user(self.request.user):
            staff_only = {
                'vendor', 'scheduled_for', 'status', 'assigned_to', 'work_order_number',
                'estimated_cost', 'actual_cost', 'scope_of_work', 'completion_attachments',
                'priority', 'category', 'tenant',
            }
            blocked = staff_only.intersection(serializer.validated_data.keys())
            if blocked:
                raise PermissionDenied(
                    'Residents can add comments only. Staff assigns vendors and schedules visits.'
                )

        maintenance_request = serializer.save()
        new_status = maintenance_request.status
        new_updates = maintenance_request.updates or []
        if maintenance_request.scheduled_for and maintenance_request.scheduled_for != old_visit:
            from . import sms
            run_async(sms.maintenance_reminder, maintenance_request)

        # Detect status change and send email to tenant
        if old_status != new_status:
            update_message = None
            # Check if there's a status update message in the updates
            if new_updates:
                latest_update = new_updates[-1] if isinstance(new_updates, list) else None
                if latest_update and isinstance(latest_update, dict):
                    update_message = latest_update.get('message', '')
            
            try:
                run_async(send_maintenance_status_update_to_tenant, 
                    maintenance_request.id, old_status, new_status, update_message
                )
                logger.info(f"Maintenance status update task submitted to Celery: background-thread")
            except Exception as e:
                logger.warning(f"Celery connection failed, using threading fallback for status update: {e}")
                send_maintenance_status_update_to_tenant(maintenance_request.id, old_status, new_status, update_message)
        
        # Detect new comments (new items in updates array)
        if len(new_updates) > len(old_updates):
            # Find the new comment(s)
            new_comments = new_updates[len(old_updates):]
            for comment in new_comments:
                if isinstance(comment, dict):
                    comment_author = comment.get('author', 'Property Management')
                    comment_message = comment.get('message', '')
                    comment_date = comment.get('date', '')
                    
                    if comment_message:  # Only send if there's actual message content
                        try:
                            run_async(send_maintenance_comment_notification_to_tenant, 
                                maintenance_request.id, comment_author, comment_message, comment_date
                            )
                            logger.info(f"Maintenance comment notification task submitted to Celery: background-thread")
                        except Exception as e:
                            logger.warning(f"Celery connection failed, using threading fallback for comment notification: {e}")
                            send_maintenance_comment_notification_to_tenant(
                                maintenance_request.id, comment_author, comment_message, comment_date
                            )

def generate_notice_content(tenant, notice_type):
    """Generate notice content with tenant details auto-populated."""
    from datetime import datetime, timedelta
    
    today = datetime.now().strftime("%B %d, %Y")
    three_days_later = (datetime.now() + timedelta(days=3)).strftime("%B %d, %Y")
    
    if notice_type == "Rent Reminder":
        return f"""RENT PAYMENT REMINDER

Dear {tenant.name},

This is a friendly reminder that your rent payment for {tenant.property_unit} is due soon or may already be outstanding.

Account Details:
- Tenant Name: {tenant.name}
- Property Unit: {tenant.property_unit}
- Monthly Rent: ${tenant.rent_amount}
- Current Balance Due: ${tenant.balance}

Please submit payment through the tenant portal or your usual payment method. If you have already paid, please disregard this message and contact us with confirmation.

Thank you,
Neela Property Management Team
Date: {today}"""

    if notice_type == "Notice of Late Rent":
        return f"""RENT PAYMENT BALANCE

Dear {tenant.name},

This is a friendly reminder that we have not received your outstanding rent balance for {tenant.property_unit}.

Account Details:
- Tenant Name: {tenant.name}
- Property Unit: {tenant.property_unit}
- Monthly Rent: ${tenant.rent_amount}
- Current Balance Due: ${tenant.balance}

Please remit payment as soon as possible to avoid late fees and potential legal action.

Payment can be made via:
- Online portal
- Check (payable to Property Management)
- Electronic transfer

If you have already made payment, please disregard this notice and contact our office with payment confirmation.

Best regards,
Neela Property Management Team
Date: {today}"""
    
    elif notice_type == "3-Day Notice to Vacate":
        return f"""THREE (3) DAY NOTICE TO VACATE
Pursuant to Texas Property Code Section 24.005

TO: {tenant.name}
PROPERTY ADDRESS: {tenant.property_unit}
DATE: {today}

YOU ARE HEREBY NOTIFIED that you are indebted to the undersigned in the sum of ${tenant.balance} for rent and/or other charges due for the above-described premises.

DEMAND IS HEREBY MADE that you pay said sum within THREE (3) DAYS (excluding Saturdays, Sundays, and legal holidays) from the date of delivery of this notice or vacate and deliver up possession of the above-described premises which you currently hold and occupy.

If you fail to pay the amount due or vacate the premises within the time specified, legal proceedings will be instituted against you to recover possession of the premises, declare the lease forfeited, and recover rents and damages for the period of unlawful detention.

Landlord: Neela Property Management
Date of Notice: {today}
Date Possession Required: {three_days_later}

This notice is given pursuant to Texas Property Code Section 24.005."""
    
    elif notice_type == "30-Day Lease Termination":
        return f"""THIRTY (30) DAY NOTICE OF LEASE TERMINATION

TO: {tenant.name}
PROPERTY ADDRESS: {tenant.property_unit}
DATE: {today}

This letter serves as official notice that your lease agreement for the above property will terminate thirty (30) days from the date of this notice.

Lease Details:
- Tenant: {tenant.name}
- Property: {tenant.property_unit}
- Lease Start Date: {tenant.lease_start}
- Lease End Date: {tenant.lease_end}
- Outstanding Balance: ${tenant.balance}

You are required to vacate the premises and return all keys by the termination date. Any outstanding balance must be paid in full before or at move-out.

Move-Out Requirements:
1. Clean the premises thoroughly
2. Repair any damages (normal wear and tear excepted)
3. Return all keys and access devices
4. Provide forwarding address for security deposit return
5. Schedule final walk-through inspection

Please contact our office to schedule your move-out inspection.

Neela Property Management Team
Date: {today}"""
    
    elif notice_type == "Lease Violation Notice":
        return f"""LEASE VIOLATION NOTICE

TO: {tenant.name}
PROPERTY ADDRESS: {tenant.property_unit}
DATE: {today}

This notice is to inform you that you are in violation of your lease agreement.

Tenant Information:
- Name: {tenant.name}
- Property: {tenant.property_unit}
- Current Balance: ${tenant.balance}

Please rectify this situation within five (5) business days from the date of this notice. Failure to comply may result in further action, including lease termination and eviction proceedings.

If you have questions or need clarification, please contact our office immediately.

Neela Property Management Team
Date: {today}"""
    
    else:
        # Default template
        return f"""LEGAL NOTICE

TO: {tenant.name}
PROPERTY ADDRESS: {tenant.property_unit}
DATE: {today}

Outstanding Balance: ${tenant.balance}

Please contact Neela Property Management immediately to resolve this matter.

Neela Property Management Team"""


def _create_and_send_notice(tenant, notice_type):
    """Build notice PDF, save LegalDocument, email tenant. Returns (legal_doc, notice_email_sent)."""
    import base64

    notice_content = generate_notice_content(tenant, notice_type)

    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        rightMargin=72,
        leftMargin=72,
        topMargin=72,
        bottomMargin=18,
    )
    elements = []
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'CustomTitle',
        parent=styles['Heading1'],
        fontSize=16,
        textColor=colors.HexColor('#1e293b'),
        spaceAfter=30,
        alignment=1,
    )
    elements.append(Paragraph(notice_type.upper(), title_style))
    elements.append(Spacer(1, 0.3 * inch))

    for para in notice_content.split('\n\n'):
        if para.strip():
            elements.append(Paragraph(para.strip().replace('\n', '<br/>'), styles['Normal']))
            elements.append(Spacer(1, 0.15 * inch))

    doc.build(elements)
    buffer.seek(0)

    filename = f'notice_{tenant.id}_{timezone.now().strftime("%Y%m%d_%H%M%S")}.pdf'
    legal_doc = LegalDocument.objects.create(
        tenant=tenant,
        type=notice_type,
        generated_content=notice_content,
        status='Sent',
        delivery_method='Email',
    )
    legal_doc.pdf_file.save(filename, ContentFile(buffer.getvalue()))
    legal_doc.save()

    notice_email_sent = False
    try:
        pdf_bytes_b64 = base64.b64encode(buffer.getvalue()).decode('utf-8')
        try:
            run_async(send_notice_to_tenant, legal_doc.id, pdf_bytes_b64=pdf_bytes_b64)
            notice_email_sent = True
        except Exception:
            send_notice_to_tenant(legal_doc.id, pdf_bytes_b64=pdf_bytes_b64)
            notice_email_sent = True
    except Exception as e:
        logger.error(f'Failed to send notice email: {e}')

    return legal_doc, notice_email_sent


class LeaseTemplateViewSet(viewsets.ModelViewSet):
    queryset = LeaseTemplate.objects.all()
    serializer_class = LeaseTemplateSerializer
    permission_classes = [IsAuthenticated]
    parser_classes = [parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        # PMs may list/retrieve templates (and version PDF preview) to generate leases;
        # only admin creates/edits templates and configures signing fields.
        read_actions = (
            'list', 'retrieve', 'versions', 'version_pdf',
        )
        if self.action in read_actions:
            if not is_staff_portal_user(request.user):
                raise PermissionDenied('Lease templates require staff access.')
            return
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can create or edit lease templates.')

    @action(detail=True, methods=['get', 'post'], url_path='versions')
    def versions(self, request, pk=None):
        """
        GET  — list template versions
        POST — upload a PDF to create a new draft version (optional copy_fields_from)
        """
        from .models import DocumentField, DocumentTemplateVersion
        from .serializers import DocumentTemplateVersionSerializer
        import hashlib
        import fitz

        template = self.get_object()

        if request.method == 'GET':
            qs = template.versions.prefetch_related('fields').all()
            ser = DocumentTemplateVersionSerializer(
                qs, many=True, context={'request': request}
            )
            return Response(ser.data)

        upload = request.FILES.get('pdf') or request.FILES.get('file')
        if not upload:
            return Response(
                {'error': 'PDF file required (field name: pdf)'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        pdf_bytes = upload.read()
        if not pdf_bytes:
            return Response({'error': 'Empty PDF'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            doc = fitz.open(stream=pdf_bytes, filetype='pdf')
            page_count = doc.page_count
            doc.close()
        except Exception as e:
            return Response(
                {'error': f'Invalid PDF: {e}'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        file_hash = hashlib.sha256(pdf_bytes).hexdigest()
        last = template.versions.order_by('-version_number').first()
        next_num = (last.version_number + 1) if last else 1

        version = DocumentTemplateVersion(
            lease_template=template,
            version_number=next_num,
            status=DocumentTemplateVersion.STATUS_DRAFT,
            file_hash=file_hash,
            page_count=page_count,
        )
        safe_name = re.sub(r'[^\w.\-]+', '_', upload.name or f'template_v{next_num}.pdf')
        if not safe_name.lower().endswith('.pdf'):
            safe_name += '.pdf'
        version.pdf_file.save(safe_name, ContentFile(pdf_bytes), save=False)
        version.save()

        # Optionally copy fields from a prior version
        copy_from = request.data.get('copy_fields_from') or request.query_params.get('copy_fields_from')
        source = None
        if copy_from:
            source = template.versions.filter(id=copy_from).first()
        if source is None:
            source = template.versions.filter(
                status=DocumentTemplateVersion.STATUS_PUBLISHED
            ).order_by('-version_number').first()
        if source and source.id != version.id:
            for f in source.fields.all():
                DocumentField.objects.create(
                    template_version=version,
                    field_key=f.field_key,
                    field_type=f.field_type,
                    label=f.label,
                    page_number=f.page_number,
                    x=f.x,
                    y=f.y,
                    width=f.width,
                    height=f.height,
                    required=f.required,
                    signer_role=f.signer_role,
                    stamp=f.stamp,
                )

        ser = DocumentTemplateVersionSerializer(version, context={'request': request})
        return Response(ser.data, status=status.HTTP_201_CREATED)

    @action(
        detail=True,
        methods=['get'],
        url_path=r'versions/(?P<vid>[^/.]+)/pdf',
    )
    def version_pdf(self, request, pk=None, vid=None):
        """Auth'd inline PDF preview for a template version (blob-friendly)."""
        from pathlib import Path

        from .models import DocumentTemplateVersion

        template = self.get_object()
        try:
            version = template.versions.get(pk=vid)
        except DocumentTemplateVersion.DoesNotExist:
            return Response({'error': 'Version not found'}, status=status.HTTP_404_NOT_FOUND)

        def _branded_neela_asset() -> bytes | None:
            """Packaged letterhead PDF shipped with the app (fast, reliable)."""
            from .nci_lease import PDF_PATH, is_nci_template

            if is_nci_template(template):
                return PDF_PATH.read_bytes()
            name = (template.name or '').lower()
            if 'neela' not in name and 'neela texas' not in name:
                return None
            asset = Path(__file__).resolve().parent / 'lease_assets' / 'neela_texas_lease_template.pdf'
            try:
                if asset.is_file():
                    return asset.read_bytes()
            except Exception as e:
                logger.warning('Could not read branded lease asset: %s', e)
            return None

        pdf_bytes = None
        if version.pdf_file:
            # Prefer packaged Neela letterhead for Neela-named templates (fast, reliable)
            # before any Cloudinary round-trip.
            branded = _branded_neela_asset()
            if branded:
                pdf_bytes = branded
            else:
                pdf_bytes = read_filefield_bytes(version.pdf_file)

        if not pdf_bytes:
            pdf_bytes = _branded_neela_asset()

        if not pdf_bytes:
            return Response(
                {
                    'error': (
                        'This template version has no PDF file available. '
                        'Upload a PDF for this version, or run seed_texas_template_version --force.'
                    )
                },
                status=status.HTTP_404_NOT_FOUND,
            )

        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        response['Content-Disposition'] = (
            f'inline; filename="template_{template.id}_v{version.version_number}.pdf"'
        )
        response['X-Content-Type-Options'] = 'nosniff'
        response['Cache-Control'] = 'private, max-age=60'
        return response

    @action(
        detail=True,
        methods=['get', 'put'],
        url_path=r'versions/(?P<vid>[^/.]+)/fields',
    )
    def version_fields(self, request, pk=None, vid=None):
        """GET fields / PUT replace field set (draft versions only for PUT)."""
        from .models import DocumentField, DocumentTemplateVersion
        from .serializers import DocumentFieldSerializer, DocumentTemplateVersionSerializer

        template = self.get_object()
        try:
            version = template.versions.get(pk=vid)
        except DocumentTemplateVersion.DoesNotExist:
            return Response({'error': 'Version not found'}, status=status.HTTP_404_NOT_FOUND)

        if request.method == 'GET':
            ser = DocumentFieldSerializer(version.fields.all(), many=True)
            return Response(ser.data)

        if version.status != DocumentTemplateVersion.STATUS_DRAFT:
            return Response(
                {'error': 'Only draft versions can be edited. Publish creates an immutable snapshot; upload a new version to change fields.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        payload = request.data
        if isinstance(payload, dict) and 'fields' in payload:
            payload = payload['fields']
        if not isinstance(payload, list):
            return Response(
                {'error': 'Body must be a JSON array of fields (or {fields: [...]})'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        version.fields.all().delete()
        created = []
        for item in payload:
            if not isinstance(item, dict):
                continue
            key = (item.get('field_key') or item.get('id') or '').strip()
            if not key:
                continue
            ftype = item.get('field_type') or item.get('type') or DocumentField.TYPE_SIGNATURE
            # Map signing UI types → DocumentField types
            if ftype == 'signature':
                ftype = DocumentField.TYPE_SIGNATURE
            elif ftype in ('date',):
                ftype = DocumentField.TYPE_DATE
            elif ftype in ('initials',):
                ftype = DocumentField.TYPE_INITIALS
            elif ftype in ('checkbox',):
                ftype = DocumentField.TYPE_CHECKBOX
            elif ftype in ('text',):
                ftype = DocumentField.TYPE_TEXT
            role = item.get('signer_role') or DocumentField.ROLE_TENANT
            created.append(
                DocumentField(
                    template_version=version,
                    field_key=key,
                    field_type=ftype,
                    label=(item.get('label') or key.replace('_', ' ').title())[:255],
                    page_number=max(1, int(item.get('page_number') or item.get('page') or 1)),
                    x=float(item.get('x', 0)),
                    y=float(item.get('y', 0)),
                    width=float(item.get('width', 0.2)),
                    height=float(item.get('height', 0.04)),
                    required=bool(item.get('required', True)),
                    signer_role=role,
                    stamp=bool(item['stamp']) if 'stamp' in item else True,
                )
            )
        DocumentField.objects.bulk_create(created)
        ser = DocumentTemplateVersionSerializer(
            version, context={'request': request}
        )
        return Response(ser.data)

    @action(
        detail=True,
        methods=['post'],
        url_path=r'versions/(?P<vid>[^/.]+)/suggest_fields',
        permission_classes=[IsAuthenticated],
    )
    def suggest_version_fields(self, request, pk=None, vid=None):
        """
        Suggest signature/date/initials placements for an uploaded (or draft) PDF.
        Label search first; Gemini fills gaps when configured. Does not persist —
        Place fields UI applies suggestions for staff review before Save.
        """
        from .lease_suggest_fields import suggest_signing_fields
        from .models import DocumentTemplateVersion

        template = self.get_object()
        try:
            version = template.versions.get(pk=vid)
        except DocumentTemplateVersion.DoesNotExist:
            return Response({'error': 'Version not found'}, status=status.HTTP_404_NOT_FOUND)

        if not version.pdf_file:
            return Response(
                {'error': 'This version has no PDF to analyze.', 'fields': [], 'source': 'none'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            pdf_bytes = read_filefield_bytes(version.pdf_file)
        except Exception as e:
            logger.warning('suggest_version_fields read failed: %s', e)
            return Response(
                {'error': f'Could not read PDF: {e}', 'fields': [], 'source': 'none'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not pdf_bytes:
            return Response(
                {'error': 'PDF was empty.', 'fields': [], 'source': 'none'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        result = suggest_signing_fields(pdf_bytes)
        return Response(result, status=status.HTTP_200_OK)

    @action(
        detail=True,
        methods=['post'],
        url_path=r'versions/(?P<vid>[^/.]+)/publish',
    )
    def publish_version(self, request, pk=None, vid=None):
        """Publish a draft version (archives prior published versions of this template)."""
        from .models import DocumentTemplateVersion
        from .serializers import DocumentTemplateVersionSerializer

        template = self.get_object()
        try:
            version = template.versions.get(pk=vid)
        except DocumentTemplateVersion.DoesNotExist:
            return Response({'error': 'Version not found'}, status=status.HTTP_404_NOT_FOUND)

        if version.status == DocumentTemplateVersion.STATUS_PUBLISHED:
            return Response(
                DocumentTemplateVersionSerializer(version, context={'request': request}).data
            )
        if version.status != DocumentTemplateVersion.STATUS_DRAFT:
            return Response(
                {'error': 'Only draft versions can be published'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if not version.pdf_file:
            return Response(
                {'error': 'Version has no PDF'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        template.versions.filter(status=DocumentTemplateVersion.STATUS_PUBLISHED).update(
            status=DocumentTemplateVersion.STATUS_ARCHIVED
        )
        version.status = DocumentTemplateVersion.STATUS_PUBLISHED
        version.published_at = timezone.now()
        version.save(update_fields=['status', 'published_at'])

        return Response(
            DocumentTemplateVersionSerializer(version, context={'request': request}).data
        )


class LegalDocumentViewSet(viewsets.ModelViewSet):
    queryset = LegalDocument.objects.all()
    serializer_class = LegalDocumentSerializer
    permission_classes = [IsAuthenticated]  # Require authentication for legal documents

    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context
    
    def get_queryset(self):
        # template_version is read per row by the serializer (template_id): preload it.
        queryset = LegalDocument.objects.select_related('tenant', 'template_version').all()
        queryset = filter_legal_documents_for_user(queryset, self.request.user)
        tenant_id = self.request.query_params.get('tenant')
        if tenant_id:
            queryset = queryset.filter(tenant_id=tenant_id)
        status_param = (self.request.query_params.get('status') or '').strip()
        if status_param:
            queryset = queryset.filter(status__iexact=status_param)
        type_param = (self.request.query_params.get('type') or '').strip()
        if type_param:
            queryset = queryset.filter(type__icontains=type_param)
        # Fully executed leases library: only docs that still have a PDF on file
        if (self.request.query_params.get('has_pdf') or '').lower() in ('1', 'true', 'yes'):
            queryset = queryset.exclude(pdf_file='').exclude(pdf_file__isnull=True)
        return queryset.order_by('-signed_at', '-created_at')

    @action(detail=True, methods=['get'], url_path='signing_metadata', permission_classes=[AllowAny])
    def signing_metadata(self, request, pk=None):
        """
        Return metadata required for in-house e-signing.
        Requires owning-tenant login, admin, or a valid ?token= signing link.
        """
        try:
            legal_doc = LegalDocument.objects.select_related('tenant').get(pk=pk)
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        raw_token = request.query_params.get('token') or request.data.get('token')
        if not user_can_access_legal_document(request.user, legal_doc, raw_token=raw_token):
            return Response({'error': 'Access denied'}, status=status.HTTP_403_FORBIDDEN)

        if not legal_doc.pdf_file:
            return Response({'error': 'No PDF file available for this document'}, status=status.HTTP_400_BAD_REQUEST)

        request_obj = request._request if hasattr(request, '_request') else request
        pdf_proxy_url = request_obj.build_absolute_uri(f"/api/legal-documents/{legal_doc.id}/pdf/")
        if raw_token and get_valid_signing_token(raw_token):
            sep = '&' if '?' in pdf_proxy_url else '?'
            pdf_proxy_url = f"{pdf_proxy_url}{sep}token={raw_token}"

        fields = []
        if (legal_doc.type or '').lower() == 'lease agreement':
            from .lease_signing import fields_for_role, landlord_signing_fields, tenant_signing_fields
            link = get_valid_signing_token(raw_token)
            if link and link.legal_document_id == legal_doc.id:
                fields = fields_for_role(link.role, legal_doc=legal_doc)
            elif not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
                # Residents only ever see their own signature fields.
                fields = fields_for_role('tenant', legal_doc=legal_doc)
            # Prefer frozen template version fields; else full tenant+landlord fallback map
            elif getattr(legal_doc, 'template_version_id', None):
                fields = fields_for_role('tenant', legal_doc=legal_doc) + fields_for_role(
                    'landlord', legal_doc=legal_doc
                )
            else:
                fields = tenant_signing_fields() + landlord_signing_fields()

        return Response(
            {
                "id": legal_doc.id,
                "tenant_id": legal_doc.tenant_id,
                "type": legal_doc.type,
                "status": legal_doc.status,
                "pdf_url": pdf_proxy_url,
                "fields": fields,
            },
            status=status.HTTP_200_OK,
        )

    @action(detail=True, methods=['post'], url_path='submit_signed', permission_classes=[AllowAny])
    def submit_signed(self, request, pk=None):
        """
        Submit filled form values and field definitions; stamp them onto the PDF.
        Requires owning-tenant login, admin, or a valid signing token.
        Body: { "values": { field_id: value }, "fields": [ ... ], optional "token": "..." }
        """
        try:
            legal_doc = LegalDocument.objects.select_related('tenant').get(pk=pk)
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        raw_token = request.data.get('token') or request.query_params.get('token')
        if not user_can_access_legal_document(request.user, legal_doc, raw_token=raw_token):
            return Response({'error': 'Access denied'}, status=status.HTTP_403_FORBIDDEN)

        if not legal_doc.pdf_file:
            return Response({'error': 'No PDF file available'}, status=status.HTTP_400_BAD_REQUEST)

        if legal_doc.status == STATUS_VOIDED:
            return Response({'error': VOIDED_LEASE_MESSAGE}, status=status.HTTP_410_GONE)

        values = request.data.get('values')
        fields = request.data.get('fields')
        if not isinstance(values, dict):
            return Response({'error': 'values must be an object'}, status=status.HTTP_400_BAD_REQUEST)
        if not isinstance(fields, list):
            return Response({'error': 'fields must be an array'}, status=status.HTTP_400_BAD_REQUEST)

        # Bypass cache so we stamp the latest bytes (not a stale preview copy).
        pdf_bytes = read_legal_document_pdf_bytes(legal_doc, use_cache=False)
        if not pdf_bytes:
            return Response({'error': 'Could not retrieve PDF'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        from .lease_signing import (
            STATUS_AWAITING_LANDLORD,
            STATUS_AWAITING_OCCUPANT,
            STATUS_SIGNED,
            complete_landlord_signature,
            complete_occupant_signature,
            complete_tenant_signature,
            fields_for_role,
            stamp_and_save,
        )
        from .models import LeaseSigningToken as LST

        signing_token = get_valid_signing_token(raw_token)
        if signing_token and signing_token.legal_document_id == legal_doc.id:
            party = signing_token.role or LST.ROLE_TENANT
        elif not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            # A resident's own login can only ever sign as the tenant.
            party = LST.ROLE_TENANT
        elif legal_doc.status == STATUS_AWAITING_LANDLORD and bool(values.get('landlord_signature')):
            party = LST.ROLE_LANDLORD
        elif legal_doc.status == STATUS_AWAITING_OCCUPANT and bool(values.get('occupant_signature')):
            party = LST.ROLE_OCCUPANT
        else:
            party = LST.ROLE_TENANT

        if party not in (LST.ROLE_TENANT, LST.ROLE_OCCUPANT, LST.ROLE_LANDLORD):
            raise PermissionDenied('This link cannot be used to sign the lease.')

        post_tenant = (STATUS_AWAITING_OCCUPANT, STATUS_AWAITING_LANDLORD, STATUS_SIGNED)
        if party == LST.ROLE_TENANT and legal_doc.status in post_tenant:
            return Response({'error': 'Tenant has already signed this lease.'}, status=status.HTTP_400_BAD_REQUEST)
        if party == LST.ROLE_OCCUPANT and legal_doc.status != STATUS_AWAITING_OCCUPANT:
            return Response({'error': 'Tenant must sign before the occupant.'}, status=status.HTTP_400_BAD_REQUEST)
        if party == LST.ROLE_LANDLORD and legal_doc.status != STATUS_AWAITING_LANDLORD:
            return Response({'error': 'Prior parties must sign before the landlord.'}, status=status.HTTP_400_BAD_REQUEST)

        from .lease_service import build_lease_pdf_filename
        if party == LST.ROLE_LANDLORD:
            party_prefix = 'Landlord_Signed_Lease'
        elif party == LST.ROLE_OCCUPANT:
            party_prefix = 'Occupant_Signed_Lease'
        else:
            party_prefix = 'Tenant_Signed_Lease'
        filename = build_lease_pdf_filename(legal_doc.tenant, prefix=party_prefix)
        try:
            from .lease_signing import limit_to_own_fields, merge_stamp_fields
            fields, values = limit_to_own_fields(party, legal_doc, fields, values)
            stamp_fields = merge_stamp_fields(fields_for_role(party, legal_doc=legal_doc), fields)
            stamp_and_save(legal_doc, pdf_bytes, stamp_fields, values, filename)
        except Exception as e:
            logger.error(f"Error stamping PDF: {e}", exc_info=True)
            return Response({'error': f'Failed to stamp PDF: {str(e)}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

        request_obj = request._request if hasattr(request, '_request') else request
        audit = {
            'signed_at': timezone.now().isoformat(),
            'tenant_id': legal_doc.tenant_id,
            'party': party,
            'ip': request_obj.META.get('REMOTE_ADDR'),
            'user_agent': (request_obj.META.get('HTTP_USER_AGENT') or '')[:500],
        }

        pdf_qs = f"?token={raw_token}" if raw_token else ""
        pdf_url = request_obj.build_absolute_uri(
            f"/api/legal-documents/{legal_doc.id}/pdf/{pdf_qs}"
        )

        def _mark_auth_token_used():
            if signing_token and signing_token.legal_document_id == legal_doc.id:
                signing_token.used_at = timezone.now()
                signing_token.save(update_fields=['used_at'])

        if party == LST.ROLE_TENANT:
            complete_tenant_signature(legal_doc, audit)
            _mark_auth_token_used()
            serializer = self.get_serializer(legal_doc)
            data = dict(serializer.data)
            data['pdf_url'] = pdf_url
            data['status'] = legal_doc.status
            data['message'] = (
                'Tenant signature recorded. The adult occupant has been emailed to sign next.'
                if legal_doc.status == STATUS_AWAITING_OCCUPANT
                else 'Tenant signature recorded. Landlord has been notified to counter-sign.'
            )
            return Response(data, status=status.HTTP_200_OK)

        if party == LST.ROLE_OCCUPANT:
            complete_occupant_signature(legal_doc, audit)
            _mark_auth_token_used()
            serializer = self.get_serializer(legal_doc)
            data = dict(serializer.data)
            data['pdf_url'] = pdf_url
            data['status'] = STATUS_AWAITING_LANDLORD
            data['message'] = 'Occupant signature recorded. Landlord has been notified to counter-sign.'
            return Response(data, status=status.HTTP_200_OK)

        complete_landlord_signature(legal_doc, audit)
        _mark_auth_token_used()
        serializer = self.get_serializer(legal_doc)
        data = dict(serializer.data)
        data['pdf_url'] = pdf_url
        data['signed_at'] = legal_doc.signed_at.isoformat() if legal_doc.signed_at else None
        data['status'] = STATUS_SIGNED
        return Response(data, status=status.HTTP_200_OK)

    @action(detail=False, methods=['post'], url_path='upload_for_signing', permission_classes=[IsAuthenticated])
    def upload_for_signing(self, request):
        """
        Upload an existing unsigned lease PDF for a tenant, create a draft
        DocumentTemplateVersion under the Ad-hoc Uploads template, and a Draft
        LegalDocument ready for field placement + send_lease_inhouse.
        """
        import hashlib
        import fitz
        from .activity import ensure_adhoc_lease_template, log_activity, sync_tenant_lease_status
        from .models import DocumentTemplateVersion

        tenant_id = request.data.get('tenant_id') or request.data.get('tenant')
        upload = request.FILES.get('pdf') or request.FILES.get('file')
        if not tenant_id:
            return Response({'error': 'tenant_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        if not upload:
            return Response({'error': 'PDF file required (field name: pdf)'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            tenant = Tenant.objects.get(pk=tenant_id)
        except Tenant.DoesNotExist:
            return Response({'error': 'Tenant not found'}, status=status.HTTP_404_NOT_FOUND)

        if not user_can_manage_tenant_lease(request.user, tenant):
            raise PermissionDenied('You do not have access to upload a lease for this tenant.')

        pdf_bytes = upload.read()
        if not pdf_bytes:
            return Response({'error': 'Empty PDF'}, status=status.HTTP_400_BAD_REQUEST)

        try:
            doc = fitz.open(stream=pdf_bytes, filetype='pdf')
            page_count = doc.page_count
            doc.close()
        except Exception as e:
            return Response({'error': f'Invalid PDF: {e}'}, status=status.HTTP_400_BAD_REQUEST)

        kind = (request.data.get('kind') or LegalDocument.KIND_ORIGINAL).strip().lower()
        if kind not in (
            LegalDocument.KIND_ORIGINAL,
            LegalDocument.KIND_RENEWAL,
            LegalDocument.KIND_AMENDMENT,
        ):
            kind = LegalDocument.KIND_ORIGINAL
        parent_id = request.data.get('parent_document_id') or request.data.get('parent_document')
        parent = None
        if parent_id:
            parent = LegalDocument.objects.filter(pk=parent_id, tenant=tenant).first()

        # Void prior active drafts / in-flight leases for this tenant (same as regenerate)
        prior = LegalDocument.objects.filter(
            tenant=tenant,
            type__iexact='Lease Agreement',
        ).exclude(status__in=['Signed', STATUS_VOIDED])
        for old in prior:
            old.status = STATUS_VOIDED
            old.save(update_fields=['status'])

        tpl = ensure_adhoc_lease_template()
        last = tpl.versions.order_by('-version_number').first()
        next_num = (last.version_number + 1) if last else 1
        file_hash = hashlib.sha256(pdf_bytes).hexdigest()
        version = DocumentTemplateVersion(
            lease_template=tpl,
            version_number=next_num,
            status=DocumentTemplateVersion.STATUS_DRAFT,
            file_hash=file_hash,
            page_count=page_count,
        )
        safe_name = re.sub(r'[^\w.\-]+', '_', upload.name or f'adhoc_{tenant.id}.pdf')
        if not safe_name.lower().endswith('.pdf'):
            safe_name += '.pdf'
        version.pdf_file.save(safe_name, ContentFile(pdf_bytes), save=False)
        version.save()

        # Also store a copy on the legal document for signing/download
        legal = LegalDocument(
            tenant=tenant,
            type='Lease Agreement',
            generated_content=(
                f'Uploaded unsigned lease PDF for portal e-sign '
                f'({safe_name}, {page_count} page(s)). '
                f'Place signature fields, then send for signing.'
            ),
            status='Draft',
            delivery_method=None,
            kind=kind,
            parent_document=parent,
            template_version=version,
        )
        legal.pdf_file.save(safe_name, ContentFile(pdf_bytes), save=False)
        legal.save()

        sync_tenant_lease_status(tenant, 'Draft')
        log_activity(
            action='lease_uploaded_for_signing',
            summary=f'Uploaded unsigned lease PDF for {tenant.name}',
            actor=request.user,
            tenant=tenant,
            legal_document=legal,
            metadata={'version_id': version.id, 'template_id': tpl.id, 'kind': kind},
        )

        serializer = self.get_serializer(legal)
        data = dict(serializer.data)
        data['template_id'] = tpl.id
        data['template_version_id'] = version.id
        data['page_count'] = page_count
        data['message'] = (
            'PDF uploaded. Place signature fields on the document, save, then Send Lease.'
        )
        return Response(data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['get'], url_path='expiring', permission_classes=[IsAuthenticated])
    def expiring(self, request):
        """Tenants whose lease_end falls within the next N days (default 90)."""
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Staff access required.')
        try:
            days = int(request.query_params.get('days') or 90)
        except (TypeError, ValueError):
            days = 90
        days = max(1, min(days, 365))
        today = timezone.now().date()
        end = today + timedelta(days=days)
        qs = get_tenant_queryset_for_user(
            Tenant.objects.filter(
                status__in=['Active', 'Approved'],
                archived_at__isnull=True,
                lease_end__isnull=False,
                lease_end__gte=today,
                lease_end__lte=end,
            ).order_by('lease_end'),
            request.user,
        )
        ser = TenantListSerializer(qs, many=True, context={'request': request})
        return Response({'days': days, 'count': qs.count(), 'results': ser.data})

    @action(detail=True, methods=['post'], url_path='create_renewal', permission_classes=[IsAuthenticated])
    def create_renewal(self, request, pk=None):
        """Clone lease options with new dates and generate a renewal lease PDF.

        Does NOT overwrite the live tenant lease dates/rent until the renewal is fully signed.
        """
        from .activity import log_activity
        from datetime import datetime as dt

        legal_doc = self.get_object()
        if not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            raise PermissionDenied('You do not have access to renew this lease.')
        tenant = legal_doc.tenant
        start_s = (request.data.get('lease_start') or '').strip()
        end_s = (request.data.get('lease_end') or '').strip()
        rent = request.data.get('rent_amount')
        email_tenant = str(request.data.get('email_tenant') or '').lower() in ('1', 'true', 'yes')
        try:
            new_start = dt.strptime(start_s, '%Y-%m-%d').date() if start_s else (tenant.lease_end or timezone.now().date())
        except ValueError:
            return Response({'error': 'lease_start must be YYYY-MM-DD'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            if end_s:
                new_end = dt.strptime(end_s, '%Y-%m-%d').date()
            else:
                new_end = new_start.replace(year=new_start.year + 1)
        except ValueError:
            return Response({'error': 'lease_end must be YYYY-MM-DD'}, status=status.HTTP_400_BAD_REQUEST)

        renewal = _create_renewal_draft(
            legal_doc,
            new_start=new_start,
            new_end=new_end,
            rent=rent,
            actor=request.user,
            email_tenant=email_tenant,
        )
        log_activity(
            action='lease_renewal_created',
            summary=f'Renewal draft created for {tenant.name}',
            actor=request.user,
            tenant=tenant,
            legal_document=renewal,
            metadata={'parent_id': legal_doc.id},
        )
        return Response(self.get_serializer(renewal).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='create_amendment', permission_classes=[IsAuthenticated])
    def create_amendment(self, request, pk=None):
        """Generate an amendment lease draft linked to the parent executed lease."""
        from .activity import log_activity, sync_tenant_lease_status

        legal_doc = self.get_object()
        if not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            raise PermissionDenied('You do not have access to amend this lease.')
        tenant = legal_doc.tenant
        note = (request.data.get('note') or request.data.get('amendment_note') or '').strip()
        app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
        opts = dict(app.get('leaseOptions') or {})
        if note:
            prev = (opts.get('specialTermsNote') or '').strip()
            opts['specialTermsNote'] = (prev + '\n\n' if prev else '') + f'AMENDMENT: {note}'
            app['leaseOptions'] = opts
            tenant.application_data = app
            tenant.save(update_fields=['application_data'])

        LegalDocument.objects.filter(
            tenant=tenant, type__iexact='Lease Agreement'
        ).exclude(status__in=['Signed', STATUS_VOIDED]).exclude(pk=legal_doc.pk).update(status=STATUS_VOIDED)

        pdf_buffer, filled_content = generate_lease_pdf(tenant)
        if note:
            filled_content = f'LEASE AMENDMENT\n{note}\n\n' + (filled_content or '')
        amendment = LegalDocument(
            tenant=tenant,
            type='Lease Agreement',
            generated_content=filled_content,
            status='Draft',
            kind=LegalDocument.KIND_AMENDMENT,
            parent_document=legal_doc if legal_doc.status == 'Signed' else legal_doc.parent_document or legal_doc,
        )
        fname = f"Amendment_Lease_{tenant.name.replace(' ', '_')}_{timezone.now().date().isoformat()}.pdf"
        amendment.pdf_file.save(fname, ContentFile(pdf_buffer.getvalue()), save=False)
        amendment.save()
        sync_tenant_lease_status(tenant, 'Draft')
        log_activity(
            action='lease_amendment_created',
            summary=f'Amendment draft created for {tenant.name}',
            actor=request.user,
            tenant=tenant,
            legal_document=amendment,
            metadata={'parent_id': legal_doc.id, 'note': note},
        )
        return Response(self.get_serializer(amendment).data, status=status.HTTP_201_CREATED)

    @action(detail=False, methods=['post'])
    def generate_lease(self, request):
        """Generate lease PDF for a tenant (admin or assigned property manager)."""
        tenant_id = request.data.get('tenant_id')
        template_id = request.data.get('template_id')
        custom_content = request.data.get('custom_content')  # Optional custom content
        fill_values = request.data.get('fill_values')
        if not isinstance(fill_values, list):
            fill_values = [] if request.data.get('is_notice') else None
        
        if not tenant_id:
            return Response(
                {'error': 'tenant_id is required'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            tenant = Tenant.objects.get(id=tenant_id)
        except Tenant.DoesNotExist:
            return Response(
                {'error': 'Tenant not found'},
                status=status.HTTP_404_NOT_FOUND
            )

        if not user_can_manage_tenant_lease(request.user, tenant):
            raise PermissionDenied('You do not have access to generate a lease for this tenant.')

        replace_doc = None
        replace_id = request.data.get('replace_document_id')
        if replace_id:
            replace_doc = LegalDocument.objects.filter(
                id=replace_id, tenant=tenant, type='Lease Agreement'
            ).first()
            if not replace_doc:
                return Response({'error': 'The lease to replace was not found.'}, status=status.HTTP_404_NOT_FOUND)
            if replace_doc.status == 'Signed':
                return Response(
                    {'error': 'This lease is already fully signed and cannot be regenerated.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
        
        template = None
        if template_id:
            try:
                template = LeaseTemplate.objects.get(id=template_id)
            except LeaseTemplate.DoesNotExist:
                return Response(
                    {'error': 'Template not found'},
                    status=status.HTTP_404_NOT_FOUND
                )
        
        try:
            # Generate PDF - use custom content if provided, otherwise generate from template
            if fill_values is not None:
                pdf_buffer, filled_content = generate_lease_pdf(
                    tenant, template, fill_values=fill_values,
                    sign_landlord=bool(request.data.get('sign_landlord')),
                )
            elif custom_content:
                # Text edits must not drop the branded Neela letterhead PDF for
                # residential leases — always prefer generate_lease_pdf (branded fill).
                tpl_name = (template.name or '').lower() if template else ''
                is_notice_like = any(
                    x in tpl_name
                    for x in ('termination', 'notice', 'authorization', 'application', 'quit', 'pay or')
                )
                if template and not is_notice_like:
                    pdf_buffer, _branded_text = generate_lease_pdf(tenant, template)
                    filled_content = custom_content
                else:
                    buffer = BytesIO()
                    doc = SimpleDocTemplate(buffer, pagesize=letter,
                                           rightMargin=72, leftMargin=72,
                                           topMargin=72, bottomMargin=18)
                    elements = []
                    styles = getSampleStyleSheet()
                    title_style = ParagraphStyle(
                        'CustomTitle',
                        parent=styles['Heading1'],
                        fontSize=16,
                        textColor=colors.HexColor('#1e293b'),
                        spaceAfter=30,
                        alignment=1,
                    )
                    if not template:
                        elements.append(Paragraph("RESIDENTIAL LEASE AGREEMENT", title_style))
                        elements.append(Spacer(1, 0.2*inch))
                    paragraphs = custom_content.split('\n\n')
                    for para in paragraphs:
                        if para.strip():
                            para = para.strip().replace('\n', '<br/>')
                            elements.append(Paragraph(para, styles['Normal']))
                            elements.append(Spacer(1, 0.1*inch))
                    doc.build(elements)
                    buffer.seek(0)
                    filled_content = custom_content
                    pdf_buffer = buffer
            else:
                # Generate PDF from template
                pdf_buffer, filled_content = generate_lease_pdf(tenant, template)
            
            # Save document (freeze published template version for signing fields)
            legal_doc = save_lease_document(
                tenant, pdf_buffer, filled_content, template=template
            )

            if replace_doc:
                from .models import LeaseSigningToken
                replace_doc.status = STATUS_VOIDED
                replace_doc.save(update_fields=['status'])
                LeaseSigningToken.objects.filter(
                    legal_document=replace_doc, used_at__isnull=True
                ).update(used_at=timezone.now())
                tenant.lease_status = 'Draft'
                tenant.save(update_fields=['lease_status'])
            
            # Serialize and return
            serializer = self.get_serializer(legal_doc)
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        except Exception as e:
            logger.error(f"Error generating lease: {e}")
            return Response(
                {'error': f'Failed to generate lease: {str(e)}'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
    
    @action(detail=False, methods=['post'])
    def generate_notice(self, request):
        """Generate and send a legal notice to a tenant with auto-populated details."""
        from .email_service import send_notice_to_tenant
        import base64
        tenant_id = request.data.get('tenant_id')
        notice_type = request.data.get('notice_type', 'Notice of Late Rent')
        
        if not tenant_id:
            return Response(
                {'error': 'tenant_id is required'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        try:
            tenant = Tenant.objects.get(id=tenant_id)
        except Tenant.DoesNotExist:
            return Response(
                {'error': 'Tenant not found'},
                status=status.HTTP_404_NOT_FOUND
            )
        
        try:
            # Generate notice content with auto-populated tenant details
            notice_content = generate_notice_content(tenant, notice_type)
            
            # Create PDF
            buffer = BytesIO()
            doc = SimpleDocTemplate(buffer, pagesize=letter,
                                   rightMargin=72, leftMargin=72,
                                   topMargin=72, bottomMargin=18)
            elements = []
            styles = getSampleStyleSheet()
            
            # Title
            title_style = ParagraphStyle(
                'CustomTitle',
                parent=styles['Heading1'],
                fontSize=16,
                textColor=colors.HexColor('#1e293b'),
                spaceAfter=30,
                alignment=1,
            )
            elements.append(Paragraph(notice_type.upper(), title_style))
            elements.append(Spacer(1, 0.3*inch))
            
            # Content - split by paragraphs
            paragraphs = notice_content.split('\n\n')
            for para in paragraphs:
                if para.strip():
                    para = para.strip().replace('\n', '<br/>')
                    elements.append(Paragraph(para, styles['Normal']))
                    elements.append(Spacer(1, 0.15*inch))
            
            doc.build(elements)
            buffer.seek(0)
            
            # Save legal document
            filename = f'notice_{tenant.id}_{timezone.now().strftime("%Y%m%d_%H%M%S")}.pdf'
            legal_doc = LegalDocument.objects.create(
                tenant=tenant,
                type=notice_type,
                generated_content=notice_content,
                status='Sent',
                delivery_method='Email'
            )
            legal_doc.pdf_file.save(filename, ContentFile(buffer.getvalue()))
            legal_doc.save()
            
            notice_email_sent = False
            # Send email notification to tenant
            try:
                # Pass PDF bytes directly to avoid fetching from remote storage (Cloudinary may require auth)
                pdf_bytes_b64 = base64.b64encode(buffer.getvalue()).decode("utf-8")
                try:
                    run_async(send_notice_to_tenant, legal_doc.id, pdf_bytes_b64=pdf_bytes_b64)
                    logger.info(f"Queued notice email to tenant {tenant.email} for document {legal_doc.id}")
                    notice_email_sent = True
                except Exception:
                    # Celery not available or misconfigured; run inline
                    send_notice_to_tenant(legal_doc.id, pdf_bytes_b64=pdf_bytes_b64)
                    logger.info(f"Sent notice email inline to tenant {tenant.email} for document {legal_doc.id}")
                    notice_email_sent = True
            except Exception as e:
                logger.error(f"Failed to send notice email: {e}")
            
            # Serialize and return
            serializer = self.get_serializer(legal_doc)
            response_data = dict(serializer.data)
            response_data['notice_email_sent'] = notice_email_sent
            return Response(response_data, status=status.HTTP_201_CREATED)
            
        except Exception as e:
            logger.error(f"Error generating notice: {e}")
            return Response(
                {'error': f'Failed to generate notice: {str(e)}'},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )
    
    # Usage in your LegalDocumentViewSet

    @action(detail=True, methods=['post'], url_path='send_lease_inhouse', permission_classes=[IsAuthenticated])
    def send_lease_inhouse(self, request, pk=None):
        """
        Send a one-time signing link to the tenant via email (in-house flow).
        Creates/reuses a LeaseSigningToken and emails the tenant a link to sign in-app.
        Admin or assigned property manager.
        """
        try:
            legal_doc = self.get_object()
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        if not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            raise PermissionDenied('You do not have access to send this lease.')

        if not legal_doc.pdf_file:
            return Response({'error': 'No PDF file available. Generate the lease first.'}, status=status.HTTP_400_BAD_REQUEST)

        if legal_doc.status == 'Signed':
            return Response({'error': 'This lease is already fully signed.'}, status=status.HTTP_400_BAD_REQUEST)

        if legal_doc.status == STATUS_VOIDED:
            return Response(
                {'error': 'This lease was replaced by a newer version. Send the latest lease instead.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if legal_doc.status == 'AwaitingLandlord':
            return Response(
                {
                    'error': (
                        'The tenant has already signed. Check your email for the landlord '
                        'signing link instead of resending the tenant link.'
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        tenant_email = (getattr(legal_doc.tenant, 'email', None) or '').strip()
        if not tenant_email:
            return Response(
                {
                    'error': (
                        f'Cannot send lease: {legal_doc.tenant.name} has no email address on file. '
                        'Update the application email and try again.'
                    )
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        from .models import DocumentTemplateVersion, LeaseSigningToken
        from .lease_signing import create_signing_token
        from .activity import log_activity

        # Freeze ad-hoc / draft template version so field positions stay stable while signing
        tv = legal_doc.template_version
        if tv and tv.status == DocumentTemplateVersion.STATUS_DRAFT:
            if not tv.fields.exists():
                return Response(
                    {
                        'error': (
                            'Place at least one signature field on the uploaded PDF '
                            'before sending it for signing.'
                        )
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            tv.status = DocumentTemplateVersion.STATUS_PUBLISHED
            tv.published_at = timezone.now()
            tv.save(update_fields=['status', 'published_at'])

        # Create a fresh tenant token (invalidate previous tenant token for this doc)
        signing_token = create_signing_token(legal_doc, LeaseSigningToken.ROLE_TENANT)

        # Send lease-ready email first — only mark Sent if delivery succeeds.
        from .email_service import (
            _send_lease_ready_for_signing,
            build_lease_signing_url,
            run_async,
            send_admin_lease_sent_counter_sign_notice,
            _send_admin_lease_sent_counter_sign_notice,
        )
        signing_url = build_lease_signing_url(str(signing_token.token))
        try:
            sent_to = _send_lease_ready_for_signing(legal_doc.id, token=str(signing_token.token))
            logger.info(f"Lease-ready email sent for document {legal_doc.id} to {sent_to}")
        except Exception as e:
            logger.error(f"Failed to send in-house lease email: {e}", exc_info=True)
            # Still return the link so admin can share it manually while email is fixed
            return Response(
                {
                    'error': f'Email could not be sent to {tenant_email}: {str(e)}',
                    'signing_url': signing_url,
                    'sent_to': tenant_email,
                    'signing_token': str(signing_token.token),
                },
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        legal_doc.status = 'Sent'
        legal_doc.delivery_method = 'In-House'
        legal_doc.save(update_fields=['status', 'delivery_method'])

        legal_doc.tenant.lease_status = 'Sent'
        legal_doc.tenant.save(update_fields=['lease_status'])

        log_activity(
            action='lease_sent',
            summary=f'Lease sent to {legal_doc.tenant.name} ({tenant_email})',
            actor=request.user,
            tenant=legal_doc.tenant,
            legal_document=legal_doc,
        )

        # Remind admin they will counter-sign by email after the tenant signs.
        try:
            run_async(send_admin_lease_sent_counter_sign_notice, legal_doc.id)
        except Exception:
            try:
                _send_admin_lease_sent_counter_sign_notice(legal_doc.id)
            except Exception as e:
                logger.warning(f"Could not send admin counter-sign notice: {e}")

        serializer = self.get_serializer(legal_doc)
        return Response(
            {
                **serializer.data,
                'signing_token': str(signing_token.token),
                'sent_to': tenant_email,
                'signing_url': signing_url,
                'admin_notice': (
                    'Lease sent to the tenant. After they sign, check your email for the '
                    'landlord signing link. Both signatures are required before move-in.'
                ),
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=True,
        methods=['post'],
        url_path='prepare_acrobat_signing',
        permission_classes=[IsAuthenticated],
    )
    def prepare_acrobat_signing(self, request, pk=None):
        """
        Mark a prefilled lease as out for Acrobat web Request e-signatures (manual).
        Staff downloads the PDF, uploads it in Acrobat, then returns the signed file.
        """
        try:
            legal_doc = self.get_object()
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        if not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            raise PermissionDenied('You do not have access to send this lease.')

        if not legal_doc.pdf_file:
            return Response(
                {'error': 'No PDF file available. Generate the lease first.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if legal_doc.status == 'Signed':
            return Response(
                {'error': 'This lease is already fully signed.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        legal_doc.status = 'Sent'
        legal_doc.delivery_method = 'Acrobat'
        legal_doc.save(update_fields=['status', 'delivery_method'])

        legal_doc.tenant.lease_status = 'Sent'
        legal_doc.tenant.save(update_fields=['lease_status'])

        serializer = self.get_serializer(legal_doc)
        return Response(
            {
                **serializer.data,
                'acrobat_url': 'https://acrobat.adobe.com/link/home/',
                'admin_notice': (
                    'Download the prefilled PDF, open Acrobat → Request e-signatures, '
                    'then upload the fully signed PDF back into Neela.'
                ),
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=True,
        methods=['post'],
        url_path='upload_acrobat_signed',
        permission_classes=[IsAuthenticated],
    )
    def upload_acrobat_signed(self, request, pk=None):
        """Replace lease PDF with Acrobat-signed file and mark fully executed."""
        try:
            legal_doc = self.get_object()
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        if not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            raise PermissionDenied('You do not have access to update this lease.')

        if legal_doc.status == 'Signed' and legal_doc.signed_at:
            return Response(
                {'error': 'This lease is already marked signed. Generate a new lease to replace it.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        upload = request.FILES.get('file') or request.FILES.get('pdf')
        if not upload:
            return Response(
                {'error': 'Attach the signed PDF as file (or pdf).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        name = (getattr(upload, 'name', '') or '').lower()
        content_type = (getattr(upload, 'content_type', '') or '').lower()
        if not (name.endswith('.pdf') or 'pdf' in content_type):
            return Response(
                {'error': 'Upload must be a PDF file.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        pdf_bytes = upload.read()
        if not pdf_bytes or pdf_bytes[:4] != b'%PDF':
            return Response(
                {'error': 'File does not look like a valid PDF.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from django.utils import timezone as dj_timezone
        from .lease_service import build_lease_pdf_filename
        from .lease_signing import complete_landlord_signature, save_stamped_pdf

        filename = build_lease_pdf_filename(legal_doc.tenant, prefix='Lease_Signed')
        if not filename.lower().endswith('.pdf'):
            filename = f'{filename}.pdf'

        save_stamped_pdf(legal_doc, pdf_bytes, filename)
        legal_doc.delivery_method = legal_doc.delivery_method or 'Acrobat'
        legal_doc.save(update_fields=['delivery_method'])
        audit = {
            'uploaded_by': getattr(request.user, 'email', None) or str(request.user),
            'uploaded_at': dj_timezone.now().isoformat(),
            'original_filename': getattr(upload, 'name', '') or filename,
            'method': 'acrobat_manual',
        }
        # Same completion path as e-sign: Signed lease + Approved (not Active).
        complete_landlord_signature(legal_doc, audit)

        serializer = self.get_serializer(legal_doc)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(
        detail=True,
        methods=['post'],
        url_path='landlord_signing_link',
        permission_classes=[IsAuthenticated],
    )
    def landlord_signing_link(self, request, pk=None):
        """
        Create/refresh a landlord (counter-sign) link for admin or assigned PM.
        Only available after the tenant has signed (AwaitingLandlord).
        """
        try:
            legal_doc = self.get_object()
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        if not user_can_manage_tenant_lease(request.user, legal_doc.tenant):
            raise PermissionDenied('You do not have access to sign this lease.')

        if legal_doc.status == 'Signed':
            return Response({'error': 'This lease is already fully signed.'}, status=status.HTTP_400_BAD_REQUEST)

        if legal_doc.status == STATUS_VOIDED:
            return Response({'error': 'This lease was replaced by a newer version.'}, status=status.HTTP_400_BAD_REQUEST)

        if legal_doc.status != 'AwaitingLandlord':
            return Response(
                {'error': 'The tenant must sign first before the landlord/PM can counter-sign.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        from .models import LeaseSigningToken
        from .lease_signing import create_signing_token
        from .email_service import build_lease_signing_url

        signing_token = create_signing_token(legal_doc, LeaseSigningToken.ROLE_LANDLORD)
        signing_url = build_lease_signing_url(str(signing_token.token))
        return Response(
            {
                'signing_url': signing_url,
                'signing_token': str(signing_token.token),
                'status': legal_doc.status,
            },
            status=status.HTTP_200_OK,
        )

    @action(
        detail=True,
        methods=['post'],
        url_path='send_notice_email',
        permission_classes=[IsAuthenticated],
    )
    def send_notice_email(self, request, pk=None):
        """
        Send an existing LegalDocument PDF to the tenant as a legal notice email.

        This is used by the Legal Compliance Center to ensure the email attachment
        matches the preview/template the admin generated.
        """
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can send legal notices.')
        from .email_service import send_notice_to_tenant

        legal_doc = self.get_object()

        # Frontend supplies delivery_method (Email/Certified Mail) and notice_type
        # so we can update the document fields before emailing.
        delivery_method = request.data.get('delivery_method', 'Email')
        notice_type = request.data.get('notice_type') or legal_doc.type
        tracking_number = request.data.get('tracking_number')

        if delivery_method not in ('Email', 'Certified Mail', 'Hand Delivered', 'Portal'):
            delivery_method = 'Email'

        legal_doc.type = notice_type
        legal_doc.status = 'Sent'
        legal_doc.delivery_method = delivery_method
        if tracking_number:
            legal_doc.tracking_number = tracking_number

        # Persist changes before sending the email task.
        fields_to_update = ['type', 'status', 'delivery_method']
        if tracking_number:
            fields_to_update.append('tracking_number')
        legal_doc.save(update_fields=fields_to_update)

        # Send email with the PDF attachment from the stored document.
        if not legal_doc.pdf_file:
            return Response(
                {'error': 'No PDF file available. Generate the notice first.'},
                status=status.HTTP_400_BAD_REQUEST
            )

        try:
            run_async(send_notice_to_tenant, legal_doc.id)
        except Exception:
            # Celery may be misconfigured; fail-safe: send inline.
            send_notice_to_tenant(legal_doc.id)

        serializer = self.get_serializer(legal_doc)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['get'], url_path='pdf', permission_classes=[AllowAny])
    def pdf(self, request, pk=None):
        """
        Proxy the lease PDF through the backend.
        Requires owning-tenant login, admin, or a valid ?token= signing link.
        """
        try:
            legal_doc = LegalDocument.objects.select_related('tenant').get(pk=pk)
        except LegalDocument.DoesNotExist:
            return Response({'error': 'Document not found'}, status=status.HTTP_404_NOT_FOUND)

        raw_token = request.query_params.get('token')
        if not user_can_access_legal_document(
            request.user, legal_doc, raw_token=raw_token, allow_used_token=True
        ):
            return Response({'error': 'Access denied'}, status=status.HTTP_403_FORBIDDEN)
        
        if not legal_doc.pdf_file:
            return Response({'error': 'No PDF found'}, status=status.HTTP_404_NOT_FOUND)

        pdf_bytes = read_legal_document_pdf_bytes(legal_doc)
        if not pdf_bytes:
            return Response({'error': 'Could not retrieve PDF'}, status=status.HTTP_404_NOT_FOUND)

        # Signed leases are already stamped/baked — skip flatten (saves a full PDF rewrite).
        # Draft/sent may still have AcroForm chrome; flatten those only.
        if (legal_doc.status or '') != 'Signed':
            try:
                from .lease_pdf_template import flatten_form_fields

                pdf_bytes = flatten_form_fields(pdf_bytes)
            except Exception as flatten_err:
                logger.warning('PDF flatten skipped for document %s: %s', pk, flatten_err)

        from .lease_service import build_lease_pdf_filename
        is_signed = (legal_doc.status or '') == 'Signed'
        filename = build_lease_pdf_filename(
            legal_doc.tenant,
            prefix='Lease_Signed' if is_signed else 'Lease',
            when=legal_doc.signed_at or getattr(legal_doc, 'created_at', None),
        )
        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        # inline so blob/iframe preview works; download still works via Save As
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        response['X-Content-Type-Options'] = 'nosniff'
        # A lease changes each time someone signs. Only a fully signed file can be cached.
        if (legal_doc.status or '') == 'Signed':
            response['Cache-Control'] = 'private, max-age=900'
        else:
            response['Cache-Control'] = 'private, no-store'
        return response

    def _require_lease_staff(self, tenant):
        # Residents sign through the signing endpoints; they never edit the record itself.
        if not user_can_manage_tenant_lease(self.request.user, tenant):
            raise PermissionDenied('Only admin or property manager can change legal documents.')

    def perform_create(self, serializer):
        self._require_lease_staff(serializer.validated_data.get('tenant'))
        serializer.save()

    def perform_destroy(self, instance):
        self._require_lease_staff(instance.tenant)
        instance.delete()

    def perform_update(self, serializer):
        old_instance = self.get_object()
        self._require_lease_staff(old_instance.tenant)
        if 'tenant' in serializer.validated_data:
            self._require_lease_staff(serializer.validated_data['tenant'])
        old_signed_at = old_instance.signed_at
        legal_doc = serializer.save()
        new_signed_at = legal_doc.signed_at
        
        # If lease is signed (signed_at is set), send confirmation
        if not old_signed_at and new_signed_at:
            try:
                run_async(send_lease_signed_confirmation, legal_doc.id)
                logger.info(f"Lease signed confirmation task submitted to Celery: background-thread")
            except Exception as e:
                logger.warning(f"Celery connection failed, using threading fallback for lease signed confirmation: {e}")
                send_lease_signed_confirmation(legal_doc.id)


class ListingViewSet(viewsets.ModelViewSet):
    queryset = Listing.objects.all()
    serializer_class = ListingSerializer
    permission_classes = [AllowAny]  # Public read for marketing listings

    def get_permissions(self):
        if self.action in ('list', 'retrieve'):
            return [AllowAny()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can manage listings.')
        serializer.save()

    def perform_update(self, serializer):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can manage listings.')
        serializer.save()

    def perform_destroy(self, instance):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can manage listings.')
        instance.delete()

def _clean_property_name_and_address(name, address, city, state):
    """Strip unit + duplicate city/state from address. Keep catalog unit names as-is."""
    unit_label, address_no_unit = extract_unit_from_address(address)
    address_clean = strip_city_state_from_address(address_no_unit, city, state)
    if unit_label:
        # Name already is / contains this unit (e.g. "Unit A", "Unit 2 (Urban Nesting)") — don't double.
        unit_token = re.search(r'unit\s*([A-Za-z0-9]+)', unit_label, re.I)
        name_token = re.search(r'unit\s*([A-Za-z0-9]+)', name or '', re.I)
        if unit_token and name_token and unit_token.group(1).upper() == name_token.group(1).upper():
            return name, address_clean
        if re.match(r'^\s*unit\s+', name or '', re.I):
            return name, address_clean
        base = re.sub(r"\s*-\s*Unit\s+[A-Za-z0-9]+\s*$", "", name, flags=re.IGNORECASE).strip() or name
        name = f"{base} - {unit_label}"
    return name, address_clean


class PropertyViewSet(viewsets.ModelViewSet):
    queryset = Property.objects.all()
    serializer_class = PropertySerializer
    parser_classes = [parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser]
    permission_classes = [AllowAny]  # Public read for portfolio / short-stay browsing

    def get_permissions(self):
        if self.action in ('list', 'retrieve'):
            return [AllowAny()]
        return [IsAuthenticated()]
    
    def get_serializer_context(self):
        context = super().get_serializer_context()
        context['request'] = self.request
        return context

    def list(self, request, *args, **kwargs):
        qs = Property.objects.all().order_by("id")
        if request.user.is_authenticated and is_property_manager(request.user):
            qs = filter_properties_for_user(qs, request.user)
        data = PropertySerializer(qs, many=True, context={"request": request}).data
        for item in data:
            name, address = _clean_property_name_and_address(
                item.get("name", ""),
                item.get("address", ""),
                item.get("city", ""),
                item.get("state", ""),
            )
            item["name"] = name
            item["address"] = address
        return Response(data)

    def _require_property_access(self, instance):
        user = self.request.user
        if is_admin_user(user):
            return
        if not is_property_manager(user) or instance.id not in (get_manager_property_ids(user) or []):
            raise PermissionDenied('You can only manage your own properties.')

    def perform_create(self, serializer):
        user = self.request.user
        if not is_staff_portal_user(user):
            raise PermissionDenied('Only admin or property manager can add properties.')
        prop = serializer.save()
        # A manager's new property is assigned to them so it shows in their list
        if is_property_manager(user):
            user.manager_profile.properties.add(prop)

    def perform_update(self, serializer):
        self._require_property_access(serializer.instance)
        serializer.save()

    def perform_destroy(self, instance):
        self._require_property_access(instance)
        instance.delete()

    @action(detail=True, methods=['get', 'put', 'patch'], url_path='financials')
    def financials(self, request, pk=None):
        """Admin-only property ownership / financing overview (PropertyFinancials)."""
        if not is_admin_user(request.user):
            raise PermissionDenied('Only admin can view or edit property financials.')
        prop = self.get_object()
        fin, _ = PropertyFinancials.objects.get_or_create(property=prop)
        if request.method == 'GET':
            return Response(PropertyFinancialsSerializer(fin).data)

        ser = PropertyFinancialsSerializer(fin, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        # Refresh stored month rollups that depend on purchase / land / dep years.
        from .pnl_formulas import compute_for_month_input
        month_rows = PropertyMonthInput.objects.filter(property=prop).select_related(
            'property', 'property__financials'
        )
        for row in month_rows:
            row.computed = compute_for_month_input(row, include_performance=True)
            row.save(update_fields=['computed', 'updated_at'])
        return Response(ser.data)


class ShortStayBookingViewSet(viewsets.ModelViewSet):
    queryset = ShortStayBooking.objects.select_related('property').all()
    serializer_class = ShortStayBookingSerializer
    parser_classes = [parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser]

    def get_permissions(self):
        if self.action in (
            'create', 'check_availability', 'quote', 'booked_dates',
            'validate_pin', 'guest_session', 'pricing_recommendation', 'submit_feedback',
        ):
            return [AllowAny()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = ShortStayBooking.objects.select_related('property', 'guest').prefetch_related(
            'messages', 'cleaning_task', 'feedback',
        ).all()
        user = self.request.user
        if not user or not user.is_authenticated:
            return qs.none()
        if is_admin_user(user):
            return qs
        if is_property_manager(user):
            return qs.filter(property__in=filter_properties_for_user(Property.objects.all(), user))
        # Tenants / other roles do not get the full guest booking roster.
        return qs.none()

    def create(self, request, *args, **kwargs):
        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
        proof_files = request.FILES.getlist('proof_of_payment_files_upload')
        id_files = request.FILES.getlist('guest_id_files_upload')
        if proof_files:
            if hasattr(data, 'setlist'):
                data.setlist('proof_of_payment_files_upload', proof_files)
            else:
                data['proof_of_payment_files_upload'] = proof_files
        if id_files:
            if hasattr(data, 'setlist'):
                data.setlist('guest_id_files_upload', id_files)
            else:
                data['guest_id_files_upload'] = id_files
        if str(data.get('property') or '').isdigit():
            from .calendar_sync import refresh_before_booking
            refresh_before_booking(int(data['property']))
        serializer = self.get_serializer(data=data)
        serializer.is_valid(raise_exception=True)
        booking = serializer.save()

        if booking.proof_of_payment_files:
            try:
                run_async(send_short_stay_proof_notification_to_admin, booking.id)
            except Exception as e:
                logger.warning(f"Queued short-stay proof notification failed, skipping sync send: {e}")

        headers = self.get_success_headers(serializer.data)
        return Response({
            'id': booking.id,
            'status': booking.status,
            'guest_name': booking.guest_name,
            'property': booking.property_id,
            'check_in': booking.check_in,
            'check_out': booking.check_out,
            'total_amount': str(booking.total_amount),
        }, status=status.HTTP_201_CREATED, headers=headers)

    def perform_update(self, serializer):
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can update short-stay bookings.')
        booking = serializer.save()
        if booking.status == 'confirmed':
            logger.info(f"Short-stay booking {booking.id} confirmed (PIN: {booking.access_pin or 'pending'})")

    def update(self, request, *args, **kwargs):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only admin or property manager can update short-stay bookings.')
        partial = kwargs.pop('partial', False)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        booking = serializer.save()
        patch_keys = {k for k in request.data.keys() if k not in ('csrfmiddlewaretoken',)}
        if patch_keys <= {'status', 'notes'}:
            return Response({
                'id': booking.id,
                'status': booking.status,
                'access_pin': booking.access_pin or '',
                'notes': booking.notes or '',
            })
        return Response(self.get_serializer(booking).data)

    @action(detail=False, methods=['get'], url_path='validate-pin')
    def validate_pin(self, request):
        pin = (request.query_params.get('pin') or '').strip()
        if not pin or len(pin) != 4 or not pin.isdigit():
            return Response({'error': 'Enter a valid 4-digit code.'}, status=status.HTTP_400_BAD_REQUEST)
        if guess_limit.code_locked(request):
            return Response({'error': guess_limit.LOCKED_MESSAGE}, status=status.HTTP_429_TOO_MANY_REQUESTS)

        from .guest_portal import build_guest_property_payload, build_guest_reservation_payload
        from .short_stay_ops import pin_is_valid_for_access

        booking = ShortStayBooking.objects.filter(
            access_pin=pin,
            pin_active=True,
            status__in=('confirmed', 'checked_in'),
        ).select_related('property').first()

        if not booking:
            guess_limit.record_code_failure(request)
            return Response({'error': 'Invalid or expired code.'}, status=status.HTTP_404_NOT_FOUND)

        ok, reason = pin_is_valid_for_access(booking)
        if not ok:
            return Response({'error': reason or 'Invalid or expired code.'}, status=status.HTTP_404_NOT_FOUND)

        return Response({
            'source': 'django',
            'reservation': build_guest_reservation_payload(booking),
            'property': build_guest_property_payload(booking.property, booking),
        })

    @action(detail=False, methods=['get'], url_path='guest-session')
    def guest_session(self, request):
        reservation_id = (request.query_params.get('reservation_id') or '').strip()
        pin = (request.query_params.get('pin') or '').strip()
        if not reservation_id.startswith('ss-'):
            return Response({'error': 'Invalid session id'}, status=status.HTTP_400_BAD_REQUEST)
        if not pin or len(pin) != 4 or not pin.isdigit():
            return Response({'error': 'A valid 4-digit code is required'}, status=status.HTTP_400_BAD_REQUEST)
        if guess_limit.code_locked(request):
            return Response({'error': guess_limit.LOCKED_MESSAGE}, status=status.HTTP_429_TOO_MANY_REQUESTS)

        from .guest_portal import build_guest_property_payload, build_guest_reservation_payload
        from .short_stay_ops import pin_is_valid_for_access

        try:
            booking_id = int(reservation_id.replace('ss-', ''))
        except ValueError:
            return Response({'error': 'Invalid session id'}, status=status.HTTP_400_BAD_REQUEST)

        booking = ShortStayBooking.objects.filter(
            id=booking_id,
            access_pin=pin,
            status__in=('confirmed', 'checked_in'),
        ).select_related('property').first()

        if not booking:
            guess_limit.record_code_failure(request)
            return Response({'error': 'Session not found'}, status=status.HTTP_404_NOT_FOUND)

        ok, reason = pin_is_valid_for_access(booking)
        if not ok:
            return Response({'error': reason or 'Session not found'}, status=status.HTTP_404_NOT_FOUND)

        return Response({
            'source': 'django',
            'reservation': build_guest_reservation_payload(booking),
            'property': build_guest_property_payload(booking.property, booking),
        })

    @action(detail=False, methods=['get'], url_path='check-availability')
    def check_availability(self, request):
        property_id = request.query_params.get('property_id')
        check_in = request.query_params.get('check_in')
        check_out = request.query_params.get('check_out')
        if not all([property_id, check_in, check_out]):
            return Response(
                {'error': 'property_id, check_in, and check_out are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            property_obj = Property.objects.get(id=property_id)
        except Property.DoesNotExist:
            return Response({'error': 'Property not found'}, status=status.HTTP_404_NOT_FOUND)

        from datetime import datetime as dt
        try:
            ci = dt.strptime(check_in, '%Y-%m-%d').date()
            co = dt.strptime(check_out, '%Y-%m-%d').date()
        except ValueError:
            return Response({'error': 'Invalid date format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

        if co <= ci:
            return Response({'available': False, 'reason': 'Check-out must be after check-in.'})

        from .serializers import check_short_stay_availability
        available, reason = check_short_stay_availability(property_obj, ci, co)
        return Response({'available': available, 'reason': reason if not available else ''})

    @action(detail=True, methods=['get'], permission_classes=[IsAuthenticated], url_path='document')
    def document(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            return Response({'error': 'Access denied'}, status=status.HTTP_403_FORBIDDEN)
        booking = self.get_object()
        raw_path = (request.query_params.get('path') or '').strip()
        if not raw_path:
            return Response({'error': 'path is required'}, status=status.HTTP_400_BAD_REQUEST)

        normalized_path = raw_path.lstrip('/').replace('\\', '/')
        normalized_no_media = re.sub(r'^media/', '', normalized_path, flags=re.IGNORECASE)
        expected_prefix = f'short_stays/booking_{booking.id}/'
        if not normalized_no_media.startswith(expected_prefix):
            return Response({'error': 'Invalid document path'}, status=status.HTTP_403_FORBIDDEN)

        original_filename = request.query_params.get('filename')
        if not original_filename:
            all_docs = []
            for arr in [booking.proof_of_payment_files or [], booking.guest_id_files or []]:
                if isinstance(arr, list):
                    all_docs.extend([x for x in arr if isinstance(x, dict)])
            for doc in all_docs:
                doc_path = str(doc.get('path') or doc.get('file') or '').lstrip('/').replace('\\', '/')
                doc_no_media = re.sub(r'^media/', '', doc_path, flags=re.IGNORECASE)
                if doc_no_media == normalized_no_media and doc.get('filename'):
                    original_filename = str(doc.get('filename'))
                    break
        if not original_filename:
            original_filename = normalized_no_media.split('/')[-1]

        candidate_paths = [normalized_no_media, f"media/{normalized_no_media}"]
        file_handle = None
        for candidate in candidate_paths:
            try:
                file_handle = default_storage.open(candidate, 'rb')
                normalized_no_media = candidate
                break
            except Exception:
                continue

        if not file_handle:
            return Response({'error': 'File not found'}, status=status.HTTP_404_NOT_FOUND)

        content_type, _ = mimetypes.guess_type(original_filename)
        response = FileResponse(file_handle, content_type=content_type or 'application/octet-stream')
        disposition = 'inline' if request.query_params.get('download') != '1' else 'attachment'
        response['Content-Disposition'] = f'{disposition}; filename="{original_filename}"'
        return response

    @action(detail=False, methods=['get'], url_path='booked-dates')
    def booked_dates(self, request):
        property_id = request.query_params.get('property_id')
        if not property_id:
            return Response({'error': 'property_id is required'}, status=status.HTTP_400_BAD_REQUEST)
        bookings = ShortStayBooking.objects.filter(
            property_id=property_id,
            status__in=['pending_payment', 'proof_submitted', 'confirmed', 'checked_in'],
        ).values('id', 'check_in', 'check_out', 'status', 'guest_name')
        # This list is public: only staff see who booked and why dates are blocked.
        is_staff = is_staff_portal_user(request.user)
        blocks = ShortStayBlockedDate.objects.filter(property_id=property_id).values(
            'id', 'start_date', 'end_date', 'reason', 'block_type', 'external_calendar_id'
        )
        return Response({
            'bookings': [
                {
                    'id': b['id'],
                    'check_in': b['check_in'].isoformat(),
                    'check_out': b['check_out'].isoformat(),
                    'status': b['status'],
                    'guest_name': (b['guest_name'] or '') if is_staff else '',
                }
                for b in bookings
            ],
            'blocked': [
                {
                    'id': b['id'],
                    'start_date': b['start_date'].isoformat(),
                    'end_date': b['end_date'].isoformat(),
                    'reason': (b['reason'] or '') if is_staff else '',
                    'block_type': b.get('block_type') or 'blocked',
                    'imported': bool(b['external_calendar_id']) if is_staff else False,
                }
                for b in blocks
            ],
        })

    @action(detail=False, methods=['get'], url_path='quote')
    def quote(self, request):
        property_id = request.query_params.get('property_id')
        check_in = request.query_params.get('check_in')
        check_out = request.query_params.get('check_out')
        if not all([property_id, check_in, check_out]):
            return Response(
                {'error': 'property_id, check_in, and check_out are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            property_obj = Property.objects.get(id=property_id)
        except Property.DoesNotExist:
            return Response({'error': 'Property not found'}, status=status.HTTP_404_NOT_FOUND)

        from datetime import datetime as dt
        from .serializers import calculate_short_stay_quote, check_short_stay_availability

        try:
            ci = dt.strptime(check_in, '%Y-%m-%d').date()
            co = dt.strptime(check_out, '%Y-%m-%d').date()
        except ValueError:
            return Response({'error': 'Invalid date format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

        if co <= ci:
            return Response({
                'error': 'Check-out must be after check-in.',
                'available': False,
            })

        nights = (co - ci).days
        try:
            num_guests = max(1, int(request.query_params.get('num_guests', 1)))
        except (TypeError, ValueError):
            num_guests = 1

        try:
            quote_data = calculate_short_stay_quote(property_obj, nights, num_guests)
            available, conflict_reason = check_short_stay_availability(property_obj, ci, co)
        except Exception as e:
            logger.exception('Short-stay quote failed')
            return Response(
                {'error': f'Could not calculate quote: {e}', 'available': False},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

        return Response({
            'available': available,
            'conflict_reason': conflict_reason if not available else '',
            'nights': quote_data['nights'],
            'nightly_rate': float(quote_data['nightly_rate']),
            'lodging_subtotal': float(quote_data['lodging_subtotal']),
            'discount_percent': float(quote_data['discount_percent']),
            'discount_amount': float(quote_data['discount_amount']),
            'cleaning_fee': float(quote_data['cleaning_fee']),
            'num_guests': quote_data['num_guests'],
            'included_guests': quote_data['included_guests'],
            'extra_guests': quote_data['extra_guests'],
            'extra_guest_fee_per_night': float(quote_data['extra_guest_fee_per_night']),
            'extra_guest_fee': float(quote_data['extra_guest_fee']),
            'subtotal': float(quote_data['lodging_subtotal']),
            'total_amount': float(quote_data['total_amount']),
            'max_guests': property_obj.get_short_stay_max_guests(),
            'check_in_time': property_obj.get_short_stay_check_in_time(),
            'check_out_time': property_obj.get_short_stay_check_out_time(),
        })

    @action(detail=False, methods=['get'], url_path='pricing-recommendation')
    def pricing_recommendation(self, request):
        property_id = request.query_params.get('property_id')
        check_in = request.query_params.get('check_in')
        check_out = request.query_params.get('check_out')
        if not all([property_id, check_in, check_out]):
            return Response(
                {'error': 'property_id, check_in, and check_out are required'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            property_obj = Property.objects.get(id=property_id)
        except Property.DoesNotExist:
            return Response({'error': 'Property not found'}, status=status.HTTP_404_NOT_FOUND)
        from datetime import datetime as dt
        from .short_stay_ops import pricing_recommendation as recommend
        try:
            ci = dt.strptime(check_in, '%Y-%m-%d').date()
            co = dt.strptime(check_out, '%Y-%m-%d').date()
        except ValueError:
            return Response({'error': 'Invalid date format. Use YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)
        if co <= ci:
            return Response({'error': 'Check-out must be after check-in.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            num_guests = max(1, int(request.query_params.get('num_guests', 1)))
        except (TypeError, ValueError):
            num_guests = 1
        return Response(recommend(property_obj, ci, co, num_guests))

    @action(detail=True, methods=['post'], url_path='check-in')
    def check_in_guest(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can check guests in.')
        booking = self.get_object()
        if booking.status not in ('confirmed',):
            return Response({'error': 'Only confirmed bookings can be checked in.'}, status=status.HTTP_400_BAD_REQUEST)
        from .short_stay_ops import mark_checked_in
        mark_checked_in(booking, actor=request.user)
        return Response(self.get_serializer(booking).data)

    @action(detail=True, methods=['post'], url_path='check-out')
    def check_out_guest(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can check guests out.')
        booking = self.get_object()
        if booking.status not in ('confirmed', 'checked_in'):
            return Response({'error': 'Booking is not in a check-outable state.'}, status=status.HTTP_400_BAD_REQUEST)
        from .short_stay_ops import mark_checked_out
        mark_checked_out(booking, actor=request.user)
        return Response(self.get_serializer(booking).data)

    @action(detail=True, methods=['post'], url_path='revoke-pin')
    def revoke_pin(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can revoke access codes.')
        booking = self.get_object()
        from .short_stay_ops import revoke_pin
        revoke_pin(booking, actor=request.user)
        return Response(self.get_serializer(booking).data)

    @action(detail=True, methods=['post'], url_path='replace-pin')
    def replace_pin(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can replace access codes.')
        booking = self.get_object()
        if booking.status not in ('confirmed', 'checked_in'):
            return Response({'error': 'PIN can only be replaced for active stays.'}, status=status.HTTP_400_BAD_REQUEST)
        from .short_stay_ops import replace_pin
        replace_pin(booking, actor=request.user)
        return Response(self.get_serializer(booking).data)

    @action(detail=False, methods=['post'], url_path='expire-stale-pins')
    def expire_stale_pins(self, request):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can expire access codes.')
        from .short_stay_ops import expire_stale_pins
        count = expire_stale_pins(actor=request.user)
        return Response({'expired': count})

    @action(detail=True, methods=['get', 'post'], url_path='messages')
    def messages(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can manage guest messages.')
        booking = self.get_object()
        if request.method == 'GET':
            qs = booking.messages.select_related('created_by').all()
            return Response(ShortStayGuestMessageSerializer(qs, many=True).data)
        body = (request.data.get('body') or '').strip()
        if not body:
            return Response({'error': 'body is required'}, status=status.HTTP_400_BAD_REQUEST)
        msg = ShortStayGuestMessage.objects.create(
            booking=booking,
            guest=booking.guest,
            direction=request.data.get('direction') or 'staff',
            subject=(request.data.get('subject') or '')[:255],
            body=body,
            created_by=request.user,
        )
        from .activity import log_activity
        log_activity(
            action='short_stay_message',
            summary=f'Message logged for {booking.guest_name}',
            actor=request.user,
            property_obj=booking.property,
            metadata={'booking_id': booking.id, 'message_id': msg.id},
        )
        return Response(ShortStayGuestMessageSerializer(msg).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=['post'], url_path='request-feedback')
    def request_feedback(self, request, pk=None):
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Only staff can request feedback.')
        booking = self.get_object()
        if booking.status not in ('checked_out', 'confirmed', 'checked_in'):
            return Response({'error': 'Feedback can be requested after a stay.'}, status=status.HTTP_400_BAD_REQUEST)
        booking.feedback_requested_at = timezone.now()
        booking.save(update_fields=['feedback_requested_at', 'updated_at'])
        from .activity import log_activity
        log_activity(
            action='short_stay_feedback_requested',
            summary=f'Feedback requested from {booking.guest_name}',
            actor=request.user,
            property_obj=booking.property,
            metadata={'booking_id': booking.id},
        )
        return Response({'ok': True, 'feedback_requested_at': booking.feedback_requested_at})

    @action(detail=True, methods=['post'], url_path='submit-feedback')
    def submit_feedback(self, request, pk=None):
        booking = ShortStayBooking.objects.filter(pk=pk).select_related('property', 'guest').first()
        if not booking:
            return Response({'error': 'Booking not found'}, status=status.HTTP_404_NOT_FOUND)
        if hasattr(booking, 'feedback') and booking.feedback:
            return Response({'error': 'Feedback already submitted'}, status=status.HTTP_400_BAD_REQUEST)
        serializer = ShortStayGuestFeedbackSerializer(data={
            **request.data,
            'booking': booking.id,
            'guest': booking.guest_id,
        })
        serializer.is_valid(raise_exception=True)
        feedback = serializer.save(booking=booking, guest=booking.guest)
        return Response(ShortStayGuestFeedbackSerializer(feedback).data, status=status.HTTP_201_CREATED)


class ShortStayBlockedDateViewSet(viewsets.ModelViewSet):
    queryset = ShortStayBlockedDate.objects.select_related('property').all()
    serializer_class = ShortStayBlockedDateSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        qs = super().get_queryset()
        if not is_staff_portal_user(self.request.user):
            return qs.none()
        qs = qs.filter(property__in=filter_properties_for_user(Property.objects.all(), self.request.user))
        property_id = self.request.query_params.get('property_id')
        if property_id:
            qs = qs.filter(property_id=property_id)
        return qs

    def perform_destroy(self, instance):
        if instance.external_calendar_id:
            raise ValidationError({'detail': 'These dates come from another calendar. Cancel the booking there.'})
        instance.delete()


class ShortStayGuestViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = ShortStayGuest.objects.all()
    serializer_class = ShortStayGuestSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        if not is_staff_portal_user(self.request.user):
            return ShortStayGuest.objects.none()
        qs = ShortStayGuest.objects.all()
        q = (self.request.query_params.get('q') or '').strip()
        if q:
            qs = qs.filter(Q(email__icontains=q) | Q(full_name__icontains=q) | Q(phone__icontains=q))
        return qs

    @action(detail=True, methods=['get'], url_path='bookings')
    def guest_bookings(self, request, pk=None):
        guest = self.get_object()
        bookings = ShortStayBooking.objects.filter(guest=guest).select_related('property')
        if is_property_manager(request.user):
            bookings = bookings.filter(
                property__in=filter_properties_for_user(Property.objects.all(), request.user)
            )
        return Response(ShortStayBookingSerializer(bookings, many=True).data)


class ShortStayCleaningTaskViewSet(viewsets.ModelViewSet):
    queryset = ShortStayCleaningTask.objects.select_related('property', 'booking').all()
    serializer_class = ShortStayCleaningTaskSerializer
    permission_classes = [IsAuthenticated]
    http_method_names = ['get', 'patch', 'put', 'head', 'options']

    def get_queryset(self):
        if not is_staff_portal_user(self.request.user):
            return ShortStayCleaningTask.objects.none()
        qs = super().get_queryset()
        qs = qs.filter(property__in=filter_properties_for_user(Property.objects.all(), self.request.user))
        status_filter = self.request.query_params.get('status')
        if status_filter:
            qs = qs.filter(status=status_filter)
        property_id = self.request.query_params.get('property_id')
        if property_id:
            qs = qs.filter(property_id=property_id)
        return qs

    def perform_update(self, serializer):
        task = serializer.save()
        status_val = task.status
        update_fields = []
        if status_val == 'completed' and not task.completed_at:
            task.completed_at = timezone.now()
            update_fields.append('completed_at')
        if status_val == 'verified':
            if not task.completed_at:
                task.completed_at = timezone.now()
                update_fields.append('completed_at')
            task.verified_at = timezone.now()
            update_fields.append('verified_at')
            # Lift cleaning block once verified ready
            ShortStayBlockedDate.objects.filter(
                property=task.property,
                block_type='cleaning',
                start_date=task.checkout_date,
            ).delete()
        if update_fields:
            task.save(update_fields=update_fields + ['updated_at'])
        from .activity import log_activity
        log_activity(
            action='short_stay_cleaning_updated',
            summary=f'Cleaning task #{task.id} → {task.status}',
            actor=self.request.user,
            property_obj=task.property,
            metadata={'task_id': task.id, 'booking_id': task.booking_id, 'status': task.status},
        )


class ShortStayGuestFeedbackViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = ShortStayGuestFeedback.objects.select_related('booking', 'booking__property', 'guest').all()
    serializer_class = ShortStayGuestFeedbackSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        if not is_staff_portal_user(self.request.user):
            return ShortStayGuestFeedback.objects.none()
        qs = super().get_queryset()
        if is_property_manager(self.request.user):
            qs = qs.filter(
                booking__property__in=filter_properties_for_user(Property.objects.all(), self.request.user)
            )
        return qs


class EmailTestViewSet(viewsets.ViewSet):
    """
    Test endpoint for email configuration verification.
    """
    permission_classes = [IsAuthenticated]  # Only authenticated users can test emails
    
    @action(detail=False, methods=['post'], url_path='test-email', url_name='test-email')
    def test_email(self, request):
        """
        Send a test email to verify email configuration.
        Requires 'recipient_email' in request data.
        """
        if not is_staff_portal_user(request.user):
            return Response({'error': 'Only staff can send test emails.'}, status=status.HTTP_403_FORBIDDEN)
        from django.core.mail import send_mail
        from django.conf import settings as django_settings
        from .email_service import validate_email_config
        
        recipient_email = request.data.get('recipient_email')
        if not recipient_email:
            return Response(
                {'error': 'recipient_email is required'},
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Validate email configuration
        is_valid, error_msg = validate_email_config()
        if not is_valid:
            return Response(
                {
                    'success': False,
                    'error': error_msg,
                    'config': {
                        'email_backend': getattr(django_settings, 'EMAIL_BACKEND', 'not set'),
                        'default_from_email': getattr(django_settings, 'DEFAULT_FROM_EMAIL', 'not set'),
                        'email_host_user': getattr(django_settings, 'EMAIL_HOST_USER', 'not set'),
                    }
                },
                status=status.HTTP_400_BAD_REQUEST
            )
        
        # Send test email
        try:
            result = send_mail(
                subject='Test Email from Neela Tenant App',
                message='This is a test email to verify email configuration.',
                from_email=django_settings.DEFAULT_FROM_EMAIL,
                recipient_list=[recipient_email],
                fail_silently=False,
            )
            
            return Response({
                'success': True,
                'message': f'Test email sent successfully to {recipient_email}',
                'emails_sent': result,
                'config': {
                    'email_backend': getattr(django_settings, 'EMAIL_BACKEND', 'unknown'),
                    'default_from_email': getattr(django_settings, 'DEFAULT_FROM_EMAIL', 'unknown'),
                }
            })
        except Exception as e:
            logger.error(f"Error sending test email: {e}", exc_info=True)
            return Response(
                {
                    'success': False,
                    'error': str(e),
                    'config': {
                        'email_backend': getattr(django_settings, 'EMAIL_BACKEND', 'unknown'),
                        'default_from_email': getattr(django_settings, 'DEFAULT_FROM_EMAIL', 'unknown'),
                    }
                },
                status=status.HTTP_500_INTERNAL_SERVER_ERROR
            )


# ==================== Token-based in-house lease signing ====================

def _clean_signature_image(data_url: str) -> str:
    """Decode a signature image, make the paper background transparent, crop to the ink."""
    import base64
    from PIL import Image

    header, _, payload = data_url.partition(',')
    if not header.startswith('data:image') or not payload:
        raise ValueError('Signature must be a PNG or JPG image.')
    raw = base64.b64decode(payload)
    if len(raw) > 3 * 1024 * 1024:
        raise ValueError('Signature image is too large (max 3 MB).')
    img = Image.open(BytesIO(raw)).convert('RGBA')
    img.thumbnail((1800, 600))
    px = img.load()
    w, h = img.size
    for y in range(h):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a and r > 215 and g > 215 and b > 215:
                px[x, y] = (255, 255, 255, 0)
    bbox = img.getchannel('A').point(lambda v: 255 if v > 20 else 0).getbbox()
    if not bbox:
        raise ValueError('The signature looks empty. Please draw or upload it again.')
    pad = 6
    img = img.crop((max(0, bbox[0] - pad), max(0, bbox[1] - pad), min(w, bbox[2] + pad), min(h, bbox[3] + pad)))
    img.thumbnail((900, 300))
    out = BytesIO()
    img.save(out, format='PNG', optimize=True)
    return 'data:image/png;base64,' + base64.b64encode(out.getvalue()).decode('ascii')


@api_view(['GET'])
@permission_classes([AllowAny])
def site_settings(request):
    """Public settings for the main website (footer social links + rent payment info)."""
    from . import sms
    from .payment_info import rent_payment_instructions_public

    social = [
        {'platform': 'Facebook', 'url': getattr(settings, 'SOCIAL_FACEBOOK_URL', '') or ''},
        {'platform': 'Instagram', 'url': getattr(settings, 'SOCIAL_INSTAGRAM_URL', '') or ''},
    ]
    response = Response({
        'social': [s for s in social if s['url']],
        'payment': rent_payment_instructions_public(),
        'texts_enabled': sms.is_enabled(),
    })
    response['Cache-Control'] = 'public, max-age=600'
    return response


def _create_renewal_draft(legal_doc, *, new_start, new_end, rent, actor=None, email_tenant=False):
    """
    Generate a renewal PDF using temporary date/rent overrides.
    Live tenant.lease_start / lease_end / rent_amount stay unchanged until signing completes.
    """
    from .activity import sync_tenant_lease_status
    from .email_service import run_async, send_renewal_offer_to_tenant

    tenant = legal_doc.tenant
    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    opts = dict(app.get('leaseOptions') or {})

    prev_start, prev_end, prev_rent = tenant.lease_start, tenant.lease_end, tenant.rent_amount
    rent_decimal = None
    if rent not in (None, ''):
        try:
            rent_decimal = Decimal(str(rent).replace('$', '').replace(',', ''))
        except Exception:
            rent_decimal = None

    opts['leaseStart'] = new_start.isoformat()
    opts['leaseEnd'] = new_end.isoformat()
    if rent_decimal is not None:
        opts['monthlyRent'] = str(rent_decimal)
    app['leaseOptions'] = opts

    # Temporarily apply proposed terms so generate_lease_pdf fills the right dates
    tenant.application_data = app
    tenant.lease_start = new_start
    tenant.lease_end = new_end
    if rent_decimal is not None:
        tenant.rent_amount = rent_decimal
    tenant.save()

    LegalDocument.objects.filter(
        tenant=tenant, type__iexact='Lease Agreement'
    ).exclude(status__in=['Signed', STATUS_VOIDED]).exclude(pk=legal_doc.pk).update(status=STATUS_VOIDED)

    try:
        pdf_buffer, filled_content = generate_lease_pdf(tenant)
    finally:
        # Restore live lease terms immediately
        tenant.lease_start = prev_start
        tenant.lease_end = prev_end
        tenant.rent_amount = prev_rent
        tenant.save(update_fields=['lease_start', 'lease_end', 'rent_amount'])

    renewal = LegalDocument(
        tenant=tenant,
        type='Lease Agreement',
        generated_content=filled_content,
        status='Draft',
        kind=LegalDocument.KIND_RENEWAL,
        parent_document=legal_doc if legal_doc.status == 'Signed' else legal_doc.parent_document or legal_doc,
    )
    fname = f"Renewal_Lease_{tenant.name.replace(' ', '_')}_{new_start.isoformat()}.pdf"
    renewal.pdf_file.save(fname, ContentFile(pdf_buffer.getvalue()), save=False)
    renewal.save()

    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    app['renewalOffer'] = {
        'status': 'offered' if email_tenant else 'draft',
        'lease_start': new_start.isoformat(),
        'lease_end': new_end.isoformat(),
        'rent_amount': str(rent_decimal if rent_decimal is not None else (prev_rent or '')),
        'legal_document_id': renewal.id,
        'offeredAt': timezone.now().isoformat(),
        'offeredBy': getattr(actor, 'email', '') or (str(actor.pk) if actor else ''),
    }
    # Keep proposed dates in leaseOptions for later activation; live columns restored above
    opts = dict(app.get('leaseOptions') or {})
    opts['leaseStart'] = new_start.isoformat()
    opts['leaseEnd'] = new_end.isoformat()
    if rent_decimal is not None:
        opts['monthlyRent'] = str(rent_decimal)
    app['leaseOptions'] = opts
    tenant.application_data = app
    tenant.save(update_fields=['application_data'])

    sync_tenant_lease_status(tenant, 'Draft')

    if email_tenant:
        try:
            run_async(send_renewal_offer_to_tenant, tenant.id, renewal.id)
            app['renewalOffer']['status'] = 'offered'
            tenant.application_data = app
            tenant.save(update_fields=['application_data'])
        except Exception:
            logger.warning('Failed to email renewal offer to tenant %s', tenant.id, exc_info=True)

    return renewal


@api_view(['GET', 'PUT', 'PATCH'])
@permission_classes([IsAuthenticated])
def finance_settings(request):
    """Staff: read/update portfolio rent reminder + late fee rules."""
    from .rent_ops import finance_settings_dict, get_finance_settings

    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Staff access required.')
    obj = get_finance_settings()
    if request.method == 'GET':
        return Response(finance_settings_dict(obj))

    if not is_admin_user(request.user):
        raise PermissionDenied('Only admin can change payment rules.')

    data = request.data or {}
    mapping = {
        'due_day': 'due_day',
        'dueDay': 'due_day',
        'grace_period_days': 'grace_period_days',
        'gracePeriod': 'grace_period_days',
        'late_fee_initial': 'late_fee_initial',
        'lateFeeInitial': 'late_fee_initial',
        'late_fee_daily': 'late_fee_daily',
        'lateFeeDaily': 'late_fee_daily',
        'remind_days_before': 'remind_days_before',
        'remindDaysBefore': 'remind_days_before',
        'auto_rent_charges': 'auto_rent_charges',
        'autoRentCharges': 'auto_rent_charges',
        'auto_reminders': 'auto_reminders',
        'autoReminders': 'auto_reminders',
        'auto_late_fees': 'auto_late_fees',
        'autoLateFees': 'auto_late_fees',
    }
    changed = []
    for key, field in mapping.items():
        if key not in data:
            continue
        val = data.get(key)
        if field.startswith('auto_'):
            setattr(obj, field, str(val).lower() in ('1', 'true', 'yes', 'on') if not isinstance(val, bool) else bool(val))
        elif field in ('late_fee_initial', 'late_fee_daily'):
            setattr(obj, field, Decimal(str(val).replace('$', '').replace(',', '') or '0'))
        else:
            setattr(obj, field, int(val))
        changed.append(field)
    if changed:
        obj.updated_by = request.user
        obj.save()
    return Response(finance_settings_dict(obj))


@api_view(['POST'])
@permission_classes([AllowAny])
def run_rent_ops_endpoint(request):
    """
    Trigger daily rent ops.
    - Staff (admin): always allowed.
    - Or Authorization: Bearer <CRON_SECRET> / X-Cron-Secret header when CRON_SECRET is set.
    """
    from .rent_ops import run_daily_rent_ops
    from .tasks import check_lease_renewals

    cron_secret = (getattr(settings, 'CRON_SECRET', None) or '').strip()
    header_secret = (
        request.headers.get('X-Cron-Secret')
        or request.META.get('HTTP_X_CRON_SECRET')
        or ''
    ).strip()
    auth = (request.headers.get('Authorization') or '').strip()
    bearer = auth[7:].strip() if auth.lower().startswith('bearer ') else ''
    cron_ok = bool(cron_secret) and (header_secret == cron_secret or bearer == cron_secret)
    staff_ok = request.user and request.user.is_authenticated and is_admin_user(request.user)
    if not (cron_ok or staff_ok):
        raise PermissionDenied('Not allowed to run rent ops.')

    summary = run_daily_rent_ops()
    include_raw = request.query_params.get('include_renewals')
    if include_raw is None and hasattr(request, 'data'):
        include_raw = request.data.get('include_renewals')
    if include_raw is None:
        include_raw = '1'
    renewals = None
    if str(include_raw).lower() not in ('0', 'false', 'no'):
        renewals = check_lease_renewals()
    return Response({'rent_ops': summary, 'renewals': renewals})


@api_view(['GET'])
@permission_classes([AllowAny])
def health(request):
    """Small "are you up?" reply used to keep the server and its database connection awake."""
    from django.db import connection

    from .calendar_sync import sync_in_background

    with connection.cursor() as cursor:
        cursor.execute('SELECT 1')
    try:
        sync_in_background()
    except Exception:
        logger.exception('Calendar sync could not start')
        cursor.fetchone()
    response = Response({'ok': True})
    response['Cache-Control'] = 'no-store'
    return response


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def live_changes(request):
    """Tiny version map the portal polls so it only refetches areas that changed."""
    from .live_changes import current_versions

    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Staff access required.')
    return Response({'versions': current_versions()})


@api_view(['GET', 'POST', 'DELETE'])
@permission_classes([IsAuthenticated])
def landlord_signature(request):
    """Saved landlord signature stamped on leases and notices (admin / property manager)."""
    if not is_staff_portal_user(request.user):
        raise PermissionDenied('Admin or property manager access required.')
    if request.method == 'GET':
        sig = SavedSignature.objects.filter(role=SavedSignature.ROLE_LANDLORD).first()
        if not sig:
            return Response({'image': '', 'updated_at': None, 'signer_name': ''})
        return Response({'image': sig.image_data, 'updated_at': sig.updated_at, 'signer_name': sig.signer_name})
    if not is_admin_user(request.user):
        raise PermissionDenied('Only admin can change the saved landlord signature.')
    if request.method == 'DELETE':
        SavedSignature.objects.filter(role=SavedSignature.ROLE_LANDLORD).delete()
        return Response({'message': 'Saved signature removed.'})
    try:
        image = _clean_signature_image(str(request.data.get('image') or ''))
    except ValueError as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as e:
        logger.warning(f"Could not read signature image: {e}")
        return Response({'error': 'Could not read that image. Please try a PNG or JPG.'}, status=status.HTTP_400_BAD_REQUEST)
    sig, _ = SavedSignature.objects.update_or_create(
        role=SavedSignature.ROLE_LANDLORD,
        defaults={
            'image_data': image,
            'signer_name': (request.data.get('signer_name') or '').strip()[:255],
            'updated_by': request.user,
        },
    )
    return Response({'image': sig.image_data, 'updated_at': sig.updated_at, 'signer_name': sig.signer_name})


TENANT_PROFILE_FIELDS = (
    'dateOfBirth', 'currentAddress', 'currentEmployer', 'jobTitle', 'monthlyIncome',
    'emergencyContactName', 'emergencyContactRelationship', 'emergencyContactPhone',
    'otherOccupants', 'hasPets', 'petCount', 'petsWhich', 'vehicles', 'additionalNotes',
)


def _application_data_dict(raw) -> dict:
    """Normalize tenant.application_data whether stored as dict or JSON string."""
    import json
    if isinstance(raw, dict):
        return dict(raw)
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except (TypeError, ValueError):
            pass
    return {}


def _normalize_profile_dob(value) -> str:
    """HTML date inputs need YYYY-MM-DD; application may store ISO/datetime/US formats."""
    from datetime import datetime as dt

    if value is None:
        return ''
    s = str(value).strip()
    if not s:
        return ''
    if len(s) >= 10 and s[4] == '-' and s[7] == '-':
        return s[:10]
    for fmt in ('%m/%d/%Y', '%m-%d-%Y', '%Y/%m/%d', '%d/%m/%Y'):
        try:
            return dt.strptime(s[:10] if len(s) >= 10 and s[2] in '/-' else s, fmt).strftime('%Y-%m-%d')
        except ValueError:
            continue
    try:
        return dt.fromisoformat(s.replace('Z', '+00:00')).date().isoformat()
    except ValueError:
        return s


def _parse_emergency_contact_blob(raw) -> dict:
    parts = [p.strip() for p in str(raw or '').split(',') if str(p).strip()]
    return {
        'name': parts[0] if len(parts) >= 1 else '',
        'relationship': parts[1] if len(parts) >= 2 else '',
        'phone': parts[2] if len(parts) >= 3 else '',
    }


def build_tenant_profile_details(tenant) -> dict:
    """
    Prefill complete-profile fields from application_data (and nested aliases)
    so tenants are not asked again for info already submitted on apply.
    """
    app = _application_data_dict(getattr(tenant, 'application_data', None))
    employment = app.get('employment') if isinstance(app.get('employment'), dict) else {}

    street = (app.get('currentAddressStreet') or '').strip()
    city = (app.get('currentAddressCity') or '').strip()
    state = (app.get('currentAddressState') or '').strip()
    zip_code = (app.get('currentAddressZip') or '').strip()
    built_address = ', '.join(p for p in (
        street,
        city,
        f'{state} {zip_code}'.strip(),
    ) if p).strip(' ,')

    other = (app.get('otherOccupants') or '').strip()
    if not other and isinstance(app.get('otherOccupantsList'), list):
        bits = []
        for o in app['otherOccupantsList']:
            if not isinstance(o, dict):
                continue
            name = (o.get('name') or '').strip()
            if not name:
                continue
            age = (o.get('age') or '').strip()
            bits.append(f'{name} (age {age})' if age else name)
        other = ', '.join(bits)

    ec_name = (app.get('emergencyContactName') or '').strip()
    ec_rel = (app.get('emergencyContactRelationship') or '').strip()
    ec_phone = (app.get('emergencyContactPhone') or '').strip()
    if not (ec_name or ec_rel or ec_phone):
        parsed = _parse_emergency_contact_blob(app.get('emergencyContact'))
        ec_name, ec_rel, ec_phone = parsed['name'], parsed['relationship'], parsed['phone']

    income = app.get('monthlyIncome')
    if income in (None, '', []):
        income = employment.get('monthlyIncome')

    details = {
        'dateOfBirth': _normalize_profile_dob(
            app.get('dateOfBirth') or app.get('dob') or app.get('birthDate')
        ),
        'currentAddress': (app.get('currentAddress') or built_address or '').strip(),
        'currentEmployer': (
            app.get('currentEmployer')
            or employment.get('employer')
            or app.get('employer')
            or ''
        ).strip(),
        'jobTitle': (
            app.get('jobTitle')
            or employment.get('jobTitle')
            or app.get('occupation')
            or ''
        ).strip(),
        'monthlyIncome': income if income not in (None, '') else '',
        'emergencyContactName': ec_name,
        'emergencyContactRelationship': ec_rel,
        'emergencyContactPhone': ec_phone,
        'otherOccupants': other,
        'hasPets': bool(app.get('hasPets')),
        'petCount': app.get('petCount') or '',
        'petsWhich': app.get('petsWhich') or '',
        # The application saves a list; the profile page shows one line of text
        'vehicles': '; '.join(
            ' '.join(str(v.get(k) or '').strip() for k in ('year', 'make', 'model', 'color', 'plate', 'state') if v.get(k))
            for v in app['vehicles'] if isinstance(v, dict)
        ) if isinstance(app.get('vehicles'), list) else (app.get('vehicles') or ''),
        'additionalNotes': app.get('additionalNotes') or '',
    }
    return details


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
@parser_classes([parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser])
def tenant_profile_by_token(request):
    """
    GET  /api/tenant-profile/?token=  — resident details from application / prior save
    POST /api/tenant-profile/?token=  — resident completes/updates their details
    """
    import json
    from django.core import signing

    raw = request.query_params.get('token') or ''
    try:
        payload = signing.loads(raw, salt='tenant-profile', max_age=60 * 60 * 24 * 30)
        tenant = Tenant.objects.get(id=payload.get('t'))
    except (signing.BadSignature, signing.SignatureExpired, Tenant.DoesNotExist, TypeError, AttributeError):
        return Response({'error': 'This link is invalid or has expired.'}, status=status.HTTP_400_BAD_REQUEST)

    app = _application_data_dict(tenant.application_data)
    if request.method == 'GET':
        from .serializers import TenantSerializer
        helper = TenantSerializer(context={'request': request})
        photo_ids = helper._normalize_file_entries(tenant.id, tenant.photo_id_files)
        return Response({
            'name': tenant.name,
            'email': tenant.email,
            'phone': tenant.phone,
            'property_unit': tenant.property_unit,
            'lease_start': tenant.lease_start,
            'lease_end': tenant.lease_end,
            'details': build_tenant_profile_details(tenant),
            'photo_id_files': photo_ids,
            'completed_at': app.get('profileCompletedAt'),
        })

    try:
        body = json.loads(request.data.get('data')) if 'data' in request.data else request.data
    except (TypeError, ValueError):
        body = {}
    details = body.get('details') or {}
    for k in TENANT_PROFILE_FIELDS:
        if k in details:
            app[k] = details[k]
    if app.get('emergencyContactName') or app.get('emergencyContactPhone'):
        app['emergencyContact'] = ', '.join(
            x for x in (app.get('emergencyContactName'), app.get('emergencyContactRelationship'),
                        app.get('emergencyContactPhone')) if x
        )
    app['profileCompletedAt'] = timezone.now().isoformat()
    tenant.application_data = app
    update = ['application_data']
    phone = (body.get('phone') or '').strip()
    if phone:
        tenant.phone = phone
        update.append('phone')

    id_files = request.FILES.getlist('photo_id_files') if hasattr(request, 'FILES') else []
    if id_files:
        saved = list(tenant.photo_id_files or [])
        for f in id_files[:5]:
            stamp = timezone.now().strftime('%Y%m%d_%H%M%S')
            path = default_storage.save(f"tenants/tenant_{tenant.id}/photo_id_{stamp}_{f.name}", ContentFile(f.read()))
            saved.append({'filename': f.name, 'path': path, 'size': f.size, 'uploaded_at': timezone.now().isoformat()})
        tenant.photo_id_files = saved
        update.append('photo_id_files')
    tenant.save(update_fields=update)
    return Response({'message': 'Thank you! Your details have been saved.'})


def _create_lease_signing_inquiry(*, legal_doc, role: str, note: str, before_signing: bool = True):
    """Save a lease concern as an Inquiry (separate from Zillow / website leads)."""
    from .models import Inquiry

    tenant = legal_doc.tenant
    name = (tenant.name or '').strip()
    parts = name.split(None, 1) if name else []
    first_name = parts[0] if parts else ''
    last_name = parts[1] if len(parts) > 1 else ''
    when = 'before signing' if before_signing else 'with their signature'
    unit = (tenant.property_unit or '').strip()
    header = (
        f'Lease question ({when}) — {name or "Signer"}'
        + (f' · {unit}' if unit else '')
        + f' · party: {role}'
    )
    message = f'{header}\n\n{note}'.strip()
    inquiry = Inquiry.objects.create(
        first_name=first_name,
        last_name=last_name,
        email=(tenant.email or '').strip() or 'unknown@neelacapital.com',
        phone=(tenant.phone or '').strip(),
        message=message[:5000],
        property_address=unit,
        source='lease_signing',
        lead_category='lease_question',
        status='new',
        stage='new',
        next_action='Reply to lease signing question',
        converted_tenant=tenant,
    )
    try:
        from .email_service import send_contact_message_to_manager
        send_contact_message_to_manager(
            tenant_id=tenant.id,
            sender_name=name or None,
            sender_email=(tenant.email or '').strip() or None,
            message=message[:2000],
        )
    except Exception as e:
        logger.warning('Lease signing inquiry saved but staff email failed: %s', e, exc_info=True)
    return inquiry


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
def sign_lease_by_token(request):
    """
    GET  /api/sign-lease/?token=<uuid>  — validate token, return signing metadata for that party
    POST /api/sign-lease/?token=<uuid>  — submit that party's signature
    POST /api/sign-lease/?token=<uuid>  with action=send_note — message only (no signature)

    Tenant token → stamps tenant fields; then AwaitingOccupant (if adult email) or AwaitingLandlord.
    Occupant token → stamps occupant fields, status AwaitingLandlord, emails landlord.
    Landlord token → stamps landlord fields, status Signed, tenant Approved, both-parties emails.
    Active resident status is only set later via Finalize Move-In.
    """
    from .lease_signing import (
        STATUS_AWAITING_LANDLORD,
        STATUS_AWAITING_OCCUPANT,
        STATUS_SIGNED,
        complete_landlord_signature,
        complete_occupant_signature,
        complete_tenant_signature,
        fields_for_role,
        first_adult_occupant,
        get_saved_signature,
        stamp_and_save,
    )
    from .models import LeaseSigningToken as LST

    raw_token = request.query_params.get('token') or request.data.get('token')
    if not raw_token:
        return Response({'error': 'token is required'}, status=status.HTTP_400_BAD_REQUEST)

    try:
        signing_token = LeaseSigningToken.objects.select_related(
            'legal_document__tenant'
        ).get(token=raw_token)
    except (LeaseSigningToken.DoesNotExist, Exception):
        return Response({'error': 'Invalid or expired signing link.'}, status=status.HTTP_404_NOT_FOUND)

    legal_doc = signing_token.legal_document
    role = signing_token.role or LST.ROLE_TENANT
    if legal_doc.status == STATUS_VOIDED:
        return Response({'error': VOIDED_LEASE_MESSAGE}, status=status.HTTP_410_GONE)

    if role == LST.ROLE_DOWNLOAD:
        return Response(
            {'error': 'This link is for downloading the signed lease only.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    post_tenant_statuses = (STATUS_AWAITING_OCCUPANT, STATUS_AWAITING_LANDLORD, STATUS_SIGNED)

    def _signing_page_payload(*, fields, already_signed: bool = False):
        request_obj = request._request if hasattr(request, '_request') else request
        pdf_proxy_url = request_obj.build_absolute_uri(
            f"/api/legal-documents/{legal_doc.id}/pdf/?token={raw_token}"
        )
        occ = first_adult_occupant(legal_doc.tenant) if role == LST.ROLE_OCCUPANT else None
        from .lease_service import normalize_lease_display_content

        display_content = normalize_lease_display_content(
            legal_doc.generated_content or '',
            legal_doc.tenant,
        )
        return {
            'id': legal_doc.id,
            'tenant_id': legal_doc.tenant_id,
            'tenant_name': legal_doc.tenant.name,
            'occupant_name': (occ or {}).get('name') or '',
            'property_unit': legal_doc.tenant.property_unit,
            'type': legal_doc.type,
            'status': legal_doc.status,
            'party': role,
            'tenant_signed': legal_doc.status in post_tenant_statuses,
            'already_signed': already_signed,
            'pdf_url': pdf_proxy_url,
            'generated_content': display_content,
            'fields': fields,
            'saved_signature': get_saved_signature('landlord') if role == LST.ROLE_LANDLORD else '',
        }

    # Fully signed leases: reopen the email link to view the executed PDF, not to sign again.
    if request.method == 'GET' and legal_doc.status == STATUS_SIGNED:
        return Response(
            _signing_page_payload(fields=[], already_signed=True),
            status=status.HTTP_200_OK,
        )

    if not signing_token.is_valid:
        # Party already finished their step — show the signed file instead of a dead link.
        if request.method == 'GET':
            if role == LST.ROLE_TENANT and legal_doc.status in post_tenant_statuses:
                return Response(
                    _signing_page_payload(fields=[], already_signed=True),
                    status=status.HTTP_200_OK,
                )
            if role == LST.ROLE_OCCUPANT and legal_doc.status in (STATUS_AWAITING_LANDLORD, STATUS_SIGNED):
                return Response(
                    _signing_page_payload(fields=[], already_signed=True),
                    status=status.HTTP_200_OK,
                )
            if role == LST.ROLE_LANDLORD and legal_doc.status == STATUS_SIGNED:
                return Response(
                    _signing_page_payload(fields=[], already_signed=True),
                    status=status.HTTP_200_OK,
                )
        return Response({'error': 'This signing link has already been used or has expired.'}, status=status.HTTP_410_GONE)

    # Pre-sign concern: create an Inquiry without consuming the signing token.
    if request.method == 'POST' and (request.data.get('action') or '').strip() == 'send_note':
        if role == LST.ROLE_LANDLORD:
            return Response(
                {'error': 'Landlord countersign does not use this message box.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        note = (request.data.get('signer_note') or request.data.get('message') or '').strip()
        if not note:
            return Response({'error': 'Please enter a message before sending.'}, status=status.HTTP_400_BAD_REQUEST)
        if len(note) > 2000:
            note = note[:2000]
        inquiry = _create_lease_signing_inquiry(
            legal_doc=legal_doc, role=role, note=note, before_signing=True,
        )
        try:
            from .activity import log_activity
            log_activity(
                action='lease_signer_note',
                summary=f'{legal_doc.tenant.name} sent a lease question before signing',
                tenant=legal_doc.tenant,
                legal_document=legal_doc,
                metadata={'note': note, 'party': role, 'inquiry_id': inquiry.id, 'before_signing': True},
            )
        except Exception as note_err:
            logger.warning('Could not log pre-sign lease note: %s', note_err)
        return Response({
            'status': 'note_sent',
            'message': 'Your message was sent to the office. You can still review and sign when ready.',
            'inquiry_id': inquiry.id,
        }, status=status.HTTP_200_OK)

    if request.method == 'GET':
        if role == LST.ROLE_TENANT and legal_doc.status in post_tenant_statuses:
            return Response(
                _signing_page_payload(fields=[], already_signed=True),
                status=status.HTTP_200_OK,
            )
        if role == LST.ROLE_OCCUPANT and legal_doc.status in (STATUS_AWAITING_LANDLORD, STATUS_SIGNED):
            return Response(
                _signing_page_payload(fields=[], already_signed=True),
                status=status.HTTP_200_OK,
            )
        if role == LST.ROLE_OCCUPANT and legal_doc.status != STATUS_AWAITING_OCCUPANT:
            return Response(
                {'error': 'The tenant has not signed this lease yet.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if role == LST.ROLE_LANDLORD and legal_doc.status != STATUS_AWAITING_LANDLORD:
            if legal_doc.status == STATUS_AWAITING_OCCUPANT:
                return Response(
                    {'error': 'Waiting for the adult occupant to sign before the landlord.'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(
                {'error': 'The tenant has not signed this lease yet.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        fields = (
            fields_for_role(role, legal_doc=legal_doc)
            if (legal_doc.type or '').lower() == 'lease agreement'
            else []
        )
        return Response(
            _signing_page_payload(fields=fields, already_signed=False),
            status=status.HTTP_200_OK,
        )

    # POST — submit signed values for this party
    if role == LST.ROLE_TENANT and legal_doc.status in post_tenant_statuses:
        return Response({'error': 'Tenant has already signed this lease.'}, status=status.HTTP_400_BAD_REQUEST)
    if role == LST.ROLE_OCCUPANT and legal_doc.status in (STATUS_AWAITING_LANDLORD, STATUS_SIGNED):
        return Response({'error': 'Occupant has already signed this lease.'}, status=status.HTTP_400_BAD_REQUEST)
    if role == LST.ROLE_OCCUPANT and legal_doc.status != STATUS_AWAITING_OCCUPANT:
        return Response({'error': 'Tenant must sign before the occupant.'}, status=status.HTTP_400_BAD_REQUEST)
    if role == LST.ROLE_LANDLORD and legal_doc.status == STATUS_SIGNED:
        return Response({'error': 'Lease is already fully signed.'}, status=status.HTTP_400_BAD_REQUEST)
    if role == LST.ROLE_LANDLORD and legal_doc.status != STATUS_AWAITING_LANDLORD:
        return Response({'error': 'Prior parties must sign before the landlord.'}, status=status.HTTP_400_BAD_REQUEST)

    values = request.data.get('values')
    fields = request.data.get('fields')
    signer_note = (request.data.get('signer_note') or request.data.get('message') or '').strip()
    if len(signer_note) > 2000:
        signer_note = signer_note[:2000]
    if not isinstance(values, dict):
        return Response({'error': 'values must be an object'}, status=status.HTTP_400_BAD_REQUEST)
    if not isinstance(fields, list):
        return Response({'error': 'fields must be an array'}, status=status.HTTP_400_BAD_REQUEST)

    # Signing must not rewrite lease body (co-signer, utilities, etc.).
    # Stamp signatures onto the existing branded PDF only.
    pdf_bytes = read_legal_document_pdf_bytes(legal_doc, use_cache=False)
    if not pdf_bytes:
        return Response({'error': 'Could not retrieve PDF'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    try:
        from .lease_service import build_lease_pdf_filename
        if role == LST.ROLE_LANDLORD:
            party_prefix = 'Landlord_Signed_Lease'
        elif role == LST.ROLE_OCCUPANT:
            party_prefix = 'Occupant_Signed_Lease'
        else:
            party_prefix = 'Tenant_Signed_Lease'
        filename = build_lease_pdf_filename(legal_doc.tenant, prefix=party_prefix)
        from .lease_signing import limit_to_own_fields, merge_stamp_fields
        fields, values = limit_to_own_fields(role, legal_doc, fields, values)
        stamp_fields = merge_stamp_fields(fields_for_role(role, legal_doc=legal_doc), fields)
        stamp_and_save(legal_doc, pdf_bytes, stamp_fields, values, filename)
    except ValueError as e:
        return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
    except Exception as e:
        logger.error(f"Error stamping PDF (token signing): {e}", exc_info=True)
        return Response(
            {'error': 'The signed lease could not be saved. Please try again.'},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )

    request_obj = request._request if hasattr(request, '_request') else request
    audit = {
        'signed_at': timezone.now().isoformat(),
        'tenant_id': legal_doc.tenant_id,
        'party': role,
        'ip': request_obj.META.get('REMOTE_ADDR'),
        'user_agent': (request_obj.META.get('HTTP_USER_AGENT') or '')[:500],
        'method': 'token_link',
    }
    if signer_note:
        audit['note'] = signer_note

    # Keep token on pdf_url so Save / Print still works after the link is marked used.
    # Mark used only after status updates succeed so a failed countersign does not burn the link.
    pdf_url = request_obj.build_absolute_uri(
        f"/api/legal-documents/{legal_doc.id}/pdf/?token={raw_token}"
    )

    def _mark_token_used():
        signing_token.used_at = timezone.now()
        signing_token.save(update_fields=['used_at'])

    if role == LST.ROLE_TENANT:
        complete_tenant_signature(legal_doc, audit)
        _mark_token_used()
        if signer_note:
            try:
                from .activity import log_activity, notify_user
                from django.contrib.auth import get_user_model
                inquiry = _create_lease_signing_inquiry(
                    legal_doc=legal_doc, role=role, note=signer_note, before_signing=False,
                )
                log_activity(
                    action='lease_signer_note',
                    summary=f'{legal_doc.tenant.name} left a note while signing',
                    tenant=legal_doc.tenant,
                    legal_document=legal_doc,
                    metadata={'note': signer_note, 'party': role, 'inquiry_id': inquiry.id},
                )
                for staff in get_user_model().objects.filter(is_staff=True, is_active=True)[:25]:
                    notify_user(
                        staff,
                        title=f'Signer note: {legal_doc.tenant.name}',
                        body=signer_note[:500],
                        category='lease',
                        link='/admin',
                        tenant=legal_doc.tenant,
                    )
            except Exception as note_err:
                logger.warning('Could not record signer note: %s', note_err)
        next_status = legal_doc.status
        if next_status == STATUS_AWAITING_OCCUPANT:
            msg = 'Tenant signature recorded. The adult occupant has been emailed to sign next.'
        else:
            msg = 'Tenant signature recorded. Landlord has been notified to counter-sign.'
        return Response({
            'status': next_status,
            'party': role,
            'message': msg,
            'pdf_url': pdf_url,
        }, status=status.HTTP_200_OK)

    if role == LST.ROLE_OCCUPANT:
        complete_occupant_signature(legal_doc, audit)
        _mark_token_used()
        return Response({
            'status': STATUS_AWAITING_LANDLORD,
            'party': role,
            'message': 'Occupant signature recorded. Landlord has been notified to counter-sign.',
            'pdf_url': pdf_url,
        }, status=status.HTTP_200_OK)

    complete_landlord_signature(legal_doc, audit)
    _mark_token_used()
    return Response({
        'status': STATUS_SIGNED,
        'party': role,
        'message': (
            'Lease fully signed by all parties. Application is Approved — '
            'use Finalize Move-In when ready.'
        ),
        'pdf_url': pdf_url,
        'signed_at': legal_doc.signed_at.isoformat() if legal_doc.signed_at else None,
    }, status=status.HTTP_200_OK)

class ActivityLogViewSet(viewsets.ReadOnlyModelViewSet):
    """Staff activity feed for Phase 1 audit trail."""
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        from .models import ActivityLog
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Staff access required.')
        qs = ActivityLog.objects.select_related('tenant', 'property', 'actor').all()
        tenant_id = self.request.query_params.get('tenant')
        if tenant_id:
            qs = qs.filter(tenant_id=tenant_id)
        return qs[:200]

    def list(self, request, *args, **kwargs):
        from .models import ActivityLog
        qs = self.get_queryset()
        data = [
            {
                'id': row.id,
                'action': row.action,
                'summary': row.summary,
                'actor_label': row.actor_label,
                'tenant_id': row.tenant_id,
                'tenant_name': row.tenant.name if row.tenant_id else '',
                'property_id': row.property_id,
                'legal_document_id': row.legal_document_id,
                'metadata': row.metadata,
                'created_at': row.created_at.isoformat() if row.created_at else None,
            }
            for row in qs
        ]
        return Response(data)


class PortalNotificationViewSet(viewsets.ViewSet):
    """In-app notifications for the logged-in user."""
    permission_classes = [IsAuthenticated]

    def list(self, request):
        from .models import PortalNotification
        qs = PortalNotification.objects.filter(user=request.user)[:100]
        unread = PortalNotification.objects.filter(user=request.user, read_at__isnull=True).count()
        data = [
            {
                'id': n.id,
                'title': n.title,
                'body': n.body,
                'category': n.category,
                'link': n.link,
                'tenant_id': n.tenant_id,
                'read_at': n.read_at.isoformat() if n.read_at else None,
                'created_at': n.created_at.isoformat() if n.created_at else None,
            }
            for n in qs
        ]
        return Response({'unread_count': unread, 'results': data})

    @action(detail=True, methods=['post'], url_path='mark-read')
    def mark_read(self, request, pk=None):
        from .activity import mark_notification_read
        ok = mark_notification_read(int(pk), request.user)
        if not ok:
            return Response({'error': 'Not found'}, status=status.HTTP_404_NOT_FOUND)
        return Response({'ok': True})

    @action(detail=False, methods=['post'], url_path='mark-all-read')
    def mark_all_read(self, request):
        from .models import PortalNotification
        PortalNotification.objects.filter(user=request.user, read_at__isnull=True).update(read_at=timezone.now())
        return Response({'ok': True})

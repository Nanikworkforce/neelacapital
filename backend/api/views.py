from rest_framework import viewsets, parsers, status
from rest_framework.decorators import action, api_view, permission_classes, parser_classes
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated, AllowAny
from .models import *
from .serializers import *
from .lease_service import generate_lease_pdf, save_lease_document, stamp_signed_pdf
from .email_service import *
from accounts.user_service import *
from django.utils import timezone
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

def download_cloudinary_file(resource_path, resource_types=None, formats=None):
    """
    Download a file from Cloudinary using API authentication.
    Handles authenticated delivery and returns file bytes.
    
    Args:
        resource_path: The path/public_id of the file in Cloudinary
    
    Returns:
        bytes: The file content, or None if failed
    """
    try:
        # Remove leading slash and get clean path
        clean_path = (resource_path or '').lstrip('/').replace('\\', '/')
        if not clean_path:
            return None

        # After tenant/landlord stamp, public_id may be stored with or without .pdf /
        # with or without a media/ prefix. Try common variants.
        candidates = []
        for pid in (
            clean_path,
            clean_path[:-4] if clean_path.lower().endswith('.pdf') else f"{clean_path}.pdf",
            clean_path[6:] if clean_path.startswith('media/') else f"media/{clean_path}",
        ):
            if pid and pid not in candidates:
                candidates.append(pid)
            no_ext = pid[:-4] if pid.lower().endswith('.pdf') else pid
            if no_ext and no_ext not in candidates:
                candidates.append(no_ext)

        resource_types = resource_types or ['raw']
        formats = formats or ['pdf']
        delivery_types = ['upload', 'authenticated', 'private']

        for public_id in candidates:
            logger.info(f"Attempting to download Cloudinary file: {public_id}")

            for resource_type in resource_types:
                for file_format in formats:
                    for delivery_type in delivery_types:
                        try:
                            if hasattr(cloudinary.utils, 'private_download_url'):
                                if not file_format:
                                    continue
                                download_url = cloudinary.utils.private_download_url(
                                    public_id,
                                    format=file_format,
                                    resource_type=resource_type,
                                    type=delivery_type,
                                    attachment=False,
                                )
                                response = requests.get(download_url, timeout=30)
                                if response.status_code == 200:
                                    logger.info(
                                        f"Downloaded Cloudinary file via {resource_type}/{delivery_type}: {public_id}"
                                    )
                                    return response.content
                        except Exception as e:
                            logger.warning(f"Error with {public_id}/{resource_type}/{delivery_type}: {e}")
                            continue

            # Admin API fallback for this candidate
            for resource_type in resource_types:
                try:
                    resource_info = cloudinary.api.resource(
                        public_id,
                        resource_type=resource_type,
                        type='upload',
                    )
                except Exception:
                    continue
                secure_url = resource_info.get('secure_url')
                if not secure_url:
                    continue
                try:
                    response = requests.get(secure_url, timeout=30)
                    if response.status_code == 200:
                        logger.info(f"Downloaded Cloudinary file via Admin API: {public_id}")
                        return response.content
                except Exception as e:
                    logger.warning(f"Admin API secure_url failed for {public_id}: {e}")

        logger.error(f"All download methods failed for: {clean_path} (tried {candidates})")
        return None

    except Exception as e:
        logger.error(f"Error in download_cloudinary_file: {e}")
        import traceback
        traceback.print_exc()
        return None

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
        qs = Inquiry.objects.all().order_by('-created_at')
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

    def create(self, request, *args, **kwargs):
        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
        first_name = (data.get('first_name') or data.get('firstName') or '').strip()
        last_name = (data.get('last_name') or data.get('lastName') or '').strip()
        email = (data.get('email') or '').strip()
        message = (data.get('message') or '').strip()
        phone = (data.get('phone') or '').strip()
        source = (data.get('source') or 'website').strip() or 'website'

        if not email:
            return Response({'error': 'email is required'}, status=status.HTTP_400_BAD_REQUEST)
        if not message:
            return Response({'error': 'message is required'}, status=status.HTTP_400_BAD_REQUEST)

        inquiry = Inquiry.objects.create(
            first_name=first_name,
            last_name=last_name,
            email=email,
            phone=phone,
            message=message,
            source=source if source in ('website', 'portal') else 'website',
            status='new',
        )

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


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def dashboard_stats(request):
    """Return aggregate stats for dashboard without loading full lists."""
    if not is_staff_portal_user(request.user):
        return Response({'error': 'Forbidden'}, status=status.HTTP_403_FORBIDDEN)

    tenants = filter_tenants_for_user(Tenant.objects.all(), request.user)
    payments = filter_payments_for_user(Payment.objects.all(), request.user)
    tickets = filter_maintenance_for_user(MaintenanceRequest.objects.all(), request.user)

    total_revenue = payments.filter(status='Paid').aggregate(total=Sum('amount'))['total'] or 0
    overdue_amount = tenants.filter(balance__gt=0).aggregate(total=Sum('balance'))['total'] or 0
    tenant_count = tenants.count()
    active_count = tenants.filter(status='Active').count()
    occupancy_rate = round((active_count / tenant_count) * 100) if tenant_count else 0
    open_tickets = tickets.exclude(status='Resolved').count()
    new_applications = tenants.filter(status='Applicant').count()
    return Response({
        'totalRevenue': float(total_revenue),
        'overdueAmount': float(overdue_amount),
        'occupancyRate': occupancy_rate,
        'openTickets': open_tickets,
        'newApplications': new_applications,
    })


# Note: OAuth callback and token refresh functions removed - using JWT authentication instead
def _mark_tenant_property_occupied(tenant):
    """After Finalize Move-In, flag the applied-for property Occupied so it stops taking applications."""
    app = tenant.application_data or {}
    prop = None
    prop_id = app.get('propertyId')
    if prop_id:
        prop = Property.objects.filter(pk=prop_id).first()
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
    if prop is None:
        logger.info('Finalize move-in: no property match for tenant %s', tenant.id)
        return
    if prop.status != 'occupied':
        prop.status = 'occupied'
        prop.save(update_fields=['status'])
        logger.info('Property %s marked occupied after move-in of tenant %s', prop.id, tenant.id)


class TenantViewSet(viewsets.ModelViewSet):
    queryset = Tenant.objects.all()
    serializer_class = TenantSerializer
    permission_classes = [IsAuthenticated]
    parser_classes = [parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser]

    def get_permissions(self):
        # Public apply + status check only; everything else requires login.
        if self.action in ('create', 'check_status'):
            return [AllowAny()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = Tenant.objects.all().order_by('-id')
        qs = get_tenant_queryset_for_user(qs, self.request.user)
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
        if not is_staff_portal_user(self.request.user):
            raise PermissionDenied('Only admin or property manager can delete tenants.')
        instance.delete()

    def perform_create(self, serializer):
        email = (serializer.validated_data.get('email') or '').strip()
        if email and Tenant.objects.filter(
            email__iexact=email, status__in=['Active', 'Eviction Pending']
        ).exists():
            raise ValidationError({
                'email': ['This email already belongs to an active tenant. Please use a different email or contact the office.'],
            })
        tenant = serializer.save()
        # Persist a clear label (e.g. "6707 Sherman St — Unit 1") before emails fire
        try:
            from .property_units_service import normalize_tenant_property_unit
            if normalize_tenant_property_unit(tenant):
                tenant.save(update_fields=['property_unit'])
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
            _mark_tenant_property_occupied(tenant)
        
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
        if Tenant.objects.filter(email__iexact=email, status__in=['Active', 'Eviction Pending']).exists():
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
        message = (
            f"Hi {first},\n\n"
            f"Neela Capital Investments has set up your resident profile for {tenant.property_unit}.\n"
            f"Please take a few minutes to review and complete your details here:\n\n{url}\n\n"
            "This link is valid for 30 days.\n\nThank you,\nNeela Capital Investments"
        )
        html = (
            f"<p>Hi {first},</p>"
            f"<p>Neela Capital Investments has set up your resident profile for <b>{tenant.property_unit}</b>.</p>"
            f"<p>Please take a few minutes to review and complete your details:</p>"
            f"<p><a href=\"{url}\" style=\"display:inline-block;background-color:#000000;color:#ffffff !important;"
            f"padding:14px 28px;text-decoration:none;border-radius:6px;font-weight:600;border:2px solid #000000\">"
            f"Complete my details</a></p>"
            "<p style=\"color:#64748b;font-size:12px\">This link is valid for 30 days.</p>"
            "<p>Thank you,<br/>Neela Capital Investments</p>"
        )
        try:
            send_email_with_logging(
                subject='Please complete your resident details - Neela Capital',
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
        if not self._send_profile_link(tenant):
            return Response({'error': 'Could not send the email.'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        return Response({'message': f'Link sent to {tenant.email}.'})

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
            tenants = Tenant.objects.filter(email__iexact=email)
            
            matched_tenant = None
            for t in tenants:
                if not t.phone:
                    continue
                t_phone_clean = ''.join(filter(str.isdigit, str(t.phone)))
                if clean_phone in t_phone_clean or t_phone_clean in clean_phone:
                    matched_tenant = t
                    break
            
            if matched_tenant:
                # Public status check — only status fields, not financials / ID docs / credit.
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

    @action(detail=False, methods=['get'], permission_classes=[IsAuthenticated], url_path='me', url_name='me')
    def me(self, request):
        
        user = request.user
        try:
            tenant = Tenant.objects.filter(email=user.email).first()
            if not tenant:
                return Response(
                    {'error': 'No tenant found for this user'},
                    status=status.HTTP_404_NOT_FOUND
                )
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
            Payment.objects.select_related('tenant').order_by('-date', '-id'),
            self.request.user,
        )

    def get_serializer_class(self):
        if self.action == 'list':
            return PaymentListSerializer
        return PaymentSerializer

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
        """Override create to send invoice email after payment is created."""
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
        invoice_email_sent = False

        # Pending proof / invoices are not collected income until admin marks Paid.
        if payment.status == 'Paid':
            # Send invoice email to tenant (same pattern as Legal & Compliance)
            try:
                try:
                    run_async(send_payment_invoice_to_tenant, payment.id)
                    logger.info(f"Queued invoice email to tenant {payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}")
                    invoice_email_sent = True
                except Exception:
                    # Celery not available or misconfigured; run inline
                    send_payment_invoice_to_tenant(payment.id)
                    logger.info(f"Sent invoice email inline to tenant {payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}")
                    invoice_email_sent = True
            except Exception as e:
                logger.error(f"Failed to send invoice email: {e}")
                # Don't fail the whole request if email fails

            # Send confirmation email if payment method is provided
            if payment.method:
                try:
                    try:
                        run_async(send_payment_confirmation_to_tenant, payment.id)
                        logger.info(f"Queued confirmation email to tenant {payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}")
                    except Exception:
                        # Celery not available or misconfigured; run inline
                        send_payment_confirmation_to_tenant(payment.id)
                        logger.info(f"Sent confirmation email inline to tenant {payment.tenant.email if payment.tenant else 'unknown'} for payment {payment.id}")
                except Exception as e:
                    logger.error(f"Failed to send confirmation email: {e}")
                    # Don't fail the whole request if email fails

        # Send admin notification when tenant uploads proof of payment
        if payment.proof_of_payment_files and len(payment.proof_of_payment_files) > 0:
            try:
                try:
                    run_async(send_proof_of_payment_notification_to_admin, payment.id)
                    logger.info(f"Queued proof-of-payment admin notification for payment {payment.id}")
                except Exception:
                    send_proof_of_payment_notification_to_admin(payment.id)
                    logger.info(f"Sent proof-of-payment admin notification inline for payment {payment.id}")
            except Exception as e:
                logger.error(f"Failed to send proof-of-payment admin notification: {e}")

        response_data = dict(serializer.data)
        response_data['invoice_email_sent'] = invoice_email_sent
        headers = self.get_success_headers(serializer.data)
        return Response(response_data, status=status.HTTP_201_CREATED, headers=headers)
    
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
        
        # If status changed to 'Paid', send receipt email
        if old_status != 'Paid' and new_status == 'Paid':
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
            serializer.save(created_by=user)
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
        qs = MaintenanceRequest.objects.all()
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
        
        maintenance_request = serializer.save()
        new_status = maintenance_request.status
        new_updates = maintenance_request.updates or []
        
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
        from .models import DocumentTemplateVersion

        template = self.get_object()
        try:
            version = template.versions.get(pk=vid)
        except DocumentTemplateVersion.DoesNotExist:
            return Response({'error': 'Version not found'}, status=status.HTTP_404_NOT_FOUND)
        if not version.pdf_file:
            return Response({'error': 'No PDF on this version'}, status=status.HTTP_404_NOT_FOUND)

        pdf_bytes = None
        try:
            version.pdf_file.open('rb')
            pdf_bytes = version.pdf_file.read()
            version.pdf_file.close()
        except Exception as e:
            logger.warning('Could not read template version PDF %s: %s', vid, e)

        if not pdf_bytes and hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
            public_id = (version.pdf_file.name or '').lstrip('/')
            pdf_bytes = download_cloudinary_file(public_id)

        if not pdf_bytes:
            return Response({'error': 'Could not retrieve PDF'}, status=status.HTTP_404_NOT_FOUND)

        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        response['Content-Disposition'] = (
            f'inline; filename="template_{template.id}_v{version.version_number}.pdf"'
        )
        response['X-Content-Type-Options'] = 'nosniff'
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
        queryset = LegalDocument.objects.all()
        queryset = filter_legal_documents_for_user(queryset, self.request.user)
        tenant_id = self.request.query_params.get('tenant')
        if tenant_id:
            queryset = queryset.filter(tenant_id=tenant_id)
        return queryset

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
            # Prefer frozen template version fields; else full tenant+landlord fallback map
            if getattr(legal_doc, 'template_version_id', None):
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

        pdf_bytes = None
        if hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
            public_id = (legal_doc.pdf_file.name or '').lstrip('/')
            pdf_bytes = download_cloudinary_file(public_id)
        if not pdf_bytes:
            try:
                legal_doc.pdf_file.open('rb')
                pdf_bytes = legal_doc.pdf_file.read()
                legal_doc.pdf_file.close()
            except Exception as e:
                logger.warning(f"Could not read PDF file from storage: {e}")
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
        elif legal_doc.status == STATUS_AWAITING_LANDLORD and bool(values.get('landlord_signature')):
            party = LST.ROLE_LANDLORD
        elif legal_doc.status == STATUS_AWAITING_OCCUPANT and bool(values.get('occupant_signature')):
            party = LST.ROLE_OCCUPANT
        else:
            party = LST.ROLE_TENANT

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
            stamp_fields = fields_for_role(party, legal_doc=legal_doc) or fields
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

        if signing_token and signing_token.legal_document_id == legal_doc.id:
            signing_token.used_at = timezone.now()
            signing_token.save(update_fields=['used_at'])

        pdf_qs = f"?token={raw_token}" if raw_token else ""
        pdf_url = request_obj.build_absolute_uri(
            f"/api/legal-documents/{legal_doc.id}/pdf/{pdf_qs}"
        )

        if party == LST.ROLE_TENANT:
            complete_tenant_signature(legal_doc, audit)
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
            serializer = self.get_serializer(legal_doc)
            data = dict(serializer.data)
            data['pdf_url'] = pdf_url
            data['status'] = STATUS_AWAITING_LANDLORD
            data['message'] = 'Occupant signature recorded. Landlord has been notified to counter-sign.'
            return Response(data, status=status.HTTP_200_OK)

        complete_landlord_signature(legal_doc, audit)
        serializer = self.get_serializer(legal_doc)
        data = dict(serializer.data)
        data['pdf_url'] = pdf_url
        data['signed_at'] = legal_doc.signed_at.isoformat() if legal_doc.signed_at else None
        data['status'] = STATUS_SIGNED
        return Response(data, status=status.HTTP_200_OK)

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

        from datetime import timedelta
        from .models import LeaseSigningToken
        from .lease_signing import create_signing_token

        # Create a fresh tenant token (invalidate previous tenant token for this doc)
        signing_token = create_signing_token(legal_doc, LeaseSigningToken.ROLE_TENANT)

        # Send lease-ready email first — only mark Sent if delivery succeeds.
        from .email_service import (
            _send_lease_ready_for_signing,
            get_frontend_url,
            run_async,
            send_admin_lease_sent_counter_sign_notice,
            _send_admin_lease_sent_counter_sign_notice,
        )
        signing_url = f"{get_frontend_url()}/sign-lease?token={signing_token.token}"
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
        from .lease_signing import save_stamped_pdf
        from .email_service import run_async, send_lease_signed_confirmation

        filename = build_lease_pdf_filename(legal_doc.tenant, prefix='Lease_Signed')
        if not filename.lower().endswith('.pdf'):
            filename = f'{filename}.pdf'

        save_stamped_pdf(legal_doc, pdf_bytes, filename)
        legal_doc.status = 'Signed'
        legal_doc.delivery_method = legal_doc.delivery_method or 'Acrobat'
        legal_doc.signed_at = dj_timezone.now()
        audit = dict(legal_doc.signing_audit or {})
        audit['acrobat_manual'] = {
            'uploaded_by': getattr(request.user, 'email', None) or str(request.user),
            'uploaded_at': legal_doc.signed_at.isoformat(),
            'original_filename': getattr(upload, 'name', '') or filename,
        }
        legal_doc.signing_audit = audit
        legal_doc.save()

        legal_doc.tenant.lease_status = 'Signed'
        legal_doc.tenant.save(update_fields=['lease_status'])

        try:
            run_async(send_lease_signed_confirmation, legal_doc.id)
        except Exception:
            try:
                send_lease_signed_confirmation(legal_doc.id)
            except Exception as e:
                logger.warning(f'Could not send lease signed confirmation: {e}')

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
        from .email_service import get_frontend_url

        signing_token = create_signing_token(legal_doc, LeaseSigningToken.ROLE_LANDLORD)
        signing_url = f"{get_frontend_url()}/sign-lease?token={signing_token.token}"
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

        pdf_bytes = None
        if hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
            public_id = (legal_doc.pdf_file.name or "").lstrip("/")
            logger.info(f"Attempting to download PDF for document {pk}, path: {public_id}")
            pdf_bytes = download_cloudinary_file(public_id)
            if pdf_bytes:
                logger.info(f"Successfully retrieved PDF for document {pk} ({len(pdf_bytes)} bytes)")
        if not pdf_bytes:
            try:
                legal_doc.pdf_file.open('rb')
                pdf_bytes = legal_doc.pdf_file.read()
                legal_doc.pdf_file.close()
            except Exception as e:
                logger.warning(f"Could not read PDF file for document {pk}: {e}")
        if not pdf_bytes:
            return Response({'error': 'Could not retrieve PDF'}, status=status.HTTP_404_NOT_FOUND)

        # Flatten leftover AcroForm widgets so filled values don't show as blue boxes
        try:
            from .lease_pdf_template import flatten_form_fields

            pdf_bytes = flatten_form_fields(pdf_bytes)
        except Exception as flatten_err:
            logger.warning('PDF flatten skipped for document %s: %s', pk, flatten_err)

        from .lease_service import build_lease_pdf_filename
        filename = build_lease_pdf_filename(legal_doc.tenant, prefix='Lease')
        response = HttpResponse(pdf_bytes, content_type='application/pdf')
        # inline so blob/iframe preview works; download still works via Save As
        response['Content-Disposition'] = f'inline; filename="{filename}"'
        response['X-Content-Type-Options'] = 'nosniff'
        return response

    def perform_update(self, serializer):
        old_instance = self.get_object()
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
        if self.action in ('create', 'check_availability', 'quote', 'booked_dates', 'validate_pin', 'guest_session'):
            return [AllowAny()]
        return [IsAuthenticated()]

    def get_queryset(self):
        qs = ShortStayBooking.objects.select_related('property').all()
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

        from .guest_portal import build_guest_property_payload, build_guest_reservation_payload

        booking = ShortStayBooking.objects.filter(
            access_pin=pin,
            status='confirmed',
        ).select_related('property').first()

        if not booking:
            return Response({'error': 'Invalid or expired code.'}, status=status.HTTP_404_NOT_FOUND)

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

        from .guest_portal import build_guest_property_payload, build_guest_reservation_payload

        try:
            booking_id = int(reservation_id.replace('ss-', ''))
        except ValueError:
            return Response({'error': 'Invalid session id'}, status=status.HTTP_400_BAD_REQUEST)

        booking = ShortStayBooking.objects.filter(
            id=booking_id,
            status='confirmed',
            access_pin=pin,
        ).select_related('property').first()

        if not booking:
            return Response({'error': 'Session not found'}, status=status.HTTP_404_NOT_FOUND)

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
            status__in=['pending_payment', 'proof_submitted', 'confirmed'],
        ).values('id', 'check_in', 'check_out', 'status')
        blocks = ShortStayBlockedDate.objects.filter(property_id=property_id).values(
            'id', 'start_date', 'end_date', 'reason'
        )
        return Response({
            'bookings': [
                {
                    'id': b['id'],
                    'check_in': b['check_in'].isoformat(),
                    'check_out': b['check_out'].isoformat(),
                    'status': b['status'],
                }
                for b in bookings
            ],
            'blocked': [
                {
                    'id': b['id'],
                    'start_date': b['start_date'].isoformat(),
                    'end_date': b['end_date'].isoformat(),
                    'reason': b['reason'] or '',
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
    """Public settings for the main website (footer social links)."""
    social = [
        {'platform': 'Facebook', 'url': getattr(settings, 'SOCIAL_FACEBOOK_URL', '') or ''},
        {'platform': 'Instagram', 'url': getattr(settings, 'SOCIAL_INSTAGRAM_URL', '') or ''},
    ]
    response = Response({'social': [s for s in social if s['url']]})
    response['Cache-Control'] = 'public, max-age=600'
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


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
@parser_classes([parsers.JSONParser, parsers.MultiPartParser, parsers.FormParser])
def tenant_profile_by_token(request):
    """
    GET  /api/tenant-profile/?token=  — resident details staff already entered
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

    app = dict(tenant.application_data or {})
    if request.method == 'GET':
        return Response({
            'name': tenant.name,
            'email': tenant.email,
            'phone': tenant.phone,
            'property_unit': tenant.property_unit,
            'lease_start': tenant.lease_start,
            'lease_end': tenant.lease_end,
            'details': {k: app.get(k) for k in TENANT_PROFILE_FIELDS},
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


@api_view(['GET', 'POST'])
@permission_classes([AllowAny])
def sign_lease_by_token(request):
    """
    GET  /api/sign-lease/?token=<uuid>  — validate token, return signing metadata for that party
    POST /api/sign-lease/?token=<uuid>  — submit that party's signature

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

    if signing_token.legal_document.status == STATUS_VOIDED:
        return Response({'error': VOIDED_LEASE_MESSAGE}, status=status.HTTP_410_GONE)

    if not signing_token.is_valid:
        return Response({'error': 'This signing link has already been used or has expired.'}, status=status.HTTP_410_GONE)

    legal_doc = signing_token.legal_document
    role = signing_token.role or LST.ROLE_TENANT
    if role == LST.ROLE_DOWNLOAD:
        return Response(
            {'error': 'This link is for downloading the signed lease only.'},
            status=status.HTTP_400_BAD_REQUEST,
        )
    post_tenant_statuses = (STATUS_AWAITING_OCCUPANT, STATUS_AWAITING_LANDLORD, STATUS_SIGNED)

    if request.method == 'GET':
        if role == LST.ROLE_TENANT and legal_doc.status in post_tenant_statuses:
            return Response(
                {'error': 'This lease has already been signed by the tenant.'},
                status=status.HTTP_410_GONE,
            )
        if role == LST.ROLE_OCCUPANT and legal_doc.status in (STATUS_AWAITING_LANDLORD, STATUS_SIGNED):
            return Response(
                {'error': 'This lease has already been signed by the occupant.'},
                status=status.HTTP_410_GONE,
            )
        if role == LST.ROLE_OCCUPANT and legal_doc.status != STATUS_AWAITING_OCCUPANT:
            return Response(
                {'error': 'The tenant has not signed this lease yet.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if role == LST.ROLE_LANDLORD and legal_doc.status == STATUS_SIGNED:
            return Response(
                {'error': 'This lease has already been fully signed.'},
                status=status.HTTP_410_GONE,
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

        request_obj = request._request if hasattr(request, '_request') else request
        pdf_proxy_url = request_obj.build_absolute_uri(
            f"/api/legal-documents/{legal_doc.id}/pdf/?token={raw_token}"
        )
        fields = (
            fields_for_role(role, legal_doc=legal_doc)
            if (legal_doc.type or '').lower() == 'lease agreement'
            else []
        )
        occ = first_adult_occupant(legal_doc.tenant) if role == LST.ROLE_OCCUPANT else None

        from .lease_service import normalize_lease_display_content

        display_content = normalize_lease_display_content(
            legal_doc.generated_content or '',
            legal_doc.tenant,
        )

        return Response({
            'id': legal_doc.id,
            'tenant_id': legal_doc.tenant_id,
            'tenant_name': legal_doc.tenant.name,
            'occupant_name': (occ or {}).get('name') or '',
            'property_unit': legal_doc.tenant.property_unit,
            'type': legal_doc.type,
            'status': legal_doc.status,
            'party': role,
            'tenant_signed': legal_doc.status in post_tenant_statuses,
            'pdf_url': pdf_proxy_url,
            'generated_content': display_content,
            'fields': fields,
            'saved_signature': get_saved_signature('landlord') if role == LST.ROLE_LANDLORD else '',
        }, status=status.HTTP_200_OK)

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
    filled_content = request.data.get('filled_content')
    if not isinstance(values, dict):
        return Response({'error': 'values must be an object'}, status=status.HTTP_400_BAD_REQUEST)
    if not isinstance(fields, list):
        return Response({'error': 'fields must be an array'}, status=status.HTTP_400_BAD_REQUEST)

    # Bake interactive blank fills into text and rebuild PDF so ticks/inputs
    # land on the document (not only the HTML signing view).
    try:
        from .lease_service import bake_inline_fills

        base_content = (
            filled_content
            if isinstance(filled_content, str) and filled_content.strip()
            else (legal_doc.generated_content or '')
        )
        baked = bake_inline_fills(base_content, values)
        if baked and baked != (legal_doc.generated_content or ''):
            legal_doc.generated_content = baked
            legal_doc.save(update_fields=['generated_content'])
        # Keep the branded template PDF when available — do not rebuild a
        # plain text PDF that drops the logo/layout. Stamp onto existing PDF.
        pdf_bytes = None
    except Exception as e:
        logger.warning(f"Could not bake lease content before stamp: {e}")
        pdf_bytes = None

    if not pdf_bytes:
        if hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
            public_id = (legal_doc.pdf_file.name or '').lstrip('/')
            pdf_bytes = download_cloudinary_file(public_id)
        if not pdf_bytes:
            try:
                legal_doc.pdf_file.open('rb')
                pdf_bytes = legal_doc.pdf_file.read()
                legal_doc.pdf_file.close()
            except Exception as e:
                logger.warning(f"Could not read PDF for token signing: {e}")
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
        # Prefer server field map so stamps land even if the client payload is thin
        stamp_fields = fields_for_role(role, legal_doc=legal_doc) or fields
        stamp_and_save(legal_doc, pdf_bytes, stamp_fields, values, filename)
    except Exception as e:
        logger.error(f"Error stamping PDF (token signing): {e}", exc_info=True)
        return Response({'error': f'Failed to stamp PDF: {str(e)}'}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    request_obj = request._request if hasattr(request, '_request') else request
    audit = {
        'signed_at': timezone.now().isoformat(),
        'tenant_id': legal_doc.tenant_id,
        'party': role,
        'ip': request_obj.META.get('REMOTE_ADDR'),
        'user_agent': (request_obj.META.get('HTTP_USER_AGENT') or '')[:500],
        'method': 'token_link',
    }

    signing_token.used_at = timezone.now()
    signing_token.save(update_fields=['used_at'])

    # Keep token on pdf_url so Save / Print works after the link is marked used
    pdf_url = request_obj.build_absolute_uri(
        f"/api/legal-documents/{legal_doc.id}/pdf/?token={raw_token}"
    )

    if role == LST.ROLE_TENANT:
        complete_tenant_signature(legal_doc, audit)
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
        return Response({
            'status': STATUS_AWAITING_LANDLORD,
            'party': role,
            'message': 'Occupant signature recorded. Landlord has been notified to counter-sign.',
            'pdf_url': pdf_url,
        }, status=status.HTTP_200_OK)

    complete_landlord_signature(legal_doc, audit)
    return Response({
        'status': STATUS_SIGNED,
        'party': role,
        'message': 'Lease fully signed by all parties.',
        'pdf_url': pdf_url,
        'signed_at': legal_doc.signed_at.isoformat() if legal_doc.signed_at else None,
    }, status=status.HTTP_200_OK)

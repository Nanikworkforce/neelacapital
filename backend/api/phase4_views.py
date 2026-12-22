"""Phase 4: acquisition/rehab modules + portfolio aging helpers + email logs."""
from decimal import Decimal

from django.db.models import Q, Sum
from django.http import HttpResponse
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import AcquisitionDeal, EmailDeliveryLog, Property, RehabProject, Tenant
from .permissions import filter_properties_for_user, is_admin_user, is_property_manager, is_staff_portal_user


class AcquisitionDealSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True, default='')

    class Meta:
        model = AcquisitionDeal
        fields = '__all__'
        read_only_fields = ('created_by', 'created_at', 'updated_at')


class RehabProjectSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True, default='')
    unit_label = serializers.CharField(source='unit.label', read_only=True, default='')

    class Meta:
        model = RehabProject
        fields = '__all__'
        read_only_fields = ('created_by', 'created_at', 'updated_at')


class AcquisitionDealViewSet(viewsets.ModelViewSet):
    queryset = AcquisitionDeal.objects.select_related('property').all()
    serializer_class = AcquisitionDealSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return AcquisitionDeal.objects.none()
        qs = AcquisitionDeal.objects.select_related('property').all()
        if is_admin_user(user):
            return qs
        if is_property_manager(user):
            allowed = filter_properties_for_user(Property.objects.all(), user)
            return qs.filter(Q(property__isnull=True) | Q(property__in=allowed))
        return qs.none()

    def perform_create(self, serializer):
        user = self.request.user
        if not (is_admin_user(user) or is_property_manager(user)):
            raise PermissionDenied('Staff only.')
        prop = serializer.validated_data.get('property')
        if prop and is_property_manager(user) and not is_admin_user(user):
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
            if not allowed.exists():
                raise PermissionDenied('You cannot create deals for this property.')
        serializer.save(created_by=user)


class RehabProjectViewSet(viewsets.ModelViewSet):
    queryset = RehabProject.objects.select_related('property', 'unit').all()
    serializer_class = RehabProjectSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if not user or not user.is_authenticated:
            return RehabProject.objects.none()
        qs = RehabProject.objects.select_related('property', 'unit').all()
        if is_admin_user(user):
            return qs
        if is_property_manager(user):
            allowed = filter_properties_for_user(Property.objects.all(), user)
            return qs.filter(property__in=allowed)
        return qs.none()

    def perform_create(self, serializer):
        user = self.request.user
        if not (is_admin_user(user) or is_property_manager(user)):
            raise PermissionDenied('Staff only.')
        prop = serializer.validated_data.get('property')
        if prop and is_property_manager(user) and not is_admin_user(user):
            allowed = filter_properties_for_user(Property.objects.filter(id=prop.id), user)
            if not allowed.exists():
                raise PermissionDenied('You cannot create rehabs for this property.')
        serializer.save(created_by=user)

    @action(detail=True, methods=['post'], url_path='mark-complete')
    def mark_complete(self, request, pk=None):
        project = self.get_object()
        project.status = 'completed'
        project.completed_at = timezone.localdate()
        spent = request.data.get('spent')
        if spent is not None and spent != '':
            project.spent = Decimal(str(spent))
        project.save(update_fields=['status', 'completed_at', 'spent', 'updated_at'])
        return Response(RehabProjectSerializer(project).data)


def build_rent_aging(user) -> dict:
    """Bucket open tenant balances by days past lease_start / last unpaid due."""
    from .permissions import get_tenant_queryset_for_user

    today = timezone.localdate()
    tenants = get_tenant_queryset_for_user(Tenant.objects.all(), user).filter(
        status__in=('Active', 'Approved', 'Moving Out', 'Eviction Pending'),
        balance__gt=0,
        archived_at__isnull=True,
    ).select_related('property', 'unit')

    buckets = {
        'current': {'label': 'Current (0–30)', 'count': 0, 'amount': 0.0, 'tenants': []},
        '31_60': {'label': '31–60 days', 'count': 0, 'amount': 0.0, 'tenants': []},
        '61_90': {'label': '61–90 days', 'count': 0, 'amount': 0.0, 'tenants': []},
        '90_plus': {'label': '90+ days', 'count': 0, 'amount': 0.0, 'tenants': []},
    }

    for t in tenants:
        bal = float(t.balance or 0)
        if bal <= 0:
            continue
        # Prefer oldest unpaid pending/overdue payment date; else lease_start.
        oldest = (
            t.payments.filter(status__in=('Pending', 'Overdue', 'Late'))
            .order_by('date')
            .values_list('date', flat=True)
            .first()
        )
        anchor = oldest or t.lease_start or today
        days = max(0, (today - anchor).days)
        if days <= 30:
            key = 'current'
        elif days <= 60:
            key = '31_60'
        elif days <= 90:
            key = '61_90'
        else:
            key = '90_plus'
        row = {
            'id': t.id,
            'name': t.name,
            'property': t.property.name if t.property_id else (t.property_unit or ''),
            'unit': t.unit.label if t.unit_id else '',
            'balance': bal,
            'days': days,
            'status': t.status,
        }
        buckets[key]['count'] += 1
        buckets[key]['amount'] = round(buckets[key]['amount'] + bal, 2)
        buckets[key]['tenants'].append(row)

    total_amount = sum(b['amount'] for b in buckets.values())
    total_count = sum(b['count'] for b in buckets.values())
    return {
        'as_of': today.isoformat(),
        'total_amount': round(total_amount, 2),
        'total_count': total_count,
        'buckets': buckets,
    }


class EmailDeliveryLogSerializer(serializers.ModelSerializer):
    tenant_name = serializers.CharField(source='tenant.name', read_only=True, default='')

    class Meta:
        model = EmailDeliveryLog
        fields = '__all__'


class EmailDeliveryLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = EmailDeliveryLog.objects.select_related('tenant').all()
    serializer_class = EmailDeliveryLogSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        user = self.request.user
        if not is_staff_portal_user(user):
            return EmailDeliveryLog.objects.none()
        qs = EmailDeliveryLog.objects.select_related('tenant').all()
        if self.request.query_params.get('failed') in ('1', 'true', 'yes'):
            qs = qs.filter(status='failed')
        if not is_admin_user(user):
            from .permissions import get_tenant_queryset_for_user
            tenant_ids = get_tenant_queryset_for_user(Tenant.objects.all(), user).values_list('id', flat=True)
            qs = qs.filter(tenant_id__in=tenant_ids)
        return qs.order_by('-created_at')

    def list(self, request, *args, **kwargs):
        qs = self.filter_queryset(self.get_queryset())[:200]
        serializer = self.get_serializer(qs, many=True)
        return Response(serializer.data)

    @action(detail=True, methods=['post'], url_path='retry')
    def retry(self, request, pk=None):
        """Retry known email types without creating duplicate payment/lease records."""
        import re
        if not is_staff_portal_user(request.user):
            raise PermissionDenied('Staff only.')
        log = self.get_object()
        et = (log.email_type or '').lower()
        related_id = log.related_id
        if not related_id:
            m = re.search(r'(?:payment|tenant)\s+(\d+)', et)
            if m:
                related_id = int(m.group(1))
        try:
            if 'receipt' in et and related_id:
                from .email_service import send_payment_receipt_to_tenant
                send_payment_receipt_to_tenant(related_id)
            elif 'reminder' in et and 'renewal' not in et and related_id:
                from .email_service import send_payment_reminder_to_tenant
                send_payment_reminder_to_tenant(related_id)
            elif 'renewal' in et and related_id:
                from .email_service import send_lease_renewal_reminder
                days = 30
                dm = re.search(r'(\d+)\s+days', et)
                if dm:
                    days = int(dm.group(1))
                send_lease_renewal_reminder(related_id, days)
            elif 'invoice' in et and related_id:
                from .email_service import send_payment_invoice_to_tenant
                send_payment_invoice_to_tenant(related_id)
            else:
                return Response(
                    {
                        'error': 'This email type cannot be retried automatically. Share the lease/payment link manually instead.',
                        'manual_fallback': True,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
        except Exception as e:
            return Response({'error': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'status': 'queued', 'message': 'Retry attempted. Check email logs for the new result.'})


def _csv_cell(value) -> str:
    s = '' if value is None else str(value)
    return f'"{s.replace(chr(34), chr(34)+chr(34))}"'


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def aging_export_csv(request):
    """CSV export of receivables aging (permissions-scoped)."""
    if not (is_admin_user(request.user) or is_property_manager(request.user)):
        raise PermissionDenied('Staff only.')
    data = build_rent_aging(request.user)
    lines = [
        'generated_at,as_of,bucket,tenant_id,tenant_name,property,unit,balance,days,status',
    ]
    generated = timezone.now().isoformat()
    for key, bucket in (data.get('buckets') or {}).items():
        for t in bucket.get('tenants') or []:
            lines.append(','.join([
                generated,
                data.get('as_of', ''),
                _csv_cell(bucket.get('label', key)),
                str(t.get('id', '')),
                _csv_cell(t.get('name')),
                _csv_cell(t.get('property')),
                _csv_cell(t.get('unit')),
                str(t.get('balance', 0)),
                str(t.get('days', 0)),
                _csv_cell(t.get('status')),
            ]))
    body = '\n'.join(lines) + '\n'
    resp = HttpResponse(body, content_type='text/csv')
    resp['Content-Disposition'] = f'attachment; filename="rent_aging_{data.get("as_of", "export")}.csv"'
    return resp


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def payments_export_csv(request):
    """Ledger CSV with optional date range (?from=YYYY-MM-DD&to=YYYY-MM-DD)."""
    from datetime import datetime
    from .models import Payment
    from .permissions import get_tenant_queryset_for_user

    if not (is_admin_user(request.user) or is_property_manager(request.user)):
        raise PermissionDenied('Staff only.')

    tenant_qs = get_tenant_queryset_for_user(Tenant.objects.all(), request.user)
    qs = Payment.objects.filter(tenant__in=tenant_qs).select_related('tenant', 'confirmed_by').order_by('-date', '-id')

    date_from = (request.query_params.get('from') or '').strip()
    date_to = (request.query_params.get('to') or '').strip()
    try:
        if date_from:
            qs = qs.filter(date__gte=datetime.strptime(date_from, '%Y-%m-%d').date())
        if date_to:
            qs = qs.filter(date__lte=datetime.strptime(date_to, '%Y-%m-%d').date())
    except ValueError:
        return Response({'error': 'Use from/to as YYYY-MM-DD.'}, status=status.HTTP_400_BAD_REQUEST)

    lines = [
        'id,date,tenant_id,tenant_name,type,method,invoice_amount,confirmed_amount,status,review_label,confirmed_by,confirmed_at,reference,variance_notes',
    ]
    for p in qs[:5000]:
        confirmed_amt = p.confirmed_amount if p.confirmed_amount is not None else (p.amount if p.status == 'Paid' else '')
        if p.status == 'Paid':
            review = 'confirmed'
        elif p.status == 'Failed':
            review = 'rejected'
        elif p.status == 'Pending' and p.proof_of_payment_files:
            review = 'under_review'
        elif p.status == 'Pending':
            review = 'submitted'
        else:
            review = (p.status or '').lower()
        confirmer = ''
        if p.confirmed_by_id and p.confirmed_by:
            confirmer = f'{p.confirmed_by.first_name or ""} {p.confirmed_by.last_name or ""}'.strip() or (
                p.confirmed_by.email or p.confirmed_by.username or ''
            )
        lines.append(','.join([
            str(p.id),
            p.date.isoformat() if p.date else '',
            str(p.tenant_id or ''),
            _csv_cell(p.tenant.name if p.tenant_id else ''),
            _csv_cell(p.type),
            _csv_cell(p.method),
            str(p.amount or 0),
            str(confirmed_amt if confirmed_amt != '' else ''),
            _csv_cell(p.status),
            _csv_cell(review),
            _csv_cell(confirmer),
            p.confirmed_at.isoformat() if getattr(p, 'confirmed_at', None) else '',
            _csv_cell(p.reference or ''),
            _csv_cell(getattr(p, 'variance_notes', '') or ''),
        ]))
    body = '\n'.join(lines) + '\n'
    resp = HttpResponse(body, content_type='text/csv')
    suffix = f"{date_from or 'all'}_{date_to or 'all'}"
    resp['Content-Disposition'] = f'attachment; filename="payments_ledger_{suffix}.csv"'
    return resp

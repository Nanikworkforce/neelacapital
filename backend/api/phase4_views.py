"""Phase 4: acquisition/rehab modules + portfolio aging helpers."""
from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .models import AcquisitionDeal, Property, RehabProject, Tenant
from .permissions import filter_properties_for_user, is_admin_user, is_property_manager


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

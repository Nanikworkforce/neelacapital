"""Phase 2 portal ops: vendors, budgets, deposits, tasks, calendar, inspections, preventive."""
from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal

from django.db.models import Q, Sum
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .activity import log_activity
from .models import (
    BudgetLine,
    CalendarEvent,
    DepositRecord,
    Inquiry,
    Inspection,
    MaintenanceRequest,
    OperatingExpense,
    PreventiveSchedule,
    Property,
    StaffTask,
    Tenant,
    Vendor,
)
from .permissions import (
    filter_properties_for_user,
    get_tenant_queryset_for_user,
    is_admin_user,
    is_staff_portal_user,
)


# ── serializers ──────────────────────────────────────────────────────────────

class VendorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vendor
        fields = '__all__'


class BudgetLineSerializer(serializers.ModelSerializer):
    class Meta:
        model = BudgetLine
        fields = '__all__'


class DepositRecordSerializer(serializers.ModelSerializer):
    tenant_name = serializers.CharField(source='tenant.name', read_only=True)

    class Meta:
        model = DepositRecord
        fields = '__all__'


class PreventiveScheduleSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)
    vendor_name = serializers.CharField(source='vendor.name', read_only=True, default='')

    class Meta:
        model = PreventiveSchedule
        fields = '__all__'


class InspectionSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)
    tenant_name = serializers.CharField(source='tenant.name', read_only=True, default='')

    class Meta:
        model = Inspection
        fields = '__all__'


class StaffTaskSerializer(serializers.ModelSerializer):
    assignee_email = serializers.CharField(source='assignee.email', read_only=True, default='')
    tenant_name = serializers.CharField(source='tenant.name', read_only=True, default='')

    class Meta:
        model = StaffTask
        fields = '__all__'


class CalendarEventSerializer(serializers.ModelSerializer):
    class Meta:
        model = CalendarEvent
        fields = '__all__'


def _require_staff(user):
    if not is_staff_portal_user(user):
        raise PermissionDenied('Staff access required.')


# ── viewsets ─────────────────────────────────────────────────────────────────

class VendorViewSet(viewsets.ModelViewSet):
    queryset = Vendor.objects.all()
    serializer_class = VendorSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        qs = Vendor.objects.all()
        if self.request.query_params.get('active') == '1':
            qs = qs.filter(is_active=True)
        return qs


class BudgetLineViewSet(viewsets.ModelViewSet):
    queryset = BudgetLine.objects.select_related('property').all()
    serializer_class = BudgetLineSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        qs = BudgetLine.objects.select_related('property').all()
        year = self.request.query_params.get('year')
        if year:
            qs = qs.filter(year=year)
        prop = self.request.query_params.get('property')
        if prop:
            qs = qs.filter(property_id=prop)
        props = filter_properties_for_user(Property.objects.all(), self.request.user)
        if not is_admin_user(self.request.user):
            qs = qs.filter(Q(property__in=props) | Q(property__isnull=True))
        return qs

    @action(detail=False, methods=['get'], url_path='vs-actual')
    def vs_actual(self, request):
        """Compare budget lines to approved operating expenses for a year."""
        _require_staff(request.user)
        try:
            year = int(request.query_params.get('year') or timezone.now().year)
        except ValueError:
            year = timezone.now().year
        budgets = list(self.get_queryset().filter(year=year))
        expenses = OperatingExpense.objects.filter(
            date__year=year,
            approval_status=OperatingExpense.APPROVAL_APPROVED,
        )
        if not is_admin_user(request.user):
            props = filter_properties_for_user(Property.objects.all(), request.user)
            expenses = expenses.filter(property__in=props)
        actual_by_cat = {
            row['category']: row['total']
            for row in expenses.values('category').annotate(total=Sum('amount'))
        }
        rows = []
        for b in budgets:
            actual = Decimal(str(actual_by_cat.get(b.category, 0) or 0))
            rows.append({
                'id': b.id,
                'property_id': b.property_id,
                'property_name': b.property.name if b.property_id else 'Portfolio',
                'year': b.year,
                'month': b.month,
                'category': b.category,
                'budget': float(b.amount),
                'actual': float(actual),
                'remaining': float(b.amount - actual),
                'pct_used': float((actual / b.amount * 100) if b.amount else 0),
            })
        return Response({'year': year, 'results': rows})


class DepositRecordViewSet(viewsets.ModelViewSet):
    queryset = DepositRecord.objects.select_related('tenant', 'property').all()
    serializer_class = DepositRecordSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        qs = DepositRecord.objects.select_related('tenant', 'property').all()
        tenants = get_tenant_queryset_for_user(Tenant.objects.all(), self.request.user)
        qs = qs.filter(tenant__in=tenants)
        tenant_id = self.request.query_params.get('tenant')
        if tenant_id:
            qs = qs.filter(tenant_id=tenant_id)
        return qs

    @action(detail=True, methods=['post'], url_path='reconcile')
    def reconcile(self, request, pk=None):
        """Apply deductions / refund and update held amount."""
        _require_staff(request.user)
        rec = self.get_object()
        try:
            deducted = Decimal(str(request.data.get('amount_deducted', rec.amount_deducted) or 0))
            refunded = Decimal(str(request.data.get('amount_refunded', rec.amount_refunded) or 0))
        except Exception:
            return Response({'error': 'Invalid amounts'}, status=status.HTTP_400_BAD_REQUEST)
        notes = (request.data.get('deduction_notes') or rec.deduction_notes or '').strip()
        held = rec.amount_received - deducted - refunded
        if held < 0:
            return Response({'error': 'Deductions + refund exceed amount received'}, status=400)
        rec.amount_deducted = deducted
        rec.amount_refunded = refunded
        rec.amount_held = held
        rec.deduction_notes = notes
        if held == 0 and refunded > 0 and deducted == 0:
            rec.status = DepositRecord.STATUS_REFUNDED
            rec.refund_date = timezone.now().date()
        elif held == 0 and deducted > 0 and refunded == 0:
            rec.status = DepositRecord.STATUS_FORFEITED
        elif refunded > 0 or deducted > 0:
            rec.status = DepositRecord.STATUS_PARTIAL if held > 0 else (
                DepositRecord.STATUS_REFUNDED if refunded >= deducted else DepositRecord.STATUS_FORFEITED
            )
            if refunded > 0:
                rec.refund_date = timezone.now().date()
        else:
            rec.status = DepositRecord.STATUS_HELD
        rec.save()
        log_activity(
            action='deposit_reconciled',
            summary=f'Deposit reconciled for {rec.tenant.name}',
            actor=request.user,
            tenant=rec.tenant,
            metadata={'held': str(held), 'deducted': str(deducted), 'refunded': str(refunded)},
        )
        return Response(DepositRecordSerializer(rec).data)


class PreventiveScheduleViewSet(viewsets.ModelViewSet):
    queryset = PreventiveSchedule.objects.select_related('property', 'vendor').all()
    serializer_class = PreventiveScheduleSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        qs = PreventiveSchedule.objects.select_related('property', 'vendor').all()
        props = filter_properties_for_user(Property.objects.all(), self.request.user)
        if not is_admin_user(self.request.user):
            qs = qs.filter(property__in=props)
        return qs

    @action(detail=True, methods=['post'], url_path='mark-complete')
    def mark_complete(self, request, pk=None):
        sched = self.get_object()
        today = timezone.now().date()
        sched.last_completed = today
        sched.next_due = today + timedelta(days=sched.frequency_days or 90)
        sched.save(update_fields=['last_completed', 'next_due'])
        return Response(PreventiveScheduleSerializer(sched).data)


class InspectionViewSet(viewsets.ModelViewSet):
    queryset = Inspection.objects.select_related('property', 'tenant', 'unit').all()
    serializer_class = InspectionSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        qs = Inspection.objects.select_related('property', 'tenant', 'unit').all()
        props = filter_properties_for_user(Property.objects.all(), self.request.user)
        if not is_admin_user(self.request.user):
            qs = qs.filter(property__in=props)
        return qs


class StaffTaskViewSet(viewsets.ModelViewSet):
    queryset = StaffTask.objects.select_related('assignee', 'tenant', 'property').all()
    serializer_class = StaffTaskSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        qs = StaffTask.objects.select_related('assignee', 'tenant', 'property').all()
        mine = self.request.query_params.get('mine')
        if mine == '1':
            qs = qs.filter(assignee=self.request.user)
        st = self.request.query_params.get('status')
        if st:
            qs = qs.filter(status=st)
        return qs

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=True, methods=['post'], url_path='complete')
    def complete(self, request, pk=None):
        task = self.get_object()
        task.status = 'done'
        task.completed_at = timezone.now()
        task.save(update_fields=['status', 'completed_at', 'updated_at'])
        return Response(StaffTaskSerializer(task).data)


class CalendarEventViewSet(viewsets.ModelViewSet):
    queryset = CalendarEvent.objects.all()
    serializer_class = CalendarEventSerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        _require_staff(self.request.user)
        return CalendarEvent.objects.select_related('property', 'tenant').all()

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def unified_calendar(request):
    """Assemble calendar events from leases, maintenance, tasks, inspections, inquiries, manual."""
    _require_staff(request.user)
    start_s = request.query_params.get('start')
    end_s = request.query_params.get('end')
    try:
        start = datetime.strptime(start_s, '%Y-%m-%d').date() if start_s else timezone.now().date().replace(day=1)
    except ValueError:
        start = timezone.now().date().replace(day=1)
    try:
        end = datetime.strptime(end_s, '%Y-%m-%d').date() if end_s else (start + timedelta(days=62))
    except ValueError:
        end = start + timedelta(days=62)

    events = []

    tenants = get_tenant_queryset_for_user(
        Tenant.objects.filter(status__in=['Active', 'Approved', 'Eviction Pending'], archived_at__isnull=True),
        request.user,
    )
    for t in tenants.filter(lease_end__gte=start, lease_end__lte=end):
        events.append({
            'id': f'lease-end-{t.id}',
            'title': f'Lease ends — {t.name}',
            'event_type': 'lease',
            'starts_at': f'{t.lease_end}T00:00:00',
            'all_day': True,
            'tenant_id': t.id,
            'property_id': t.property_id,
            'source': 'tenant.lease_end',
        })
    for t in tenants.filter(lease_start__gte=start, lease_start__lte=end):
        events.append({
            'id': f'lease-start-{t.id}',
            'title': f'Move-in / lease start — {t.name}',
            'event_type': 'move_in',
            'starts_at': f'{t.lease_start}T00:00:00',
            'all_day': True,
            'tenant_id': t.id,
            'property_id': t.property_id,
            'source': 'tenant.lease_start',
        })

    maint = MaintenanceRequest.objects.filter(
        scheduled_for__date__gte=start, scheduled_for__date__lte=end,
    ).select_related('tenant')
    if not is_admin_user(request.user):
        maint = maint.filter(tenant__in=tenants)
    for m in maint:
        events.append({
            'id': f'maint-{m.id}',
            'title': f'Maintenance — {m.category}',
            'event_type': 'maintenance',
            'starts_at': m.scheduled_for.isoformat(),
            'all_day': False,
            'tenant_id': m.tenant_id,
            'source': 'maintenance.scheduled_for',
        })

    for task in StaffTask.objects.filter(due_date__gte=start, due_date__lte=end).exclude(status='cancelled'):
        events.append({
            'id': f'task-{task.id}',
            'title': f'Task — {task.title}',
            'event_type': 'task',
            'starts_at': f'{task.due_date}T09:00:00',
            'all_day': True,
            'tenant_id': task.tenant_id,
            'property_id': task.property_id,
            'source': 'staff_task',
        })

    props = filter_properties_for_user(Property.objects.all(), request.user)
    insp = Inspection.objects.filter(scheduled_for__date__gte=start, scheduled_for__date__lte=end)
    if not is_admin_user(request.user):
        insp = insp.filter(property__in=props)
    for i in insp:
        events.append({
            'id': f'insp-{i.id}',
            'title': f'Inspection — {i.get_inspection_type_display()}',
            'event_type': 'inspection',
            'starts_at': i.scheduled_for.isoformat() if i.scheduled_for else f'{start}T00:00:00',
            'all_day': False,
            'property_id': i.property_id,
            'tenant_id': i.tenant_id,
            'source': 'inspection',
        })

    inquiries = Inquiry.objects.filter(follow_up_at__date__gte=start, follow_up_at__date__lte=end)
    for q in inquiries:
        events.append({
            'id': f'inquiry-{q.id}',
            'title': f'Lead follow-up — {q.first_name} {q.last_name}'.strip() or q.email,
            'event_type': 'other',
            'starts_at': q.follow_up_at.isoformat(),
            'all_day': False,
            'source': 'inquiry.follow_up_at',
        })

    for ev in CalendarEvent.objects.select_related('property', 'assignee').filter(
        starts_at__date__gte=start, starts_at__date__lte=end,
    ):
        prop = ev.property
        assignee = ev.assignee
        events.append({
            'id': f'manual-{ev.id}',
            'title': ev.title,
            'event_type': ev.event_type,
            'starts_at': ev.starts_at.isoformat(),
            'ends_at': ev.ends_at.isoformat() if ev.ends_at else None,
            'all_day': ev.all_day,
            'property': ev.property_id,
            'property_id': ev.property_id,
            'property_name': (prop.name if prop else '') or '',
            'tenant_id': ev.tenant_id,
            'assignee': ev.assignee_id,
            'assignee_email': (assignee.email if assignee else '') or '',
            'assignee_name': (
                f'{(assignee.first_name or "").strip()} {(assignee.last_name or "").strip()}'.strip()
                if assignee else ''
            ),
            'notes': ev.notes,
            'source': 'calendar_event',
        })

    events.sort(key=lambda e: e.get('starts_at') or '')
    return Response({'start': str(start), 'end': str(end), 'results': events})

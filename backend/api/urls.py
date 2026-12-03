from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    TenantViewSet, PaymentViewSet, MaintenanceRequestViewSet,
    LegalDocumentViewSet, ListingViewSet, PropertyViewSet, LeaseTemplateViewSet,
    OperatingExpenseViewSet, PropertyUnitViewSet,
    ShortStayBookingViewSet,
    ShortStayBlockedDateViewSet,
    ShortStayGuestViewSet,
    ShortStayCleaningTaskViewSet,
    ShortStayGuestFeedbackViewSet,
    EmailTestViewSet,
    InquiryViewSet,
    ActivityLogViewSet,
    PortalNotificationViewSet,
    contact_manager,
    sign_lease_by_token,
    tenant_profile_by_token,
    landlord_signature,
    live_changes,
    site_settings,
    finance_settings,
    run_rent_ops_endpoint,
    manager_me,
    PropertyManagerViewSet,
    PropertyMonthInputViewSet,
)
from .phase2_views import (
    VendorViewSet,
    BudgetLineViewSet,
    DepositRecordViewSet,
    PreventiveScheduleViewSet,
    InspectionViewSet,
    StaffTaskViewSet,
    CalendarEventViewSet,
    unified_calendar,
)
from .phase4_views import (
    AcquisitionDealViewSet,
    RehabProjectViewSet,
    EmailDeliveryLogViewSet,
    aging_export_csv,
    payments_export_csv,
)

router = DefaultRouter()
router.register(r'tenants', TenantViewSet, basename='tenant')
router.register(r'payments', PaymentViewSet)
router.register(r'maintenance', MaintenanceRequestViewSet)
router.register(r'legal-documents', LegalDocumentViewSet)
router.register(r'lease-templates', LeaseTemplateViewSet)
router.register(r'listings', ListingViewSet)
router.register(r'properties', PropertyViewSet)
router.register(r'operating-expenses', OperatingExpenseViewSet, basename='operating-expense')
router.register(r'property-units', PropertyUnitViewSet, basename='property-unit')
router.register(r'short-stay-bookings', ShortStayBookingViewSet, basename='short-stay-booking')
router.register(r'short-stay-blocks', ShortStayBlockedDateViewSet, basename='short-stay-block')
router.register(r'short-stay-guests', ShortStayGuestViewSet, basename='short-stay-guest')
router.register(r'short-stay-cleaning-tasks', ShortStayCleaningTaskViewSet, basename='short-stay-cleaning-task')
router.register(r'short-stay-feedback', ShortStayGuestFeedbackViewSet, basename='short-stay-feedback')
router.register(r'email-test', EmailTestViewSet, basename='email-test')
router.register(r'property-managers', PropertyManagerViewSet, basename='property-manager')
router.register(r'property-month-inputs', PropertyMonthInputViewSet, basename='property-month-input')
router.register(r'inquiries', InquiryViewSet, basename='inquiry')
router.register(r'activity-logs', ActivityLogViewSet, basename='activity-log')
router.register(r'notifications', PortalNotificationViewSet, basename='notification')
router.register(r'vendors', VendorViewSet, basename='vendor')
router.register(r'budget-lines', BudgetLineViewSet, basename='budget-line')
router.register(r'deposit-records', DepositRecordViewSet, basename='deposit-record')
router.register(r'preventive-schedules', PreventiveScheduleViewSet, basename='preventive-schedule')
router.register(r'inspections', InspectionViewSet, basename='inspection')
router.register(r'staff-tasks', StaffTaskViewSet, basename='staff-task')
router.register(r'calendar-events', CalendarEventViewSet, basename='calendar-event')
router.register(r'acquisition-deals', AcquisitionDealViewSet, basename='acquisition-deal')
router.register(r'rehab-projects', RehabProjectViewSet, basename='rehab-project')
router.register(r'email-logs', EmailDeliveryLogViewSet, basename='email-log')

urlpatterns = [
    path('', include(router.urls)),
    path('manager/me/', manager_me, name='manager-me'),
    path('contact-manager/', contact_manager, name='contact-manager'),
    path('sign-lease/', sign_lease_by_token, name='sign-lease-by-token'),
    path('tenant-profile/', tenant_profile_by_token, name='tenant-profile-by-token'),
    path('landlord-signature/', landlord_signature, name='landlord-signature'),
    path('live-changes/', live_changes, name='live-changes'),
    path('site-settings/', site_settings, name='site-settings'),
    path('finance-settings/', finance_settings, name='finance-settings'),
    path('run-rent-ops/', run_rent_ops_endpoint, name='run-rent-ops'),
    path('calendar/', unified_calendar, name='unified-calendar'),
    path('payments/aging/export/', aging_export_csv, name='payments-aging-export'),
    path('payments/export/', payments_export_csv, name='payments-export'),
]

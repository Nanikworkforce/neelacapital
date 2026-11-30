from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    TenantViewSet, PaymentViewSet, MaintenanceRequestViewSet,
    LegalDocumentViewSet, ListingViewSet, PropertyViewSet, LeaseTemplateViewSet,
    OperatingExpenseViewSet, PropertyUnitViewSet,
    ShortStayBookingViewSet,
    ShortStayBlockedDateViewSet,
    EmailTestViewSet,
    InquiryViewSet,
    contact_manager,
    sign_lease_by_token,
    tenant_profile_by_token,
    landlord_signature,
    live_changes,
    site_settings,
    manager_me,
    PropertyManagerViewSet,
    PropertyMonthInputViewSet,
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
router.register(r'email-test', EmailTestViewSet, basename='email-test')
router.register(r'property-managers', PropertyManagerViewSet, basename='property-manager')
router.register(r'property-month-inputs', PropertyMonthInputViewSet, basename='property-month-input')
router.register(r'inquiries', InquiryViewSet, basename='inquiry')

urlpatterns = [
    path('', include(router.urls)),
    path('manager/me/', manager_me, name='manager-me'),
    path('contact-manager/', contact_manager, name='contact-manager'),
    path('sign-lease/', sign_lease_by_token, name='sign-lease-by-token'),
    path('tenant-profile/', tenant_profile_by_token, name='tenant-profile-by-token'),
    path('landlord-signature/', landlord_signature, name='landlord-signature'),
    path('live-changes/', live_changes, name='live-changes'),
    path('site-settings/', site_settings, name='site-settings'),
]

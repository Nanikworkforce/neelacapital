"""Role-based helpers for admin vs property manager vs tenant access.

Fail closed: anonymous and unmatched users see nothing.
Managers stay scoped to assigned properties.
Tenants see only their own tenant-linked rows.
"""

import re

# Operating categories property managers may record (no mortgage / tax / depreciation).
# Routine notices property managers may send (not formal eviction / legal).
MANAGER_NOTICE_TYPES = {
    'Notice of Late Rent',
    'Rent Reminder',
}

MANAGER_TENANT_STATUS_TRANSITIONS = {
    'Applicant': {'Approved', 'Declined'},
    'Approved': {'Active'},
    'Active': {'Past'},
}

MANAGER_EDITABLE_TENANT_FIELDS = {'status', 'lease_start', 'lease_end'}

MANAGER_PAYMENT_METHODS = {'Cash', 'Zelle', 'Check', 'Money Order'}

MANAGER_EDITABLE_PAYMENT_FIELDS = {'status', 'method', 'reference', 'date', 'amount', 'type', 'tenant'}

MANAGER_EXPENSE_CATEGORIES = {
    'utilities',
    'maintenance',
    'cleaning',
    'advertising',
    'legal',
    'supplies',
    'transportation',
    'hoa',
    'other',
}

# Admin-only expense / financing categories.
ADMIN_ONLY_EXPENSE_CATEGORIES = {
    'taxes',
    'insurance',
    'management',
    'bank_charges',
    'mortgage_interest',
    'mortgage_principal',
    'depreciation',
}


def is_admin_user(user):
    return bool(user and user.is_authenticated and (user.is_staff or user.is_superuser))


def is_property_manager(user):
    if not (
        user
        and user.is_authenticated
        and getattr(user, 'role', None) == 'property_manager'
        and not is_admin_user(user)
    ):
        return False
    profile = getattr(user, 'manager_profile', None)
    if profile is None:
        return False
    return getattr(profile, 'status', None) == 'approved'


def is_staff_portal_user(user):
    """Admin or property manager — office roles, not tenants."""
    return is_admin_user(user) or is_property_manager(user)


def get_user_tenant(user):
    """Resolve the Tenant row for a logged-in resident (email match)."""
    if not user or not user.is_authenticated or not getattr(user, 'email', None):
        return None
    if is_staff_portal_user(user):
        return None
    from .models import Tenant

    return Tenant.objects.filter(
        email__iexact=user.email.strip(), archived_at__isnull=True,
    ).order_by('-id').first()


def get_manager_property_ids(user):
    if not is_property_manager(user):
        return None
    profile = getattr(user, 'manager_profile', None)
    if not profile:
        return []
    return list(profile.properties.values_list('id', flat=True))


def filter_properties_for_user(queryset, user):
    if is_admin_user(user):
        return queryset
    property_ids = get_manager_property_ids(user)
    if property_ids is None:
        return queryset.none()
    return queryset.filter(id__in=property_ids)


def is_import_placeholder_email(email):
    """Synthetic tenants created by excel import — hide from admin/manager UI."""
    if not email:
        return False
    e = email.lower().strip()
    return e.startswith('excel-import-') and e.endswith('@neela.local')


def exclude_import_placeholder_tenants(queryset):
    return queryset.exclude(email__startswith='excel-import-', email__endswith='@neela.local')


def get_tenant_queryset_for_user(queryset, user):
    """Admins see all tenants (including excel rent-roll rows); others hide import placeholders."""
    qs = queryset
    if not is_admin_user(user):
        qs = exclude_import_placeholder_tenants(qs)
    return filter_tenants_for_user(qs, user)


def _words(text):
    """Lower-case words with single spaces and padding, so 'Unit 1' is not found inside 'Unit 10'."""
    return f" {' '.join(re.findall(r'[a-z0-9]+', (text or '').lower()))} "


def _homes_described_by(text, homes):
    """
    Ids of every home a free-text unit such as '7401 Avenue F - Unit 1' could mean.
    `homes` is a list of (id, name words, street words).
    """
    text = _words(text)
    at_address = [h for h in homes if h[2].strip() and h[2] in text]
    named = [h for h in (at_address or homes) if h[1].strip() and h[1] in text]
    return {h[0] for h in (named or at_address)}


def _tenant_ids_at_properties(queryset, property_ids):
    """
    Tenants living at these homes, by their linked home, or the home chosen on their application.
    Records with neither are matched by text, and only when every home the text could mean is one of these.
    """
    from .models import Property

    allowed = set(property_ids)
    homes = [
        (pk, _words(name), _words((address or '').split(',')[0]))
        for pk, name, address in Property.objects.values_list('id', 'name', 'address')
    ]
    known = {str(h[0]): h[0] for h in homes}
    ids = []
    rows = queryset.order_by().values_list(
        'id', 'property_id', 'unit__property_id', 'property_unit', 'application_data',
    )
    for pk, home, unit_home, text, application in rows:
        chosen = application.get('propertyId') if isinstance(application, dict) else None
        linked = home or unit_home or known.get(str(chosen))
        possible = {linked} if linked else _homes_described_by(text, homes)
        if possible and possible <= allowed:
            ids.append(pk)
    return ids


def filter_tenants_for_user(queryset, user):
    """Admin: all. Manager: assigned properties. Tenant: own row. Else: none."""
    if not user or not user.is_authenticated:
        return queryset.none()
    if is_admin_user(user):
        return queryset
    if is_property_manager(user):
        property_ids = get_manager_property_ids(user)
        if not property_ids:
            return queryset.none()
        return queryset.filter(id__in=_tenant_ids_at_properties(queryset, property_ids))

    email = (getattr(user, 'email', None) or '').strip()
    if not email:
        return queryset.none()
    # An archived resident loses portal access, as they did when records were deleted.
    return queryset.filter(email__iexact=email, archived_at__isnull=True)


def filter_payments_for_user(queryset, user):
    if not user or not user.is_authenticated:
        return queryset.none()
    if is_admin_user(user):
        return queryset
    from .models import Tenant

    tenant_ids = filter_tenants_for_user(Tenant.objects.all(), user).values_list('id', flat=True)
    return queryset.filter(tenant_id__in=tenant_ids)


def filter_maintenance_for_user(queryset, user):
    if not user or not user.is_authenticated:
        return queryset.none()
    if is_admin_user(user):
        return queryset
    from .models import Tenant

    tenant_ids = filter_tenants_for_user(Tenant.objects.all(), user).values_list('id', flat=True)
    return queryset.filter(tenant_id__in=tenant_ids)


def filter_legal_documents_for_user(queryset, user):
    if not user or not user.is_authenticated:
        return queryset.none()
    if is_admin_user(user):
        return queryset
    if is_property_manager(user):
        from .models import Tenant

        tenant_ids = filter_tenants_for_user(Tenant.objects.all(), user).values_list('id', flat=True)
        return queryset.filter(tenant_id__in=tenant_ids)
    from .models import Tenant

    tenant_ids = filter_tenants_for_user(Tenant.objects.all(), user).values_list('id', flat=True)
    return queryset.filter(tenant_id__in=tenant_ids)


def get_valid_signing_token(raw_token):
    """Return a valid (unused, unexpired) LeaseSigningToken or None."""
    if not raw_token:
        return None
    from .models import LeaseSigningToken

    try:
        token = LeaseSigningToken.objects.select_related('legal_document').get(token=raw_token)
    except (LeaseSigningToken.DoesNotExist, ValueError, TypeError):
        return None
    if not token.is_valid:
        return None
    return token


def get_signing_token_for_pdf_access(raw_token):
    """
    Signing link may download the PDF even after it was used to sign,
    until the token's expiry (so Save / Print a Copy works on the done screen).
    """
    if not raw_token:
        return None
    from django.utils import timezone

    from .models import LeaseSigningToken

    try:
        token = LeaseSigningToken.objects.select_related('legal_document').get(token=raw_token)
    except (LeaseSigningToken.DoesNotExist, ValueError, TypeError):
        return None
    if timezone.now() >= token.expires_at:
        return None
    return token


def user_can_access_legal_document(user, legal_doc, raw_token=None, *, allow_used_token=False):
    """
    Admin, assigned property manager, owning tenant (login), or valid signing link.
    When allow_used_token=True (PDF download), a used-but-unexpired signing token is OK.
    """
    if legal_doc is None:
        return False
    if is_admin_user(user):
        return True
    token = (
        get_signing_token_for_pdf_access(raw_token)
        if allow_used_token
        else get_valid_signing_token(raw_token)
    )
    if token and token.legal_document_id == legal_doc.id:
        return True
    if not user or not user.is_authenticated:
        return False
    if is_property_manager(user):
        from .models import Tenant

        return filter_tenants_for_user(
            Tenant.objects.filter(id=legal_doc.tenant_id),
            user,
        ).exists()
    email = (getattr(user, 'email', None) or '').strip()
    if not email or not legal_doc.tenant_id:
        return False
    from .models import Tenant

    return Tenant.objects.filter(id=legal_doc.tenant_id, email__iexact=email).exists()


def user_can_manage_tenant_lease(user, tenant) -> bool:
    """Admin or PM assigned to the tenant's property — generate/send/sign lease."""
    if not user or not user.is_authenticated or tenant is None:
        return False
    if is_admin_user(user):
        return True
    if not is_property_manager(user):
        return False
    from .models import Tenant

    return filter_tenants_for_user(Tenant.objects.filter(id=tenant.id), user).exists()

from rest_framework import serializers
from .models import (
    Tenant, Payment, MaintenanceRequest, LegalDocument, Listing, Property, LeaseTemplate,
    DocumentTemplateVersion, DocumentField, ShortStayBooking, ShortStayBlockedDate,
    OperatingExpense, PropertyUnit, PropertyFinancials, PropertyManagerProfile,
    PropertyMonthInput, Inquiry, ShortStayGuest, ShortStayGuestMessage,
    ShortStayCleaningTask, ShortStayGuestFeedback,
)
from .permissions import (
    is_admin_user,
    is_property_manager,
    MANAGER_EXPENSE_CATEGORIES,
    ADMIN_ONLY_EXPENSE_CATEGORIES,
)
from django.core.files.storage import default_storage
from django.core.files.base import ContentFile
import os
from datetime import datetime
from concurrent.futures import ThreadPoolExecutor

class TenantListSerializer(serializers.ModelSerializer):
    """Lightweight tenant payload for list views — still normalizes document URLs for admin preview/download."""

    class Meta:
        model = Tenant
        fields = [
            'id', 'name', 'email', 'phone', 'status', 'property_unit',
            'property', 'unit',
            'lease_start', 'lease_end', 'rent_amount', 'deposit', 'balance',
            'credit_score', 'background_check_status', 'lease_status',
            'signed_lease_url', 'application_data',
            'photo_id_files', 'income_verification_files', 'background_check_files',
            'archived_at',
        ]
        read_only_fields = fields

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        helper = TenantSerializer(context=self.context)
        # Normalize document URLs for admin preview — avoid rework when urls already exist.
        for key in ('photo_id_files', 'income_verification_files', 'background_check_files'):
            entries = rep.get(key)
            if not entries:
                rep[key] = []
                continue
            needs_url = any(
                isinstance(e, dict) and not e.get('url') and (e.get('path') or e.get('file'))
                for e in entries
            )
            rep[key] = helper._normalize_file_entries(instance.id, entries) if needs_url else entries
        # Do NOT call deposit_is_paid() / deposit_payment_pending() here — each one hits
        # payments multiple times and made /tenants/ (and admin splash) extremely slow.
        # Detail/retrieve + portal tenant payload still compute these flags.
        rep.setdefault('deposit_paid', False)
        rep.setdefault('deposit_pending', False)
        return rep


class TenantSerializer(serializers.ModelSerializer):
    # Accept file uploads (these won't be in the model directly)
    photo_id_files_upload = serializers.ListField(
        child=serializers.FileField(),
        write_only=True,
        required=False,
        allow_empty=True
    )
    income_verification_files_upload = serializers.ListField(
        child=serializers.FileField(),
        write_only=True,
        required=False,
        allow_empty=True
    )
    background_check_files_upload = serializers.ListField(
        child=serializers.FileField(),
        write_only=True,
        required=False,
        allow_empty=True
    )
    
    class Meta:
        model = Tenant
        fields = '__all__'
        extra_kwargs = {
            'photo_id_files': {'read_only': True},
            'income_verification_files': {'read_only': True},
            'background_check_files': {'read_only': True},
            'balance': {'read_only': True},  # Balance is auto-calculated
            'archived_at': {'read_only': True},  # Archive and restore have their own endpoints
            'sms_opt_in': {'read_only': True},  # Only the resident can agree to texts
            'sms_opt_in_at': {'read_only': True},
        }

    def _normalize_file_entries(self, tenant_id, entries):
        """
        Ensure each uploaded document dict has a usable URL for frontend preview/download.
        Works for local media storage and Cloudinary storage.
        """
        request = self.context.get('request')
        out = []
        for item in (entries or []):
            if not isinstance(item, dict):
                out.append(item)
                continue

            entry = dict(item)
            existing_url = entry.get('url')
            if existing_url:
                out.append(entry)
                continue

            path = entry.get('path') or entry.get('file')
            if isinstance(path, str) and path.strip():
                try:
                    normalized_path = path.lstrip('/')
                    if request:
                        url = request.build_absolute_uri(
                            f"/api/tenants/{tenant_id}/document/?path={normalized_path}"
                        )
                    else:
                        url = f"/api/tenants/{tenant_id}/document/?path={normalized_path}"
                    entry['url'] = url
                except Exception:
                    # Fallback: preserve path and let frontend handle local /media URLs.
                    pass
            out.append(entry)
        return out

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        rep['photo_id_files'] = self._normalize_file_entries(instance.id, rep.get('photo_id_files'))
        rep['income_verification_files'] = self._normalize_file_entries(instance.id, rep.get('income_verification_files'))
        rep['background_check_files'] = self._normalize_file_entries(instance.id, rep.get('background_check_files'))
        try:
            rep['deposit_paid'] = bool(instance.deposit_is_paid())
            rep['deposit_pending'] = bool(instance.deposit_payment_pending())
        except Exception:
            rep['deposit_paid'] = False
            rep['deposit_pending'] = False
        return rep
    
    def create(self, validated_data):
        # Extract file uploads
        photo_id_uploads = validated_data.pop('photo_id_files_upload', [])
        income_verification_uploads = validated_data.pop('income_verification_files_upload', [])
        background_check_uploads = validated_data.pop('background_check_files_upload', [])
        
        # Remove balance from validated_data if present (it's auto-calculated)
        validated_data.pop('balance', None)

        # Soft 3× rent guideline flags (never blocks create)
        from .income_guideline import apply_income_guideline_flags
        app = validated_data.get('application_data')
        if isinstance(app, dict) or app is None:
            validated_data['application_data'] = apply_income_guideline_flags(
                app if isinstance(app, dict) else {},
                validated_data.get('rent_amount'),
            )
        
        # Create the tenant instance
        tenant = super().create(validated_data)

        def _save_upload(file, prefix: str):
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            filename = f"applications/tenant_{tenant.id}/{prefix}_{timestamp}_{file.name}"
            path = default_storage.save(filename, ContentFile(file.read()))
            return {
                'filename': file.name,
                'path': path,
                'size': file.size,
                'uploaded_at': datetime.now().isoformat(),
            }

        upload_jobs = (
            [(file, 'photo_id') for file in photo_id_uploads]
            + [(file, 'income') for file in income_verification_uploads]
            + [(file, 'background') for file in background_check_uploads]
        )

        photo_id_file_paths = []
        income_verification_file_paths = []
        background_check_file_paths = []

        if upload_jobs:
            with ThreadPoolExecutor(max_workers=min(4, len(upload_jobs))) as executor:
                futures = [executor.submit(_save_upload, file, prefix) for file, prefix in upload_jobs]
                for (file, prefix), future in zip(upload_jobs, futures):
                    entry = future.result()
                    if prefix == 'photo_id':
                        photo_id_file_paths.append(entry)
                    elif prefix == 'income':
                        income_verification_file_paths.append(entry)
                    else:
                        background_check_file_paths.append(entry)
        
        # Update tenant with file paths and calculate balance
        tenant.photo_id_files = photo_id_file_paths
        tenant.income_verification_files = income_verification_file_paths
        tenant.background_check_files = background_check_file_paths
        # Persist uploaded document references.
        # tenant.update_balance() saves only the `balance` field (update_fields=['balance']),
        # so we must save these JSON fields first.
        tenant.save(update_fields=['photo_id_files', 'income_verification_files', 'background_check_files'])
        tenant.update_balance()  # Auto-calculate balance

        # Copy desired move-in / lease term from the application onto lease_start/end
        try:
            from .lease_service import apply_lease_dates_from_application
            apply_lease_dates_from_application(tenant, fallback_to_today=False)
            tenant.refresh_from_db()
        except Exception:
            pass
        
        return tenant
    
    def validate_application_data(self, value):
        """Accept dict or JSON string (multipart FormData sends a string)."""
        import json
        if value is None:
            return value
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return {}
            try:
                parsed = json.loads(raw)
            except (TypeError, ValueError):
                raise serializers.ValidationError('application_data must be valid JSON.')
            if not isinstance(parsed, dict):
                raise serializers.ValidationError('application_data must be an object.')
            return parsed
        if not isinstance(value, dict):
            raise serializers.ValidationError('application_data must be an object.')
        return value

    def update(self, instance, validated_data):
        """Override update to auto-calculate balance"""
        # Remove balance from validated_data if present (it's auto-calculated)
        validated_data.pop('balance', None)
        
        # Extract file uploads (for update operations)
        validated_data.pop('photo_id_files_upload', None)
        validated_data.pop('income_verification_files_upload', None)
        validated_data.pop('background_check_files_upload', None)

        # Guard: never wipe a filled application with null/{} from a partial PATCH
        # (frontend used to send application_data: null on Approve / Finalize Move-In).
        if 'application_data' in validated_data:
            incoming = validated_data.get('application_data')
            existing = instance.application_data if isinstance(instance.application_data, dict) else {}
            if incoming is None or (isinstance(incoming, dict) and not incoming and existing):
                validated_data.pop('application_data', None)
        
        # Update the tenant instance
        tenant = super().update(instance, validated_data)
        
        # Recalculate balance after update
        tenant.update_balance()

        # If staff left lease dates blank, fill from application desired move-in / term
        try:
            if not tenant.lease_start or not tenant.lease_end:
                from .lease_service import apply_lease_dates_from_application
                apply_lease_dates_from_application(tenant, fallback_to_today=False)
                tenant.refresh_from_db()
        except Exception:
            pass
        
        return tenant
    
    def validate(self, data):
        """Validate file uploads and application data"""
        # Anyone can reach the public application form, so only staff may set these.
        if self.instance is None:
            from .permissions import is_staff_portal_user
            request = self.context.get('request')
            if not is_staff_portal_user(getattr(request, 'user', None)):
                data['status'] = 'Applicant'
                for key in (
                    'lease_start', 'lease_end', 'lease_status', 'signed_lease_url',
                    'credit_score', 'background_check_status',
                ):
                    data.pop(key, None)
                if isinstance(data.get('application_data'), dict):
                    data['application_data'] = {
                        k: v for k, v in data['application_data'].items()
                        if k not in (
                            'addedByStaff', 'resubmitAllowed', 'leaseOptions',
                            'renewalOffer', 'renewalDecision',
                        )
                    }

        # Validate file uploads
        photo_id_uploads = data.get('photo_id_files_upload', []) or []
        income_verification_uploads = data.get('income_verification_files_upload', []) or []
        background_check_uploads = data.get('background_check_files_upload', []) or []

        # Public applications must include screening documents.
        status = data.get('status') or getattr(self.instance, 'status', 'Applicant')
        if self.instance is None and status == 'Applicant':
            if len(photo_id_uploads) < 1:
                raise serializers.ValidationError({
                    'photo_id_files_upload': (
                        'Please upload a valid government-issued photo ID '
                        '(for yourself and all adult occupants).'
                    )
                })
            if len(income_verification_uploads) < 1:
                raise serializers.ValidationError({
                    'income_verification_files_upload': (
                        'Please upload pay stubs or bank statements.'
                    )
                })
        
        # Validate file sizes (max 10MB per file)
        max_size = 10 * 1024 * 1024  # 10MB in bytes
        allowed_extensions = ['.pdf', '.jpg', '.jpeg', '.png']
        
        for file in photo_id_uploads:
            if file.size > max_size:
                raise serializers.ValidationError({
                    'photo_id_files_upload': f'File {file.name} exceeds maximum size of 10MB'
                })
            
            # Validate file type
            ext = os.path.splitext(file.name)[1].lower()
            if ext not in allowed_extensions:
                raise serializers.ValidationError({
                    'photo_id_files_upload': f'File {file.name} has invalid type. Allowed: PDF, JPG, PNG'
                })
        
        for file in income_verification_uploads:
            if file.size > max_size:
                raise serializers.ValidationError({
                    'income_verification_files_upload': f'File {file.name} exceeds maximum size of 10MB'
                })
            
            ext = os.path.splitext(file.name)[1].lower()
            if ext not in allowed_extensions:
                raise serializers.ValidationError({
                    'income_verification_files_upload': f'File {file.name} has invalid type. Allowed: PDF, JPG, PNG'
                })
        
        for file in background_check_uploads:
            if file.size > max_size:
                raise serializers.ValidationError({
                    'background_check_files_upload': f'File {file.name} exceeds maximum size of 10MB'
                })
            
            ext = os.path.splitext(file.name)[1].lower()
            if ext not in allowed_extensions:
                raise serializers.ValidationError({
                    'background_check_files_upload': f'File {file.name} has invalid type. Allowed: PDF, JPG, PNG'
                })
        
        return data

def _normalize_payment_proof_entries(entries):
    """Attach a usable absolute URL for each proof file (Cloudinary / storage)."""
    out = []
    for item in (entries or []):
        if not isinstance(item, dict):
            out.append(item)
            continue
        entry = dict(item)
        existing = (entry.get('url') or '').strip()
        if existing and existing.startswith('http'):
            out.append(entry)
            continue
        path = entry.get('path') or entry.get('file')
        if isinstance(path, str) and path.strip():
            try:
                # Cloudinary may store with or without a media/ prefix — try both.
                candidates = [path.lstrip('/')]
                no_media = candidates[0]
                if no_media.lower().startswith('media/'):
                    candidates.append(no_media[6:])
                else:
                    candidates.append(f'media/{no_media}')
                url = None
                for candidate in candidates:
                    try:
                        url = default_storage.url(candidate)
                        if url:
                            break
                    except Exception:
                        continue
                if url:
                    # Ensure absolute URL for opening in a new browser tab.
                    if url.startswith('//'):
                        url = f'https:{url}'
                    entry['url'] = url
            except Exception:
                pass
        out.append(entry)
    return out


class PaymentListSerializer(serializers.ModelSerializer):
    """List payments for the admin/tenant portals (includes proof metadata for the Proof queue)."""
    tenant_name = serializers.CharField(source='tenant.name', read_only=True)
    tenant_property_unit = serializers.CharField(source='tenant.property_unit', read_only=True)
    confirmed_by_name = serializers.SerializerMethodField()
    review_label = serializers.SerializerMethodField()
    has_proof = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = [
            'id', 'tenant', 'tenant_name', 'tenant_property_unit',
            'amount', 'confirmed_amount', 'date', 'status', 'type', 'method', 'reference',
            'proof_of_payment_files', 'has_proof',
            'confirmed_by', 'confirmed_by_name', 'confirmed_at', 'variance_notes',
            'rejection_reason', 'review_label',
        ]

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        rep['proof_of_payment_files'] = _normalize_payment_proof_entries(rep.get('proof_of_payment_files'))
        return rep

    def get_has_proof(self, obj):
        files = obj.proof_of_payment_files
        return bool(files) and len(files) > 0

    def get_confirmed_by_name(self, obj):
        user = getattr(obj, 'confirmed_by', None)
        if not user:
            return ''
        name = f'{user.first_name or ""} {user.last_name or ""}'.strip()
        return name or user.email or str(user.pk)

    def get_review_label(self, obj):
        if obj.status == 'Paid':
            return 'confirmed'
        if obj.status == 'Failed':
            reason = (getattr(obj, 'rejection_reason', None) or '')
            if reason.lower().startswith('cleared'):
                return 'cleared'
            return 'rejected'
        has_proof = bool(obj.proof_of_payment_files)
        if has_proof and obj.status in ('Pending', 'Overdue'):
            return 'under_review'
        if obj.status in ('Pending', 'Overdue') and obj.rejection_reason:
            return 'rejected'  # still owed; the proof was refused
        if obj.status == 'Pending':
            return 'submitted'
        return (obj.status or '').lower()


class PaymentSerializer(serializers.ModelSerializer):
    proof_of_payment_files_upload = serializers.ListField(
        child=serializers.FileField(max_length=100000, allow_empty_file=False),
        write_only=True,
        required=False,
        allow_empty=True
    )
    confirmed_by_name = serializers.SerializerMethodField()
    review_label = serializers.SerializerMethodField()
    has_proof = serializers.SerializerMethodField()

    class Meta:
        model = Payment
        fields = '__all__'
        extra_kwargs = {
            'proof_of_payment_files': {'read_only': True},
            'confirmed_by': {'read_only': True},
            'confirmed_at': {'read_only': True},
        }

    def get_has_proof(self, obj):
        files = obj.proof_of_payment_files
        return bool(files) and len(files) > 0

    def get_confirmed_by_name(self, obj):
        user = getattr(obj, 'confirmed_by', None)
        if not user:
            return ''
        name = f'{user.first_name or ""} {user.last_name or ""}'.strip()
        return name or user.email or str(user.pk)

    def get_review_label(self, obj):
        if obj.status == 'Paid':
            return 'confirmed'
        if obj.status == 'Failed':
            reason = (getattr(obj, 'rejection_reason', None) or '')
            if reason.lower().startswith('cleared'):
                return 'cleared'
            return 'rejected'
        has_proof = bool(obj.proof_of_payment_files)
        if has_proof and obj.status in ('Pending', 'Overdue'):
            return 'under_review'
        if obj.status in ('Pending', 'Overdue') and obj.rejection_reason:
            return 'rejected'  # still owed; the proof was refused
        if obj.status == 'Pending':
            return 'submitted'
        return (obj.status or '').lower()

    def to_representation(self, instance):
        rep = super().to_representation(instance)
        rep['proof_of_payment_files'] = _normalize_payment_proof_entries(rep.get('proof_of_payment_files'))
        return rep
    
    def create(self, validated_data):
        """Override create to auto-update tenant balance after payment"""
        from django.db import transaction
        import logging
        logger = logging.getLogger(__name__)
        
        proof_uploads = validated_data.pop('proof_of_payment_files_upload', [])
        
        # Ensure payment is fully committed before updating tenant balance
        with transaction.atomic():
            payment = super().create(validated_data)
            
            # Handle proof of payment file uploads
            proof_file_paths = []
            for file in proof_uploads:
                timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
                filename = f"payments/tenant_{payment.tenant_id}/proof_{timestamp}_{file.name}"
                path = default_storage.save(filename, ContentFile(file.read()))
                entry = {
                    'filename': file.name,
                    'path': path,
                    'size': file.size,
                    'uploaded_at': datetime.now().isoformat(),
                }
                try:
                    entry['url'] = default_storage.url(path)
                except Exception:
                    pass
                proof_file_paths.append(entry)
            if proof_file_paths:
                payment.proof_of_payment_files = proof_file_paths
                payment.save(update_fields=['proof_of_payment_files'])
            
            logger.info(f"Payment created: {payment.id} for tenant {payment.tenant.name}, amount: {payment.amount}")
            
            # Get balance before update
            old_balance = payment.tenant.balance
            
            # Update the tenant's balance after payment is recorded
            payment.tenant.update_balance()
            
            # Get balance after update
            new_balance = payment.tenant.balance
            logger.info(f"Tenant {payment.tenant.name} balance updated: {old_balance} -> {new_balance}")
            
            # Refresh the tenant to ensure we have the latest data
            payment.tenant.refresh_from_db()
        
        # Refresh payment to get updated tenant data
        payment.refresh_from_db()
        return payment
    
    def update(self, instance, validated_data):
        """Override update to auto-update tenant balance after payment update"""
        payment = super().update(instance, validated_data)
        # Update the tenant's balance after payment is updated
        payment.tenant.update_balance()
        return payment

class MaintenanceRequestSerializer(serializers.ModelSerializer):
    vendor_name = serializers.CharField(source='vendor.name', read_only=True, default='')
    image_count = serializers.SerializerMethodField()

    MAX_PHOTOS = 6
    MAX_PHOTO_CHARS = 4_000_000  # About 3 MB each; the portal shrinks them well below this.

    class Meta:
        model = MaintenanceRequest
        fields = '__all__'

    def get_image_count(self, obj):
        return len(obj.images or [])

    def validate_images(self, value):
        if not isinstance(value, list) or len(value) > self.MAX_PHOTOS:
            raise serializers.ValidationError(f'Add up to {self.MAX_PHOTOS} photos.')
        for photo in value:
            if not isinstance(photo, str) or not photo.startswith((
                'data:image/jpeg;base64,', 'data:image/png;base64,', 'data:image/webp;base64,',
            )):
                raise serializers.ValidationError('Photos must be JPG, PNG or WebP.')
            if len(photo) > self.MAX_PHOTO_CHARS:
                raise serializers.ValidationError('One of those photos is too large.')
        return value

    def to_representation(self, instance):
        data = super().to_representation(instance)
        view = self.context.get('view')
        if getattr(view, 'action', '') == 'list':
            data.pop('images', None)  # Loaded when a ticket is opened, so the list stays quick.
        return data


class InquirySerializer(serializers.ModelSerializer):
    class Meta:
        model = Inquiry
        fields = '__all__'
        read_only_fields = ('created_at', 'updated_at', 'sms_opt_in')

class OperatingExpenseSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)
    unit_label = serializers.CharField(source='unit.label', read_only=True)
    created_by_name = serializers.SerializerMethodField()
    created_by_is_manager = serializers.SerializerMethodField()

    class Meta:
        model = OperatingExpense
        fields = '__all__'
        read_only_fields = ('created_by',)

    def get_created_by_name(self, obj):
        if not obj.created_by:
            return None
        return f"{obj.created_by.first_name} {obj.created_by.last_name}".strip() or obj.created_by.email

    def get_created_by_is_manager(self, obj):
        user = obj.created_by
        if not user:
            return False
        return (
            getattr(user, 'role', None) == 'property_manager'
            and not user.is_staff
            and not user.is_superuser
        )

    def validate(self, data):
        visibility = data.get('visibility', getattr(self.instance, 'visibility', 'operating'))
        category = data.get('category', getattr(self.instance, 'category', 'utilities'))
        # Financing / ownership lines stay admin-only and below NOI.
        if category in ('mortgage_interest', 'mortgage_principal', 'depreciation'):
            data['visibility'] = 'admin_only'
        elif category in ADMIN_ONLY_EXPENSE_CATEGORIES and visibility != 'operating':
            data['visibility'] = 'admin_only'
        request = self.context.get('request')
        if request and request.user:
            if is_admin_user(request.user):
                # Admin may force operating for insurance/taxes/management so NOI matches Excel.
                if data.get('visibility') not in ('operating', 'admin_only'):
                    data['visibility'] = (
                        'admin_only'
                        if category in ('mortgage_interest', 'mortgage_principal', 'depreciation')
                        else 'operating'
                    )
            elif is_property_manager(request.user):
                if (
                    data.get('visibility') == 'admin_only'
                    or visibility == 'admin_only'
                    or category not in MANAGER_EXPENSE_CATEGORIES
                    or category in ('mortgage_interest', 'mortgage_principal', 'depreciation')
                ):
                    raise serializers.ValidationError(
                        'Property managers can only record operating expenses (utilities, maintenance, cleaning, etc.).'
                    )
                data['visibility'] = 'operating'

        prop = data.get('property', getattr(self.instance, 'property', None))
        unit = data.get('unit', getattr(self.instance, 'unit', None) if self.instance else None)
        if 'unit' in data and data['unit'] is None:
            unit = None
        if unit is not None:
            if not PropertyUnit.objects.filter(id=unit.id).exists():
                raise serializers.ValidationError({
                    'unit': 'That unit no longer exists. Go back and pick the unit again.',
                })
            if prop and unit.property_id != prop.id:
                raise serializers.ValidationError({
                    'unit': 'Selected unit does not belong to that property.',
                })
        return data


class PropertyUnitSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)

    class Meta:
        model = PropertyUnit
        fields = '__all__'


class PropertyFinancialsSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)

    class Meta:
        model = PropertyFinancials
        fields = '__all__'


class PropertyMonthInputSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)
    updated_by_name = serializers.SerializerMethodField()
    computed = serializers.SerializerMethodField()

    class Meta:
        model = PropertyMonthInput
        fields = (
            'id', 'property', 'property_name', 'unit', 'unit_label', 'year', 'month',
            'income_lines', 'opex_lines', 'financing_lines', 'computed',
            'updated_by', 'updated_by_name',
            'updated_at', 'created_at',
        )
        read_only_fields = ('updated_by', 'created_at', 'updated_at', 'computed')

    def get_updated_by_name(self, obj):
        if not obj.updated_by:
            return None
        return f"{obj.updated_by.first_name} {obj.updated_by.last_name}".strip() or obj.updated_by.email

    def get_computed(self, obj):
        from .pnl_formulas import compute_for_month_input
        request = self.context.get('request')
        include_performance = True
        if request and getattr(request, 'user', None):
            # Cap Rate / CoC stay admin-only in the payload.
            include_performance = is_admin_user(request.user)
        # Always live-compute so financials (purchase/land/dep) stay in sync.
        return compute_for_month_input(obj, include_performance=include_performance)


class PropertyManagerProfileSerializer(serializers.ModelSerializer):
    user_email = serializers.CharField(source='user.email', read_only=True)
    user_name = serializers.SerializerMethodField()
    first_name = serializers.CharField(source='user.first_name', read_only=True)
    last_name = serializers.CharField(source='user.last_name', read_only=True)
    property_ids = serializers.PrimaryKeyRelatedField(
        source='properties', many=True, queryset=Property.objects.all(), required=False
    )
    assigned_properties = serializers.SerializerMethodField()

    class Meta:
        model = PropertyManagerProfile
        fields = (
            'id', 'user', 'user_email', 'user_name', 'first_name', 'middle_name', 'last_name',
            'phone', 'status', 'property_ids', 'assigned_properties', 'created_at', 'reviewed_at',
        )

    def get_user_name(self, obj):
        return obj.full_name or obj.user.email

    def get_assigned_properties(self, obj):
        request = self.context.get('request')
        rows = []
        for prop in obj.properties.all():
            image = None
            if prop.image:
                if request:
                    image = request.build_absolute_uri(prop.image.url)
                else:
                    image = prop.image.url
            elif prop.image_url:
                image = prop.image_url
            rows.append({
                'id': prop.id,
                'name': prop.name,
                'address': prop.address,
                'city': prop.city,
                'state': prop.state,
                'image': image,
            })
        return rows


class CreatePropertyManagerSerializer(serializers.Serializer):
    email = serializers.EmailField()
    first_name = serializers.CharField(max_length=150)
    middle_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default='')
    last_name = serializers.CharField(max_length=150)
    password = serializers.CharField(write_only=True, min_length=8)
    phone = serializers.CharField(max_length=50, required=False, allow_blank=True, default='')
    property_ids = serializers.ListField(
        child=serializers.IntegerField(), required=False, default=list
    )


class PropertyManagerSignupSerializer(serializers.Serializer):
    email = serializers.EmailField()
    first_name = serializers.CharField(max_length=150)
    middle_name = serializers.CharField(max_length=150, required=False, allow_blank=True, default='')
    last_name = serializers.CharField(max_length=150)
    password = serializers.CharField(write_only=True, min_length=8)
    phone = serializers.CharField(max_length=50)

class DocumentFieldSerializer(serializers.ModelSerializer):
    class Meta:
        model = DocumentField
        fields = (
            'id', 'field_key', 'field_type', 'label', 'page_number',
            'x', 'y', 'width', 'height', 'required', 'signer_role', 'stamp',
        )


class DocumentTemplateVersionSerializer(serializers.ModelSerializer):
    fields = DocumentFieldSerializer(many=True, read_only=True)
    pdf_url = serializers.SerializerMethodField()
    lease_template_name = serializers.CharField(source='lease_template.name', read_only=True)

    class Meta:
        model = DocumentTemplateVersion
        fields = (
            'id', 'lease_template', 'lease_template_name', 'version_number', 'status',
            'file_hash', 'page_count', 'created_at', 'published_at', 'fields', 'pdf_url',
        )
        read_only_fields = (
            'id', 'version_number', 'status', 'file_hash', 'page_count',
            'created_at', 'published_at', 'fields', 'pdf_url', 'lease_template_name',
        )

    def get_pdf_url(self, obj):
        request = self.context.get('request')
        if not request or not obj.pdf_file:
            return None
        return request.build_absolute_uri(
            f"/api/lease-templates/{obj.lease_template_id}/versions/{obj.id}/pdf/"
        )


class LeaseTemplateSerializer(serializers.ModelSerializer):
    latest_published_version_id = serializers.SerializerMethodField()
    version_count = serializers.SerializerMethodField()

    class Meta:
        model = LeaseTemplate
        fields = (
            'id', 'name', 'content', 'is_active', 'created_at', 'updated_at',
            'latest_published_version_id', 'version_count',
        )

    def get_latest_published_version_id(self, obj):
        v = obj.latest_published_version()
        return v.id if v else None

    def get_version_count(self, obj):
        return obj.versions.count()


class LegalDocumentSerializer(serializers.ModelSerializer):
    pdf_url = serializers.SerializerMethodField()
    template_id = serializers.SerializerMethodField()
    tenant_name = serializers.SerializerMethodField()
    tenant_unit = serializers.SerializerMethodField()
    tenant_status = serializers.SerializerMethodField()

    class Meta:
        model = LegalDocument
        fields = [
            'id', 'tenant', 'type', 'generated_content', 'created_at', 'status',
            'delivery_method', 'tracking_number', 'pdf_file', 'signed_pdf_url',
            'signed_at', 'signing_audit', 'template_version', 'kind', 'parent_document',
            'pdf_url', 'template_id', 'tenant_name', 'tenant_unit', 'tenant_status',
        ]

    def get_pdf_url(self, obj):
        request = self.context.get('request')
        if not request:
            return None
        return request.build_absolute_uri(f"/api/legal-documents/{obj.id}/pdf/")

    def get_template_id(self, obj):
        tv = getattr(obj, 'template_version', None)
        if tv is not None:
            return tv.lease_template_id
        return None

    def get_tenant_name(self, obj):
        tenant = getattr(obj, 'tenant', None)
        return getattr(tenant, 'name', None) or ''

    def get_tenant_unit(self, obj):
        tenant = getattr(obj, 'tenant', None)
        return getattr(tenant, 'property_unit', None) or ''

    def get_tenant_status(self, obj):
        tenant = getattr(obj, 'tenant', None)
        return getattr(tenant, 'status', None) or ''

class ListingSerializer(serializers.ModelSerializer):
    class Meta:
        model = Listing
        fields = '__all__'

class PropertySerializer(serializers.ModelSerializer):
    display_image = serializers.SerializerMethodField()
    effective_nightly_rate = serializers.SerializerMethodField()
    effective_max_guests = serializers.SerializerMethodField()
    effective_cleaning_fee = serializers.SerializerMethodField()
    effective_check_in_time = serializers.SerializerMethodField()
    effective_check_out_time = serializers.SerializerMethodField()
    guest_listing_title = serializers.SerializerMethodField()
    guest_listing_description = serializers.SerializerMethodField()
    guest_listing_area = serializers.SerializerMethodField()
    guest_listing_location = serializers.SerializerMethodField()
    standard_deposit = serializers.SerializerMethodField()

    class Meta:
        model = Property
        fields = '__all__'
        read_only_fields = (
            'display_image', 'standard_deposit', 'effective_nightly_rate', 'effective_max_guests',
            'effective_cleaning_fee', 'effective_check_in_time', 'effective_check_out_time',
            'guest_listing_title', 'guest_listing_description', 'guest_listing_area',
            'guest_listing_location',
        )
    
    def get_display_image(self, obj):
        """Returns the full URL for the image (uploaded file or external URL)"""
        if obj.image:
            request = self.context.get('request')
            if request:
                return request.build_absolute_uri(obj.image.url)
            return obj.image.url
        return obj.image_url

    def get_standard_deposit(self, obj):
        return float(obj.standard_deposit()) if obj.price is not None else None

    def get_effective_nightly_rate(self, obj):
        return float(obj.get_short_stay_nightly_rate())

    def get_effective_max_guests(self, obj):
        return obj.get_short_stay_max_guests()

    def get_effective_cleaning_fee(self, obj):
        return float(obj.get_short_stay_cleaning_fee())

    def get_effective_check_in_time(self, obj):
        return obj.get_short_stay_check_in_time()

    def get_effective_check_out_time(self, obj):
        return obj.get_short_stay_check_out_time()

    def get_guest_listing_title(self, obj):
        return obj.get_short_stay_listing_title()

    def get_guest_listing_description(self, obj):
        return obj.get_short_stay_listing_description()

    def get_guest_listing_area(self, obj):
        return obj.get_short_stay_listing_area()

    def get_guest_listing_location(self, obj):
        return obj.get_short_stay_listing_location()
    
    def validate(self, data):
        """Ensure either image file or image_url is provided, not both"""
        image = data.get('image')
        image_url = data.get('image_url')
        
        # If both are being set, prioritize the uploaded file
        if image and image_url:
            data['image_url'] = None  # Clear URL when file is uploaded
        
        return data


def _short_stay_discount_percent(nights: int) -> float:
    if nights >= 14:
        return 15.0
    if nights >= 7:
        return 10.0
    if nights >= 3:
        return 5.0
    return 0.0


ACTIVE_SHORT_STAY_STATUSES = ('pending_payment', 'proof_submitted', 'confirmed', 'checked_in')


def check_short_stay_availability(property_obj, check_in, check_out, exclude_booking_id=None):
    if not property_obj.short_stay_enabled:
        return False, 'Short stays are disabled for this property.'
    qs = ShortStayBooking.objects.filter(
        property=property_obj,
        status__in=ACTIVE_SHORT_STAY_STATUSES,
        check_in__lt=check_out,
        check_out__gt=check_in,
    )
    if exclude_booking_id:
        qs = qs.exclude(id=exclude_booking_id)
    if qs.exists():
        # Shown to the public: never say who booked.
        return False, 'These dates are already booked. Please choose different dates.'
    blocked = ShortStayBlockedDate.objects.filter(
        property=property_obj,
        start_date__lt=check_out,
        end_date__gt=check_in,
    )
    if blocked.exists():
        block = blocked.first()
        if block.external_calendar_id:
            return False, 'These dates are already booked. Please choose different dates.'
        label = block.get_block_type_display() if hasattr(block, 'get_block_type_display') else 'blocked'
        return False, f'Dates are {label.lower()} ({block.start_date} to {block.end_date}).'
    return True, ''


def calculate_short_stay_quote(property_obj, nights: int, num_guests: int = 1) -> dict:
    from decimal import Decimal, ROUND_HALF_UP

    nightly_rate = property_obj.get_short_stay_nightly_rate()
    discount_percent = Decimal(str(_short_stay_discount_percent(nights)))
    cleaning_fee = property_obj.get_short_stay_cleaning_fee()
    lodging_subtotal = nightly_rate * nights
    discount_amount = (lodging_subtotal * discount_percent / Decimal('100')).quantize(
        Decimal('0.01'), rounding=ROUND_HALF_UP
    )
    lodging_after_discount = lodging_subtotal - discount_amount

    included_guests = property_obj.get_short_stay_included_guests()
    extra_guests = max(0, num_guests - included_guests)
    extra_guest_fee_per_night = property_obj.get_short_stay_extra_guest_fee_per_night()
    extra_guest_fee = (extra_guest_fee_per_night * extra_guests * nights).quantize(
        Decimal('0.01'), rounding=ROUND_HALF_UP
    )

    total = (lodging_after_discount + cleaning_fee + extra_guest_fee).quantize(
        Decimal('0.01'), rounding=ROUND_HALF_UP
    )
    return {
        'nights': nights,
        'nightly_rate': nightly_rate,
        'lodging_subtotal': lodging_subtotal,
        'discount_percent': discount_percent,
        'discount_amount': discount_amount,
        'cleaning_fee': cleaning_fee,
        'num_guests': num_guests,
        'included_guests': included_guests,
        'extra_guests': extra_guests,
        'extra_guest_fee_per_night': extra_guest_fee_per_night,
        'extra_guest_fee': extra_guest_fee,
        'total_amount': total,
    }


class ShortStayBookingSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)
    property_address = serializers.SerializerMethodField()
    guest_profile_id = serializers.IntegerField(source='guest_id', read_only=True)
    pin_valid = serializers.SerializerMethodField()
    has_cleaning_task = serializers.SerializerMethodField()
    has_feedback = serializers.SerializerMethodField()
    proof_of_payment_files_upload = serializers.ListField(
        child=serializers.FileField(max_length=100000, allow_empty_file=False),
        write_only=True,
        required=False,
        allow_empty=True,
    )
    guest_id_files_upload = serializers.ListField(
        child=serializers.FileField(max_length=100000, allow_empty_file=False),
        write_only=True,
        required=False,
        allow_empty=True,
    )

    class Meta:
        model = ShortStayBooking
        fields = '__all__'
        read_only_fields = (
            'nights', 'nightly_rate', 'discount_percent', 'cleaning_fee', 'total_amount',
            'proof_of_payment_files', 'guest_id_files', 'access_pin', 'guest',
            'pin_delivered_at', 'pin_revoked_at', 'pin_active',
            'checked_in_at', 'checked_out_at', 'feedback_requested_at',
            'created_at', 'updated_at',
        )

    def get_property_address(self, obj):
        p = obj.property
        return f"{p.address}, {p.city}, {p.state}"

    def get_pin_valid(self, obj):
        from .short_stay_ops import pin_is_valid_for_access
        ok, _ = pin_is_valid_for_access(obj)
        return ok

    def get_has_cleaning_task(self, obj):
        from django.core.exceptions import ObjectDoesNotExist
        try:
            return obj.cleaning_task_id is not None or obj.cleaning_task is not None
        except (ObjectDoesNotExist, AttributeError):
            return False

    def get_has_feedback(self, obj):
        from django.core.exceptions import ObjectDoesNotExist
        try:
            return obj.feedback_id is not None or obj.feedback is not None
        except (ObjectDoesNotExist, AttributeError):
            return False

    def validate(self, data):
        check_in = data.get('check_in') or getattr(self.instance, 'check_in', None)
        check_out = data.get('check_out') or getattr(self.instance, 'check_out', None)
        property_obj = data.get('property') or getattr(self.instance, 'property', None)
        num_guests = data.get('num_guests') or getattr(self.instance, 'num_guests', 1)

        if check_in and check_out:
            if check_out <= check_in:
                raise serializers.ValidationError({'check_out': 'Check-out must be after check-in.'})
            nights = (check_out - check_in).days
            if nights < 1:
                raise serializers.ValidationError({'check_out': 'Stay must be at least 1 night.'})

        if property_obj and num_guests:
            max_guests = property_obj.get_short_stay_max_guests()
            if num_guests > max_guests:
                raise serializers.ValidationError({
                    'num_guests': f'Maximum {max_guests} guests allowed for this property.'
                })

        if property_obj and check_in and check_out and not self.instance:
            available, reason = check_short_stay_availability(property_obj, check_in, check_out)
            if not available:
                raise serializers.ValidationError(reason)

        return data

    def update(self, instance, validated_data):
        old_status = instance.status
        new_status = validated_data.get('status', instance.status)
        if new_status == 'confirmed' and old_status != 'confirmed':
            available, reason = check_short_stay_availability(
                instance.property, instance.check_in, instance.check_out, exclude_booking_id=instance.id
            )
            if not available:
                raise serializers.ValidationError({'status': reason})

        booking = super().update(instance, validated_data)

        if old_status != 'confirmed' and booking.status == 'confirmed':
            from .email_service import run_async, send_short_stay_confirmation_to_guest
            from .short_stay_ops import activate_pin_on_confirm, upsert_guest_from_booking
            from .activity import log_activity

            activate_pin_on_confirm(booking)
            upsert_guest_from_booking(booking)
            request = self.context.get('request')
            actor = getattr(request, 'user', None) if request else None
            log_activity(
                action='short_stay_confirmed',
                summary=f'Confirmed stay for {booking.guest_name} at {booking.property.name}',
                actor=actor if getattr(actor, 'is_authenticated', False) else None,
                property_obj=booking.property,
                metadata={'booking_id': booking.id},
            )
            try:
                run_async(send_short_stay_confirmation_to_guest, booking.id)
            except Exception as e:
                import logging
                logging.getLogger(__name__).warning(
                    f"Queued short-stay confirmation email failed, skipping sync send: {e}"
                )

        return booking

    def create(self, validated_data):
        proof_uploads = validated_data.pop('proof_of_payment_files_upload', [])
        id_uploads = validated_data.pop('guest_id_files_upload', [])
        property_obj = validated_data['property']
        check_in = validated_data['check_in']
        check_out = validated_data['check_out']
        nights = (check_out - check_in).days
        num_guests = validated_data.get('num_guests', 1)
        quote = calculate_short_stay_quote(property_obj, nights, num_guests)

        validated_data['nights'] = nights
        validated_data['nightly_rate'] = quote['nightly_rate']
        validated_data['discount_percent'] = quote['discount_percent']
        validated_data['cleaning_fee'] = quote['cleaning_fee']
        validated_data['total_amount'] = quote['total_amount']
        validated_data.setdefault('booking_source', 'portal')

        booking = ShortStayBooking.objects.create(**validated_data)

        def save_one_file(file, prefix):
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            filename = f"short_stays/booking_{booking.id}/{prefix}_{timestamp}_{file.name}"
            path = default_storage.save(filename, ContentFile(file.read()))
            return {
                'filename': file.name,
                'path': path,
                'size': file.size,
                'uploaded_at': datetime.now().isoformat(),
            }

        proof_file_paths = [save_one_file(f, 'proof') for f in proof_uploads]
        id_file_paths = [save_one_file(f, 'guest_id') for f in id_uploads]
        update_fields = []
        if proof_file_paths:
            booking.proof_of_payment_files = proof_file_paths
            booking.status = 'proof_submitted'
            update_fields.extend(['proof_of_payment_files', 'status'])
        if id_file_paths:
            booking.guest_id_files = id_file_paths
            update_fields.append('guest_id_files')
        if update_fields:
            booking.save(update_fields=update_fields)

        from .short_stay_ops import upsert_guest_from_booking
        upsert_guest_from_booking(booking)

        return booking


class ShortStayBlockedDateSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)

    class Meta:
        model = ShortStayBlockedDate
        fields = '__all__'
        read_only_fields = ('created_at', 'external_calendar', 'external_uid')

    def validate(self, data):
        start = data.get('start_date') or getattr(self.instance, 'start_date', None)
        end = data.get('end_date') or getattr(self.instance, 'end_date', None)
        if start and end and end <= start:
            raise serializers.ValidationError({'end_date': 'End date must be after start date.'})
        return data


class ShortStayGuestSerializer(serializers.ModelSerializer):
    booking_count = serializers.IntegerField(source='stay_count', read_only=True)

    class Meta:
        model = ShortStayGuest
        fields = '__all__'
        read_only_fields = ('stay_count', 'created_at', 'updated_at')


class ShortStayGuestMessageSerializer(serializers.ModelSerializer):
    created_by_email = serializers.EmailField(source='created_by.email', read_only=True, default='')

    class Meta:
        model = ShortStayGuestMessage
        fields = '__all__'
        read_only_fields = ('created_by', 'created_at', 'guest')


class ShortStayCleaningTaskSerializer(serializers.ModelSerializer):
    property_name = serializers.CharField(source='property.name', read_only=True)
    guest_name = serializers.CharField(source='booking.guest_name', read_only=True)
    booking_status = serializers.CharField(source='booking.status', read_only=True)

    class Meta:
        model = ShortStayCleaningTask
        fields = '__all__'
        read_only_fields = ('booking', 'property', 'checkout_date', 'created_at', 'updated_at', 'verified_at', 'completed_at')


class ShortStayGuestFeedbackSerializer(serializers.ModelSerializer):
    guest_name = serializers.CharField(source='booking.guest_name', read_only=True)
    property_name = serializers.CharField(source='booking.property.name', read_only=True)

    class Meta:
        model = ShortStayGuestFeedback
        fields = '__all__'
        read_only_fields = ('created_at', 'guest')

    def validate(self, data):
        for field in ('cleanliness_rating', 'condition_rating', 'communication_rating', 'overall_rating'):
            val = data.get(field)
            if val is not None and (val < 0 or val > 5):
                raise serializers.ValidationError({field: 'Rating must be 0–5.'})
        return data

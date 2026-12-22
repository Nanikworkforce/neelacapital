import uuid
from django.conf import settings
from django.db import models
from django.utils import timezone

class Tenant(models.Model):
    STATUS_CHOICES = [
        ('Applicant', 'Applicant'),
        ('Approved', 'Approved'),
        ('Active', 'Active'),
        ('Past', 'Past'),
        ('Moving Out', 'Moving Out'),
        ('Eviction Pending', 'Eviction Pending'),
        ('Declined', 'Declined'),
    ]

    name = models.CharField(max_length=255)
    email = models.EmailField(db_index=True)  # tenant portal looks tenants up by email on every request
    phone = models.CharField(max_length=50)
    status = models.CharField(max_length=50, choices=STATUS_CHOICES, default='Applicant')
    property_unit = models.CharField(max_length=255)
    lease_start = models.DateField(null=True, blank=True)
    lease_end = models.DateField(null=True, blank=True)
    rent_amount = models.DecimalField(max_digits=10, decimal_places=2)
    deposit = models.DecimalField(max_digits=10, decimal_places=2)
    balance = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    credit_score = models.IntegerField(null=True, blank=True)
    background_check_status = models.CharField(max_length=50, null=True, blank=True)
    application_data = models.JSONField(null=True, blank=True)
    lease_status = models.CharField(max_length=50, null=True, blank=True)
    signed_lease_url = models.URLField(null=True, blank=True)
    
    # File storage fields for application documents
    photo_id_files = models.JSONField(default=list, blank=True, help_text="List of uploaded photo ID file paths")
    income_verification_files = models.JSONField(default=list, blank=True, help_text="List of uploaded income verification file paths")
    background_check_files = models.JSONField(default=list, blank=True, help_text="List of uploaded background check file paths")

    # Linked property / unit (preferred over free-text property_unit alone)
    property = models.ForeignKey(
        'Property',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='tenants',
    )
    unit = models.ForeignKey(
        'PropertyUnit',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='tenants',
    )
    # Archived tenants leave every list and stop being billed; their records are kept.
    archived_at = models.DateTimeField(null=True, blank=True, db_index=True)
    # Set only by the resident, from their own account.
    sms_opt_in = models.BooleanField(default=False)
    sms_opt_in_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return self.name

    def calculate_balance(self):
        """
        Balance after move-in:
        - If confirmed collections cover the signing total (first month + deposit),
          do NOT bill that again as full rent + deposit (fixes ~2× owed dashboards).
        - Otherwise: first-period rent + unpaid deposit − paid + extra pending charges.
        Pending+proof rows do not affect balance until staff confirms them.
        """
        from decimal import Decimal

        from .payment_reconcile import pending_charge_counts_toward_balance
        from .rent_ledger import OPEN, rent_ledger

        total_paid = Decimal('0')
        for p in self.payments.filter(status='Paid').only('amount', 'confirmed_amount'):
            total_paid += (p.confirmed_amount if p.confirmed_amount is not None else p.amount) or Decimal('0')

        signing_due = self.signing_total_due()
        move_in_settled = signing_due > 0 and total_paid + Decimal('0.01') >= signing_due

        unpaid_deposit = Decimal('0') if (move_in_settled or self.deposit_is_paid()) else (self.deposit or Decimal('0'))

        def charges_owed(baseline):
            """Unpaid months, late fees and other open charges, less rent received ahead."""
            ledger = rent_ledger(self)
            months = {b.id for b in ledger.open_bills}
            other = late_fees = Decimal('0')
            for charge in self.payments.filter(status__in=OPEN).select_related('tenant'):
                if charge.id in months or not pending_charge_counts_toward_balance(
                    charge, baseline=baseline, total_paid=total_paid,
                ):
                    continue
                if charge.type == 'Late Fee':
                    late_fees += charge.amount or Decimal('0')
                else:
                    other += charge.amount or Decimal('0')
            return other + max(Decimal('0'), ledger.open_total + late_fees - ledger.credit)

        # Residents staff added: open charges plus any unpaid deposit.
        if (self.application_data or {}).get('addedByStaff'):
            charges = charges_owed(signing_due if signing_due > 0 else (self.deposit or Decimal('0')))
            if move_in_settled:
                return charges
            if total_paid > 0 and unpaid_deposit > 0:
                # Paid lump often settles deposit even when rows are typed Rent
                return charges + max(Decimal('0'), unpaid_deposit - total_paid)
            return unpaid_deposit + charges

        if move_in_settled:
            # First month + deposit already collected — don't show another full cycle.
            return charges_owed(signing_due)

        rent_due = self.first_period_rent_due()
        baseline = rent_due + unpaid_deposit
        return baseline - total_paid + charges_owed(baseline)

    def signing_first_rent(self):
        """First-period rent due at signing (amountsDue.firstMonth when set, else rent)."""
        from decimal import Decimal

        rent_due = self.rent_amount or Decimal('0')
        try:
            first_pay = (
                (self.application_data or {})
                .get('leaseOptions', {})
                .get('amountsDue', {})
                .get('firstMonth')
            )
            if first_pay not in (None, ''):
                rent_due = Decimal(str(first_pay).replace('$', '').replace(',', '').strip())
        except Exception:
            rent_due = self.rent_amount or Decimal('0')
        return rent_due

    def first_period_rent_due(self):
        """
        Rent used in pre-settlement balance.
        Honors firstMonth for Applicant/Approved; Active uses listed rent until move-in is settled.
        """
        from decimal import Decimal

        if self.status in ('Applicant', 'Approved'):
            return self.signing_first_rent()
        return self.rent_amount or Decimal('0')

    def signing_total_due(self):
        """Amount due at lease signing: first-period rent + security deposit."""
        from decimal import Decimal
        return (self.signing_first_rent() or Decimal('0')) + (self.deposit or Decimal('0'))

    def move_in_total_due(self):
        """Alias for signing total (rent at signing + deposit)."""
        return self.signing_total_due()

    @staticmethod
    def _collected_amount(payment):
        from decimal import Decimal
        amt = payment.confirmed_amount if getattr(payment, 'confirmed_amount', None) is not None else payment.amount
        return amt or Decimal('0')

    def _total_confirmed_paid(self):
        from decimal import Decimal
        total = Decimal('0')
        for p in self.payments.filter(status='Paid').only('amount', 'confirmed_amount'):
            total += self._collected_amount(p)
        return total

    def deposit_is_paid(self) -> bool:
        """
        True when deposit obligation is satisfied:
        - a Paid payment typed Deposit, or
        - confirmed collections covering the signing total (first rent + deposit), or
        - a single Paid lump covering that signing total.
        """
        from decimal import Decimal

        deposit = self.deposit or Decimal('0')
        if deposit <= 0:
            return True
        if self.payments.filter(status='Paid', type='Deposit').exists():
            return True
        total_paid = self._total_confirmed_paid()
        signing = self.signing_total_due()
        if signing > 0 and total_paid + Decimal('0.01') >= signing:
            return True
        threshold = signing - Decimal('0.01') if signing > 0 else deposit - Decimal('0.01')
        for p in self.payments.filter(status='Paid').only('amount', 'confirmed_amount', 'type'):
            if self._collected_amount(p) >= threshold:
                return True
        return False

    def deposit_payment_pending(self) -> bool:
        """Pending deposit proof — typed Deposit, or a pending move-in total with proof attached."""
        from decimal import Decimal

        if self.deposit_is_paid():
            return False
        deposit = self.deposit or Decimal('0')
        if deposit <= 0:
            return False
        if self.payments.filter(status='Pending', type='Deposit').exists():
            return True
        move_in = self.move_in_total_due()
        threshold = move_in - Decimal('0.01')
        for p in self.payments.filter(status='Pending').only('amount', 'type', 'proof_of_payment_files'):
            if not p.proof_of_payment_files:
                continue
            amt = p.amount or Decimal('0')
            # Pending proof for the full move-in total (rent + deposit in one Zelle)
            if amt >= threshold:
                return True
        return False
    
    def update_balance(self):
        """Update the balance field with the calculated value"""
        try:
            from .payment_reconcile import reconcile_tenant_payments
            reconcile_tenant_payments(self)
        except Exception:
            pass
        self.balance = self.calculate_balance()
        self.save(update_fields=['balance'])

class Payment(models.Model):
    STATUS_CHOICES = [
        ('Paid', 'Paid'),
        ('Pending', 'Pending'),
        ('Overdue', 'Overdue'),
        ('Failed', 'Failed'),
    ]
    TYPE_CHOICES = [
        ('Rent', 'Rent'),
        ('Late Fee', 'Late Fee'),
        ('Deposit', 'Deposit'),
        ('Application Fee', 'Application Fee'),
        ('Credit', 'Credit'),
        ('Deposit Refund', 'Deposit Refund'),
        ('Deposit Deduction', 'Deposit Deduction'),
        ('Other Charge', 'Other Charge'),
    ]

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='payments')
    amount = models.DecimalField(max_digits=10, decimal_places=2, help_text='Invoice / submitted amount')
    date = models.DateField()
    status = models.CharField(max_length=50, choices=STATUS_CHOICES)
    type = models.CharField(max_length=50, choices=TYPE_CHOICES)
    method = models.CharField(max_length=50)
    reference = models.CharField(max_length=100, null=True, blank=True)
    proof_of_payment_files = models.JSONField(default=list, blank=True, help_text="List of uploaded proof of payment file paths (screenshots/receipts)")
    # Trust / confirm metadata — only confirmed amounts affect collections.
    confirmed_amount = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True,
        help_text='Amount staff confirmed as received; defaults to amount when confirmed.',
    )
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='confirmed_payments',
    )
    confirmed_at = models.DateTimeField(null=True, blank=True)
    variance_notes = models.CharField(
        max_length=500, blank=True, default='',
        help_text='Required when confirmed_amount differs from amount.',
    )
    rejection_reason = models.CharField(max_length=500, blank=True, default='')


    class Meta:
        indexes = [
            # Balance / reconcile lookups filter on tenant + status on nearly every request.
            models.Index(fields=['tenant', 'status'], name='payment_tenant_status_idx'),
            # Income statement: Paid rent by type within a year.
            models.Index(fields=['status', 'type', 'date'], name='payment_status_type_date_idx'),
            # Payments list order.
            models.Index(fields=['-date', '-id'], name='payment_date_id_desc_idx'),
            # reference__startswith (Excel import rows).
            models.Index(fields=['reference'], name='payment_reference_idx'),
        ]
    def collected_amount(self):
        """Amount that counts toward tenant paid balance when status is Paid."""
        if self.status != 'Paid':
            return None
        return self.confirmed_amount if self.confirmed_amount is not None else self.amount

    def __str__(self):
        return f"{self.tenant.name} - {self.amount} - {self.status}"

class OperatingExpense(models.Model):
    CATEGORY_CHOICES = [
        ('utilities', 'Utilities'),
        ('maintenance', 'Maintenance'),
        ('taxes', 'Taxes'),
        ('insurance', 'Insurance'),
        ('management', 'Management'),
        ('cleaning', 'Cleaning'),
        ('hoa', 'HOA Fees'),
        ('advertising', 'Advertising / Leasing'),
        ('legal', 'Legal & Professional'),
        ('supplies', 'Supplies & Materials'),
        ('transportation', 'Transportation'),
        ('bank_charges', 'Bank Charges'),
        ('mortgage_interest', 'Mortgage Interest'),
        ('mortgage_principal', 'Mortgage Principal'),
        ('depreciation', 'Depreciation'),
        ('other', 'Other'),
    ]
    VISIBILITY_CHOICES = [
        ('operating', 'Operating (visible to managers)'),
        ('admin_only', 'Admin only (financing / ownership)'),
    ]

    property = models.ForeignKey(
        'Property',
        on_delete=models.CASCADE,
        related_name='operating_expenses',
        null=True,
        blank=True,
        help_text='Optional: leave blank for portfolio-level expense',
    )
    unit = models.ForeignKey(
        'PropertyUnit',
        on_delete=models.SET_NULL,
        related_name='operating_expenses',
        null=True,
        blank=True,
    )
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    category = models.CharField(max_length=50, choices=CATEGORY_CHOICES, default='utilities')
    visibility = models.CharField(
        max_length=20,
        choices=VISIBILITY_CHOICES,
        default='operating',
        help_text='Admin-only expenses (mortgage, depreciation) are hidden from property managers',
    )
    date = models.DateField(default=timezone.now)
    notes = models.CharField(max_length=255, blank=True, default='')
    created_by = models.ForeignKey(
        'accounts.User',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='created_expenses',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    APPROVAL_PENDING = 'pending'
    APPROVAL_APPROVED = 'approved'
    APPROVAL_REJECTED = 'rejected'
    APPROVAL_CHOICES = [
        (APPROVAL_PENDING, 'Pending approval'),
        (APPROVAL_APPROVED, 'Approved'),
        (APPROVAL_REJECTED, 'Rejected'),
    ]
    approval_status = models.CharField(
        max_length=20, choices=APPROVAL_CHOICES, default=APPROVAL_APPROVED,
        help_text='Managers may create pending expenses; admin can approve.',
    )
    approved_by = models.ForeignKey(
        'accounts.User', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='approved_expenses',
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    approval_notes = models.CharField(max_length=500, blank=True, default='')

    class Meta:
        ordering = ['-date', '-id']

    def __str__(self):
        scope = self.property.name if self.property else 'Portfolio'
        return f"{scope} - {self.category} - {self.amount}"

class MaintenanceRequest(models.Model):
    STATUS_CHOICES = [
        ('Open', 'Open'),
        ('Under Review', 'Under Review'),
        ('Assigned', 'Assigned'),
        ('Scheduled', 'Scheduled'),
        ('In Progress', 'In Progress'),
        ('Awaiting Parts', 'Awaiting Parts'),
        ('Completed', 'Completed'),
        ('Resolved', 'Resolved'),
        ('Closed', 'Closed'),
    ]
    PRIORITY_CHOICES = [
        ('Low', 'Low'),
        ('Medium', 'Medium'),
        ('High', 'High'),
        ('Emergency', 'Emergency'),
    ]

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='maintenance_requests')
    category = models.CharField(max_length=50)
    description = models.TextField()
    status = models.CharField(max_length=50, choices=STATUS_CHOICES, default='Open')
    priority = models.CharField(max_length=50, choices=PRIORITY_CHOICES, default='Medium')
    created_at = models.DateTimeField(default=timezone.now)
    images = models.JSONField(default=list, blank=True)
    updates = models.JSONField(default=list, blank=True)
    assigned_to = models.CharField(max_length=255, null=True, blank=True)
    completion_attachments = models.JSONField(default=list, blank=True)
    work_order_number = models.CharField(max_length=40, blank=True, default='')
    scheduled_for = models.DateTimeField(null=True, blank=True)
    estimated_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    actual_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    vendor = models.ForeignKey(
        'Vendor', on_delete=models.SET_NULL, null=True, blank=True, related_name='maintenance_requests',
    )
    scope_of_work = models.TextField(blank=True, default='')

    def __str__(self):
        return f"{self.category} - {self.tenant.name}"

class LeaseTemplate(models.Model):
    name = models.CharField(max_length=255)
    content = models.TextField(help_text="Lease template content with placeholders like {{tenant_name}}, {{rent_amount}}, etc.")
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name

    def latest_published_version(self):
        return (
            self.versions.filter(status=DocumentTemplateVersion.STATUS_PUBLISHED)
            .order_by('-version_number')
            .first()
        )


class DocumentTemplateVersion(models.Model):
    """Immutable published PDF snapshot of a LeaseTemplate (draft until published)."""

    STATUS_DRAFT = 'draft'
    STATUS_PUBLISHED = 'published'
    STATUS_ARCHIVED = 'archived'
    STATUS_CHOICES = [
        (STATUS_DRAFT, 'Draft'),
        (STATUS_PUBLISHED, 'Published'),
        (STATUS_ARCHIVED, 'Archived'),
    ]

    lease_template = models.ForeignKey(
        LeaseTemplate,
        on_delete=models.CASCADE,
        related_name='versions',
    )
    version_number = models.PositiveIntegerField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_DRAFT)
    pdf_file = models.FileField(
        upload_to='lease_template_versions/', null=True, blank=True, max_length=255
    )
    file_hash = models.CharField(max_length=64, blank=True, default='')
    page_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    published_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['lease_template', 'version_number'],
                name='uniq_lease_template_version_number',
            ),
        ]
        ordering = ['-version_number']

    def __str__(self):
        return f"{self.lease_template.name} v{self.version_number} ({self.status})"


class DocumentField(models.Model):
    """Signing field positions on a DocumentTemplateVersion (normalized 0–1 coords)."""

    TYPE_SIGNATURE = 'signature'
    TYPE_DATE = 'date'
    TYPE_TEXT = 'text'
    TYPE_INITIALS = 'initials'
    TYPE_CHECKBOX = 'checkbox'
    TYPE_CHOICES = [
        (TYPE_SIGNATURE, 'Signature'),
        (TYPE_DATE, 'Date'),
        (TYPE_TEXT, 'Text'),
        (TYPE_INITIALS, 'Initials'),
        (TYPE_CHECKBOX, 'Checkbox'),
    ]

    ROLE_TENANT = 'tenant'
    ROLE_LANDLORD = 'landlord'
    ROLE_OCCUPANT = 'occupant'
    ROLE_EITHER = 'either'
    ROLE_CHOICES = [
        (ROLE_TENANT, 'Tenant'),
        (ROLE_LANDLORD, 'Landlord'),
        (ROLE_OCCUPANT, 'Occupant'),
        (ROLE_EITHER, 'Either'),
    ]

    template_version = models.ForeignKey(
        DocumentTemplateVersion,
        on_delete=models.CASCADE,
        related_name='fields',
    )
    field_key = models.CharField(max_length=100)
    field_type = models.CharField(max_length=20, choices=TYPE_CHOICES)
    label = models.CharField(max_length=255, blank=True, default='')
    page_number = models.PositiveIntegerField(default=1)
    x = models.FloatField(help_text='Normalized 0–1 from left of page CropBox')
    y = models.FloatField(help_text='Normalized 0–1 from top of page CropBox')
    width = models.FloatField()
    height = models.FloatField()
    required = models.BooleanField(default=True)
    signer_role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_TENANT)
    stamp = models.BooleanField(
        default=True,
        help_text='If false, UI-only (e.g. agree checkboxes) — not painted onto PDF',
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['template_version', 'field_key'],
                name='uniq_document_field_key_per_version',
            ),
        ]
        ordering = ['page_number', 'y', 'x']

    def __str__(self):
        return f"{self.field_key} @ p{self.page_number} ({self.template_version_id})"

    def as_signing_field(self) -> dict:
        """Shape expected by frontend signing UI + stamp_signed_pdf."""
        stamp_type = self.field_type
        if stamp_type in (self.TYPE_DATE, self.TYPE_INITIALS, self.TYPE_TEXT):
            stamp_type = 'text'
        elif stamp_type == self.TYPE_CHECKBOX:
            stamp_type = 'checkbox'
        elif stamp_type == self.TYPE_SIGNATURE:
            stamp_type = 'signature'
        return {
            'id': self.field_key,
            'type': stamp_type,
            'label': self.label or self.field_key.replace('_', ' ').title(),
            'page': self.page_number,
            'x': self.x,
            'y': self.y,
            'width': self.width,
            'height': self.height,
            'required': self.required,
            'stamp': self.stamp,
            'signer_role': self.signer_role,
            'field_type': self.field_type,
        }


class LegalDocument(models.Model):
    KIND_ORIGINAL = 'original'
    KIND_RENEWAL = 'renewal'
    KIND_AMENDMENT = 'amendment'
    KIND_CHOICES = [
        (KIND_ORIGINAL, 'Original'),
        (KIND_RENEWAL, 'Renewal'),
        (KIND_AMENDMENT, 'Amendment'),
    ]

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='legal_documents')
    type = models.CharField(max_length=100)
    generated_content = models.TextField()
    created_at = models.DateTimeField(default=timezone.now)
    status = models.CharField(max_length=50)
    delivery_method = models.CharField(max_length=50, null=True, blank=True)
    tracking_number = models.CharField(max_length=100, null=True, blank=True)
    # Lease-specific fields
    # max_length 255 — signed Cloudinary paths exceed Django's FileField default (100)
    # and were truncating to "...04.p", which broke landlord counter-sign PDF loads.
    pdf_file = models.FileField(upload_to='leases/', null=True, blank=True, max_length=255)
    signed_pdf_url = models.URLField(null=True, blank=True)
    signed_at = models.DateTimeField(null=True, blank=True)
    signing_audit = models.JSONField(null=True, blank=True, help_text="Who signed, when, IP, etc.")
    template_version = models.ForeignKey(
        'DocumentTemplateVersion',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='legal_documents',
        help_text='Frozen PDF template version used when this lease was generated',
    )
    kind = models.CharField(max_length=20, choices=KIND_CHOICES, default=KIND_ORIGINAL)
    parent_document = models.ForeignKey(
        'self',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='child_documents',
        help_text='Prior executed lease this renewal/amendment is based on',
    )

    def __str__(self):
        return f"{self.type} - {self.tenant.name}"

class LeaseSigningToken(models.Model):
    """
    One-time signing link for a lease party (tenant, adult occupant, or landlord).
    Tenant token is created when admin sends the lease; occupant token (optional)
    after the tenant signs when an adult occupant email is on file; landlord token
    after prior party signs. Expires after 7 days.
    """
    ROLE_TENANT = 'tenant'
    ROLE_LANDLORD = 'landlord'
    ROLE_OCCUPANT = 'occupant'
    ROLE_DOWNLOAD = 'download'
    ROLE_CHOICES = [
        (ROLE_TENANT, 'Tenant'),
        (ROLE_LANDLORD, 'Landlord'),
        (ROLE_OCCUPANT, 'Occupant'),
        (ROLE_DOWNLOAD, 'Download'),
    ]

    token = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    legal_document = models.ForeignKey(
        LegalDocument,
        on_delete=models.CASCADE,
        related_name='signing_tokens',
    )
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_TENANT)
    created_at = models.DateTimeField(default=timezone.now)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=['legal_document', 'role'],
                name='uniq_lease_signing_token_doc_role',
            ),
        ]

    def save(self, *args, **kwargs):
        if not self.expires_at:
            from datetime import timedelta
            self.expires_at = timezone.now() + timedelta(days=7)
        super().save(*args, **kwargs)

    @property
    def is_valid(self):
        return self.used_at is None and timezone.now() < self.expires_at

    def __str__(self):
        return f"SigningToken({self.role}) for doc {self.legal_document_id}"


class Listing(models.Model):
    title = models.CharField(max_length=255)
    address = models.CharField(max_length=255)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    beds = models.IntegerField()
    baths = models.DecimalField(max_digits=4, decimal_places=1)
    sqft = models.IntegerField()
    image = models.URLField()
    description = models.TextField()
    amenities = models.JSONField(default=list)

    def __str__(self):
        return self.title

class Property(models.Model):
    name = models.CharField(max_length=255)
    address = models.CharField(max_length=255)
    city = models.CharField(max_length=100)
    state = models.CharField(max_length=50)
    units = models.IntegerField(default=1)
    price = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    price_with_utilities = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Monthly rent when utilities are included. Same as price = all bills included.",
    )
    deposit = models.DecimalField(
        max_digits=10,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="Listing deposit amount. Defaults to one month's rent (price) when empty.",
    )
    bedrooms = models.IntegerField(default=2, help_text="Number of bedrooms")
    bathrooms = models.DecimalField(max_digits=3, decimal_places=1, default=2.0, help_text="Number of bathrooms")
    square_footage = models.IntegerField(default=1000, help_text="Square footage")
    image = models.ImageField(upload_to='properties/', null=True, blank=True)
    image_url = models.URLField(null=True, blank=True)  # For external URLs
    furnishing_type = models.CharField(
        max_length=50,
        blank=True,
        null=True,
        help_text="Semi-furnished or Fully-furnished"
    )
    furnishings_breakdown = models.JSONField(
        default=list,
        blank=True,
        help_text="List of items available, e.g. [\"Sofa\", \"Dining table\", \"Bed\"]"
    )
    STATUS_CHOICES = [
        ('vacant', 'Vacant'),
        ('occupied', 'Occupied'),
        ('coming_soon', 'Coming Soon'),
    ]
    status = models.CharField(
        max_length=20,
        choices=STATUS_CHOICES,
        default='vacant',
        help_text="Vacant = available to apply; Occupied/Coming Soon = hide Apply button and show label"
    )
    area = models.CharField(
        max_length=120,
        blank=True,
        null=True,
        help_text="Area/location for filtering (e.g. Avenue Q, Sherman St). If missing, can be derived from address."
    )
    short_stay_enabled = models.BooleanField(default=True, help_text="Show property in short-stay/Airbnb booking flow")
    short_stay_nightly_rate = models.DecimalField(
        max_digits=10, decimal_places=2, null=True, blank=True,
        help_text="Nightly rate for short stays; defaults from monthly price if unset"
    )
    short_stay_max_guests = models.PositiveIntegerField(
        null=True, blank=True,
        help_text="Maximum guests for short stays; defaults from bedroom count if unset"
    )
    short_stay_check_in_time = models.CharField(
        max_length=20, null=True, blank=True,
        help_text='Override auto check-in time; defaults by bedroom count (Airbnb US norms)',
    )
    short_stay_check_out_time = models.CharField(
        max_length=20, null=True, blank=True,
        help_text='Override auto checkout time; defaults by bedroom count (Airbnb US norms)',
    )
    short_stay_cleaning_fee = models.DecimalField(
        max_digits=10, decimal_places=2, default=75,
        help_text="One-time cleaning fee for short stays"
    )
    short_stay_listing_title = models.CharField(
        max_length=255, blank=True, default='',
        help_text='Guest-facing Airbnb-style title (hides real property name)',
    )
    short_stay_listing_description = models.TextField(
        blank=True, default='',
        help_text='Guest-facing marketing blurb for short-stay listings',
    )
    short_stay_listing_area = models.CharField(
        max_length=120, blank=True, default='',
        help_text='Vague neighborhood label shown to guests (no street address)',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name

    def is_fully_furnished(self) -> bool:
        return 'full' in (self.furnishing_type or '').lower()

    def standard_deposit(self):
        """Editable listing deposit; defaults to one month's rent."""
        from decimal import Decimal
        if self.deposit is not None:
            return self.deposit
        return self.price or Decimal('0')
    
    @property
    def display_image(self):
        """Returns the uploaded image URL if available, otherwise the external URL"""
        if self.image:
            return self.image.url
        return self.image_url

    def _bedroom_nightly_baseline(self):
        """US Airbnb-style nightly baselines by bedroom count (2024–2025 market averages)."""
        from decimal import Decimal
        bedrooms = max(1, self.bedrooms or 2)
        baselines = {
            1: Decimal('115'),
            2: Decimal('165'),
            3: Decimal('215'),
            4: Decimal('275'),
            5: Decimal('340'),
        }
        if bedrooms in baselines:
            return baselines[bedrooms]
        return Decimal('340') + Decimal(str(bedrooms - 5)) * Decimal('45')

    def get_short_stay_nightly_rate(self):
        from decimal import Decimal
        # Advertised rate is monthly; nightly is a straight 30-day prorate for date bookings.
        if self.price:
            return (self.price / Decimal('30')).quantize(Decimal('0.01'))
        if self.short_stay_nightly_rate:
            return self.short_stay_nightly_rate
        return self._bedroom_nightly_baseline()

    def get_short_stay_max_guests(self):
        if self.short_stay_max_guests:
            return self.short_stay_max_guests
        bedrooms = max(1, self.bedrooms or 2)
        # More generous than bedroom count — e.g. 3 BR comfortably fits 5 guests.
        return max(2, bedrooms + 2)

    def get_short_stay_included_guests(self):
        """Base nightly rate includes this many guests (US Airbnb standard)."""
        return 2

    def get_short_stay_extra_guest_fee_per_night(self):
        """Per extra guest per night beyond included count; scales with property size."""
        from decimal import Decimal
        bedrooms = max(1, self.bedrooms or 2)
        return Decimal(str(12 + bedrooms * 4))  # 1 BR $16, 2 BR $20, 3 BR $24, etc.

    def get_short_stay_cleaning_fee(self):
        from decimal import Decimal
        if self.short_stay_cleaning_fee is not None and self.short_stay_cleaning_fee != Decimal('75'):
            return self.short_stay_cleaning_fee
        bedrooms = max(1, self.bedrooms or 2)
        fees = {
            1: Decimal('65'),
            2: Decimal('85'),
            3: Decimal('110'),
            4: Decimal('140'),
            5: Decimal('175'),
        }
        if bedrooms in fees:
            return fees[bedrooms]
        return Decimal('175') + Decimal(str(bedrooms - 5)) * Decimal('25')

    def get_short_stay_check_in_time(self):
        """US Airbnb norms: 3 PM for smaller units, 4 PM for 3+ BR (cleaning turnover)."""
        if self.short_stay_check_in_time:
            return self.short_stay_check_in_time
        bedrooms = max(1, self.bedrooms or 2)
        return '4:00 PM' if bedrooms >= 3 else '3:00 PM'

    def get_short_stay_check_out_time(self):
        """US Airbnb norms: 11 AM default; 10 AM for larger homes needing more turnover time."""
        if self.short_stay_check_out_time:
            return self.short_stay_check_out_time
        bedrooms = max(1, self.bedrooms or 2)
        return '10:00 AM' if bedrooms >= 3 else '11:00 AM'

    def get_short_stay_listing_title(self):
        if self.short_stay_listing_title:
            return self.short_stay_listing_title
        beds = max(1, self.bedrooms or 2)
        return f'Cozy {beds}-Bed Retreat · Comfortable Houston Stay'

    def get_short_stay_listing_description(self):
        if self.short_stay_listing_description:
            return self.short_stay_listing_description
        furnishing = (self.furnishing_type or 'furnished').replace('-', ' ').lower()
        return (
            f'A welcoming {furnishing} space designed for rest and relaxation. '
            'Enjoy a clean, quiet environment with everything you need for a comfortable short stay.'
        )

    def get_short_stay_listing_area(self):
        if self.short_stay_listing_area:
            return self.short_stay_listing_area
        return 'Greater Houston'

    def get_short_stay_listing_location(self):
        address = (self.address or '').strip().rstrip(',')
        if address:
            city = (self.city or 'Houston').strip()
            state = (self.state or 'TX').strip()
            if city.lower() in address.lower():
                return address
            return f'{address}, {city}, {state}'
        city = self.city or 'Houston'
        state = self.state or 'TX'
        return f'{self.get_short_stay_listing_area()}, {city}, {state}'


class PropertyUnit(models.Model):
    """Individual rentable unit (door) within a property — e.g. Door 1 in a 4-plex."""
    STATUS_CHOICES = [
        ('occupied', 'Occupied'),
        ('vacant', 'Vacant'),
        ('coming_soon', 'Coming Soon'),
    ]

    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='property_units')
    label = models.CharField(max_length=100, help_text='e.g. Door 1, Unit A')
    monthly_rent = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='vacant')
    sort_order = models.PositiveIntegerField(default=0)
    bedrooms = models.PositiveSmallIntegerField(null=True, blank=True)
    bathrooms = models.DecimalField(max_digits=4, decimal_places=1, null=True, blank=True)
    square_footage = models.PositiveIntegerField(null=True, blank=True)
    notes = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['sort_order', 'id']
        unique_together = [['property', 'label']]

    def __str__(self):
        return f"{self.property.name} — {self.label}"


class PropertyFinancials(models.Model):
    """Admin-only ownership & financing data — hidden from property managers."""
    property = models.OneToOneField(Property, on_delete=models.CASCADE, related_name='financials')
    purchase_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    down_payment = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    closing_cost = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    loan_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    interest_rate = models.DecimalField(max_digits=6, decimal_places=4, null=True, blank=True)
    loan_term_years = models.PositiveIntegerField(null=True, blank=True)
    monthly_mortgage_payment = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    land_value = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    annual_depreciation_years = models.DecimalField(max_digits=5, decimal_places=1, default=27.5)
    escrow_notes = models.CharField(max_length=255, blank=True, default='')
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"Financials — {self.property.name}"


class PropertyMonthInput(models.Model):
    """
    Editable monthly Income + Operating Expense lines for a property (and optional unit/door).
    Shared by admin and property managers — last write wins; both sides read the same row.
    """
    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='month_inputs')
    unit = models.ForeignKey(
        PropertyUnit, on_delete=models.SET_NULL, null=True, blank=True, related_name='month_inputs',
    )
    unit_label = models.CharField(max_length=64, blank=True, default='Door 1')
    year = models.PositiveIntegerField()
    month = models.PositiveSmallIntegerField()  # 1–12
    # [{key, label, amount}]
    income_lines = models.JSONField(default=list, blank=True)
    # [{key, label, amount, accent?}]
    opex_lines = models.JSONField(default=list, blank=True)
    # [{key, label, amount}] Mortgage Interest, Principal Repayment, …
    financing_lines = models.JSONField(default=list, blank=True)
    # Backend-computed rollups (NOI, cash flow, dep, etc.) — refreshed on every save.
    computed = models.JSONField(default=dict, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='pnl_month_updates',
    )
    updated_at = models.DateTimeField(auto_now=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        unique_together = [('property', 'unit_label', 'year', 'month')]
        ordering = ['-year', '-month', 'property_id']

    def __str__(self):
        return f"{self.property_id} {self.year}-{self.month:02d} {self.unit_label}"


class PropertyManagerProfile(models.Model):
    """Links a property manager user to the properties they manage."""
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('approved', 'Approved'),
        ('declined', 'Declined'),
    ]

    user = models.OneToOneField(
        'accounts.User',
        on_delete=models.CASCADE,
        related_name='manager_profile',
    )
    properties = models.ManyToManyField(Property, related_name='managers', blank=True)
    phone = models.CharField(max_length=50, blank=True, default='')
    middle_name = models.CharField(max_length=150, blank=True, default='')
    status = models.CharField(
        max_length=20,
        choices=STATUS_CHOICES,
        default='pending',
        help_text='Self-signup starts pending until admin approves.',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)

    def __str__(self):
        return f"Manager — {self.user.email} ({self.status})"

    @property
    def full_name(self):
        parts = [self.user.first_name, self.middle_name, self.user.last_name]
        return ' '.join(p.strip() for p in parts if p and str(p).strip())


class ShortStayGuest(models.Model):
    """Reusable guest profile across short-stay bookings."""

    email = models.EmailField(unique=True)
    full_name = models.CharField(max_length=255, blank=True, default='')
    phone = models.CharField(max_length=50, blank=True, default='')
    notes = models.TextField(blank=True, default='')
    stay_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']

    def __str__(self):
        return self.full_name or self.email


class ShortStayBooking(models.Model):
    STATUS_CHOICES = [
        ('pending_payment', 'Pending Payment'),
        ('proof_submitted', 'Proof Submitted'),
        ('confirmed', 'Confirmed'),
        ('checked_in', 'Checked In'),
        ('checked_out', 'Checked Out'),
        ('cancelled', 'Cancelled'),
    ]
    SOURCE_CHOICES = [
        ('portal', 'Neela Portal'),
        ('direct', 'Direct / Phone'),
        ('airbnb', 'Airbnb'),
        ('booking_com', 'Booking.com'),
        ('other', 'Other'),
    ]

    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='short_stay_bookings')
    guest = models.ForeignKey(
        'ShortStayGuest', on_delete=models.SET_NULL, null=True, blank=True,
        related_name='bookings',
    )
    guest_name = models.CharField(max_length=255)
    guest_email = models.EmailField()
    guest_phone = models.CharField(max_length=50)
    check_in = models.DateField()
    check_out = models.DateField()
    num_guests = models.PositiveIntegerField(default=1)
    nights = models.PositiveIntegerField()
    nightly_rate = models.DecimalField(max_digits=10, decimal_places=2)
    discount_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0)
    cleaning_fee = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    total_amount = models.DecimalField(max_digits=10, decimal_places=2)
    payment_method = models.CharField(max_length=50, blank=True, default='')
    status = models.CharField(max_length=50, choices=STATUS_CHOICES, default='pending_payment')
    booking_source = models.CharField(max_length=30, choices=SOURCE_CHOICES, default='portal')
    special_requests = models.TextField(blank=True, default='')
    proof_of_payment_files = models.JSONField(default=list, blank=True)
    guest_id_files = models.JSONField(default=list, blank=True, help_text="Optional guest ID verification uploads")
    notes = models.TextField(blank=True, default='')
    access_pin = models.CharField(
        max_length=10, blank=True, default='',
        help_text='4-digit guest portal PIN emailed on confirmation',
    )
    pin_delivered_at = models.DateTimeField(null=True, blank=True)
    pin_revoked_at = models.DateTimeField(null=True, blank=True)
    pin_active = models.BooleanField(default=False)
    checked_in_at = models.DateTimeField(null=True, blank=True)
    checked_out_at = models.DateTimeField(null=True, blank=True)
    feedback_requested_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"{self.guest_name} — {self.property.name} ({self.check_in} to {self.check_out})"

    def get_guest_portal_reservation_id(self):
        return f'ss-{self.id}'


class ShortStayBlockedDate(models.Model):
    BLOCK_TYPE_CHOICES = [
        ('blocked', 'Blocked'),
        ('cleaning', 'Cleaning / Turnover'),
        ('maintenance', 'Maintenance'),
    ]

    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='short_stay_blocks')
    start_date = models.DateField()
    end_date = models.DateField()
    reason = models.CharField(max_length=255, blank=True, default='')
    block_type = models.CharField(max_length=20, choices=BLOCK_TYPE_CHOICES, default='blocked')
    # Set when the block was copied from Airbnb or another calendar; removed there, removed here.
    external_calendar = models.ForeignKey(
        'ExternalCalendar', on_delete=models.CASCADE, null=True, blank=True, related_name='blocks',
    )
    external_uid = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['start_date']

    def __str__(self):
        return f"{self.block_type} {self.property.name}: {self.start_date} to {self.end_date}"


class ShortStayGuestMessage(models.Model):
    DIRECTION_CHOICES = [
        ('staff', 'Staff to guest'),
        ('guest', 'Guest to staff'),
        ('system', 'System'),
    ]

    booking = models.ForeignKey(ShortStayBooking, on_delete=models.CASCADE, related_name='messages')
    guest = models.ForeignKey(
        ShortStayGuest, on_delete=models.SET_NULL, null=True, blank=True, related_name='messages',
    )
    direction = models.CharField(max_length=10, choices=DIRECTION_CHOICES, default='staff')
    subject = models.CharField(max_length=255, blank=True, default='')
    body = models.TextField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f"Msg {self.booking_id}: {self.subject or self.body[:40]}"


class ShortStayCleaningTask(models.Model):
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('assigned', 'Assigned'),
        ('in_progress', 'In Progress'),
        ('completed', 'Completed'),
        ('verified', 'Verified Ready'),
    ]

    booking = models.OneToOneField(
        ShortStayBooking, on_delete=models.CASCADE, related_name='cleaning_task',
    )
    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='cleaning_tasks')
    checkout_date = models.DateField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    assigned_to = models.CharField(max_length=255, blank=True, default='')
    checklist = models.JSONField(default=dict, blank=True)
    linen_notes = models.TextField(blank=True, default='')
    damage_notes = models.TextField(blank=True, default='')
    completion_photos = models.JSONField(default=list, blank=True)
    verified_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    notes = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-checkout_date', '-created_at']

    def __str__(self):
        return f"Clean {self.property_id} after booking {self.booking_id} ({self.status})"


class ShortStayGuestFeedback(models.Model):
    booking = models.OneToOneField(
        ShortStayBooking, on_delete=models.CASCADE, related_name='feedback',
    )
    guest = models.ForeignKey(
        ShortStayGuest, on_delete=models.SET_NULL, null=True, blank=True, related_name='feedback',
    )
    cleanliness_rating = models.PositiveSmallIntegerField(default=0)
    condition_rating = models.PositiveSmallIntegerField(default=0)
    communication_rating = models.PositiveSmallIntegerField(default=0)
    overall_rating = models.PositiveSmallIntegerField(default=0)
    comments = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f"Feedback booking {self.booking_id} ({self.overall_rating}/5)"


class Inquiry(models.Model):
    """Contact / inquiry messages from the main website or portal."""

    SOURCE_CHOICES = [
        ('website', 'Main Website'),
        ('portal', 'Tenant Portal'),
        ('lease_signing', 'Lease signing question'),
        ('zillow', 'Zillow'),
        ('referral', 'Referral'),
        ('other', 'Other'),
    ]
    STATUS_CHOICES = [
        ('new', 'New'),
        ('read', 'Read'),
        ('archived', 'Archived'),
    ]
    STAGE_CHOICES = [
        ('new', 'New'),
        ('assigned', 'Assigned'),
        ('contacted', 'Contacted'),
        ('qualified', 'Qualified'),
        ('follow_up', 'Follow-up required'),
        ('proposal', 'Proposal in progress'),
        ('converted', 'Converted'),
        ('lost', 'Lost / disqualified'),
    ]
    CATEGORY_CHOICES = [
        ('rental', 'Rental enquiry'),
        ('application', 'Rental application'),
        ('tour', 'Tour request'),
        ('lease_question', 'Lease signing question'),
        ('management', 'Property management'),
        ('owner', 'Property owner lead'),
        ('investor', 'Investor'),
        ('acquisition', 'Acquisition'),
        ('rehab', 'Rehabilitation'),
        ('short_stay', 'Short-stay'),
        ('general', 'General business'),
    ]
    TOUR_TYPE_CHOICES = [
        ('in_person', 'In-person tour'),
        ('virtual', 'Virtual tour'),
    ]
    TOUR_STATUS_CHOICES = [
        ('new', 'New'),
        ('reviewing', 'Reviewing'),
        ('awaiting_response', 'Awaiting response'),
        ('confirmed', 'Confirmed'),
        ('rescheduled', 'Rescheduled'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]

    first_name = models.CharField(max_length=150, blank=True, default='')
    last_name = models.CharField(max_length=150, blank=True, default='')
    email = models.EmailField()
    phone = models.CharField(max_length=50, blank=True, default='')
    message = models.TextField()
    property_address = models.CharField(max_length=255, blank=True, default='')
    # Message-ID of the source email (Zillow), used to avoid importing twice
    external_id = models.CharField(max_length=255, blank=True, default='', db_index=True)
    source = models.CharField(max_length=30, choices=SOURCE_CHOICES, default='website')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='new', db_index=True)  # unread-count polling
    stage = models.CharField(max_length=30, choices=STAGE_CHOICES, default='new')
    lead_category = models.CharField(max_length=30, choices=CATEGORY_CHOICES, default='rental')
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='assigned_inquiries',
    )
    follow_up_at = models.DateTimeField(null=True, blank=True)
    next_action = models.CharField(max_length=500, blank=True, default='')
    converted_tenant = models.ForeignKey(
        'Tenant', on_delete=models.SET_NULL, null=True, blank=True, related_name='source_inquiries',
    )
    # Tour-booking fields (used when lead_category='tour')
    property = models.ForeignKey(
        'Property', on_delete=models.SET_NULL, null=True, blank=True, related_name='tour_inquiries',
    )
    tour_type = models.CharField(max_length=20, choices=TOUR_TYPE_CHOICES, blank=True, default='')
    tour_status = models.CharField(max_length=30, choices=TOUR_STATUS_CHOICES, blank=True, default='')
    preferred_times = models.JSONField(default=list, blank=True)
    confirmed_starts_at = models.DateTimeField(null=True, blank=True)
    confirmed_ends_at = models.DateTimeField(null=True, blank=True)
    calendar_event = models.ForeignKey(
        'CalendarEvent', on_delete=models.SET_NULL, null=True, blank=True, related_name='tour_inquiries',
    )
    cancel_reason = models.TextField(blank=True, default='')
    tour_internal_notes = models.TextField(blank=True, default='')
    tour_history = models.JSONField(default=list, blank=True)
    sms_opt_in = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    def append_tour_history(self, action: str, detail: str = '', actor: str = ''):
        history = list(self.tour_history or [])
        history.append({
            'at': timezone.now().isoformat(),
            'action': action,
            'detail': detail or '',
            'by': actor or '',
        })
        self.tour_history = history[-100:]

    class Meta:
        ordering = ['-created_at']
        verbose_name_plural = 'inquiries'

    def __str__(self):
        name = f'{self.first_name} {self.last_name}'.strip() or self.email
        return f'{name} ({self.source})'


class SavedSignature(models.Model):
    """Signature saved once and stamped wherever that party signs (e.g. the landlord)."""

    ROLE_LANDLORD = 'landlord'

    role = models.CharField(max_length=30, unique=True, default=ROLE_LANDLORD)
    image_data = models.TextField(help_text='PNG data URL of the signature')
    signer_name = models.CharField(max_length=255, blank=True, default='')
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+'
    )
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f'Saved signature ({self.role})'


class ChangeStamp(models.Model):
    """Version counter per data area; the portal polls these to refresh only what changed."""

    area = models.CharField(max_length=40, unique=True)
    version = models.PositiveBigIntegerField(default=0)
    changed_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f'{self.area} v{self.version}'


class ActivityLog(models.Model):
    """Staff/resident-facing audit trail for consequential portal actions."""

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='activity_logs',
    )
    actor_label = models.CharField(max_length=255, blank=True, default='')
    action = models.CharField(max_length=80, db_index=True)
    summary = models.CharField(max_length=500, blank=True, default='')
    tenant = models.ForeignKey(
        Tenant,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='activity_logs',
    )
    property = models.ForeignKey(
        Property,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='activity_logs',
    )
    legal_document = models.ForeignKey(
        LegalDocument,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='activity_logs',
    )
    metadata = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.action} @ {self.created_at}'


class PortalNotification(models.Model):
    """In-app notification for a user (resident or staff)."""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='portal_notifications',
    )
    title = models.CharField(max_length=255)
    body = models.TextField(blank=True, default='')
    category = models.CharField(max_length=50, blank=True, default='general')
    link = models.CharField(max_length=500, blank=True, default='')
    tenant = models.ForeignKey(
        Tenant,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='portal_notifications',
    )
    read_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.title} → {self.user_id}'


class Vendor(models.Model):
    name = models.CharField(max_length=255)
    trade = models.CharField(max_length=120, blank=True, default='')
    phone = models.CharField(max_length=50, blank=True, default='')
    email = models.EmailField(blank=True, default='')
    areas_served = models.CharField(max_length=255, blank=True, default='')
    notes = models.TextField(blank=True, default='')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['name']

    def __str__(self):
        return self.name


class BudgetLine(models.Model):
    property = models.ForeignKey(
        Property, on_delete=models.CASCADE, related_name='budget_lines', null=True, blank=True,
    )
    year = models.PositiveIntegerField()
    month = models.PositiveSmallIntegerField(null=True, blank=True, help_text='1–12; blank = annual line')
    category = models.CharField(max_length=50, choices=OperatingExpense.CATEGORY_CHOICES, default='maintenance')
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    notes = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-year', 'month', 'category']

    def __str__(self):
        scope = self.property.name if self.property_id else 'Portfolio'
        return f'{scope} {self.year}/{self.month or "YR"} {self.category} {self.amount}'


class DepositRecord(models.Model):
    """Security deposit held / deducted / refunded separately from rent."""

    STATUS_HELD = 'held'
    STATUS_PARTIAL = 'partial_refund'
    STATUS_REFUNDED = 'refunded'
    STATUS_FORFEITED = 'forfeited'
    STATUS_CHOICES = [
        (STATUS_HELD, 'Held'),
        (STATUS_PARTIAL, 'Partially refunded'),
        (STATUS_REFUNDED, 'Fully refunded'),
        (STATUS_FORFEITED, 'Forfeited / applied'),
    ]

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='deposit_records')
    property = models.ForeignKey(Property, on_delete=models.SET_NULL, null=True, blank=True)
    unit = models.ForeignKey(PropertyUnit, on_delete=models.SET_NULL, null=True, blank=True)
    amount_received = models.DecimalField(max_digits=12, decimal_places=2)
    amount_held = models.DecimalField(max_digits=12, decimal_places=2)
    amount_deducted = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    amount_refunded = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_HELD)
    received_date = models.DateField(null=True, blank=True)
    refund_date = models.DateField(null=True, blank=True)
    deduction_notes = models.TextField(blank=True, default='')
    evidence = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']

    def __str__(self):
        return f'Deposit {self.tenant_id} {self.status} held={self.amount_held}'


class PreventiveSchedule(models.Model):
    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='preventive_schedules')
    unit = models.ForeignKey(PropertyUnit, on_delete=models.SET_NULL, null=True, blank=True)
    title = models.CharField(max_length=255)
    category = models.CharField(max_length=80, blank=True, default='Preventive')
    frequency_days = models.PositiveIntegerField(default=90)
    next_due = models.DateField()
    last_completed = models.DateField(null=True, blank=True)
    assigned_to = models.CharField(max_length=255, blank=True, default='')
    vendor = models.ForeignKey(Vendor, on_delete=models.SET_NULL, null=True, blank=True)
    notes = models.TextField(blank=True, default='')
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['next_due']

    def __str__(self):
        return f'{self.title} @ {self.property_id}'


class Inspection(models.Model):
    TYPE_CHOICES = [
        ('move_in', 'Move-in'),
        ('move_out', 'Move-out'),
        ('routine', 'Routine'),
        ('drive_by', 'Drive-by'),
        ('other', 'Other'),
    ]
    STATUS_CHOICES = [
        ('scheduled', 'Scheduled'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]

    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='inspections')
    unit = models.ForeignKey(PropertyUnit, on_delete=models.SET_NULL, null=True, blank=True)
    tenant = models.ForeignKey(Tenant, on_delete=models.SET_NULL, null=True, blank=True)
    inspection_type = models.CharField(max_length=30, choices=TYPE_CHOICES, default='routine')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='scheduled')
    scheduled_for = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    inspector_name = models.CharField(max_length=255, blank=True, default='')
    findings = models.TextField(blank=True, default='')
    checklist = models.JSONField(default=dict, blank=True)
    photos = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-scheduled_for', '-id']

    def __str__(self):
        return f'{self.inspection_type} {self.property_id} ({self.status})'


class StaffTask(models.Model):
    STATUS_CHOICES = [
        ('open', 'Open'),
        ('in_progress', 'In progress'),
        ('done', 'Done'),
        ('cancelled', 'Cancelled'),
    ]
    PRIORITY_CHOICES = [
        ('low', 'Low'),
        ('normal', 'Normal'),
        ('high', 'High'),
        ('urgent', 'Urgent'),
    ]

    title = models.CharField(max_length=255)
    description = models.TextField(blank=True, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='open')
    priority = models.CharField(max_length=20, choices=PRIORITY_CHOICES, default='normal')
    due_date = models.DateField(null=True, blank=True)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='staff_tasks',
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name='created_staff_tasks',
    )
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, null=True, blank=True, related_name='staff_tasks')
    property = models.ForeignKey(Property, on_delete=models.CASCADE, null=True, blank=True, related_name='staff_tasks')
    maintenance_request = models.ForeignKey(
        MaintenanceRequest, on_delete=models.SET_NULL, null=True, blank=True, related_name='staff_tasks',
    )
    inquiry = models.ForeignKey(
        Inquiry, on_delete=models.SET_NULL, null=True, blank=True, related_name='staff_tasks',
    )
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['status', 'due_date', '-priority']

    def __str__(self):
        return self.title


class CalendarEvent(models.Model):
    """Manual calendar entries; auto events also assembled from other records in the calendar API."""

    TYPE_CHOICES = [
        ('showing', 'Showing'),
        ('inspection', 'Inspection'),
        ('maintenance', 'Maintenance'),
        ('move_in', 'Move-in'),
        ('move_out', 'Move-out'),
        ('lease', 'Lease'),
        ('task', 'Task'),
        ('other', 'Other'),
    ]

    title = models.CharField(max_length=255)
    event_type = models.CharField(max_length=30, choices=TYPE_CHOICES, default='other')
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField(null=True, blank=True)
    all_day = models.BooleanField(default=False)
    property = models.ForeignKey(Property, on_delete=models.CASCADE, null=True, blank=True, related_name='calendar_events')
    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, null=True, blank=True, related_name='calendar_events')
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='calendar_events',
    )
    notes = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['starts_at']

    def __str__(self):
        return f'{self.title} @ {self.starts_at}'


class EmailDeliveryLog(models.Model):
    """Staff-visible record of outbound portal emails (what we can verify)."""

    STATUS_PENDING = 'pending'
    STATUS_SENT = 'sent'
    STATUS_FAILED = 'failed'
    STATUS_CHOICES = [
        (STATUS_PENDING, 'Pending'),
        (STATUS_SENT, 'Accepted by mail server'),
        (STATUS_FAILED, 'Failed'),
    ]

    email_type = models.CharField(max_length=80)
    subject = models.CharField(max_length=255, blank=True, default='')
    recipient = models.EmailField()
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default=STATUS_PENDING)
    error_message = models.CharField(max_length=500, blank=True, default='')
    related_model = models.CharField(max_length=40, blank=True, default='')
    related_id = models.PositiveIntegerField(null=True, blank=True)
    tenant = models.ForeignKey(Tenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='email_logs')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.email_type} → {self.recipient} ({self.status})'


class AcquisitionDeal(models.Model):
    """Track property acquisitions inside admin/PM — not a separate portal."""

    STATUS_CHOICES = [
        ('pipeline', 'Pipeline'),
        ('under_contract', 'Under contract'),
        ('due_diligence', 'Due diligence'),
        ('closed', 'Closed'),
        ('passed', 'Passed'),
    ]

    title = models.CharField(max_length=255)
    address = models.CharField(max_length=500, blank=True, default='')
    city = models.CharField(max_length=100, blank=True, default='')
    state = models.CharField(max_length=2, blank=True, default='TX')
    asking_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    offer_price = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='pipeline')
    target_close_date = models.DateField(null=True, blank=True)
    property = models.ForeignKey(
        Property, on_delete=models.SET_NULL, null=True, blank=True, related_name='acquisition_deals',
    )
    notes = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']

    def __str__(self):
        return f'{self.title} ({self.status})'


class RehabProject(models.Model):
    """Track rehab / renovation projects inside admin/PM."""

    STATUS_CHOICES = [
        ('planned', 'Planned'),
        ('in_progress', 'In progress'),
        ('on_hold', 'On hold'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]

    title = models.CharField(max_length=255)
    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='rehab_projects')
    unit = models.ForeignKey(
        PropertyUnit, on_delete=models.SET_NULL, null=True, blank=True, related_name='rehab_projects',
    )
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='planned')
    budget = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    spent = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    start_date = models.DateField(null=True, blank=True)
    target_end_date = models.DateField(null=True, blank=True)
    completed_at = models.DateField(null=True, blank=True)
    scope = models.TextField(blank=True, default='')
    notes = models.TextField(blank=True, default='')
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']

    def __str__(self):
        return f'{self.title} — {self.property.name}'


class PortfolioFinanceSettings(models.Model):
    """Singleton (pk=1) rent collection rules for automated reminders and late fees."""

    due_day = models.PositiveSmallIntegerField(
        default=1,
        help_text='Day of month rent is due (1–28 recommended).',
    )
    grace_period_days = models.PositiveSmallIntegerField(
        default=3,
        help_text='Days after due date before late fees / overdue treatment.',
    )
    late_fee_initial = models.DecimalField(max_digits=10, decimal_places=2, default=50)
    late_fee_daily = models.DecimalField(max_digits=10, decimal_places=2, default=10)
    remind_days_before = models.PositiveSmallIntegerField(
        default=3,
        help_text='Send upcoming-rent reminder this many days before due.',
    )
    auto_rent_charges = models.BooleanField(
        default=True,
        help_text='Create monthly Pending rent invoices for Active tenants.',
    )
    auto_reminders = models.BooleanField(default=True)
    auto_late_fees = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='+',
    )

    class Meta:
        verbose_name = 'Portfolio finance settings'
        verbose_name_plural = 'Portfolio finance settings'

    def __str__(self):
        return 'Portfolio finance settings'

    @classmethod
    def get_solo(cls):
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def clean(self):
        from django.core.exceptions import ValidationError

        if not 1 <= int(self.due_day) <= 28:
            raise ValidationError({'due_day': 'Use a day between 1 and 28.'})
        if int(self.grace_period_days) < 0:
            raise ValidationError({'grace_period_days': 'Must be 0 or greater.'})


class ExternalCalendar(models.Model):
    """A booking calendar elsewhere (Airbnb, Vrbo) whose reserved dates block ours."""

    property = models.ForeignKey(Property, on_delete=models.CASCADE, related_name='external_calendars')
    name = models.CharField(max_length=60, default='Airbnb')
    # Works like a password for the listing's calendar: staff only, never in public replies.
    url = models.CharField(max_length=1000)
    last_synced_at = models.DateTimeField(null=True, blank=True)
    last_error = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['property_id', 'id']

    def __str__(self):
        return f'{self.name} calendar for {self.property_id}'


class TenantPaymentProfile(models.Model):
    """Link to the resident's saved card or bank account. Stripe holds the details, not us."""

    tenant = models.OneToOneField(Tenant, on_delete=models.CASCADE, related_name='payment_profile')
    stripe_customer_id = models.CharField(max_length=100, blank=True, default='')
    stripe_payment_method_id = models.CharField(max_length=100, blank=True, default='')
    method_label = models.CharField(max_length=80, blank=True, default='', help_text='e.g. Visa ending 4242')
    autopay_enabled = models.BooleanField(default=False)
    autopay_since = models.DateField(null=True, blank=True)
    autopay_error = models.CharField(max_length=255, blank=True, default='')
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f'Payment profile {self.tenant_id}'


class OnlinePayment(models.Model):
    """One attempt to pay one or more charges online."""

    STATUS_CHOICES = [
        ('started', 'Started'),
        ('processing', 'Processing'),
        ('paid', 'Paid'),
        ('failed', 'Failed'),
        ('expired', 'Expired'),
    ]
    KIND_CHOICES = [('checkout', 'Paid by resident'), ('autopay', 'Autopay')]

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='online_payments')
    charges = models.ManyToManyField(Payment, related_name='online_attempts')
    amount = models.DecimalField(max_digits=10, decimal_places=2)
    # Part of `amount` that covers move-in costs with no charge row of their own yet.
    move_in_amount = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    kind = models.CharField(max_length=20, choices=KIND_CHOICES, default='checkout')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='started', db_index=True)
    stripe_session_id = models.CharField(max_length=255, blank=True, default='', db_index=True)
    stripe_payment_intent_id = models.CharField(max_length=255, blank=True, default='', db_index=True)
    error = models.CharField(max_length=255, blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-id']

    def __str__(self):
        return f'Online payment {self.id} {self.status}'


class SmsLog(models.Model):
    """Every text we tried to send. The key stops the same reminder going out twice."""

    STATUS_CHOICES = [('sending', 'Sending'), ('sent', 'Sent'), ('failed', 'Failed')]

    dedupe_key = models.CharField(max_length=160, unique=True)
    kind = models.CharField(max_length=40)
    phone = models.CharField(max_length=30)
    body = models.CharField(max_length=500)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='sending')
    error = models.CharField(max_length=255, blank=True, default='')
    tenant = models.ForeignKey(Tenant, on_delete=models.SET_NULL, null=True, blank=True, related_name='sms_logs')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-id']

    def __str__(self):
        return f'{self.kind} {self.status}'


class ScreeningRequest(models.Model):
    """Credit and background check run by an outside screening company."""

    STATUS_CHOICES = [
        ('sent', 'Sent to applicant'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]
    RESULT_CHOICES = [('Clear', 'Clear'), ('Flagged', 'Flagged')]

    tenant = models.ForeignKey(Tenant, on_delete=models.CASCADE, related_name='screening_requests')
    provider = models.CharField(max_length=80)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='sent')
    email_sent = models.BooleanField(default=False)
    credit_score = models.PositiveSmallIntegerField(null=True, blank=True)
    background_result = models.CharField(max_length=20, choices=RESULT_CHOICES, blank=True, default='')
    notes = models.TextField(blank=True, default='')
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True, related_name='+',
    )
    created_at = models.DateTimeField(auto_now_add=True)
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-id']

    def __str__(self):
        return f'Screening {self.tenant_id} {self.status}'

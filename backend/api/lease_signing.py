"""
Lease signing helpers (tenant → optional adult occupant → landlord).

Flow:
  1. Admin sends lease → tenant token (role=tenant), status Sent
  2. Tenant signs → stamp tenant fields
       - If adult occupant has email: status AwaitingOccupant, occupant token + email
       - Else: status AwaitingLandlord, landlord token + email
  3. Occupant signs (when required) → stamp occupant fields, then landlord step
  4. Landlord signs → stamp landlord fields, status Signed, tenant Approved, both-parties emails
  5. Admin Finalize Move-In → tenant Active

Adult occupants without email get initials prefilled on generate (no e-sign step).
"""
from __future__ import annotations

import logging
import mimetypes
from datetime import timedelta

from django.conf import settings
from django.core.files.base import ContentFile
from django.utils import timezone

from .lease_service import stamp_signed_pdf
from .models import DocumentField, LeaseSigningToken

logger = logging.getLogger(__name__)

STATUS_SENT = 'Sent'
STATUS_AWAITING_OCCUPANT = 'AwaitingOccupant'
STATUS_AWAITING_LANDLORD = 'AwaitingLandlord'
STATUS_SIGNED = 'Signed'
STATUS_VOIDED = 'Voided'
VOIDED_LEASE_MESSAGE = (
    'This lease was replaced by an updated version. '
    'Please use the newest signing link we emailed you.'
)


def first_adult_occupant(tenant) -> dict | None:
    """First adult (18+) listed on the application, if any."""
    app = getattr(tenant, 'application_data', None) or {}
    if not isinstance(app, dict):
        return None
    for o in app.get('otherOccupantsList') or []:
        if not isinstance(o, dict):
            continue
        name = str(o.get('name') or '').strip()
        if not name:
            continue
        try:
            is_adult = int(str(o.get('age') or '').strip()) >= 18
        except ValueError:
            is_adult = True
        if is_adult:
            return {
                'name': name,
                'email': str(o.get('email') or '').strip(),
                'age': str(o.get('age') or '').strip(),
            }
    return None


def occupant_esign_email(tenant) -> str:
    """Email for adult-occupant e-sign, or '' when initials fallback applies."""
    info = first_adult_occupant(tenant)
    return (info or {}).get('email') or ''


def needs_occupant_esign(tenant) -> bool:
    return bool(occupant_esign_email(tenant))


def tenant_signing_fields():
    """
    Fields the tenant must complete (HTML signing UI).

    Coordinates mirror the branded Texas lease execution block (page 12).
    Actual PDF stamping resolves blanks by label search (see lease_stamp.py);
    agree_* checkboxes are UI-only and are not painted onto the PDF.
    """
    return [
        {
            "id": "agree_terms",
            "type": "checkbox",
            "label": "I agree to the terms",
            "page": 12,
            "x": 0.12,
            "y": 0.50,
            "width": 0.04,
            "height": 0.02,
            "required": True,
            "stamp": False,
        },
        {
            "id": "agree_rules",
            "type": "checkbox",
            "label": "I agree to community rules",
            "page": 12,
            "x": 0.12,
            "y": 0.53,
            "width": 0.04,
            "height": 0.02,
            "required": True,
            "stamp": False,
        },
        {
            "id": "tenant_initials",
            "type": "text",
            "label": "Initials",
            "page": 12,
            "x": 0.364,
            "y": 0.885,
            "width": 0.054,
            "height": 0.02,
            "required": True,
        },
        {
            "id": "tenant_signature",
            "type": "signature",
            "label": "Tenant Signature",
            "page": 12,
            "x": 0.266,
            "y": 0.566,
            "width": 0.268,
            "height": 0.045,
            "required": True,
        },
        {
            "id": "tenant_signature_date",
            "type": "text",
            "label": "Date",
            "page": 12,
            "x": 0.587,
            "y": 0.566,
            "width": 0.125,
            "height": 0.02,
            "required": True,
        },
    ]


def landlord_signing_fields():
    """Fields the landlord/admin must complete after the tenant has signed."""
    return [
        {
            "id": "landlord_signature",
            "type": "signature",
            "label": "Authorized Signature",
            "page": 12,
            "x": 0.279,
            "y": 0.509,
            "width": 0.268,
            "height": 0.045,
            "required": True,
        },
        {
            "id": "landlord_signature_date",
            "type": "text",
            "label": "Date",
            "page": 12,
            "x": 0.601,
            "y": 0.509,
            "width": 0.125,
            "height": 0.02,
            "required": True,
        },
    ]


def occupant_signing_fields():
    """Fields the adult occupant completes when they have an email on file."""
    return [
        {
            "id": "occupant_signature",
            "type": "signature",
            "label": "Occupant Signature",
            "page": 12,
            "x": 0.266,
            "y": 0.62,
            "width": 0.268,
            "height": 0.045,
            "required": True,
        },
        {
            "id": "occupant_signature_date",
            "type": "text",
            "label": "Date",
            "page": 12,
            "x": 0.587,
            "y": 0.62,
            "width": 0.125,
            "height": 0.02,
            "required": True,
        },
    ]


def fields_from_template_version(template_version, role: str | None = None) -> list[dict]:
    """Load DocumentField rows for a frozen template version, optionally filtered by role."""
    if not template_version:
        return []
    qs = template_version.fields.all()
    if role == LeaseSigningToken.ROLE_LANDLORD:
        qs = qs.filter(
            signer_role__in=(
                DocumentField.ROLE_LANDLORD,
                DocumentField.ROLE_EITHER,
            )
        )
    elif role == LeaseSigningToken.ROLE_OCCUPANT:
        qs = qs.filter(
            signer_role__in=(
                DocumentField.ROLE_OCCUPANT,
                DocumentField.ROLE_EITHER,
            )
        )
    elif role == LeaseSigningToken.ROLE_TENANT:
        qs = qs.filter(
            signer_role__in=(
                DocumentField.ROLE_TENANT,
                DocumentField.ROLE_EITHER,
            )
        )
    return [f.as_signing_field() for f in qs]


def fields_for_role(role: str, legal_doc=None):
    """
    Signing fields for a party. Prefer DocumentField on legal_doc.template_version;
    fall back to hardcoded Texas map for older documents.
    """
    if legal_doc is not None:
        from .nci_lease import is_nci_text, signing_fields

        # Every signature line on the NCI lease has a fixed place, so no field setup is needed.
        if is_nci_text(getattr(legal_doc, 'generated_content', '')):
            return signing_fields(role)
        version = getattr(legal_doc, 'template_version', None)
        if version is not None:
            db_fields = fields_from_template_version(version, role=role)
            if db_fields:
                return db_fields
    if role == LeaseSigningToken.ROLE_LANDLORD:
        return landlord_signing_fields()
    if role == LeaseSigningToken.ROLE_OCCUPANT:
        return occupant_signing_fields()
    return tenant_signing_fields()


def create_signing_token(legal_doc, role: str, *, days: int = 7) -> LeaseSigningToken:
    """Replace any existing unused/used token for this doc+role with a fresh one."""
    LeaseSigningToken.objects.filter(legal_document=legal_doc, role=role).delete()
    return LeaseSigningToken.objects.create(
        legal_document=legal_doc,
        role=role,
        expires_at=timezone.now() + timedelta(days=max(1, int(days))),
    )


def create_lease_download_token(legal_doc, *, days: int = 30) -> LeaseSigningToken:
    """Longer-lived token for email 'Download signed lease' links (PDF access only)."""
    return create_signing_token(legal_doc, LeaseSigningToken.ROLE_DOWNLOAD, days=days)


def _reconnect_db() -> None:
    """Hostinger drops the idle connection while the signed PDF uploads."""
    from django.db import close_old_connections, connection

    try:
        connection.close()
    except Exception:
        pass
    close_old_connections()


def _save_with_fresh_connection(save) -> None:
    last_error = None
    for _ in range(2):
        _reconnect_db()
        try:
            save()
            return
        except Exception as exc:
            last_error = exc
    if last_error:
        raise last_error


def save_stamped_pdf(legal_doc, signed_pdf_bytes: bytes, filename: str) -> None:
    """Persist stamped PDF to Cloudinary (preferred) or local storage, then save to DB."""
    from .pdf_storage import pdf_cache_invalidate_prefix, pdf_cache_set

    if not signed_pdf_bytes:
        raise ValueError('Refusing to save empty stamped PDF')

    old_name = (getattr(legal_doc.pdf_file, 'name', None) or '').lstrip('/')
    if old_name:
        pdf_cache_invalidate_prefix(old_name)

    saved = False
    if hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
        try:
            import cloudinary.uploader

            if not cloudinary.config().api_secret:
                cloudinary.config(
                    cloud_name=settings.CLOUDINARY_STORAGE['CLOUD_NAME'],
                    api_key=settings.CLOUDINARY_STORAGE['API_KEY'],
                    api_secret=settings.CLOUDINARY_STORAGE['API_SECRET'],
                )
            public_id_new = f"media/signed_leases/{filename}"
            if public_id_new.lower().endswith('.pdf'):
                public_id_new = public_id_new[:-4]
            upload_result = cloudinary.uploader.upload(
                signed_pdf_bytes,
                resource_type="raw",
                public_id=public_id_new,
                type="upload",
                format="pdf",
                overwrite=True,
                invalidate=True,
            )
            legal_doc.pdf_file.name = upload_result.get('public_id') or public_id_new
            legal_doc.signed_pdf_url = f"/api/legal-documents/{legal_doc.id}/pdf/"
            # Persist path immediately so later status updates cannot keep the draft PDF.
            _save_with_fresh_connection(
                lambda: legal_doc.save(update_fields=['pdf_file', 'signed_pdf_url'])
            )
            pdf_cache_set(legal_doc.pdf_file.name.lstrip('/'), signed_pdf_bytes)
            saved = True
        except Exception as e:
            logger.error(f"Cloudinary upload failed for signed PDF: {e}")

    if not saved:
        def _save_local():
            legal_doc.pdf_file.save(filename, ContentFile(signed_pdf_bytes), save=True)
            legal_doc.signed_pdf_url = f"/api/legal-documents/{legal_doc.id}/pdf/"
            legal_doc.save(update_fields=['signed_pdf_url'])

        _save_with_fresh_connection(_save_local)
        name = (legal_doc.pdf_file.name or '').lstrip('/')
        if name:
            pdf_cache_set(name, signed_pdf_bytes)


def _persist_signature_images(legal_doc, values: dict) -> dict:
    """
    Store signature/initials data-URLs as files (Cloudinary preferred) and
    keep stable URLs in signing_audit so stamps are not only in-memory scribbles.
    Returns values unchanged for stamping (still uses data URLs / bytes).
    """
    import base64
    import re
    from django.core.files.base import ContentFile

    stored = {}
    for key, raw in (values or {}).items():
        if not isinstance(raw, str) or not raw.startswith('data:image'):
            continue
        try:
            header, payload = raw.split(',', 1)
            ext = 'png'
            m = re.search(r'data:image/(\w+)', header)
            if m:
                ext = m.group(1).lower().replace('jpeg', 'jpg')
            image_bytes = base64.b64decode(payload)
        except Exception as e:
            logger.warning('Could not decode signature image %s: %s', key, e)
            continue
        if not image_bytes:
            continue

        public_name = f"sig_{legal_doc.id}_{key}.{ext}"
        url = None
        if hasattr(settings, 'CLOUDINARY_STORAGE') and settings.CLOUDINARY_STORAGE.get('CLOUD_NAME'):
            try:
                import cloudinary.uploader

                if not cloudinary.config().api_secret:
                    cloudinary.config(
                        cloud_name=settings.CLOUDINARY_STORAGE['CLOUD_NAME'],
                        api_key=settings.CLOUDINARY_STORAGE['API_KEY'],
                        api_secret=settings.CLOUDINARY_STORAGE['API_SECRET'],
                    )
                public_id = f"media/lease_signatures/{legal_doc.id}/{key}"
                result = cloudinary.uploader.upload(
                    image_bytes,
                    resource_type='image',
                    public_id=public_id,
                    overwrite=True,
                    format=ext if ext != 'jpg' else 'jpg',
                )
                url = result.get('secure_url') or result.get('url')
            except Exception as e:
                logger.warning('Cloudinary signature upload failed for %s: %s', key, e)

        if not url:
            # Local fallback under MEDIA
            try:
                from django.core.files.storage import default_storage

                path = default_storage.save(
                    f'lease_signatures/{legal_doc.id}/{public_name}',
                    ContentFile(image_bytes),
                )
                url = default_storage.url(path)
            except Exception as e:
                logger.warning('Local signature save failed for %s: %s', key, e)
                continue

        stored[key] = {'url': url, 'bytes': len(image_bytes), 'ext': ext}

    if stored:
        audit = dict(legal_doc.signing_audit or {})
        files = dict(audit.get('signature_files') or {})
        files.update({k: {'url': v['url'], 'ext': v['ext']} for k, v in stored.items()})
        audit['signature_files'] = files
        legal_doc.signing_audit = audit
        # Caller saves legal_doc after stamp
    return values


def get_saved_signature(role: str = 'landlord') -> str:
    """PNG data URL of the saved signature for a party, or '' if none is saved."""
    from .models import SavedSignature

    sig = SavedSignature.objects.filter(role=role).only('image_data').first()
    data = (sig.image_data or '') if sig else ''
    return data if data.startswith('data:image') else ''


def merge_stamp_fields(primary, secondary=None) -> list:
    """Combine server + client field defs without dropping either side's ids."""
    out: list = []
    seen: set = set()
    for source in (primary, secondary):
        if not isinstance(source, list):
            continue
        for f in source:
            if not isinstance(f, dict):
                continue
            fid = f.get('id')
            if not fid or fid in seen:
                continue
            out.append(f)
            seen.add(fid)
    return out


def limit_to_own_fields(role: str, legal_doc, fields, values) -> tuple[list, dict]:
    """
    Tenants and occupants may only fill their own fields.
    Drops anything they send for another party, and any field the server did not define
    (a made-up field could otherwise draw a signature on the landlord's line).
    """
    if role == LeaseSigningToken.ROLE_LANDLORD:
        return fields, values
    own_ids = {f.get('id') for f in fields_for_role(role, legal_doc=legal_doc)}
    other_ids = {
        f.get('id') for f in fields_from_template_version(getattr(legal_doc, 'template_version', None))
    } - own_ids
    other_prefixes = tuple(
        f'{r}_'
        for r in (
            LeaseSigningToken.ROLE_TENANT,
            LeaseSigningToken.ROLE_LANDLORD,
            LeaseSigningToken.ROLE_OCCUPANT,
        )
        if r != role
    )
    own_values = {
        k: v
        for k, v in (values or {}).items()
        if k in own_ids or (k not in other_ids and not str(k).startswith(other_prefixes))
    }
    own_fields = [f for f in (fields or []) if isinstance(f, dict) and f.get('id') in own_ids]
    return own_fields, own_values


def stamp_and_save(legal_doc, pdf_bytes: bytes, fields, values, filename: str) -> bytes:
    # Inject print names so label-based stamping can fill "Print Name:" lines
    merged = dict(values or {})
    if merged.get('landlord_signature') and not merged.get('landlord_signature_date'):
        merged['landlord_signature_date'] = timezone.localdate().isoformat()
    tenant = getattr(legal_doc, 'tenant', None)
    if tenant and not merged.get('tenant_print_name'):
        merged['tenant_print_name'] = getattr(tenant, 'name', '') or ''
    if tenant and not merged.get('occupant_print_name'):
        occ = first_adult_occupant(tenant)
        if occ:
            merged['occupant_print_name'] = occ.get('name') or ''
    if not merged.get('landlord_print_name'):
        merged['landlord_print_name'] = (
            getattr(settings, 'LANDLORD_NAME', None)
            or getattr(settings, 'PROPERTY_MANAGER_NAME', None)
            or 'NEELA CAPITAL INVESTMENTS'
        )
    # Landlord has no initials input; derive from the landlord name when they sign
    if merged.get('landlord_signature') and not merged.get('landlord_initials'):
        words = [w for w in str(merged.get('landlord_print_name') or '').split() if w[:1].isalpha()]
        merged['landlord_initials'] = ''.join(w[0].upper() for w in words[:3])
    _persist_signature_images(legal_doc, merged)

    # Guarantee label-backed fields are present even when Place-fields used custom ids.
    # Do NOT invent mid-page coordinates — label search is authoritative, and a fake
    # page-13 y=0.5 box painted "NC" over the landlord signature / Print Name band.
    stamp_fields = list(fields or [])
    known_ids = {f.get('id') for f in stamp_fields if isinstance(f, dict)}
    for fid, ftype in (
        ('tenant_signature', 'signature'),
        ('tenant_signature_date', 'text'),
        ('tenant_initials', 'text'),
        ('tenant_print_name', 'text'),
        ('landlord_signature', 'signature'),
        ('landlord_signature_date', 'text'),
        ('landlord_initials', 'text'),
        ('landlord_print_name', 'text'),
        ('occupant_signature', 'signature'),
        ('occupant_signature_date', 'text'),
        ('occupant_print_name', 'text'),
    ):
        if fid in known_ids:
            continue
        if merged.get(fid) in (None, ''):
            continue
        stamp_fields.append({'id': fid, 'type': ftype})

    party_sig = None
    for cand in ('landlord_signature', 'tenant_signature', 'occupant_signature'):
        if isinstance(merged.get(cand), str) and merged.get(cand).startswith('data:image'):
            party_sig = cand
            break
    if not party_sig:
        raise ValueError('A drawn signature image is required before the lease PDF can be updated.')

    signed_pdf_bytes = stamp_signed_pdf(pdf_bytes, stamp_fields, merged)
    save_stamped_pdf(legal_doc, signed_pdf_bytes, filename)
    return signed_pdf_bytes


def _start_landlord_countersign(legal_doc) -> LeaseSigningToken:
    landlord_token = create_signing_token(legal_doc, LeaseSigningToken.ROLE_LANDLORD)

    from .email_service import (
        _send_landlord_lease_ready_to_sign,
        run_async,
        send_landlord_lease_ready_to_sign,
    )

    try:
        run_async(send_landlord_lease_ready_to_sign, legal_doc.id, str(landlord_token.token))
    except Exception:
        try:
            _send_landlord_lease_ready_to_sign(legal_doc.id, token=str(landlord_token.token))
        except Exception as e:
            logger.error(f"Failed to send landlord signing email: {e}", exc_info=True)

    return landlord_token


def complete_tenant_signature(legal_doc, audit: dict) -> LeaseSigningToken:
    """
    After tenant signs: route to adult occupant e-sign when they have an email,
    otherwise go straight to landlord counter-sign. Does not approve/activate tenant.
    Returns the next party's signing token (occupant or landlord).
    """
    legal_doc.signing_audit = {
        **(legal_doc.signing_audit or {}),
        'tenant': audit,
    }

    tenant = legal_doc.tenant
    if needs_occupant_esign(tenant):
        legal_doc.status = STATUS_AWAITING_OCCUPANT
        legal_doc.save(update_fields=['status', 'signing_audit', 'pdf_file', 'signed_pdf_url'])
        tenant.lease_status = STATUS_AWAITING_OCCUPANT
        tenant.save(update_fields=['lease_status'])

        occupant_token = create_signing_token(legal_doc, LeaseSigningToken.ROLE_OCCUPANT)
        from .email_service import (
            _send_occupant_lease_ready_for_signing,
            run_async,
            send_occupant_lease_ready_for_signing,
        )
        try:
            run_async(send_occupant_lease_ready_for_signing, legal_doc.id, str(occupant_token.token))
        except Exception:
            try:
                _send_occupant_lease_ready_for_signing(legal_doc.id, token=str(occupant_token.token))
            except Exception as e:
                logger.error(f"Failed to send occupant signing email: {e}", exc_info=True)
        return occupant_token

    legal_doc.status = STATUS_AWAITING_LANDLORD
    legal_doc.save(update_fields=['status', 'signing_audit', 'pdf_file', 'signed_pdf_url'])
    tenant.lease_status = STATUS_AWAITING_LANDLORD
    tenant.save(update_fields=['lease_status'])
    return _start_landlord_countersign(legal_doc)


def complete_occupant_signature(legal_doc, audit: dict) -> LeaseSigningToken:
    """After adult occupant signs: notify landlord to counter-sign."""
    legal_doc.status = STATUS_AWAITING_LANDLORD
    legal_doc.signing_audit = {
        **(legal_doc.signing_audit or {}),
        'occupant': audit,
    }
    legal_doc.save(update_fields=['status', 'signing_audit', 'pdf_file', 'signed_pdf_url'])

    tenant = legal_doc.tenant
    tenant.lease_status = STATUS_AWAITING_LANDLORD
    tenant.save(update_fields=['lease_status'])
    return _start_landlord_countersign(legal_doc)


def _remind_staff_finalize_move_in(tenant, legal_doc) -> None:
    """Portal notifications + open StaffTask so admins finalize move-in after dual sign."""
    from django.contrib.auth import get_user_model

    from .activity import log_activity, notify_user
    from .models import StaffTask

    unit = (getattr(tenant, 'property_unit', None) or '').strip() or 'unit'
    title = f'Finalize Move-In: {tenant.name}'
    body = (
        f'Lease fully signed for {tenant.name} ({unit}). '
        f'Status is Approved — open Applications and use Finalize Move-In when ready.'
    )

    try:
        log_activity(
            action='lease_fully_signed',
            summary=f'Lease signed by all parties for {tenant.name} — finalize move-in',
            tenant=tenant,
            legal_document=legal_doc,
            metadata={'status': 'Approved', 'lease_status': STATUS_SIGNED},
        )
    except Exception as e:
        logger.warning('Could not log lease_fully_signed: %s', e)

    try:
        for staff in get_user_model().objects.filter(is_staff=True, is_active=True)[:25]:
            notify_user(
                staff,
                title=title,
                body=body,
                category='lease',
                link='/portal/#tenants',
                tenant=tenant,
            )
    except Exception as e:
        logger.warning('Could not notify staff to finalize move-in: %s', e)

    try:
        open_exists = StaffTask.objects.filter(
            tenant=tenant,
            status__in=('open', 'in_progress'),
            title__icontains='Finalize Move-In',
        ).exists()
        if not open_exists:
            StaffTask.objects.create(
                title=title,
                description=body,
                status='open',
                priority='high',
                tenant=tenant,
                property=getattr(tenant, 'property', None),
            )
    except Exception as e:
        logger.warning('Could not create Finalize Move-In staff task: %s', e)


def complete_landlord_signature(legal_doc, audit: dict) -> None:
    """
    After landlord signs: lease fully executed.
    - Original lease: tenant Approved (not Active), remind staff to Finalize Move-In.
    - Renewal: keep Active, apply new dates/rent from renewalOffer, mark offer signed.
    """
    from .models import LegalDocument

    legal_doc.status = STATUS_SIGNED
    legal_doc.signed_at = timezone.now()
    existing_audit = legal_doc.signing_audit if isinstance(legal_doc.signing_audit, dict) else {}
    legal_doc.signing_audit = {
        **existing_audit,
        'landlord': audit,
        'fully_signed_at': legal_doc.signed_at.isoformat(),
    }

    def _save_doc():
        legal_doc.save(update_fields=['status', 'signed_at', 'signing_audit', 'pdf_file', 'signed_pdf_url'])

    _save_with_fresh_connection(_save_doc)

    tenant = legal_doc.tenant
    _bill_by_signed_lease(tenant, legal_doc)
    is_renewal = getattr(legal_doc, 'kind', None) == LegalDocument.KIND_RENEWAL

    if is_renewal:
        _activate_signed_renewal(tenant, legal_doc)
    else:
        tenant.lease_status = STATUS_SIGNED
        update_fields = ['lease_status']
        # Dual signature = approved in backend (account setup email). Active only via Finalize Move-In.
        if tenant.status != 'Active':
            tenant.status = 'Approved'
            update_fields.append('status')

        def _save_tenant():
            tenant.save(update_fields=update_fields)

        _save_with_fresh_connection(_save_tenant)

        try:
            from .lease_service import ensure_tenant_lease_dates
            ensure_tenant_lease_dates(tenant, legal_doc)
        except Exception as e:
            logger.warning('Could not persist lease dates after signing: %s', e)

        try:
            _remind_staff_finalize_move_in(tenant, legal_doc)
        except Exception as e:
            logger.warning('Finalize Move-In reminder failed: %s', e)

    from .email_service import (
        run_async,
        send_lease_signed_confirmation,
    )

    try:
        run_async(send_lease_signed_confirmation, legal_doc.id)
    except Exception:
        try:
            send_lease_signed_confirmation(legal_doc.id)
        except Exception as e:
            logger.error(f"Failed to send fully-signed confirmation: {e}", exc_info=True)


def _bill_by_signed_lease(tenant, legal_doc) -> None:
    """Rent due day and late fee follow the lease that was signed (older leases keep their own)."""
    from .nci_lease import signed_rent_terms

    terms = signed_rent_terms(getattr(legal_doc, 'generated_content', ''))
    if not terms or tenant is None:
        return
    app = dict(tenant.application_data) if isinstance(tenant.application_data, dict) else {}
    app['leaseOptions'] = {**(app.get('leaseOptions') or {}), **terms}
    tenant.application_data = app
    _save_with_fresh_connection(lambda: tenant.save(update_fields=['application_data']))


def _activate_signed_renewal(tenant, legal_doc) -> None:
    """Apply offered renewal terms to the live tenant and keep them Active."""
    from datetime import datetime as dt
    from decimal import Decimal, InvalidOperation

    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    offer = dict(app.get('renewalOffer') or {})
    opts = dict(app.get('leaseOptions') or {})

    start_raw = offer.get('lease_start') or opts.get('leaseStart')
    end_raw = offer.get('lease_end') or opts.get('leaseEnd')
    rent_raw = offer.get('rent_amount') or opts.get('monthlyRent')

    update_fields = ['lease_status', 'application_data']
    tenant.lease_status = STATUS_SIGNED

    def _parse_d(raw):
        if not raw:
            return None
        try:
            return dt.strptime(str(raw)[:10], '%Y-%m-%d').date()
        except ValueError:
            return None

    new_start = _parse_d(start_raw)
    new_end = _parse_d(end_raw)
    if new_start:
        tenant.lease_start = new_start
        update_fields.append('lease_start')
    if new_end:
        tenant.lease_end = new_end
        update_fields.append('lease_end')
    if rent_raw not in (None, ''):
        try:
            tenant.rent_amount = Decimal(str(rent_raw).replace('$', '').replace(',', ''))
            update_fields.append('rent_amount')
        except (InvalidOperation, TypeError, ValueError):
            pass

    if tenant.status != 'Active':
        tenant.status = 'Active'
        update_fields.append('status')

    offer['status'] = 'signed'
    offer['signedAt'] = timezone.now().isoformat()
    offer['legal_document_id'] = legal_doc.id
    app['renewalOffer'] = offer
    app['renewalDecision'] = {
        **(app.get('renewalDecision') or {}),
        'decision': 'renew',
        'recordedAt': timezone.now().isoformat(),
        'recordedByRole': 'system',
    }
    tenant.application_data = app
    # de-dupe update_fields
    tenant.save(update_fields=list(dict.fromkeys(update_fields)))
    logger.info('Activated renewal for tenant %s from legal_doc %s', tenant.id, legal_doc.id)

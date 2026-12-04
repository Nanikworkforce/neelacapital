"""
One-shot data repair: point Edilberto lease #54 at the earliest tenant-signed
Cloudinary PDF so landlord counter-sign can load the document.
"""
from django.core.management.base import BaseCommand

from api.models import LegalDocument

# Prefer the full path once max_length=255 is migrated; keep truncated fallback
# that already has the PDF bytes uploaded in Cloudinary from the emergency restore.
TARGET_FULL = (
    'media/signed_leases/'
    'Tenant_Signed_Lease_Edilberto_Degollado_7304_Avenue_F_Street_Unit_4_2026-12-04.pdf'
)
TARGET_TRUNCATED = (
    'media/signed_leases/'
    'Tenant_Signed_Lease_Edilberto_Degollado_7304_Avenue_F_Street_Unit_4_2026-12-04.p'
)
DOC_ID = 54


class Command(BaseCommand):
    help = 'Repair legal document 54 PDF path to the earliest tenant-signed Cloudinary asset'

    def handle(self, *args, **options):
        try:
            doc = LegalDocument.objects.get(pk=DOC_ID)
        except LegalDocument.DoesNotExist:
            self.stdout.write(self.style.WARNING(f'LegalDocument {DOC_ID} not found — skip'))
            return

        before = (doc.pdf_file.name or '').lstrip('/')
        field = doc._meta.get_field('pdf_file')
        max_len = getattr(field, 'max_length', 100) or 100
        target = TARGET_FULL if len(TARGET_FULL) <= max_len else TARGET_TRUNCATED

        if before in (TARGET_FULL, TARGET_TRUNCATED) and (
            before == target or before == TARGET_TRUNCATED
        ):
            self.stdout.write(f'Doc {DOC_ID} PDF path OK ({before})')
            return

        doc.pdf_file.name = target
        doc.signed_pdf_url = f'/api/legal-documents/{DOC_ID}/pdf/'
        doc.save(update_fields=['pdf_file', 'signed_pdf_url'])
        self.stdout.write(
            self.style.SUCCESS(
                f'Repaired doc {DOC_ID}: {before!r} → {target!r} (status={doc.status})'
            )
        )

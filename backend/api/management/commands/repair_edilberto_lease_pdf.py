"""
One-shot data repair: point Edilberto lease #54 at the earliest tenant-signed
Cloudinary PDF so landlord counter-sign can load the document.
"""
from django.core.management.base import BaseCommand

from api.models import LegalDocument

TARGET = (
    'media/signed_leases/'
    'Tenant_Signed_Lease_Edilberto_Degollado_7304_Avenue_F_Street_Unit_4_2026-12-04.pdf'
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
        if before == TARGET:
            self.stdout.write(f'Doc {DOC_ID} already points at repaired PDF ({before})')
            return

        doc.pdf_file.name = TARGET
        doc.signed_pdf_url = f'/api/legal-documents/{DOC_ID}/pdf/'
        doc.save(update_fields=['pdf_file', 'signed_pdf_url'])
        self.stdout.write(
            self.style.SUCCESS(
                f'Repaired doc {DOC_ID}: {before!r} → {TARGET!r} (status={doc.status})'
            )
        )

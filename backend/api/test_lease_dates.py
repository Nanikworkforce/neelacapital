from datetime import date

from django.test import SimpleTestCase, TestCase

from api.lease_service import extract_lease_dates_from_document_text, ensure_tenant_lease_dates
from api.models import LegalDocument, Tenant


class ExtractLeaseDatesTests(SimpleTestCase):
    def test_begins_ends_phrase(self):
        text = (
            'LEASE TERM NOTE: The Landlord has approved a 12-month fixed-term lease. '
            'This tenancy begins on 12/15/2026 and ends on 12/15/2027, as set out in Section 6.'
        )
        start, end = extract_lease_dates_from_document_text(text)
        self.assertEqual(start, date(2026, 12, 15))
        self.assertEqual(end, date(2027, 12, 15))


class EnsureTenantLeaseDatesTests(TestCase):
    def test_fills_from_signed_document_text(self):
        tenant = Tenant.objects.create(
            name='Date Fill Test',
            email='datefill@example.com',
            phone='555-0100',
            status='Active',
            property_unit='Unit 1',
            rent_amount=1000,
            deposit=500,
        )
        LegalDocument.objects.create(
            tenant=tenant,
            type='Lease Agreement',
            status='Signed',
            generated_content=(
                'This tenancy begins on 01/05/2026 and ends on 01/05/2027, as set out in Section 6.'
            ),
            kind=LegalDocument.KIND_ORIGINAL,
        )
        self.assertTrue(ensure_tenant_lease_dates(tenant))
        tenant.refresh_from_db()
        self.assertEqual(tenant.lease_start, date(2026, 1, 5))
        self.assertEqual(tenant.lease_end, date(2027, 1, 5))
        self.assertFalse(ensure_tenant_lease_dates(tenant))

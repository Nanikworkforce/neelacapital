import fitz
from django.test import SimpleTestCase

from api.lease_suggest_fields import suggest_fields_from_labels, suggest_signing_fields


def _pdf_with_signature_line() -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text(
        fitz.Point(72, 400),
        "Tenant's Signature: ______________    Date: __________",
        fontsize=11,
    )
    page.insert_text(
        fitz.Point(72, 440),
        "Landlord's Signature: ______________    Date: __________",
        fontsize=11,
    )
    raw = doc.tobytes()
    doc.close()
    return raw


class SuggestSigningFieldsTests(SimpleTestCase):
    def test_label_search_finds_tenant_and_landlord(self):
        fields = suggest_fields_from_labels(_pdf_with_signature_line())
        keys = {f['field_key'] for f in fields}
        self.assertIn('tenant_signature', keys)
        self.assertIn('landlord_signature', keys)
        tenant = next(f for f in fields if f['field_key'] == 'tenant_signature')
        self.assertEqual(tenant['page_number'], 1)
        self.assertEqual(tenant['signer_role'], 'tenant')
        self.assertGreater(tenant['width'], 0.05)
        self.assertGreaterEqual(tenant['y'], 0)

    def test_signing_fields_payload_without_ai(self):
        result = suggest_signing_fields(_pdf_with_signature_line())
        self.assertEqual(result['source'], 'labels')
        self.assertGreaterEqual(result['count'], 2)
        self.assertFalse(result['warnings'])

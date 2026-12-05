"""Label-based lease PDF stamping."""
from pathlib import Path

from django.test import TestCase


class LeaseStampInkTests(TestCase):
    def _sig_data_url(self) -> str:
        import base64
        from io import BytesIO

        from PIL import Image, ImageDraw

        img = Image.new('RGBA', (240, 70), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        draw.line((8, 50, 220, 18), fill=(0, 0, 0, 255), width=4)
        buf = BytesIO()
        img.save(buf, format='PNG')
        return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()

    def test_stamp_places_ink_even_with_custom_place_field_ids(self):
        """Place-fields custom keys must not prevent canonical signature ink."""
        import fitz

        from api.lease_pdf_template import render_filled_template_pdf
        from api.lease_stamp import stamp_signed_pdf

        pdf = render_filled_template_pdf(
            {'tenant_name': 'Jane Doe', 'landlord_initials': 'NCI'}
        )
        sig = self._sig_data_url()
        fields = [
            {
                'id': 'custom_sig_box',
                'type': 'signature',
                'page': 1,
                'x': 0.1,
                'y': 0.1,
                'width': 0.2,
                'height': 0.05,
            }
        ]
        values = {
            'custom_sig_box': sig,
            'tenant_signature': sig,
            'tenant_signature_date': '2026-03-19',
            'landlord_signature': sig,
            'landlord_signature_date': '2026-03-20',
            'tenant_initials': 'JD',
        }
        out = stamp_signed_pdf(pdf, fields, values)
        doc = fitz.open(stream=out, filetype='pdf')
        try:
            page16 = doc[15]
            self.assertGreaterEqual(len(page16.get_images()), 2)
            text = page16.get_text()
            self.assertIn('03/20/2026', text)
            self.assertIn('03/19/2026', text)
            self.assertIn('JD', text.replace('\xa0', ' '))
            self.assertIn('Lessee received', text.replace('\xa0', ' '))
        finally:
            doc.close()
        self.assertGreater(len(out), 1000)

    def test_stamp_requires_real_signature_image(self):
        from api.lease_stamp import stamp_signed_pdf

        raw = Path('api/lease_assets/neela_texas_lease_template.pdf').read_bytes()
        with self.assertRaises(ValueError):
            stamp_signed_pdf(
                raw,
                [{'id': 'tenant_signature', 'type': 'signature'}],
                {'tenant_signature': 'data:image/png;base64,QQ=='},
            )

    def test_landlord_stamp_keeps_ink_and_clean_print_name(self):
        """Landlord ink/date/print name must not be wiped by initials fallback."""
        import fitz

        from api.lease_pdf_template import render_filled_template_pdf
        from api.lease_stamp import stamp_signed_pdf

        pdf = render_filled_template_pdf({'tenant_name': 'Jane Doe'})
        sig = self._sig_data_url()
        # Old stamp_and_save stubs used page 13 y=0.5 — must be ignored.
        fields = [
            {
                'id': 'landlord_signature',
                'type': 'signature',
                'page': 13,
                'x': 0.2,
                'y': 0.5,
                'width': 0.3,
                'height': 0.05,
            },
            {
                'id': 'landlord_signature_date',
                'type': 'text',
                'page': 13,
                'x': 0.2,
                'y': 0.5,
                'width': 0.3,
                'height': 0.05,
            },
            {
                'id': 'landlord_initials',
                'type': 'text',
                'page': 13,
                'x': 0.2,
                'y': 0.5,
                'width': 0.3,
                'height': 0.05,
            },
            {'id': 'landlord_print_name', 'type': 'text'},
            {'id': 'tenant_signature', 'type': 'signature'},
            {'id': 'tenant_signature_date', 'type': 'text'},
            {'id': 'tenant_print_name', 'type': 'text'},
        ]
        out = stamp_signed_pdf(
            pdf,
            fields,
            {
                'landlord_signature': sig,
                'landlord_signature_date': '2026-12-05',
                'landlord_initials': 'NC',
                'landlord_print_name': 'Neela Capital',
                'tenant_signature': sig,
                'tenant_signature_date': '2026-12-04',
                'tenant_print_name': 'Jane Doe',
            },
        )
        doc = fitz.open(stream=out, filetype='pdf')
        try:
            page = doc[12]
            self.assertGreaterEqual(len(page.get_images()), 2)
            text = page.get_text().replace('\xa0', ' ')
            self.assertIn('12/05/2026', text)
            self.assertIn('Neela Capital', text)
            date_band = page.get_textbox(fitz.Rect(40, 400, 560, 430)).replace('\xa0', ' ')
            self.assertIn('12/05/2026', date_band)
            self.assertNotIn('NC', date_band)
            print_band = page.get_textbox(fitz.Rect(40, 428, 560, 450)).replace('\xa0', ' ')
            self.assertIn('Print Name:', print_band)
            self.assertIn('Neela Capital', print_band)
            label_hits = page.search_for('Print Name:')
            name_hits = page.search_for('Neela Capital')
            self.assertTrue(label_hits and name_hits)
            self.assertGreaterEqual(name_hits[0].x0, label_hits[0].x1 - 1.0)
        finally:
            doc.close()

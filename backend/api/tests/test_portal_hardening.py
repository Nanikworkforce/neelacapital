"""
Unit + API (e2e-style) tests for recent portal hardening:
inquiries badge, payment confirm, branded lease preference, sign-lease lock/note, place-fields PDF fallback.
"""
from datetime import date, timedelta
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.base import ContentFile
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APIClient

from api.lease_service import wants_branded_lease_pdf
from api.models import (
    DocumentTemplateVersion,
    Inquiry,
    LeaseSigningToken,
    LeaseTemplate,
    LegalDocument,
    Payment,
    PortalNotification,
    StaffTask,
    Tenant,
)

User = get_user_model()


def _minimal_pdf_bytes() -> bytes:
    """Tiny valid PDF for signing / storage tests."""
    try:
        import fitz

        doc = fitz.open()
        doc.new_page(width=612, height=792)
        out = doc.tobytes()
        doc.close()
        return out
    except Exception:
        return b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'


class FlattenFormFieldsFastPathTests(TestCase):
    def test_no_widgets_returns_same_bytes(self):
        from api.lease_pdf_template import flatten_form_fields

        raw = _minimal_pdf_bytes()
        out = flatten_form_fields(raw)
        self.assertEqual(out, raw)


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
        from pathlib import Path

        import fitz

        from api.lease_pdf_template import render_filled_template_pdf
        from api.lease_stamp import stamp_signed_pdf

        pdf = render_filled_template_pdf(
            {'tenant_name': 'Jane Doe', 'landlord_initials': 'NCI'}
        )
        sig = self._sig_data_url()
        # Only placer-style field present — values still carry canonical ids
        fields = [{'id': 'custom_sig_box', 'type': 'signature', 'page': 1, 'x': 0.1, 'y': 0.1, 'width': 0.2, 'height': 0.05}]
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
            # Lead-disclosure acknowledgment blanks get tenant initials too
            self.assertIn('JD', text.replace('\xa0', ' '))
            self.assertIn('Lessee received', text.replace('\xa0', ' '))
        finally:
            doc.close()
        self.assertGreater(len(out), 1000)

    def test_stamp_requires_real_signature_image(self):
        from pathlib import Path

        from api.lease_stamp import stamp_signed_pdf

        raw = Path('api/lease_assets/neela_texas_lease_template.pdf').read_bytes()
        with self.assertRaises(ValueError):
            stamp_signed_pdf(
                raw,
                [{'id': 'tenant_signature', 'type': 'signature'}],
                {'tenant_signature': 'data:image/png;base64,QQ=='},
            )


class BrandedLeasePreferenceTests(TestCase):
    def test_neela_and_residential_want_branded(self):
        self.assertTrue(wants_branded_lease_pdf(None))
        self.assertTrue(wants_branded_lease_pdf(SimpleNamespace(name='Neela Texas Lease')))
        self.assertTrue(wants_branded_lease_pdf(SimpleNamespace(name='Texas Residential Lease')))
        self.assertTrue(wants_branded_lease_pdf(SimpleNamespace(name='Residential Lease Agreement')))

    def test_notices_and_apps_stay_text(self):
        for name in (
            'Notice of Late Rent',
            'Termination Notice',
            'Rental Application',
            'Authorization to Enter',
            'Pay or Quit',
        ):
            self.assertFalse(
                wants_branded_lease_pdf(SimpleNamespace(name=name)),
                msg=name,
            )


class TenantBalanceUnitTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(
            name='Balance Tester',
            email='balance@example.com',
            phone='555-0100',
            property_unit='1A',
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            status='Applicant',
        )

    def test_pending_with_proof_does_not_reduce_balance(self):
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1000.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Zelle',
            proof_of_payment_files=['proof.png'],
        )
        # Applicant: rent + unpaid deposit; pending+proof ignored
        self.assertEqual(self.tenant.calculate_balance(), Decimal('1500.00'))

    def test_paid_confirmed_amount_counts(self):
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1000.00'),
            date=date.today(),
            status='Paid',
            type='Rent',
            method='Zelle',
            confirmed_amount=Decimal('950.00'),
        )
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('500.00'),
            date=date.today(),
            status='Paid',
            type='Deposit',
            method='Zelle',
            confirmed_amount=Decimal('500.00'),
        )
        # rent 1000 + deposit 0 unpaid - 950 - 500 = -450? Wait: unpaid_deposit=0, total_paid=1450
        # return rent_due + unpaid_deposit - total_paid + pending = 1000 + 0 - 1450 + 0 = -450
        self.assertEqual(self.tenant.calculate_balance(), Decimal('-450.00'))

    def test_combined_move_in_rent_payment_clears_deposit(self):
        """One Paid payment covering rent+deposit (typed Rent) satisfies deposit_is_paid."""
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1500.00'),
            date=date.today(),
            status='Paid',
            type='Rent',
            method='Zelle',
            confirmed_amount=Decimal('1500.00'),
        )
        self.assertTrue(self.tenant.deposit_is_paid())
        # Signing total settled — do not show a phantom rent credit
        self.assertEqual(self.tenant.calculate_balance(), Decimal('0.00'))

    def test_pending_move_in_proof_marks_deposit_pending(self):
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1500.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Zelle',
            proof_of_payment_files=['proof.png'],
        )
        self.assertFalse(self.tenant.deposit_is_paid())
        self.assertTrue(self.tenant.deposit_payment_pending())

    def test_move_in_invoice_does_not_double_balance(self):
        """Create Invoice for rent+deposit must not stack on top of baseline obligation."""
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1500.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Invoice',
            reference='Manual Invoice',
        )
        # Baseline still 1500 (1000 rent + 500 deposit), invoice restates it
        self.assertEqual(self.tenant.calculate_balance(), Decimal('1500.00'))

    def test_confirm_clears_duplicate_open_invoice(self):
        from api.payment_reconcile import clear_charges_covered_by_payment

        invoice = Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1500.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Invoice',
        )
        paid = Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1500.00'),
            date=date.today(),
            status='Paid',
            type='Rent',
            method='Zelle',
            confirmed_amount=Decimal('1500.00'),
            proof_of_payment_files=[{'filename': 'p.png'}],
        )
        cleared = clear_charges_covered_by_payment(self.tenant, paid)
        self.assertGreaterEqual(cleared, 1)
        invoice.refresh_from_db()
        self.assertEqual(invoice.status, 'Failed')
        self.assertTrue((invoice.rejection_reason or '').startswith('Cleared'))

    def test_active_after_signing_payment_is_not_double_billed(self):
        """After Active + paid signing total, dashboard must not show ~2× rent+deposit."""
        self.tenant.status = 'Active'
        self.tenant.rent_amount = Decimal('2195.00')
        self.tenant.deposit = Decimal('2195.00')
        self.tenant.application_data = {
            'leaseOptions': {'amountsDue': {'firstMonth': '5.00'}},
        }
        self.tenant.save()
        # Signing due = 5 + 2195 = 2200
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('2200.00'),
            date=date.today(),
            status='Paid',
            type='Rent',
            method='Zelle',
            confirmed_amount=Decimal('2200.00'),
        )
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('2200.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Invoice',
        )
        self.assertEqual(self.tenant.signing_total_due(), Decimal('2200.00'))
        self.assertTrue(self.tenant.deposit_is_paid())
        self.assertEqual(self.tenant.calculate_balance(), Decimal('0.00'))


class LeaseExtractUnitTests(TestCase):
    def test_extract_filled_flattened_neela_lease(self):
        from api.lease_extract import extract_lease_fields_from_bytes
        from api.lease_pdf_template import flatten_form_fields, render_filled_template_pdf

        pdf = flatten_form_fields(
            render_filled_template_pdf(
                {
                    '{{tenant_name}}': 'Jane Doe',
                    '{{tenant_email}}': 'jane.doe@neelatest.com',
                    '{{tenant_phone}}': '713-456-7890',
                    '{{property_address}}': '6705 Sherman St Unit 1',
                    '{{rent_amount}}': '2195.00',
                    '{{deposit_amount}}': '2195.00',
                    '{{lease_start_date}}': '01/01/2026',
                    '{{lease_end_date}}': '12/31/2026',
                    '{{term_standard}}': True,
                }
            )
        )
        data = extract_lease_fields_from_bytes(pdf, 'lease.pdf')
        self.assertEqual(data['first_name'], 'Jane')
        self.assertEqual(data['last_name'], 'Doe')
        self.assertEqual(data['email'], 'jane.doe@neelatest.com')
        self.assertIn('713', data['phone'])
        self.assertIn('6705', data['property_address'])
        self.assertEqual(data['rent_amount'], '2195.00')
        self.assertEqual(data['deposit'], '2195.00')
        self.assertEqual(data['lease_start'], '2026-01-01')
        self.assertEqual(data['lease_end'], '2026-12-31')
        self.assertGreaterEqual(data['fields_found'], 7)

    def test_extract_generic_text_lease(self):
        from io import BytesIO

        import fitz

        from api.lease_extract import extract_lease_fields_from_bytes

        doc = fitz.open()
        page = doc.new_page()
        page.insert_text((72, 72), "Tenant's Name: John Smith")
        page.insert_text((72, 96), "Tenant's Email: john.smith@neelatest.com")
        page.insert_text((72, 120), "Tenant's Phone: 713-456-7890")
        page.insert_text((72, 144), 'Property Address: 100 Main St Houston TX')
        page.insert_text((72, 168), 'Monthly Rent: $1500.00')
        page.insert_text((72, 192), 'Security Deposit: $1500.00')
        page.insert_text((72, 216), 'Lease Start Date: 03/01/2026')
        page.insert_text((72, 240), 'Lease End Date: 02/28/2027')
        buf = BytesIO()
        doc.save(buf)
        doc.close()
        data = extract_lease_fields_from_bytes(buf.getvalue(), 'generic.pdf')
        self.assertEqual(data['first_name'], 'John')
        self.assertEqual(data['email'], 'john.smith@neelatest.com')
        self.assertEqual(data['rent_amount'], '1500.00')
        self.assertEqual(data['lease_end'], '2027-02-28')

    def test_extract_rejects_glossary_boilerplate_as_name(self):
        from io import BytesIO

        import fitz

        from api.lease_extract import extract_lease_fields_from_bytes

        doc = fitz.open()
        page = doc.new_page()
        page.insert_text(
            (72, 72),
            'This Residential Lease Agreement ("Agreement") below. is made on 22 March 2027 in Harris County.',
        )
        page.insert_text(
            (72, 100),
            '"Tenant" as identified in this Agreement means the person signing below.',
        )
        page.insert_text((72, 128), "Tenant's Email: samantha.whitaker@example.com")
        page.insert_text((72, 156), "Tenant's Phone: (281) 555-0171")
        page.insert_text((72, 184), 'Monthly Rent: $1800.00')
        buf = BytesIO()
        doc.save(buf)
        doc.close()
        data = extract_lease_fields_from_bytes(buf.getvalue(), 'boilerplate.pdf')
        self.assertEqual(data['first_name'], '')
        self.assertEqual(data['last_name'], '')
        self.assertEqual(data['email'], '')
        self.assertEqual(data['phone'], '')
        self.assertEqual(data['rent_amount'], '1800.00')

    def test_ai_field_sanitize_rejects_boilerplate(self):
        from api.lease_extract_ai import _coerce_ai_fields, _sanitize_ai_fields

        raw = _coerce_ai_fields(
            {
                'first_name': 'identified',
                'last_name': 'Agreement") below',
                'email': 'samantha.whitaker@example.com',
                'phone': '(281) 555-0171',
                'rent_amount': '$1,800',
                'lease_start': '03/22/2027',
            }
        )
        clean = _sanitize_ai_fields(raw)
        self.assertNotIn('first_name', clean)
        self.assertNotIn('email', clean)
        self.assertNotIn('phone', clean)
        self.assertEqual(clean.get('rent_amount'), '1800.00')
        self.assertEqual(clean.get('lease_start'), '2027-03-22')

    def test_ai_merge_fills_gaps_only(self):
        from api.lease_extract_ai import _merge_ai_into_result

        base = {
            'first_name': '',
            'last_name': '',
            'email': 'keep@neelatest.com',
            'phone': '',
            'property_address': '',
            'unit_label': '',
            'rent_amount': '1500.00',
            'deposit': '',
            'lease_start': '',
            'lease_end': '',
            'other_occupants': '',
            'source': 'text',
            'fields_found': 2,
            'warnings': [],
        }
        merged = _merge_ai_into_result(
            base,
            {
                'first_name': 'Alex',
                'last_name': 'Rivera',
                'email': 'overwrite@neelatest.com',
                'rent_amount': '999.00',
                'phone': '713-456-7890',
            },
            'ai-groq-llama',
            prefer_ai=False,
        )
        self.assertEqual(merged['first_name'], 'Alex')
        self.assertEqual(merged['email'], 'keep@neelatest.com')
        self.assertEqual(merged['rent_amount'], '1500.00')
        self.assertEqual(merged['phone'], '713-456-7890')
        self.assertIn('hybrid', merged['source'])

    def test_gemini_primary_overwrites_deterministic(self):
        from api.lease_extract_ai import _merge_ai_into_result

        base = {
            'first_name': 'identified',
            'last_name': 'Agreement',
            'email': '',
            'phone': '',
            'property_address': '',
            'unit_label': '',
            'rent_amount': '1500.00',
            'deposit': '',
            'lease_start': '',
            'lease_end': '',
            'other_occupants': '',
            'source': 'text',
            'fields_found': 2,
            'warnings': [],
        }
        merged = _merge_ai_into_result(
            base,
            {
                'first_name': 'Alex',
                'last_name': 'Rivera',
                'email': 'alex@neelatest.com',
                'rent_amount': '1850.00',
            },
            'ai-gemini',
            prefer_ai=True,
        )
        self.assertEqual(merged['first_name'], 'Alex')
        self.assertEqual(merged['last_name'], 'Rivera')
        self.assertEqual(merged['email'], 'alex@neelatest.com')
        self.assertEqual(merged['rent_amount'], '1850.00')
        self.assertTrue(str(merged['source']).startswith('ai-gemini'))


class AccountStatementApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.user = User.objects.create_user(
            email='resident@neela.test',
            password='pass12345',
            first_name='Res',
            last_name='Ident',
            role='tenant',
        )
        self.tenant = Tenant.objects.create(
            name='Res Ident',
            email='resident@neela.test',
            phone='555',
            status='Active',
            property_unit='Unit 1',
            lease_start=date.today(),
            lease_end=date.today(),
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            balance=Decimal('0.00'),
        )

    def test_my_account_statement_pdf(self):
        self.client.force_authenticate(self.user)
        resp = self.client.get('/api/tenants/my-account-statement/?export=pdf')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp['Content-Type'], 'application/pdf')
        self.assertGreater(len(resp.content), 100)

    def test_account_statement_wrong_pk_still_works_for_own_tenant_mismatch_denied(self):
        other = Tenant.objects.create(
            name='Other',
            email='other@neela.test',
            phone='555',
            status='Active',
            property_unit='Unit 2',
            lease_start=date.today(),
            lease_end=date.today(),
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            balance=Decimal('0.00'),
        )
        self.client.force_authenticate(self.user)
        resp = self.client.get(f'/api/tenants/{other.id}/account-statement/?export=pdf')
        self.assertEqual(resp.status_code, 403)

    def test_account_statement_own_pk(self):
        self.client.force_authenticate(self.user)
        resp = self.client.get(f'/api/tenants/{self.tenant.id}/account-statement/?export=pdf')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp['Content-Type'], 'application/pdf')


class InquiryApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.staff = User.objects.create_user(
            email='admin@neela.test',
            password='pass12345',
            first_name='Ada',
            last_name='Min',
            is_staff=True,
        )
        self.tenant_user = User.objects.create_user(
            email='tenant@neela.test',
            password='pass12345',
            first_name='Tee',
            last_name='Nant',
            role='tenant',
        )
        Inquiry.objects.create(
            first_name='A', last_name='One', email='a@x.com', message='hi', status='new'
        )
        Inquiry.objects.create(
            first_name='B', last_name='Two', email='b@x.com', message='yo', status='new'
        )
        Inquiry.objects.create(
            first_name='C', last_name='Three', email='c@x.com', message='ok', status='read'
        )

    def test_unread_count_staff_only(self):
        self.client.force_authenticate(self.tenant_user)
        denied = self.client.get('/api/inquiries/unread-count/')
        self.assertEqual(denied.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(self.staff)
        ok = self.client.get('/api/inquiries/unread-count/')
        self.assertEqual(ok.status_code, status.HTTP_200_OK)
        self.assertEqual(ok.data['count'], 2)
        self.assertEqual(ok.data['status'], 'new')

    def test_mark_all_read_clears_badge(self):
        self.client.force_authenticate(self.staff)
        resp = self.client.post('/api/inquiries/mark-all-read/')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['updated'], 2)
        self.assertEqual(resp.data['count'], 0)
        self.assertEqual(Inquiry.objects.filter(status='new').count(), 0)
        count = self.client.get('/api/inquiries/unread-count/')
        self.assertEqual(count.data['count'], 0)

    @patch('api.views.send_contact_message_to_manager')
    def test_public_create_inquiry(self, _mail):
        resp = self.client.post(
            '/api/inquiries/',
            {
                'first_name': 'Pat',
                'last_name': 'Lead',
                'email': 'pat@example.com',
                'message': 'Looking at 123 Main',
                'source': 'website',
            },
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        self.assertEqual(Inquiry.objects.filter(email='pat@example.com', status='new').count(), 1)

    @patch('api.email_service.send_tour_request_ack_to_visitor')
    @patch('api.email_service.send_tour_request_notify_staff')
    def test_public_create_tour_inquiry(self, _staff, _ack):
        resp = self.client.post(
            '/api/inquiries/',
            {
                'first_name': 'Sam',
                'last_name': 'Visitor',
                'email': 'sam@example.com',
                'phone': '555-0100',
                'message': 'Tour request for: 123 Main\nProperty ID: 9\n\nPreferred times:\n1. Sat 10am',
                'source': 'portal',
                'property_address': '123 Main St, Houston, TX',
                'lead_category': 'tour',
                'tour_type': 'in_person',
                'preferred_times': ['Sat Jun 15, 2030 at 10:00 AM'],
                'follow_up_at': '2030-06-15T15:00:00Z',
            },
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_201_CREATED)
        inquiry = Inquiry.objects.get(email='sam@example.com')
        self.assertEqual(inquiry.lead_category, 'tour')
        self.assertEqual(inquiry.source, 'portal')
        self.assertEqual(inquiry.property_address, '123 Main St, Houston, TX')
        self.assertEqual(inquiry.tour_type, 'in_person')
        self.assertEqual(inquiry.tour_status, 'new')
        self.assertEqual(inquiry.next_action, 'Confirm tour time')
        self.assertIsNotNone(inquiry.follow_up_at)
        self.assertEqual(len(inquiry.preferred_times), 1)


class IncomeGuidelineAndResubmitTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.staff = User.objects.create_user(
            email='incomeadmin@neela.test',
            password='pass12345',
            first_name='Inc',
            last_name='Admin',
            is_staff=True,
        )
        self.tenant = Tenant.objects.create(
            name='Low Income Applicant',
            email='lowincome@example.com',
            phone='555-0600',
            property_unit='Unit 6',
            rent_amount=Decimal('1500.00'),
            deposit=Decimal('1500.00'),
            status='Applicant',
            application_data={
                'monthlyIncome': 2000,
                'currentEmployer': 'Acme',
                'submissionDate': '2026-03-01T00:00:00',
            },
        )

    def test_soft_flag_helpers(self):
        from api.income_guideline import apply_income_guideline_flags, income_guideline_snapshot

        snap = income_guideline_snapshot(2000, 1500)
        self.assertTrue(snap['incomeBelow3xRent'])
        self.assertEqual(snap['incomeRequiredFor3x'], 4500.0)
        flagged = apply_income_guideline_flags({'monthlyIncome': 5000}, 1500)
        self.assertFalse(flagged['incomeBelow3xRent'])

    @patch('api.views.send_manager_message_to_tenant')
    def test_request_and_resubmit_flow(self, _mail):
        self.client.force_authenticate(self.staff)
        req = self.client.post(
            f'/api/tenants/{self.tenant.id}/request-resubmit/',
            {'message': 'Please add a co-applicant paycheck.'},
            format='json',
        )
        self.assertEqual(req.status_code, status.HTTP_200_OK, req.data)
        self.tenant.refresh_from_db()
        self.assertTrue(self.tenant.application_data.get('resubmitAllowed'))

        self.client.force_authenticate(user=None)
        status_resp = self.client.post(
            '/api/tenants/check_status/',
            {'email': 'lowincome@example.com', 'phone': '555-0600'},
            format='json',
        )
        self.assertEqual(status_resp.status_code, status.HTTP_200_OK)
        self.assertTrue(status_resp.data['tenant']['application_data']['resubmitAllowed'])

        resubmit = self.client.post(
            f'/api/tenants/{self.tenant.id}/resubmit/',
            {
                'email': 'lowincome@example.com',
                'phone': '555-0600',
                'monthlyIncome': '4800',
                'currentEmployer': 'Acme',
                'additionalIncomeNote': 'Added roommate income',
            },
            format='multipart',
        )
        self.assertEqual(resubmit.status_code, status.HTTP_200_OK, resubmit.data)
        self.tenant.refresh_from_db()
        self.assertFalse(self.tenant.application_data.get('resubmitAllowed'))
        self.assertEqual(self.tenant.application_data.get('monthlyIncome'), 4800.0)
        self.assertFalse(self.tenant.application_data.get('incomeBelow3xRent'))


class PaymentListProofVisibilityTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.staff = User.objects.create_user(
            email='prooflist@neela.test',
            password='pass12345',
            first_name='Proof',
            last_name='Admin',
            is_staff=True,
        )
        self.tenant = Tenant.objects.create(
            name='Proof Tenant',
            email='prooftenant@example.com',
            phone='555-0500',
            property_unit='5E',
            rent_amount=Decimal('1300.00'),
            deposit=Decimal('650.00'),
            status='Active',
        )
        Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1300.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Zelle',
            proof_of_payment_files=[{'filename': 'zelle.png', 'path': 'payments/t/zelle.png'}],
        )
        self.client.force_authenticate(self.staff)

    @patch('api.serializers.default_storage')
    def test_list_includes_proof_files_for_admin_queue(self, storage):
        storage.url.side_effect = lambda path: f'https://cdn.example.com/{path}'
        resp = self.client.get('/api/payments/')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        rows = resp.data if isinstance(resp.data, list) else resp.data.get('results', [])
        self.assertTrue(rows)
        row = next(r for r in rows if r.get('tenant') == self.tenant.id or r.get('tenant') == self.tenant.pk)
        self.assertTrue(row.get('has_proof'))
        self.assertEqual(row.get('review_label'), 'under_review')
        self.assertTrue(row.get('proof_of_payment_files'))
        proof = row['proof_of_payment_files'][0]
        self.assertTrue(str(proof.get('url', '')).startswith('https://cdn.example.com/'))


class PaymentConfirmApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.staff = User.objects.create_user(
            email='payadmin@neela.test',
            password='pass12345',
            first_name='Pay',
            last_name='Admin',
            is_staff=True,
        )
        self.tenant = Tenant.objects.create(
            name='Pay Tenant',
            email='paytenant@example.com',
            phone='555-0200',
            property_unit='2B',
            rent_amount=Decimal('1200.00'),
            deposit=Decimal('600.00'),
            status='Active',
        )
        self.payment = Payment.objects.create(
            tenant=self.tenant,
            amount=Decimal('1200.00'),
            date=date.today(),
            status='Pending',
            type='Rent',
            method='Zelle',
            proof_of_payment_files=['zelle.png'],
        )
        self.client.force_authenticate(self.staff)

    @patch('api.views.send_payment_receipt_to_tenant')
    @patch('api.views.run_async')
    def test_confirm_payment_idempotent(self, _async, _receipt):
        url = f'/api/payments/{self.payment.id}/confirm/'
        first = self.client.post(url, {}, format='json')
        self.assertEqual(first.status_code, status.HTTP_200_OK)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, 'Paid')
        self.assertEqual(self.payment.confirmed_amount, Decimal('1200.00'))
        self.assertEqual(self.payment.confirmed_by_id, self.staff.id)

        second = self.client.post(url, {}, format='json')
        self.assertEqual(second.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('already confirmed', second.data['error'].lower())

    def test_confirm_requires_variance_notes_when_amount_differs(self):
        url = f'/api/payments/{self.payment.id}/confirm/'
        resp = self.client.post(
            url,
            {'confirmed_amount': '1100.00'},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('variance_notes', resp.data['error'])


class SignLeaseApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant = Tenant.objects.create(
            name='Signer Tenant',
            email='signer@example.com',
            phone='555-0300',
            property_unit='3C',
            rent_amount=Decimal('1400.00'),
            deposit=Decimal('700.00'),
            status='Approved',
        )
        pdf = ContentFile(_minimal_pdf_bytes(), name='lease.pdf')
        self.doc = LegalDocument.objects.create(
            tenant=self.tenant,
            type='Lease Agreement',
            generated_content='LOCKED TERMS: rent $1400, no pets. Cosigner: Alice.',
            status='Sent',
            pdf_file=pdf,
        )
        self.token = LeaseSigningToken.objects.create(
            legal_document=self.doc,
            role=LeaseSigningToken.ROLE_TENANT,
            expires_at=timezone.now() + timedelta(days=3),
        )

    def test_get_sign_lease_returns_locked_content_and_fields(self):
        resp = self.client.get(f'/api/sign-lease/?token={self.token.token}')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['party'], 'tenant')
        self.assertIn('LOCKED TERMS', resp.data['generated_content'])
        self.assertIn('Cosigner: Alice', resp.data['generated_content'])
        self.assertIsInstance(resp.data['fields'], list)
        self.assertTrue(len(resp.data['fields']) >= 1)
        # Signing UI must get PDF URL (branded path), not HTML-only
        self.assertIn('/pdf/', resp.data['pdf_url'])

    def test_invalid_token_404(self):
        resp = self.client.get('/api/sign-lease/?token=00000000-0000-0000-0000-000000000000')
        self.assertEqual(resp.status_code, status.HTTP_404_NOT_FOUND)

    @patch('api.lease_signing.stamp_and_save')
    @patch('api.views.download_cloudinary_file', return_value=None)
    @patch('api.lease_signing.complete_tenant_signature')
    def test_post_accepts_signer_note_without_rewriting_body(
        self, complete_sig, _cloud, stamp
    ):
        stamp.side_effect = lambda *a, **k: None

        def _complete(doc, audit):
            doc.status = 'AwaitingLandlord'
            doc.signing_audit = audit
            doc.save(update_fields=['status', 'signing_audit'])

        complete_sig.side_effect = _complete
        self.doc.pdf_file.save('lease.pdf', ContentFile(_minimal_pdf_bytes()), save=True)

        resp = self.client.post(
            f'/api/sign-lease/?token={self.token.token}',
            {
                'values': {'tenant_signature': 'data:image/png;base64,aaa'},
                'fields': [{'name': 'tenant_signature', 'type': 'signature'}],
                'signer_note': 'Please fix the parking spot assignment.',
            },
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.doc.refresh_from_db()
        self.assertIn('Cosigner: Alice', self.doc.generated_content)
        self.assertIn('note', (self.doc.signing_audit or {}))
        self.assertIn('parking', self.doc.signing_audit['note'])


class PlaceFieldsPdfFallbackTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.staff = User.objects.create_user(
            email='tpl@neela.test',
            password='pass12345',
            first_name='Tpl',
            last_name='Admin',
            is_staff=True,
        )
        self.client.force_authenticate(self.staff)
        self.template = LeaseTemplate.objects.create(
            name='Neela Texas Residential Lease',
            content='{{tenant_name}}',
            is_active=True,
        )
        self.version = DocumentTemplateVersion.objects.create(
            lease_template=self.template,
            version_number=1,
            status=DocumentTemplateVersion.STATUS_PUBLISHED,
            page_count=18,
        )

    def test_version_pdf_falls_back_to_packaged_neela_asset(self):
        url = f'/api/lease-templates/{self.template.id}/versions/{self.version.id}/pdf/'
        resp = self.client.get(url)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp['Content-Type'], 'application/pdf')
        self.assertTrue(resp.content.startswith(b'%PDF'))
        self.assertGreater(len(resp.content), 1000)


class ApplicationDataNotWipedOnStatusPatchTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.staff = User.objects.create_user(
            email='patch-guard@neela.test',
            password='pass12345',
            first_name='Patch',
            last_name='Guard',
            is_staff=True,
        )
        self.client.force_authenticate(self.staff)
        self.tenant = Tenant.objects.create(
            name='Keep App Data',
            email='keepapp@example.com',
            phone='555',
            property_unit='Unit 8',
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            status='Applicant',
            application_data={
                'dateOfBirth': '1991-02-03',
                'currentEmployer': 'Kept Corp',
                'monthlyIncome': 4200,
                'currentAddress': '1 Main St, Houston, TX 77002',
                'emergencyContactName': 'Sam',
                'emergencyContactRelationship': 'Friend',
                'emergencyContactPhone': '5550001111',
            },
            photo_id_files=[{'filename': 'id.png', 'path': 'x/id.png'}],
        )

    def test_status_patch_with_null_application_data_preserves_existing(self):
        resp = self.client.patch(
            f'/api/tenants/{self.tenant.id}/',
            {'status': 'Approved', 'application_data': None},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.tenant.refresh_from_db()
        self.assertEqual(self.tenant.status, 'Approved')
        self.assertEqual(self.tenant.application_data.get('currentEmployer'), 'Kept Corp')
        self.assertEqual(self.tenant.application_data.get('dateOfBirth'), '1991-02-03')

    def test_status_only_patch_preserves_application_data(self):
        resp = self.client.patch(
            f'/api/tenants/{self.tenant.id}/',
            {'status': 'Active'},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.tenant.refresh_from_db()
        self.assertEqual(self.tenant.status, 'Active')
        self.assertEqual(self.tenant.application_data.get('monthlyIncome'), 4200)


class ZellePaymentDetailsTests(TestCase):
    def test_defaults_use_lease_zelle_as_primary(self):
        from api.email_service import payment_details_defaults
        from api.payment_info import DEFAULT_ZELLE_EMAIL, zelle_email

        self.assertEqual(zelle_email(), DEFAULT_ZELLE_EMAIL)
        tenant = Tenant.objects.create(
            name='Pay Tenant',
            email='pay@example.com',
            phone='555',
            property_unit='Unit 7',
            rent_amount=Decimal('1100.00'),
            deposit=Decimal('550.00'),
            status='Approved',
        )
        d = payment_details_defaults(tenant)
        self.assertEqual(d['pay_to'], DEFAULT_ZELLE_EMAIL)
        self.assertIn('PRIMARY — Zelle', d['methods'])
        self.assertIn(DEFAULT_ZELLE_EMAIL, d['methods'])

    def test_site_settings_exposes_zelle(self):
        from api.payment_info import DEFAULT_ZELLE_EMAIL

        client = APIClient()
        resp = client.get('/api/site-settings/')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['payment']['primary_method'], 'zelle')
        self.assertEqual(resp.data['payment']['zelle']['email'], DEFAULT_ZELLE_EMAIL)


class LeaseDatesFromApplicationTests(TestCase):
    def test_apply_copies_desired_move_in_without_inventing_today(self):
        from api.lease_service import apply_lease_dates_from_application

        tenant = Tenant.objects.create(
            name='Date Prefill',
            email='dates@example.com',
            phone='555',
            property_unit='Unit 1',
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            status='Applicant',
            application_data={
                'desiredMoveInDate': '2026-04-01',
                'desiredLeaseMonths': 12,
            },
        )
        apply_lease_dates_from_application(tenant, fallback_to_today=False)
        tenant.refresh_from_db()
        self.assertEqual(str(tenant.lease_start), '2026-04-01')
        self.assertEqual(str(tenant.lease_end), '2027-04-01')

    def test_apply_skips_when_no_desired_move_in_and_no_fallback(self):
        from api.lease_service import apply_lease_dates_from_application

        tenant = Tenant.objects.create(
            name='No Dates',
            email='nodates@example.com',
            phone='555',
            property_unit='Unit 2',
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            status='Applicant',
            application_data={'desiredLeaseMonths': 12},
        )
        apply_lease_dates_from_application(tenant, fallback_to_today=False)
        tenant.refresh_from_db()
        self.assertIsNone(tenant.lease_start)
        self.assertIsNone(tenant.lease_end)

    def test_apply_uses_approved_early_move_in_as_lease_start(self):
        from api.lease_service import apply_lease_dates_from_application

        tenant = Tenant.objects.create(
            name='Early Move',
            email='early@example.com',
            phone='555',
            property_unit='Unit 3',
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            status='Approved',
            application_data={
                'desiredMoveInDate': '2026-05-01',
                'desiredLeaseMonths': 12,
                'earlyMoveInRequested': True,
                'earlyMoveInDate': '2026-04-15',
                'leaseOptions': {
                    'earlyMoveInAllowed': True,
                    'earlyMoveInDate': '2026-04-15',
                },
            },
        )
        apply_lease_dates_from_application(tenant, fallback_to_today=False)
        tenant.refresh_from_db()
        self.assertEqual(str(tenant.lease_start), '2026-04-15')
        self.assertEqual(str(tenant.lease_end), '2027-04-15')


class TenantProfilePrefillTests(TestCase):
    def test_build_details_maps_application_aliases_and_files(self):
        from api.views import build_tenant_profile_details, _normalize_profile_dob

        self.assertEqual(_normalize_profile_dob('1990-05-04T12:00:00Z'), '1990-05-04')
        self.assertEqual(_normalize_profile_dob('05/04/1990'), '1990-05-04')

        tenant = Tenant.objects.create(
            name='Syca Jess',
            email='mansyca42@gmail.com',
            phone='555123854',
            property_unit='6707 Sherman St — Unit 5',
            rent_amount=Decimal('1200.00'),
            deposit=Decimal('600.00'),
            status='Approved',
            application_data={
                'dateOfBirth': '1990-05-04T00:00:00.000Z',
                'currentAddressStreet': '123 Main',
                'currentAddressCity': 'Houston',
                'currentAddressState': 'TX',
                'currentAddressZip': '77002',
                'currentEmployer': 'Acme Corp',
                'monthlyIncome': 4500,
                'emergencyContact': 'Pat Jess, Sister, 5559990000',
                'otherOccupantsList': [{'name': 'Kid One', 'age': '8'}],
                'hasPets': True,
                'petsWhich': '1 cat',
            },
            photo_id_files=[{'filename': 'license.pdf', 'path': 'tenants/1/license.pdf'}],
        )
        details = build_tenant_profile_details(tenant)
        self.assertEqual(details['dateOfBirth'], '1990-05-04')
        self.assertIn('123 Main', details['currentAddress'])
        self.assertEqual(details['currentEmployer'], 'Acme Corp')
        self.assertEqual(details['monthlyIncome'], 4500)
        self.assertEqual(details['emergencyContactName'], 'Pat Jess')
        self.assertEqual(details['emergencyContactRelationship'], 'Sister')
        self.assertEqual(details['emergencyContactPhone'], '5559990000')
        self.assertIn('Kid One', details['otherOccupants'])
        self.assertTrue(details['hasPets'])

    def test_profile_get_returns_prefilled_details_and_photo_ids(self):
        from django.core import signing

        tenant = Tenant.objects.create(
            name='Prefill Tenant',
            email='prefill@example.com',
            phone='5551112222',
            property_unit='Unit 9',
            rent_amount=Decimal('1000.00'),
            deposit=Decimal('500.00'),
            status='Approved',
            application_data={
                'dateOfBirth': '1988-01-15',
                'currentEmployer': 'Neela',
                'monthlyIncome': 5000,
                'emergencyContactName': 'Sam',
                'emergencyContactRelationship': 'Friend',
                'emergencyContactPhone': '5550001111',
            },
            photo_id_files=[{'filename': 'id.png', 'path': 'tenants/x/id.png'}],
        )
        token = signing.dumps({'t': tenant.id}, salt='tenant-profile')
        client = APIClient()
        resp = client.get(f'/api/tenant-profile/?token={token}')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['details']['currentEmployer'], 'Neela')
        self.assertEqual(resp.data['details']['dateOfBirth'], '1988-01-15')
        self.assertEqual(resp.data['details']['emergencyContactName'], 'Sam')
        self.assertTrue(len(resp.data['photo_id_files']) >= 1)
        self.assertEqual(resp.data['photo_id_files'][0]['filename'], 'id.png')


class DualSignApprovesAndRemindsFinalizeTests(TestCase):
    def setUp(self):
        self.staff = User.objects.create_user(
            email='finalize-admin@neela.test',
            password='pass12345',
            first_name='Fin',
            last_name='Admin',
            is_staff=True,
        )
        self.tenant = Tenant.objects.create(
            name='Move In Soon',
            email='movein@example.com',
            phone='555-0400',
            property_unit='4D',
            rent_amount=Decimal('1500.00'),
            deposit=Decimal('750.00'),
            status='Applicant',
            lease_status='AwaitingLandlord',
        )
        self.doc = LegalDocument.objects.create(
            tenant=self.tenant,
            type='Lease Agreement',
            generated_content='Lease body',
            status='AwaitingLandlord',
            pdf_file=ContentFile(_minimal_pdf_bytes(), name='lease.pdf'),
        )

    @patch('api.email_service.send_lease_signed_confirmation')
    @patch('api.email_service.run_async')
    def test_complete_landlord_sets_approved_and_staff_reminder(self, run_async, send_confirm):
        run_async.side_effect = Exception('force sync fallback')
        from api.lease_signing import complete_landlord_signature

        complete_landlord_signature(self.doc, {'signed_at': timezone.now().isoformat()})

        self.tenant.refresh_from_db()
        self.doc.refresh_from_db()
        self.assertEqual(self.doc.status, 'Signed')
        self.assertEqual(self.tenant.lease_status, 'Signed')
        self.assertEqual(self.tenant.status, 'Approved')

        self.assertTrue(
            StaffTask.objects.filter(
                tenant=self.tenant,
                status='open',
                title__icontains='Finalize Move-In',
            ).exists()
        )
        self.assertTrue(
            PortalNotification.objects.filter(
                user=self.staff,
                title__icontains='Finalize Move-In',
            ).exists()
        )
        send_confirm.assert_called_once_with(self.doc.id)


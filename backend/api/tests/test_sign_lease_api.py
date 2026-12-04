from datetime import timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from api.models import Inquiry, LeaseSigningToken, LegalDocument, Tenant


class SignLeaseSendNoteApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.tenant = Tenant.objects.create(
            name='Test Applicant',
            email='applicant@example.com',
            phone='8325550100',
            status='Approved',
            property_unit='6707 Sherman St Unit 1',
            rent_amount=Decimal('1500.00'),
            deposit=Decimal('1500.00'),
        )
        self.doc = LegalDocument.objects.create(
            tenant=self.tenant,
            type='Lease',
            generated_content='Texas Residential Lease Agreement',
            status='Sent',
        )
        self.token = LeaseSigningToken.objects.create(
            legal_document=self.doc,
            role=LeaseSigningToken.ROLE_TENANT,
            expires_at=timezone.now() + timedelta(days=7),
        )

    def test_missing_token_returns_400(self):
        response = self.client.get('/api/sign-lease/')
        self.assertEqual(response.status_code, 400)
        self.assertIn('token', response.data.get('error', '').lower())

    def test_invalid_token_returns_404(self):
        response = self.client.get('/api/sign-lease/', {'token': '00000000-0000-0000-0000-000000000099'})
        self.assertEqual(response.status_code, 404)

    def test_send_note_creates_lease_signing_inquiry_without_consuming_token(self):
        response = self.client.post(
            f'/api/sign-lease/?token={self.token.token}',
            {'action': 'send_note', 'signer_note': 'Question about move-in date'},
            format='json',
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data.get('status'), 'note_sent')
        self.assertTrue(response.data.get('inquiry_id'))

        inquiry = Inquiry.objects.get(id=response.data['inquiry_id'])
        self.assertEqual(inquiry.source, 'lease_signing')
        self.assertEqual(inquiry.lead_category, 'lease_question')
        self.assertIn('move-in date', inquiry.message)

        self.token.refresh_from_db()
        self.assertIsNone(self.token.used_at)
        self.assertTrue(self.token.is_valid)

    def test_send_note_requires_message(self):
        response = self.client.post(
            f'/api/sign-lease/?token={self.token.token}',
            {'action': 'send_note', 'signer_note': '   '},
            format='json',
        )
        self.assertEqual(response.status_code, 400)

    def test_landlord_cannot_use_send_note(self):
        landlord_token = LeaseSigningToken.objects.create(
            legal_document=self.doc,
            role=LeaseSigningToken.ROLE_LANDLORD,
            expires_at=timezone.now() + timedelta(days=7),
        )
        response = self.client.post(
            f'/api/sign-lease/?token={landlord_token.token}',
            {'action': 'send_note', 'signer_note': 'Should fail'},
            format='json',
        )
        self.assertEqual(response.status_code, 400)

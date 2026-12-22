"""Rules that keep outsiders and residents from doing what only staff may do."""
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from accounts import guess_limit
from accounts.models import FailedGuess
from api.models import LeaseSigningToken, LegalDocument, Property, ShortStayBlockedDate, ShortStayBooking, Tenant

SIG = 'data:image/png;base64,iVBORw0KGgo='


def make_user(email, **extra):
    return get_user_model().objects.create_user(
        email=email, password='Correct-Horse-9', first_name='A', last_name='B', is_verified=True, **extra
    )


def client_for(user=None):
    client = APIClient()
    if user:
        client.force_authenticate(user)
    return client


class LeaseSigningRulesTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(
            name='Resident', email='resident@example.com', phone='8325550100', status='Approved',
            property_unit='Unit 1', rent_amount=Decimal('1500'), deposit=Decimal('1500'),
        )
        self.doc = LegalDocument.objects.create(
            tenant=self.tenant, type='Lease Agreement', generated_content='x',
            status='AwaitingLandlord', pdf_file='leases/x.pdf',
        )
        self.resident = client_for(make_user('resident@example.com'))
        self.staff = client_for(make_user('boss@example.com', is_staff=True))
        self.url = f'/api/legal-documents/{self.doc.id}/'

    def submit(self, client, values, fields=(), url=None):
        with patch('api.views.read_legal_document_pdf_bytes', return_value=b'%PDF'), \
                patch('api.lease_signing.stamp_and_save') as stamp:
            res = client.post(
                url or f'{self.url}submit_signed/', {'values': values, 'fields': list(fields)}, format='json',
            )
        self.doc.refresh_from_db()
        return res, stamp

    def link(self, role):
        return LeaseSigningToken.objects.create(
            legal_document=self.doc, role=role, expires_at=timezone.now() + timedelta(days=1),
        ).token

    def test_resident_cannot_sign_as_landlord(self):
        res, stamp = self.submit(self.resident, {'landlord_signature': SIG})
        self.assertEqual(res.status_code, 400)
        stamp.assert_not_called()
        self.assertEqual(self.doc.status, 'AwaitingLandlord')

    def test_staff_can_sign_as_landlord(self):
        res, stamp = self.submit(self.staff, {'landlord_signature': SIG})
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(self.doc.status, 'Signed')
        self.assertEqual(stamp.call_args.args[3], {'landlord_signature': SIG})

    def test_landlord_link_still_signs(self):
        url = f'/api/sign-lease/?token={self.link("landlord")}'
        res, stamp = self.submit(client_for(), {'landlord_signature': SIG}, url=url)
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(self.doc.status, 'Signed')

    def test_download_link_cannot_sign(self):
        url = f'{self.url}submit_signed/?token={self.link("download")}'
        res, stamp = self.submit(client_for(), {'landlord_signature': SIG}, url=url)
        self.assertEqual(res.status_code, 403)
        self.assertEqual(self.doc.status, 'AwaitingLandlord')

    def test_tenant_signature_drops_landlord_and_made_up_fields(self):
        self.doc.status = 'Sent'
        self.doc.save()
        values = {'tenant_signature': SIG, 'agree_terms': True, 'landlord_signature': SIG, 'sneaky': SIG}
        fields = [{'id': 'sneaky', 'type': 'signature', 'page': 12, 'x': 0.2, 'y': 0.5}]
        for url in (f'{self.url}submit_signed/', f'/api/sign-lease/?token={self.link("tenant")}'):
            with self.subTest(url=url):
                self.doc.status = 'Sent'
                self.doc.save()
                res, stamp = self.submit(self.resident, values, fields, url=url)
                self.assertEqual(res.status_code, 200, res.data)
                sent_fields, sent_values = stamp.call_args.args[2:4]
                self.assertIn('tenant_signature', sent_values)
                self.assertNotIn('landlord_signature', sent_values)
                self.assertNotIn('sneaky', {f['id'] for f in sent_fields})
                self.assertNotIn('landlord_signature', {f['id'] for f in sent_fields})

    def test_resident_only_sees_tenant_fields(self):
        ids = {f['id'] for f in self.resident.get(f'{self.url}signing_metadata/').data['fields']}
        self.assertIn('tenant_signature', ids)
        self.assertNotIn('landlord_signature', ids)
        ids = {f['id'] for f in self.staff.get(f'{self.url}signing_metadata/').data['fields']}
        self.assertIn('landlord_signature', ids)

    def test_resident_cannot_edit_lease_record(self):
        self.assertEqual(self.resident.get(self.url).status_code, 200)
        self.assertEqual(self.resident.patch(self.url, {'status': 'Signed'}, format='json').status_code, 403)
        self.assertEqual(self.resident.delete(self.url).status_code, 403)
        new = {'tenant': self.tenant.id, 'type': 'Lease Agreement', 'generated_content': 'x', 'status': 'Signed'}
        self.assertEqual(self.resident.post('/api/legal-documents/', new, format='json').status_code, 403)
        self.assertEqual(self.staff.patch(self.url, {'tracking_number': '1'}, format='json').status_code, 200)


class PublicApplicationTests(TestCase):
    data = {
        'name': 'New', 'email': 'new@example.com', 'phone': '8325550111', 'property_unit': 'Unit 1',
        'rent_amount': '1500', 'deposit': '1500', 'status': 'Active', 'credit_score': 800,
        'application_data': {'firstName': 'New', 'addedByStaff': True},
    }

    def test_public_cannot_skip_documents(self):
        res = client_for().post('/api/tenants/', self.data, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertFalse(Tenant.objects.exists())

    def test_public_application_is_always_an_applicant(self):
        data = {k: v for k, v in self.data.items() if k != 'application_data'}
        data['application_data'] = '{"firstName": "New", "addedByStaff": true}'
        data['photo_id_files_upload'] = SimpleUploadedFile('id.png', b'x')
        data['income_verification_files_upload'] = SimpleUploadedFile('pay.pdf', b'x')
        with patch('api.serializers.default_storage.save', side_effect=lambda name, _: name):
            res = client_for().post('/api/tenants/', data, format='multipart')
        self.assertEqual(res.status_code, 201, res.data)
        tenant = Tenant.objects.get()
        self.assertEqual(tenant.status, 'Applicant')
        self.assertIsNone(tenant.credit_score)
        self.assertNotIn('addedByStaff', tenant.application_data)
        self.assertEqual(tenant.application_data['firstName'], 'New')

    def test_staff_can_add_active_resident(self):
        staff = client_for(make_user('boss@example.com', is_staff=True))
        res = staff.post('/api/tenants/', self.data, format='json')
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(Tenant.objects.get().status, 'Active')


class ShortStayPrivacyTests(TestCase):
    def setUp(self):
        self.today = timezone.localdate()
        self.prop = Property.objects.create(name='Stay', address='1 Main', city='Houston', state='TX')
        self.booking = ShortStayBooking.objects.create(
            property=self.prop, guest_name='Private Person', guest_email='guest@example.com', guest_phone='1',
            check_in=self.today, check_out=self.today + timedelta(days=3), nights=3, num_guests=1,
            nightly_rate=100, total_amount=300, status='confirmed', access_pin='1234', pin_active=True,
        )
        ShortStayBlockedDate.objects.create(
            property=self.prop, start_date=self.today + timedelta(days=5),
            end_date=self.today + timedelta(days=6), reason='Private reason',
        )
        self.query = {
            'property_id': self.prop.id, 'check_in': self.today.isoformat(),
            'check_out': (self.today + timedelta(days=2)).isoformat(),
        }

    def test_public_never_sees_guest_names(self):
        base = '/api/short-stay-bookings/'
        for path in ('check-availability/', 'quote/', 'booked-dates/'):
            res = client_for().get(base + path, self.query)
            self.assertEqual(res.status_code, 200)
            self.assertNotIn('Private', res.content.decode())
        res = client_for().post(base, {
            'property': self.prop.id, 'guest_name': 'B', 'guest_email': 'b@example.com', 'guest_phone': '2',
            'check_in': self.query['check_in'], 'check_out': self.query['check_out'], 'num_guests': 1,
        }, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('already booked', res.content.decode())
        self.assertNotIn('Private', res.content.decode())
        staff = client_for(make_user('boss@example.com', is_staff=True))
        self.assertIn('Private Person', staff.get(base + 'booked-dates/', self.query).content.decode())

    def test_guest_gets_real_phone_and_no_invented_wifi(self):
        from api.email_service import _send_short_stay_confirmation_to_guest, _send_short_stay_pin_update_to_guest
        from api.payment_info import office_phone

        res = client_for().get('/api/short-stay-bookings/validate-pin/', {'pin': '1234'})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['property']['contact_phone'], office_phone())
        self.assertEqual(res.data['property']['wifi_password'], '')
        _send_short_stay_confirmation_to_guest(self.booking.id)
        _send_short_stay_pin_update_to_guest(self.booking.id)
        self.assertEqual(len(mail.outbox), 2)
        for message in mail.outbox:
            text = message.body + message.alternatives[0][0]
            self.assertEqual(text.count(office_phone()), 2)
            self.assertNotIn('555-0', text)
            self.assertNotIn('Stay1234', text)

    def test_wrong_codes_are_limited_per_connection(self):
        url = '/api/short-stay-bookings/validate-pin/'
        session = '/api/short-stay-bookings/guest-session/'
        for _ in range(guess_limit.MAX_CODES_PER_CONNECTION):
            self.assertEqual(client_for().get(url, {'pin': '9999'}).status_code, 404)
        self.assertEqual(client_for().get(url, {'pin': '1234'}).status_code, 429)
        res = client_for().get(session, {'pin': '1234', 'reservation_id': f'ss-{self.booking.id}'})
        self.assertEqual(res.status_code, 429)
        other = client_for().get(url, {'pin': '1234'}, HTTP_CF_CONNECTING_IP='9.9.9.9')
        self.assertEqual(other.status_code, 200)


class LoginLimitTests(TestCase):
    def setUp(self):
        make_user('person@example.com')
        make_user('boss@example.com', is_staff=True, is_superuser=True)

    def login(self, email='person@example.com', password='wrong', ip='1.1.1.1'):
        return client_for().post(
            '/accounts/login/', {'email': email, 'password': password}, format='json', HTTP_CF_CONNECTING_IP=ip,
        ).status_code

    def test_account_locks_then_reopens(self):
        for i in range(guess_limit.MAX_PER_ACCOUNT):
            self.assertEqual(self.login(ip=f'1.1.1.{i}'), 401)
        self.assertEqual(self.login(password='Correct-Horse-9', ip='2.2.2.2'), 429)
        self.assertEqual(self.login('boss@example.com', 'Correct-Horse-9', ip='2.2.2.2'), 200)
        FailedGuess.objects.update(created_at=timezone.now() - timedelta(minutes=16))
        self.assertEqual(self.login(password='Correct-Horse-9'), 200)

    def test_success_clears_earlier_mistakes(self):
        for _ in range(guess_limit.MAX_PER_ACCOUNT - 1):
            self.login()
        self.assertEqual(self.login(password='Correct-Horse-9'), 200)
        self.assertEqual(self.login(), 401)

    def test_connection_locks_across_accounts(self):
        for i in range(guess_limit.MAX_PER_CONNECTION):
            self.assertEqual(self.login(f'nobody{i}@example.com'), 401)
        self.assertEqual(self.login(password='Correct-Horse-9'), 429)

    def test_django_admin_shares_the_limit(self):
        for _ in range(guess_limit.MAX_PER_ACCOUNT):
            self.client.post('/admin/login/', {'username': 'boss@example.com', 'password': 'wrong'})
        self.client.post('/admin/login/', {'username': 'boss@example.com', 'password': 'Correct-Horse-9'})
        self.assertNotIn('_auth_user_id', self.client.session)

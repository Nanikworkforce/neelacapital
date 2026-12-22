"""Texts, outside calendars, maintenance photos and tenant screening. Nothing leaves this computer."""
from datetime import timedelta
from decimal import Decimal
from unittest.mock import Mock, patch

import requests
from django.core import mail
from django.core.cache import cache
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from api import calendar_sync, rent_ops, sms
from api.models import (
    ExternalCalendar, Inquiry, MaintenanceRequest, Payment, PortalNotification, Property, ScreeningRequest,
    ShortStayBlockedDate, ShortStayBooking, SmsLog, Tenant,
)

from .test_access_rules import client_for, make_user

TEXTS_ON = override_settings(TWILIO_ACCOUNT_SID='AC1', TWILIO_AUTH_TOKEN='x', TWILIO_FROM='+18325550111')


def now_(fn, *args, **kwargs):
    """Stand-in for run_async: do it right away."""
    getattr(fn, 'run', fn)(*args, **kwargs)


def make_tenant(**extra):
    return Tenant.objects.create(**{
        'name': 'Resident', 'email': 'resident@example.com', 'phone': '(832) 555-0100', 'status': 'Active',
        'property_unit': 'Unit 1', 'rent_amount': Decimal('1500'), 'deposit': 0, **extra,
    })


class TwilioMixin:
    def setUp(self):
        self.reply = Mock(status_code=201, json=lambda: {})
        patcher = patch('api.sms.requests.post', side_effect=lambda *a, **k: self.reply)
        self.post = patcher.start()
        self.addCleanup(patcher.stop)

    def bodies(self):
        return [c.kwargs['data']['Body'] for c in self.post.call_args_list]


class PhoneTests(SimpleTestCase):
    def test_numbers(self):
        for good in ('8325550100', '(832) 555-0100', '+1 832-555-0100', '1.832.555.0100'):
            self.assertEqual(sms.normalize_phone(good), '+18325550100')
        for bad in ('', None, '555-0100', '0325550100', '+44 20 7946 0958', 'call me'):
            self.assertEqual(sms.normalize_phone(bad), '')


@TEXTS_ON
class TextTests(TwilioMixin, TestCase):
    def test_only_the_resident_can_agree(self):
        tenant = make_tenant()
        staff = client_for(make_user('boss@example.com', is_staff=True))
        self.assertEqual(staff.post('/api/text-reminders/', {'opted_in': True}, format='json').status_code, 403)
        staff.patch(f'/api/tenants/{tenant.id}/', {'sms_opt_in': True}, format='json')
        tenant.refresh_from_db()
        self.assertFalse(tenant.sms_opt_in)

        me = client_for(make_user('resident@example.com'))
        self.assertTrue(me.post('/api/text-reminders/', {'opted_in': True}, format='json').data['opted_in'])
        tenant.refresh_from_db()
        self.assertIsNotNone(tenant.sms_opt_in_at)
        self.assertFalse(me.post('/api/text-reminders/', {'opted_in': False}, format='json').data['opted_in'])

    def test_needs_a_usable_number(self):
        make_tenant(phone='n/a')
        me = client_for(make_user('resident@example.com'))
        self.assertEqual(me.post('/api/text-reminders/', {'opted_in': True}, format='json').status_code, 400)

    def test_rent_reminder_goes_once_and_only_with_consent(self):
        today = timezone.localdate()
        yes = make_tenant(sms_opt_in=True)
        no = make_tenant(email='no@example.com')
        for t in (yes, no):
            Payment.objects.create(tenant=t, type='Rent', amount=1500, status='Pending', date=today, method='Invoice')
        rent_ops.send_rent_reminders(today)
        rent_ops.send_rent_reminders(today)
        self.assertEqual(len(self.bodies()), 1)
        self.assertIn('$1500', self.bodies()[0].replace('.00', ''))
        self.assertIn('STOP', self.bodies()[0])

    def test_replying_stop_turns_texts_off(self):
        tenant = make_tenant(sms_opt_in=True)
        self.reply = Mock(status_code=400, json=lambda: {'code': 21610, 'message': 'unsubscribed'})
        self.assertFalse(sms.send(key='k', kind='rent', phone=tenant.phone, body='x', tenant=tenant))
        tenant.refresh_from_db()
        self.assertFalse(tenant.sms_opt_in)
        self.assertEqual(SmsLog.objects.get().status, 'failed')

    def test_twilio_down_does_not_break_the_daily_job(self):
        self.post.side_effect = requests.ConnectionError
        self.assertFalse(sms.send(key='k', kind='rent', phone='8325550100', body='x'))
        self.assertEqual(SmsLog.objects.get().status, 'failed')

    def test_tour_reminder_when_confirmed_for_tomorrow(self):
        res = client_for().post('/api/inquiries/', {
            'first_name': 'V', 'last_name': 'X', 'email': 'v@example.com', 'phone': '8325550123', 'message': 'hi',
            'lead_category': 'tour', 'preferred_times': ['Sat'], 'sms_opt_in': True, 'property_address': '1 Main St',
        }, format='json')
        self.assertEqual(res.status_code, 201, res.data)
        inquiry = Inquiry.objects.get()
        self.assertTrue(inquiry.sms_opt_in)
        staff = client_for(make_user('boss@example.com', is_staff=True))
        soon = timezone.now() + timedelta(hours=3)
        with patch('api.views.run_async', now_):
            res = staff.post(f'/api/inquiries/{inquiry.id}/confirm-tour/', {'starts_at': soon.isoformat()}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(len(self.bodies()), 1)
        self.assertIn('1 Main St', self.bodies()[0])
        sms.send_visit_reminders()
        self.assertEqual(len(self.bodies()), 1)
        # Moved to another time: a new text. Cancelled: none.
        Inquiry.objects.update(confirmed_starts_at=soon + timedelta(hours=1))
        sms.send_visit_reminders()
        self.assertEqual(len(self.bodies()), 2)
        Inquiry.objects.update(confirmed_starts_at=soon + timedelta(hours=2), tour_status='cancelled')
        sms.send_visit_reminders()
        self.assertEqual(len(self.bodies()), 2)

    def test_maintenance_visit(self):
        ticket = MaintenanceRequest.objects.create(tenant=make_tenant(sms_opt_in=True), category='HVAC', description='x')
        staff = client_for(make_user('boss@example.com', is_staff=True))
        far, soon = timezone.now() + timedelta(days=9), timezone.now() + timedelta(hours=2)
        with patch('api.views.run_async', now_):
            for when, texts in ((far, 0), (soon, 1), (soon, 1)):
                res = staff.patch(f'/api/maintenance/{ticket.id}/', {'scheduled_for': when.isoformat()}, format='json')
                self.assertEqual(res.status_code, 200, res.data)
                self.assertEqual(len(self.bodies()), texts)
        self.assertIn('Houston time', self.bodies()[0])

    @override_settings(TWILIO_AUTH_TOKEN='')
    def test_off_without_keys(self):
        tenant = make_tenant(sms_opt_in=True)
        self.assertFalse(sms.send(key='k', kind='rent', phone=tenant.phone, body='x', tenant=tenant))
        self.assertFalse(client_for().get('/api/site-settings/').data['texts_enabled'])
        self.post.assert_not_called()


def ics(*events):
    """events: (uid, start, end, summary)"""
    out = ['BEGIN:VCALENDAR', 'VERSION:2.0']
    for uid, start, end, summary in events:
        out += ['BEGIN:VEVENT', f'DTSTART;VALUE=DATE:{start:%Y%m%d}', f'DTEND;VALUE=DATE:{end:%Y%m%d}',
                f'UID:{uid}', f'SUMMARY:{summary}', 'END:VEVENT']
    return '\r\n'.join(out + ['END:VCALENDAR', ''])


class ParseTests(SimpleTestCase):
    def test_reads_the_formats_sites_use(self):
        events = calendar_sync.parse_events(
            'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:long-\r\n id\r\nDTSTART;VALUE=DATE:20270105\r\n'
            'DTEND;VALUE=DATE:20270108\r\nSUMMARY:Reserved\r\nEND:VEVENT\r\n'
            'BEGIN:VEVENT\r\nUID:b\r\nDTSTART:20270110T040000Z\r\nDTEND:20270112T160000Z\r\nEND:VEVENT\r\n'
            'BEGIN:VEVENT\r\nUID:c\r\nDTSTART;VALUE=DATE:20270201\r\nEND:VEVENT\r\n'
            'BEGIN:VEVENT\r\nUID:d\r\nSTATUS:CANCELLED\r\nDTSTART;VALUE=DATE:20270301\r\nEND:VEVENT\r\n'
            'BEGIN:VEVENT\r\nUID:e\r\nDTSTART:nonsense\r\nEND:VEVENT\r\nEND:VCALENDAR'
        )
        self.assertEqual(
            [(e['uid'], str(e['start']), str(e['end'])) for e in events],
            [('long-id', '2027-01-05', '2027-01-08'), ('b', '2027-01-09', '2027-01-12'), ('c', '2027-02-01', '2027-02-02')],
        )

    def test_a_web_page_or_cut_off_file_is_not_an_empty_calendar(self):
        for text in ('<html></html>', '', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT'):
            with self.assertRaises(calendar_sync.CalendarError):
                calendar_sync.parse_events(text)

    def test_addresses_inside_our_network_are_refused(self):
        def resolves_to(ip):
            return patch('api.calendar_sync.socket.getaddrinfo', return_value=[(2, 1, 6, '', (ip, 443))])

        for bad in ('http://airbnb.com/x', 'file:///etc/passwd', 'https://a:b@airbnb.com/', 'https://airbnb.com:8080/', ''):
            with self.assertRaises(calendar_sync.CalendarError):
                calendar_sync.check_address(bad)
        for ip in ('127.0.0.1', '10.0.0.4', '169.254.169.254', '192.168.1.1', '::1'):
            with resolves_to(ip), self.assertRaises(calendar_sync.CalendarError):
                calendar_sync.check_address('https://sneaky.example/')
        with resolves_to('8.8.8.8'):
            calendar_sync.check_address('https://www.airbnb.com/calendar/ical/1.ics?s=a')

    def test_redirects_are_checked_too(self):
        hop = Mock(is_redirect=True, headers={'Location': 'http://169.254.169.254/'})
        hop.__enter__ = lambda s: s
        hop.__exit__ = lambda *a: None
        with patch('api.calendar_sync.socket.getaddrinfo', return_value=[(2, 1, 6, '', ('8.8.8.8', 443))]), \
                patch('api.calendar_sync.requests.get', return_value=hop) as get:
            with self.assertRaises(calendar_sync.CalendarError):
                calendar_sync.download('https://ok.example/')
        self.assertEqual(get.call_count, 1)


class CalendarTests(TestCase):
    def setUp(self):
        cache.clear()
        self.prop = Property.objects.create(
            name='Loft', address='1 Main', city='Houston', state='TX', price=100, short_stay_enabled=True,
        )
        self.staff = client_for(make_user('boss@example.com', is_staff=True))
        self.url = f'/api/properties/{self.prop.id}/calendars/'
        self.day = timezone.localdate() + timedelta(days=30)
        self.feed = ics(('a', self.day, self.day + timedelta(days=3), 'Reserved'))
        patcher = patch('api.calendar_sync.download', side_effect=lambda *a, **k: self.feed)
        self.download = patcher.start()
        self.addCleanup(patcher.stop)

    def link(self):
        res = self.staff.post(self.url, {'name': 'Airbnb', 'url': 'https://www.airbnb.com/secret.ics'}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        return ExternalCalendar.objects.get()

    def booking(self, start, nights=3, status='confirmed'):
        return ShortStayBooking.objects.create(
            property=self.prop, guest_name='Pat Guest', guest_email='g@example.com', guest_phone='1', check_in=start,
            check_out=start + timedelta(days=nights), nights=nights, nightly_rate=100, total_amount=300, status=status,
        )

    def available(self, start, end):
        return client_for().get('/api/short-stay-bookings/check-availability/', {
            'property_id': self.prop.id, 'check_in': start.isoformat(), 'check_out': end.isoformat(),
        }).data['available']

    def test_a_booking_there_blocks_here_and_a_cancellation_frees_it(self):
        self.assertTrue(self.available(self.day, self.day + timedelta(days=1)))
        calendar = self.link()
        self.assertFalse(self.available(self.day + timedelta(days=2), self.day + timedelta(days=4)))
        self.assertTrue(self.available(self.day + timedelta(days=3), self.day + timedelta(days=4)))
        calendar_sync.sync(calendar)
        self.assertEqual(ShortStayBlockedDate.objects.count(), 1)
        self.feed = ics()
        calendar_sync.sync(calendar)
        self.assertTrue(self.available(self.day, self.day + timedelta(days=1)))

    def test_dates_stay_blocked_when_the_other_site_is_down(self):
        calendar = self.link()
        self.download.side_effect = calendar_sync.CalendarError('down')
        self.assertFalse(calendar_sync.sync(calendar))
        self.assertEqual(ShortStayBlockedDate.objects.count(), 1)
        self.assertEqual(self.staff.get(self.url).data['calendars'][0]['error'], 'down')

    def test_staff_blocks_are_untouched(self):
        mine = ShortStayBlockedDate.objects.create(property=self.prop, start_date=self.day, end_date=self.day + timedelta(days=9))
        calendar = self.link()
        self.feed = ics()
        calendar_sync.sync(calendar)
        self.assertEqual(list(ShortStayBlockedDate.objects.all()), [mine])

    def test_booking_checks_the_other_calendar_first(self):
        calendar = self.link()
        self.feed = ics(('new', self.day + timedelta(days=10), self.day + timedelta(days=12), 'Reserved'))
        ExternalCalendar.objects.update(last_synced_at=timezone.now() - timedelta(minutes=15))
        res = client_for().post('/api/short-stay-bookings/', {
            'property': self.prop.id, 'guest_name': 'G', 'guest_email': 'g@example.com', 'guest_phone': '8325550100',
            'check_in': (self.day + timedelta(days=10)).isoformat(), 'check_out': (self.day + timedelta(days=12)).isoformat(),
            'num_guests': 1, 'payment_method': 'Zelle',
        }, format='json')
        self.assertEqual(res.status_code, 400)
        self.assertIn('already booked', str(res.data))
        self.assertTrue(calendar.blocks.filter(external_uid='new').exists())

    def test_double_booking_warns_once_and_our_own_echo_does_not(self):
        self.booking(self.day)
        self.feed = ics(('echo', self.day, self.day + timedelta(days=3), 'Airbnb (Not available)'))
        calendar = self.link()
        self.assertEqual(ShortStayBlockedDate.objects.count(), 0)
        self.feed = ics(('real', self.day, self.day + timedelta(days=3), 'Reserved'))
        calendar_sync.sync(calendar)
        calendar_sync.sync(calendar)
        self.assertEqual(PortalNotification.objects.filter(title='Double booking').count(), 1)

    def test_our_feed_has_dates_but_no_names_or_copied_dates(self):
        self.booking(self.day + timedelta(days=20))
        self.booking(self.day + timedelta(days=40), status='cancelled')
        self.link()
        path = self.staff.get(self.url).data['export_url'].split('testserver')[1]
        res = client_for().get(path)
        text = res.content.decode()
        self.assertEqual((res.status_code, text.count('BEGIN:VEVENT')), (200, 1))
        self.assertIn(f'DTSTART;VALUE=DATE:{self.day + timedelta(days=20):%Y%m%d}', text)
        self.assertNotIn('Pat', text)
        self.assertEqual(len(calendar_sync.parse_events(text)), 1)
        self.assertEqual(client_for().get(path[:-8] + 'aaaa.ics').status_code, 404)

    def test_the_private_address_never_leaves(self):
        self.link()
        for client in (client_for(), self.staff):
            for path in ('/api/properties/', f'/api/properties/{self.prop.id}/', self.url, '/api/short-stay-blocks/',
                         f'/api/short-stay-bookings/booked-dates/?property_id={self.prop.id}'):
                self.assertNotIn('secret.ics', client.get(path).content.decode())
        self.assertEqual(client_for().get(self.url).status_code, 401)
        self.assertEqual(client_for(make_user('x@example.com')).get(self.url).status_code, 403)
        manager = client_for(make_user('m@example.com', role='property_manager'))
        self.assertIn(manager.get(self.url).status_code, (403, 404))

    def test_wrong_address_is_refused_and_copied_dates_cannot_be_deleted(self):
        self.feed = '<html>login</html>'
        self.assertEqual(self.staff.post(self.url, {'url': 'https://x.example/'}, format='json').status_code, 400)
        self.assertFalse(ExternalCalendar.objects.exists())
        self.feed = ics(('a', self.day, self.day + timedelta(days=3), 'Reserved'))
        calendar = self.link()
        block = ShortStayBlockedDate.objects.get()
        self.assertEqual(self.staff.delete(f'/api/short-stay-blocks/{block.id}/').status_code, 400)
        self.assertEqual(self.staff.delete(f'{self.url}{calendar.id}/').status_code, 200)
        self.assertFalse(ShortStayBlockedDate.objects.exists())

    def test_regular_visits_keep_it_fresh(self):
        self.link()
        ExternalCalendar.objects.update(last_synced_at=timezone.now() - timedelta(hours=1))
        self.download.reset_mock()
        with patch('api.email_service.run_async', now_):
            for _ in range(3):
                self.assertEqual(client_for().get('/api/health/').status_code, 200)
        self.assertEqual(self.download.call_count, 1)


class PhotoTests(TestCase):
    JPG = 'data:image/jpeg;base64,/9j/4AAQ'

    def setUp(self):
        self.tenant = make_tenant()
        self.me = client_for(make_user('resident@example.com'))
        self.staff = client_for(make_user('boss@example.com', is_staff=True))

    def send(self, images):
        with patch('api.views.run_async'):
            return self.me.post('/api/maintenance/', {
                'tenant': self.tenant.id, 'category': 'HVAC', 'description': 'x', 'images': images,
            }, format='json')

    def test_staff_see_them_and_lists_stay_small(self):
        ticket = self.send([self.JPG, self.JPG])
        self.assertEqual(ticket.status_code, 201, ticket.data)
        row = self.staff.get('/api/maintenance/').data[0]
        self.assertEqual((row['image_count'], 'images' in row), (2, False))
        self.assertEqual(self.staff.get(f'/api/maintenance/{row["id"]}/').data['images'], [self.JPG, self.JPG])

    def test_other_residents_cannot_see_them(self):
        ticket = self.send([self.JPG]).data['id']
        make_tenant(email='n@example.com', name='N')
        self.assertEqual(client_for(make_user('n@example.com')).get(f'/api/maintenance/{ticket}/').status_code, 404)

    def test_bad_photos_are_refused(self):
        for bad in ([self.JPG] * 7, ['data:image/svg+xml;base64,AAAA'], ['javascript:alert(1)'], 'x', [self.JPG + 'A' * 4_000_000]):
            self.assertEqual(self.send(bad).status_code, 400)

    def test_a_large_real_upload_goes_through(self):
        self.assertEqual(self.send([self.JPG + 'A' * 900_000] * 6).status_code, 201)


@override_settings(SCREENING_PROVIDER_NAME='ScreenCo', SCREENING_APPLY_URL='https://screen.example/apply')
class ScreeningTests(TestCase):
    def setUp(self):
        self.tenant = make_tenant(status='Applicant')
        self.staff = client_for(make_user('boss@example.com', is_staff=True))
        self.url = f'/api/tenants/{self.tenant.id}/screening/'

    def test_request_and_record(self):
        self.assertEqual(self.staff.post(self.url).status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        self.assertEqual(mail.outbox[0].to, ['resident@example.com'])
        self.assertIn('https://screen.example/apply', mail.outbox[0].body)
        self.assertEqual(self.staff.post(self.url).status_code, 409)
        row = ScreeningRequest.objects.get()
        result = f'/api/screening/{row.id}/'
        for bad in ({'credit_score': '999', 'background_result': 'Clear'}, {'credit_score': '700'}, {'credit_score': 'abc', 'background_result': 'Clear'}):
            self.assertEqual(self.staff.post(result, bad, format='json').status_code, 400)
        self.assertEqual(self.staff.post(result, {'credit_score': '710', 'background_result': 'Clear'}, format='json').status_code, 200)
        self.tenant.refresh_from_db()
        self.assertEqual((self.tenant.credit_score, self.tenant.background_check_status), (710, 'Clear'))
        self.assertEqual(self.staff.post(result, {'background_result': 'Flagged'}, format='json').status_code, 409)

    def test_residents_and_other_managers_cannot_see_it(self):
        self.staff.post(self.url)
        row = ScreeningRequest.objects.get()
        me = client_for(make_user('resident@example.com'))
        manager = client_for(make_user('m@example.com', role='property_manager'))
        for client in (me, manager):
            self.assertIn(client.get(self.url).status_code, (403, 404))
            self.assertIn(client.post(f'/api/screening/{row.id}/', {'background_result': 'Clear'}, format='json').status_code, (403, 404))

    def test_failed_email_leaves_nothing_behind(self):
        with patch('api.email_service.send_email_with_logging', return_value=0):
            self.assertEqual(self.staff.post(self.url).status_code, 502)
        self.assertFalse(ScreeningRequest.objects.exists())

    @override_settings(SCREENING_APPLY_URL='')
    def test_off_until_set_up(self):
        self.assertFalse(self.staff.get(self.url).data['enabled'])
        self.assertEqual(self.staff.post(self.url).status_code, 404)

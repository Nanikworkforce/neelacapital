"""Archiving tenants, forgotten passwords, backups and staying awake."""
import io
import re
from datetime import datetime
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from django.core import mail
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

import backup_database
from api.models import Payment, Tenant, TenantPaymentProfile
from neela_backend import keep_awake

from .test_access_rules import client_for, make_user


class ArchiveTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(
            name='Resident', email='resident@example.com', phone='8325550100', status='Active',
            property_unit='Unit 1', rent_amount=Decimal('1500'), deposit=0,
        )
        Payment.objects.create(tenant=self.tenant, type='Rent', amount=1500, status='Paid', date=timezone.localdate())
        TenantPaymentProfile.objects.create(tenant=self.tenant, autopay_enabled=True)
        self.staff = client_for(make_user('boss@example.com', is_staff=True))
        self.url = f'/api/tenants/{self.tenant.id}/'

    def names(self, **params):
        return [t['name'] for t in self.staff.get('/api/tenants/', params).data]

    def test_delete_archives_and_keeps_payments(self):
        self.assertIn(self.staff.delete(self.url).status_code, (200, 204))
        self.tenant.refresh_from_db()
        self.assertIsNotNone(self.tenant.archived_at)
        self.assertEqual(self.tenant.payments.count(), 1)
        self.assertFalse(self.tenant.payment_profile.autopay_enabled)
        self.assertEqual((self.names(), self.names(archived='1')), ([], ['Resident']))

    def test_restore(self):
        self.staff.delete(self.url)
        self.assertEqual(self.staff.post(f'{self.url}restore/').status_code, 200)
        self.assertEqual(self.names(), ['Resident'])

    def test_archived_resident_loses_portal_access_to_the_record(self):
        me = client_for(make_user('resident@example.com'))
        self.assertEqual(me.get('/api/tenants/me/').status_code, 200)
        self.staff.delete(self.url)
        self.assertEqual(me.get('/api/tenants/me/').status_code, 404)

    def test_residents_cannot_archive(self):
        me = client_for(make_user('resident@example.com'))
        self.assertIn(me.delete(self.url).status_code, (403, 404))
        self.tenant.refresh_from_db()
        self.assertIsNone(self.tenant.archived_at)


def right_away(fn, *args, **kwargs):
    getattr(fn, 'run', fn)(*args, **kwargs)


@patch('api.email_service.run_async', right_away)
class ForgotPasswordTests(TestCase):
    URL = '/accounts/request-password-reset/'

    def ask(self, email, ip='203.0.113.5'):
        return client_for().post(self.URL, {'email': email}, format='json', REMOTE_ADDR=ip)

    def test_full_reset(self):
        user = make_user('resident@example.com')
        self.assertEqual(self.ask('Resident@Example.com').status_code, 200)
        self.assertEqual(mail.outbox[0].to, ['resident@example.com'])
        text = mail.outbox[0].body
        uid, token = re.search(r'/reset-password/([^/]+)/([^/\s]+)', text).groups()
        reset = '/accounts/reset-password/'
        body = {'uidb64': uid, 'token': token, 'new_password': 'Purple-Lamp-77'}
        self.assertEqual(client_for().post(reset, {**body, 'new_password': '123'}, format='json').status_code, 400)
        self.assertEqual(client_for().post(reset, body, format='json').status_code, 200)
        user.refresh_from_db()
        self.assertTrue(user.check_password('Purple-Lamp-77'))
        self.assertEqual(client_for().post(reset, body, format='json').status_code, 400)

    def test_does_not_reveal_who_has_an_account(self):
        make_user('resident@example.com')
        make_user('gone@example.com', is_active=False)
        replies = [self.ask(e) for e in ('resident@example.com', 'nobody@example.com', 'gone@example.com')]
        self.assertEqual({(r.status_code, str(r.data)) for r in replies}, {(200, str(replies[0].data))})
        self.assertEqual(len(mail.outbox), 1)

    def test_limits(self):
        make_user('resident@example.com')
        for _ in range(5):
            self.assertEqual(self.ask('resident@example.com').status_code, 200)
        self.assertEqual(len(mail.outbox), 3)
        for i in range(5):
            self.ask(f'x{i}@example.com')
        self.assertEqual(self.ask('y@example.com').status_code, 429)
        self.assertEqual(self.ask('y@example.com', ip='203.0.113.9').status_code, 200)


class FakeCursor:
    TABLES = {'plain': (['id', 'name'], [(1, "O'Brien"), (2, None)]), 'we`ird': (['b'], [(b'\x00\xff',), (b'',)])}

    def __init__(self, log):
        self.log = log

    __enter__ = lambda self: self
    __exit__ = lambda self, *a: None

    def execute(self, sql):
        self.log.append(sql)
        self.rows, self.description = [], []
        if sql.startswith('SHOW FULL'):
            self.rows = [(t, 'BASE TABLE') for t in self.TABLES]
        elif sql.startswith('SHOW CREATE'):
            self.rows = [('t', 'CREATE TABLE x (id int)')]
        elif sql.startswith('SELECT'):
            cols, rows = self.TABLES[sql.split('`', 1)[1][:-1].replace('``', '`')]
            self.description, self.rows = [(c,) for c in cols], list(rows)

    def fetchall(self):
        return self.rows

    def fetchone(self):
        return self.rows[0]

    def fetchmany(self, n):
        taken, self.rows = self.rows[:n], self.rows[n:]
        return taken


class BackupTests(SimpleTestCase):
    def test_writes_every_row_and_only_reads(self):
        from pymysql.converters import escape_item

        log, out = [], io.StringIO()
        conn = SimpleNamespace(cursor=lambda *a: FakeCursor(log), escape=lambda v: escape_item(v, 'utf8mb4'))
        self.assertEqual(backup_database.write_backup(conn, out), {'plain': 2, 'we`ird': 2})
        text = out.getvalue()
        self.assertIn("(1, 'O\\'Brien'),\n(2, NULL);", text)
        self.assertIn("(0x00ff),\n('');", text)
        self.assertIn('INSERT INTO `we``ird`', text)
        self.assertIn('2 tables, 4 rows', text.splitlines()[-1])
        self.assertTrue(all(s.split()[0] in ('SET', 'START', 'SHOW', 'SELECT') for s in log), log)

    def test_settings(self):
        s = backup_database.connection_settings('mysql://u:p%21@h:3307/db')
        self.assertEqual((s['password'], s['port'], s['database']), ('p!', 3307, 'db'))
        with self.assertRaises(ValueError):
            backup_database.connection_settings('postgres://u:p@h/db')


class KeepAwakeTests(SimpleTestCase):
    def test_only_on_render_and_can_be_switched_off(self):
        with patch.dict('os.environ', {'RENDER_EXTERNAL_URL': '', 'KEEP_AWAKE': 'true'}):
            self.assertIsNone(keep_awake.start())
        with patch.dict('os.environ', {'RENDER_EXTERNAL_URL': 'https://x.onrender.com/', 'KEEP_AWAKE': 'true'}):
            self.assertEqual(keep_awake.ping_url(), 'https://x.onrender.com/api/health/')
        with patch.dict('os.environ', {'RENDER_EXTERNAL_URL': 'https://x.onrender.com', 'KEEP_AWAKE': 'false'}):
            self.assertIsNone(keep_awake.ping_url())


class HealthTests(TestCase):
    def test_public(self):
        self.assertEqual(client_for().get('/api/health/').status_code, 200)

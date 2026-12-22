"""Unpaid rent is always owed, and rent already received always counts. Online payments are off here."""
from datetime import date
from decimal import Decimal
from io import StringIO
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import TestCase

from api import rent_ops
from api.models import Payment, PortfolioFinanceSettings, Tenant
from api.payment_reconcile import attach_proof_to_existing_charge

from .test_access_rules import client_for, make_user

PROOF = [{'filename': 'zelle.png', 'path': 'x.png'}]


class RentLedgerTests(TestCase):
    def setUp(self):
        quiet = patch('api.email_service.run_async')
        quiet.start()
        self.addCleanup(quiet.stop)
        self.tenant = Tenant.objects.create(
            name='Resident', email='resident@example.com', phone='8325550100', status='Active',
            property_unit='Unit 1', rent_amount=Decimal('1500'), deposit=Decimal('1500'),
            lease_start=date(2026, 6, 1), lease_end=date(2027, 5, 31),
        )
        self.paid(date(2026, 6, 1))
        self.paid(date(2026, 6, 1), kind='Deposit')
        self.staff = client_for(make_user('boss@example.com', is_staff=True))

    def row(self, day, amount=1500, status='Pending', kind='Rent', **extra):
        extra.setdefault('method', 'Zelle')
        return Payment.objects.create(
            tenant=self.tenant, type=kind, amount=Decimal(amount), status=status, date=day, **extra)

    def paid(self, day, amount=1500, kind='Rent'):
        return self.row(day, amount, 'Paid', kind, confirmed_amount=Decimal(amount))

    def bill(self, month, status='Pending', year=2026, **extra):
        return self.row(date(year, month, 1), status=status, method='Invoice',
                        reference=rent_ops.rent_reference(self.tenant.id, year, month), **extra)

    def owed(self, expected):
        """Same answer before and after tidying up, however often it runs."""
        self.assertEqual(self.tenant.calculate_balance(), expected)
        for _ in range(2):
            self.tenant.update_balance()
            self.assertEqual(self.tenant.balance, expected)

    def test_equal_past_payment_does_not_hide_this_month(self):
        bill = self.bill(12)
        self.owed(1500)
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Pending')

    def test_late_months_add_up(self):
        self.bill(11, 'Overdue')
        self.bill(12)
        self.owed(3000)

    def test_late_month_already_paid_separately_is_not_owed(self):
        self.bill(11, 'Overdue')
        self.paid(date(2026, 11, 8))
        self.owed(0)

    def test_payment_after_old_rule_closed_the_bill_does_not_pay_next_month(self):
        self.bill(11, 'Failed', rejection_reason='Cleared — covered by confirmed payment #1')
        self.paid(date(2026, 11, 5))
        self.bill(12)
        self.owed(1500)

    def test_payments_that_do_not_match_a_bill(self):
        self.bill(11, 'Overdue')
        self.row(date(2026, 11, 7), 75, kind='Late Fee', method='Auto')
        self.owed(1575)
        half = self.paid(date(2026, 11, 8), 750)
        self.owed(825)
        half.delete()
        self.paid(date(2026, 11, 9), 1575)
        self.owed(0)

    def test_two_months_in_one_payment(self):
        self.bill(11, 'Overdue')
        self.bill(12)
        self.paid(date(2026, 12, 2), 3000)
        self.owed(0)

    def test_paying_ahead(self):
        self.bill(11, 'Paid', confirmed_amount=Decimal('1500'))
        self.paid(date(2026, 11, 28))
        self.owed(0)
        self.bill(12)
        self.owed(0)

    def test_months_before_automatic_bills_give_no_credit(self):
        self.tenant.rent_amount = Decimal('1400')
        self.tenant.save()
        for month in range(7, 12):
            self.paid(date(2026, month, 3))
        self.row(date(2026, 12, 1), 1400, method='Invoice',
                 reference=rent_ops.rent_reference(self.tenant.id, 2026, 12))
        self.owed(1400)

    def test_rent_invoice_made_by_staff_is_owed_once(self):
        self.row(date(2026, 12, 1), method='Invoice')
        self.owed(1500)
        self.paid(date(2026, 12, 4))
        self.owed(0)

    def test_first_month_is_not_billed_twice(self):
        self.bill(6)
        self.owed(0)

    def test_proof_goes_to_the_oldest_month_and_survives_tidying(self):
        nov, dec = self.bill(11, 'Overdue'), self.bill(12)
        got = attach_proof_to_existing_charge(self.tenant, 1500, [SimpleUploadedFile('p.png', b'x')], method='Zelle')
        self.assertEqual(got.id, nov.id)
        self.owed(1500)
        nov.refresh_from_db()
        self.assertTrue(nov.proof_of_payment_files)
        self.assertEqual(self.staff.post(f'/api/payments/{nov.id}/confirm/', {}, format='json').status_code, 200)
        dec.refresh_from_db()
        self.assertEqual(dec.status, 'Pending')
        self.owed(1500)

    def test_separate_proof_is_not_a_duplicate_of_last_month(self):
        self.paid(date(2026, 11, 3))
        proof = self.row(date(2026, 12, 3), proof_of_payment_files=PROOF)
        self.tenant.update_balance()
        proof.refresh_from_db()
        self.assertEqual(proof.status, 'Pending')

    def test_rejected_proof_leaves_the_month_owed(self):
        bill = self.bill(12, 'Overdue', proof_of_payment_files=PROOF)
        res = self.staff.post(f'/api/payments/{bill.id}/reject-proof/', {'reason': 'Blurry'}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        self.owed(1500)
        row = self.staff.get(f'/api/payments/{bill.id}/').data
        self.assertEqual((row['status'], row['review_label']), ('Overdue', 'rejected'))

    def test_recording_a_payment_pays_the_month(self):
        self.bill(12)
        res = self.staff.post('/api/payments/', {
            'tenant': self.tenant.id, 'amount': '1500', 'date': '2026-12-04', 'status': 'Paid',
            'type': 'Rent', 'method': 'Zelle'}, format='json')
        self.assertEqual(res.status_code, 201, res.data)
        self.owed(0)

    def test_daily_job_only_chases_people_who_owe(self):
        s = PortfolioFinanceSettings.get_solo()
        s.auto_late_fees = s.auto_rent_charges = True
        s.save()
        today = date(2026, 12, 20)
        fees = Payment.objects.filter(type='Late Fee')
        with patch('api.rent_ops._send_staged_reminder'):
            bill = self.bill(12, proof_of_payment_files=PROOF)
            rent_ops.run_daily_rent_ops(today)
            self.assertFalse(fees.exists())  # we have not reviewed their proof yet
            bill.proof_of_payment_files = []
            bill.save()
            money = self.paid(date(2026, 12, 4))
            rent_ops.run_daily_rent_ops(today)
            self.assertFalse(fees.exists())  # paid
            money.delete()
            bill.status = 'Pending'
            bill.save()
            rent_ops.run_daily_rent_ops(today)
            self.assertTrue(fees.exists())

    def test_preview_saves_nothing(self):
        self.bill(12)
        out = StringIO()
        call_command('recalculate_balances', preview=True, stdout=out)
        self.assertIn('-> 1500', out.getvalue())
        self.tenant.refresh_from_db()
        self.assertEqual(self.tenant.balance, 0)

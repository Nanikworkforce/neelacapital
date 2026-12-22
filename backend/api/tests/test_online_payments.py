"""Card and bank payments, using a stand-in for Stripe. No real charges are possible here."""
import hashlib
import hmac
import json
import time
from datetime import timedelta
from decimal import Decimal
from unittest.mock import patch

from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from api import online_payments, rent_ops
from api.models import OnlinePayment, Payment, PortalNotification, Tenant, TenantPaymentProfile

from .test_access_rules import client_for, make_user

ON = override_settings(STRIPE_SECRET_KEY='sk_test_x', STRIPE_WEBHOOK_SECRET='whsec_test')


class FakeStripe:
    """Remembers calls and answers the way Stripe would."""

    def __init__(self):
        self.calls = []
        self.intents = {}
        self.decline = None
        self.status = 'succeeded'
        self.error = None

    def __call__(self, method, path, data=None, *, idempotency_key=''):
        self.calls.append((method, path, data or {}, idempotency_key))
        if self.error:
            raise self.error
        if path == '/customers':
            return {'id': 'cus_1'}
        if path == '/checkout/sessions':
            return {'id': f'cs_{len(self.calls)}', 'url': 'https://checkout.stripe.com/pay'}
        if path.endswith('/expire') or path.endswith('/detach'):
            return {}
        if path == '/payment_intents' and method == 'GET':
            return {'data': list(self.intents.values())}
        if path == '/payment_intents':
            if self.decline:
                raise online_payments.StripeError(402, {'message': self.decline, 'payment_intent': {'id': 'pi_bad'}})
            intent = self.intent(data['amount'], data['metadata'], self.status)
            return intent
        if path.startswith('/payment_intents/'):
            return self.intents[path.split('/')[-1]]
        if path.startswith('/setup_intents/'):
            return {'payment_method': 'pm_card'}
        if path.startswith('/payment_methods/'):
            return {'type': 'card', 'card': {'brand': 'visa', 'last4': '4242'}}
        raise AssertionError(path)

    def intent(self, cents, metadata, status='succeeded', **extra):
        intent = {
            'id': f'pi_{len(self.intents) + 1}', 'status': status, 'currency': 'usd', 'metadata': metadata,
            'amount_received': cents if status == 'succeeded' else 0, 'payment_method': 'pm_card', **extra,
        }
        self.intents[intent['id']] = intent
        return intent

    def made(self, method, path):
        return [c for c in self.calls if c[0] == method and c[1] == path]


class Base:
    def setUp(self):
        self.stripe = FakeStripe()
        patcher = patch('api.online_payments.stripe_call', self.stripe)
        patcher.start()
        self.addCleanup(patcher.stop)
        quiet = patch('api.email_service.run_async')
        self.background = quiet.start()
        self.addCleanup(quiet.stop)
        self.today = timezone.localdate()
        self.tenant = Tenant.objects.create(
            name='Resident', email='resident@example.com', phone='8325550100', status='Active',
            property_unit='Unit 1', rent_amount=Decimal('1500'), deposit=Decimal('1500'),
            lease_start=self.today - timedelta(days=200), lease_end=self.today + timedelta(days=200),
        )
        # Move-in was paid long ago.
        for kind in ('Rent', 'Deposit'):
            self.pay(kind, 1500, 'Paid', self.today - timedelta(days=200))
        self.user = make_user('resident@example.com')
        self.client_ = client_for(self.user)
        self.admin = make_user('boss@example.com', is_staff=True)

    def pay(self, kind, amount, status, date, **extra):
        return Payment.objects.create(
            tenant=self.tenant, type=kind, amount=Decimal(amount), status=status, date=date, method='Invoice', **extra,
        )

    def rent_bill(self, date=None, status='Pending', amount=1500):
        date = date or self.today
        return self.pay('Rent', amount, status, date,
                        reference=rent_ops.rent_reference(self.tenant.id, date.year, date.month))

    def send(self, kind, obj, secret='whsec_test', at=None):
        body = json.dumps({'type': kind, 'data': {'object': obj}}).encode()
        at = int(at or time.time())
        sig = hmac.new(secret.encode(), f'{at}.'.encode() + body, hashlib.sha256).hexdigest()
        return client_for().post(
            '/api/stripe-webhook/', body, content_type='application/json', HTTP_STRIPE_SIGNATURE=f't={at},v1={sig}',
        )

    def checkout(self, charges, **extra):
        return self.client_.post(
            '/api/online-payments/checkout/', {'charge_ids': [c.id for c in charges], **extra}, format='json',
        )

    def finish(self, attempt, cents=None, status='succeeded', **extra):
        """The resident completes Stripe's page."""
        cents = int(attempt.amount * 100) if cents is None else cents
        intent = self.stripe.intent(cents, {'online_payment_id': attempt.id}, status, **extra)
        return intent, self.send('checkout.session.completed', {
            'mode': 'payment', 'metadata': {'online_payment_id': str(attempt.id)}, 'payment_intent': intent['id'],
        })


class SwitchedOffTests(Base, TestCase):
    def test_nothing_is_offered_without_keys(self):
        self.rent_bill()
        self.assertEqual(self.client_.get('/api/online-payments/').data, {'enabled': False})
        self.assertEqual(self.checkout([]).status_code, 404)
        self.assertEqual(self.send('payment_intent.succeeded', {}).status_code, 400)
        self.assertTrue(online_payments.run_autopay()['disabled'])
        self.assertEqual(self.stripe.calls, [])

    def test_this_month_is_owed_without_online_payments(self):
        self.rent_bill()
        self.assertEqual(self.tenant.calculate_balance(), 1500)


@ON
class CheckoutTests(Base, TestCase):
    def test_pays_one_month_from_our_own_amounts(self):
        bill = self.rent_bill()
        data = self.client_.get('/api/online-payments/').data
        self.assertEqual([c['id'] for c in data['charges']], [bill.id])
        self.assertEqual(self.tenant.calculate_balance(), 1500)

        res = self.checkout([bill], amount='1.00')
        self.assertEqual(res.status_code, 200, res.data)
        sent = self.stripe.made('POST', '/checkout/sessions')[0][2]
        self.assertEqual(sent['line_items'][0]['price_data']['unit_amount'], 150000)

        attempt = OnlinePayment.objects.get()
        _, reply = self.finish(attempt)
        self.assertEqual(reply.status_code, 200)
        bill.refresh_from_db()
        attempt.refresh_from_db()
        self.tenant.refresh_from_db()
        self.assertEqual((bill.status, bill.confirmed_amount, bill.method), ('Paid', Decimal('1500'), 'Card'))
        self.assertEqual(attempt.status, 'paid')
        self.assertEqual(self.tenant.balance, 0)

    def test_same_message_twice_counts_once(self):
        bill = self.rent_bill()
        self.checkout([bill])
        attempt = OnlinePayment.objects.get()
        intent, _ = self.finish(attempt)
        before = Payment.objects.count()
        self.assertEqual(self.send('payment_intent.succeeded', intent).status_code, 200)
        self.assertEqual(self.finish(attempt)[1].status_code, 200)
        self.assertEqual(Payment.objects.count(), before)
        self.assertEqual(Payment.objects.filter(status='Paid', type='Rent').count(), 2)

    def test_paying_one_month_leaves_the_other_owed(self):
        earlier = self.rent_bill(self.today - timedelta(days=35), 'Overdue')
        current = self.rent_bill()
        self.assertEqual(self.tenant.calculate_balance(), 3000)
        self.checkout([earlier])
        self.finish(OnlinePayment.objects.get())
        current.refresh_from_db()
        self.tenant.refresh_from_db()
        self.assertEqual(current.status, 'Pending')
        self.assertEqual(self.tenant.balance, 1500)

    def test_cannot_pay_someone_elses_or_settled_charges(self):
        other = Tenant.objects.create(name='O', email='o@example.com', phone='1', status='Active', rent_amount=1, deposit=0)
        theirs = Payment.objects.create(tenant=other, type='Rent', amount=900, status='Pending', date=self.today)
        settled = self.tenant.payments.filter(status='Paid').first()
        waiting = self.pay('Other Charge', 40, 'Pending', self.today, proof_of_payment_files=[{'url': 'x'}])
        for charge in (theirs, settled, waiting):
            self.assertEqual(self.checkout([charge]).status_code, 409)
        self.assertFalse(OnlinePayment.objects.exists())

    def test_staff_and_visitors_cannot_use_it(self):
        self.assertEqual(client_for(self.admin).get('/api/online-payments/').status_code, 403)
        self.assertEqual(client_for().get('/api/online-payments/').status_code, 401)

    def test_bank_payment_waits_then_clears(self):
        bill = self.rent_bill()
        self.checkout([bill])
        attempt = OnlinePayment.objects.get()
        intent, _ = self.finish(attempt, status='processing')
        attempt.refresh_from_db()
        bill.refresh_from_db()
        self.assertEqual((attempt.status, bill.status), ('processing', 'Pending'))
        data = self.client_.get('/api/online-payments/').data
        self.assertEqual((data['charges'], len(data['processing'])), ([], 1))
        self.assertEqual(self.checkout([bill]).status_code, 409)

        intent.update(status='succeeded', amount_received=150000)
        self.send('checkout.session.async_payment_succeeded', {
            'mode': 'payment', 'metadata': {'online_payment_id': str(attempt.id)}, 'payment_intent': intent['id'],
        })
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Paid')

    def test_bank_payment_that_bounces_reopens_the_bill(self):
        bill = self.rent_bill()
        self.checkout([bill])
        attempt = OnlinePayment.objects.get()
        self.finish(attempt, status='processing')
        self.send('checkout.session.async_payment_failed', {
            'mode': 'payment', 'metadata': {'online_payment_id': str(attempt.id)},
        })
        attempt.refresh_from_db()
        self.assertEqual(attempt.status, 'failed')
        self.assertEqual([c['id'] for c in self.client_.get('/api/online-payments/').data['charges']], [bill.id])
        self.assertTrue(PortalNotification.objects.filter(user=self.user, title='Payment did not go through').exists())
        self.assertTrue(PortalNotification.objects.filter(user=self.admin).exists())

    def test_wrong_amount_is_flagged_not_recorded(self):
        bill = self.rent_bill()
        self.checkout([bill])
        self.finish(OnlinePayment.objects.get(), cents=100)
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Pending')
        self.assertTrue(PortalNotification.objects.filter(title='Online payment needs checking').exists())

    def test_money_for_a_bill_staff_already_marked_paid_is_kept_visible(self):
        bill = self.rent_bill()
        self.checkout([bill])
        Payment.objects.filter(pk=bill.pk).update(status='Paid', confirmed_amount=1500)
        self.finish(OnlinePayment.objects.get())
        self.assertTrue(PortalNotification.objects.filter(title='Possible double payment').exists())
        self.assertTrue(Payment.objects.filter(variance_notes__contains='may need a refund').exists())

    def test_only_one_payment_page_open_at_a_time(self):
        bill = self.rent_bill()
        self.checkout([bill])
        first = OnlinePayment.objects.get()
        self.checkout([bill])
        first.refresh_from_db()
        self.assertEqual(first.status, 'expired')
        self.assertTrue(any(c[1].endswith('/expire') for c in self.stripe.calls))

    def test_new_resident_pays_the_move_in_total(self):
        self.tenant.payments.all().delete()
        data = self.client_.get('/api/online-payments/').data
        self.assertEqual(Decimal(data['move_in_amount']), 3000)
        self.assertEqual(self.checkout([], include_move_in=True).status_code, 200)
        self.finish(OnlinePayment.objects.get())
        self.tenant.refresh_from_db()
        self.assertEqual(self.tenant.balance, 0)
        self.assertTrue(self.tenant.deposit_is_paid())
        self.assertEqual(Decimal(self.client_.get('/api/online-payments/').data['move_in_amount']), 0)

    def test_stripe_being_down_charges_nothing_and_says_so(self):
        self.stripe.error = online_payments.StripeError(500, {})
        res = self.checkout([self.rent_bill()])
        self.assertEqual(res.status_code, 502)
        self.assertIn('Nothing was charged', res.data['error'])


@ON
class WebhookSafetyTests(Base, TestCase):
    def test_forged_old_or_unsigned_messages_are_refused(self):
        self.assertEqual(self.send('payment_intent.succeeded', {}, secret='wrong').status_code, 400)
        self.assertEqual(self.send('payment_intent.succeeded', {}, at=time.time() - 900).status_code, 400)
        self.assertEqual(client_for().post('/api/stripe-webhook/', {}, format='json').status_code, 400)

    def test_failure_asks_stripe_to_send_again(self):
        with patch('api.online_payments.handle_event', side_effect=RuntimeError), self.assertLogs('api', 'ERROR'):
            self.assertEqual(self.send('payment_intent.succeeded', {}).status_code, 500)

    def test_unknown_messages_are_ignored(self):
        self.assertEqual(self.send('something.new', {}).status_code, 200)
        self.assertEqual(self.send('payment_intent.succeeded', {'metadata': {}}).status_code, 200)

    def test_nested_form_fields(self):
        self.assertEqual(
            online_payments._flatten({'a': {'b': [{'c': 1}]}, 'd': True, 'e': None}),
            [('a[b][0][c]', '1'), ('d', 'true')],
        )


@ON
class AutopayTests(Base, TestCase):
    def enrol(self, **extra):
        return TenantPaymentProfile.objects.create(tenant=self.tenant, **{
            'stripe_customer_id': 'cus_1', 'stripe_payment_method_id': 'pm_card',
            'autopay_enabled': True, 'autopay_since': self.today, **extra,
        })

    def test_setup_turns_it_on(self):
        self.assertIn('stripe.com', self.client_.post('/api/online-payments/autopay/').data['url'])
        self.send('checkout.session.completed', {
            'mode': 'setup', 'setup_intent': 'seti_1', 'metadata': {'autopay_tenant_id': str(self.tenant.id)},
        })
        auto = self.client_.get('/api/online-payments/').data['autopay']
        self.assertEqual((auto['enabled'], auto['method']), (True, 'Visa ending 4242'))

    def test_charges_due_rent_once(self):
        self.enrol()
        bill = self.rent_bill()
        self.assertEqual(online_payments.run_autopay()['paid'], 1)
        self.assertEqual(online_payments.run_autopay()['paid'], 0)
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Paid')
        sent = self.stripe.made('POST', '/payment_intents')
        self.assertEqual((len(sent), sent[0][2]['amount'], sent[0][2]['off_session']), (1, 150000, True))
        self.assertTrue(sent[0][3])

    def test_leaves_old_future_and_other_charges_alone(self):
        self.enrol()
        self.rent_bill(self.today - timedelta(days=40), 'Overdue')
        self.rent_bill(self.today + timedelta(days=32))
        self.pay('Late Fee', 75, 'Pending', self.today)
        self.pay('Rent', 200, 'Pending', self.today)
        online_payments.run_autopay()
        self.assertEqual(self.stripe.made('POST', '/payment_intents'), [])

    def test_declined_card_tells_the_resident_and_is_not_retried(self):
        self.enrol()
        bill = self.rent_bill()
        self.stripe.decline = 'Your card was declined.'
        self.assertEqual(online_payments.run_autopay()['failed'], 1)
        online_payments.run_autopay()
        self.assertEqual(len(self.stripe.made('POST', '/payment_intents')), 1)
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Pending')
        self.assertIn('declined', self.client_.get('/api/online-payments/').data['autopay']['problem'])

    def test_lost_reply_is_looked_up_before_charging_again(self):
        self.enrol()
        bill = self.rent_bill()
        self.stripe.error = online_payments.StripeError(500, {})
        with self.assertLogs('api.online_payments', 'ERROR'):
            online_payments.run_autopay()
        attempt = OnlinePayment.objects.get()
        self.stripe.error = None
        self.stripe.intent(150000, {'online_payment_id': str(attempt.id)})
        OnlinePayment.objects.update(created_at=timezone.now() - timedelta(days=1))
        online_payments.run_autopay()
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Paid')
        self.assertEqual(len(self.stripe.made('POST', '/payment_intents')), 1)

    def test_off_means_off_even_if_stripe_is_down(self):
        self.enrol()
        self.stripe.error = online_payments.StripeError(500, {})
        self.assertEqual(self.client_.delete('/api/online-payments/autopay/').status_code, 200)
        self.stripe.error = None
        self.rent_bill()
        online_payments.run_autopay()
        self.assertEqual(self.stripe.made('POST', '/payment_intents'), [])

    def test_archived_or_past_residents_are_never_charged(self):
        self.enrol()
        self.rent_bill()
        for change in ({'archived_at': timezone.now()}, {'archived_at': None, 'status': 'Past'}):
            Tenant.objects.filter(pk=self.tenant.pk).update(**change)
            online_payments.run_autopay()
        self.assertEqual(self.stripe.made('POST', '/payment_intents'), [])

    def test_bank_payment_on_its_way_gets_no_reminder_or_late_fee(self):
        self.enrol()
        self.stripe.status = 'processing'
        bill = self.rent_bill()
        online_payments.run_autopay()
        later = self.today + timedelta(days=15)
        rent_ops.apply_late_fees(later)
        rent_ops.send_rent_reminders(later)
        self.assertFalse(Payment.objects.filter(type='Late Fee').exists())
        bill.refresh_from_db()
        self.assertEqual(bill.status, 'Pending')


@ON
class StaffConfirmTests(Base, TransactionTestCase):
    def test_staff_confirmation_still_works(self):
        bill = self.rent_bill()
        res = client_for(self.admin).post(f'/api/payments/{bill.id}/confirm/', {'confirmed_amount': '1500'}, format='json')
        self.assertEqual(res.status_code, 200, res.data)
        bill.refresh_from_db()
        self.assertEqual((bill.status, bill.confirmed_by_id), ('Paid', self.admin.id))

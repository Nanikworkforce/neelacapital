"""Property managers see only the people in the homes assigned to them."""
from datetime import date
from decimal import Decimal

from django.test import TestCase

from api.models import LegalDocument, MaintenanceRequest, Payment, Property, PropertyManagerProfile, PropertyUnit, Tenant

from .test_access_rules import client_for, make_user


class ManagerScopeTests(TestCase):
    def setUp(self):
        self.mine = self.home('Unit 1', '4012 Wooding St, Houston')
        self.other = self.home('Unit 1', '7401 Avenue F, Houston')
        user = make_user('mia@example.com', role='property_manager')
        self.profile, _ = PropertyManagerProfile.objects.get_or_create(user=user)
        self.profile.status = 'approved'
        self.profile.save()
        self.profile.properties.set([self.mine])
        self.client_ = client_for(type(user).objects.get(pk=user.pk))

    def home(self, name, address):
        return Property.objects.create(name=name, address=address, city='Houston', state='TX')

    def person(self, text, home=None, **extra):
        n = Tenant.objects.count()
        return Tenant.objects.create(
            name=f'P{n}', email=f'p{n}@example.com', phone='8325550100', status='Active', property_unit=text,
            property=home, rent_amount=Decimal('1500'), deposit=0, **extra)

    def seen(self, path='tenants'):
        res = self.client_.get(f'/api/{path}/')
        self.assertEqual(res.status_code, 200)
        rows = res.data['results'] if isinstance(res.data, dict) else res.data
        return {r['id'] for r in rows}

    def test_same_unit_name_elsewhere_is_hidden_everywhere(self):
        ours, theirs = self.person('Unit 1', self.mine), self.person('Unit 1', self.other)
        rows = {}
        for who in (ours, theirs):
            rows[who.id] = (
                Payment.objects.create(tenant=who, type='Rent', amount=1, status='Pending', date=date(2026, 12, 1), method='Zelle'),
                MaintenanceRequest.objects.create(tenant=who, category='General', description='x', priority='Low'),
                LegalDocument.objects.create(tenant=who, type='Lease Agreement', generated_content='x'),
            )
        self.assertEqual(self.seen(), {ours.id})
        for i, path in enumerate(('payments', 'maintenance', 'legal-documents')):
            self.assertEqual(self.seen(path), {rows[ours.id][i].id}, path)
            self.assertEqual(self.client_.get(f'/api/{path}/{rows[theirs.id][i].id}/').status_code, 404, path)
        self.assertEqual(self.client_.get(f'/api/tenants/{theirs.id}/').status_code, 404)

    def test_link_wins_over_text(self):
        self.person('4012 Wooding St - Unit 1', self.other)
        moved = self.person('7401 Avenue F - Unit 1', self.mine)
        self.assertEqual(self.seen(), {moved.id})

    def test_link_through_the_unit(self):
        ours = self.person('Door A', unit=PropertyUnit.objects.create(property=self.mine, label='Door A'))
        self.person('Door A', unit=PropertyUnit.objects.create(property=self.other, label='Door A'))
        self.assertEqual(self.seen(), {ours.id})

    def test_home_chosen_on_the_application(self):
        ours = self.person('Unit', application_data={'propertyId': str(self.mine.id)})
        self.person('Unit 1', application_data={'propertyId': self.other.id})
        self.assertEqual(self.seen(), {ours.id})

    def test_unlinked_people_are_matched_by_address(self):
        ours = self.person('4012 Wooding St. - Unit 1')
        self.person('7401 Avenue F - Unit 1')
        self.person('14012 Wooding St - Unit 1 rear')
        self.person('Unit 1')  # could be either home
        self.person('')
        self.assertEqual(self.seen(), {ours.id})

    def test_homes_sharing_an_address(self):
        self.home('Unit 10', '4012 Wooding St')
        ours = self.person('4012 Wooding St - Unit 1')
        self.person('4012 Wooding St - Unit 10')
        self.person('4012 Wooding St')  # could be either unit
        self.assertEqual(self.seen(), {ours.id})

    def test_unique_home_name_still_works(self):
        self.profile.properties.add(self.home('Sunset Villa', '9 Palm Rd'))
        ours = self.person('Sunset Villa')
        self.assertEqual(self.seen(), {ours.id})

    def test_no_homes_assigned_sees_nobody(self):
        self.person('Unit 1', self.mine)
        self.profile.properties.clear()
        self.assertEqual(self.seen(), set())

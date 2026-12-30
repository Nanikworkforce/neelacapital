"""The NCI lease: filled from the application, signed by everyone, wording untouched."""
import base64
from decimal import Decimal
from io import BytesIO, StringIO

import fitz
from django.core.management import call_command
from django.test import TestCase
from PIL import Image, ImageDraw

from api import nci_lease
from api.lease_service import generate_lease_pdf, stamp_signed_pdf
from api.lease_signing import _bill_by_signed_lease, fields_for_role
from api.models import LeaseTemplate, LegalDocument, Tenant
from api.rent_ops import tenant_rent_rules


def ink():
    img = Image.new('RGBA', (240, 70), (0, 0, 0, 0))
    ImageDraw.Draw(img).line((8, 50, 90, 12, 130, 55, 220, 18), fill=(0, 0, 0, 255), width=4)
    buf = BytesIO()
    img.save(buf, format='PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()


def words(pdf_bytes):
    with fitz.open(stream=pdf_bytes, filetype='pdf') as doc:
        return [' '.join(p.get_text().split()) for p in doc]


class NciLeaseTests(TestCase):
    def setUp(self):
        for name in ('Neela Texas Residential Lease', 'Residential Lease Application', 'Texas 3-Day Notice to Pay or Quit'):
            LeaseTemplate.objects.create(name=name, content='old', is_active=True)
        call_command('seed_nci_lease', stdout=StringIO())
        self.tenant = Tenant.objects.create(
            name='Maria Garcia', email='maria@example.com', phone='(832) 555-0142',
            property_unit='6705 Avenue Q Unit 3, Houston, TX 77011', status='Applicant',
            rent_amount=Decimal('1500'), deposit=Decimal('750'),
            application_data={
                'desiredMoveInDate': '2027-01-15', 'dateOfBirth': '1990-04-02',
                'currentAddress': '12 Oak Street, Dallas, TX 75201', 'currentEmployer': 'Harbor Freight Services',
                'monthlyIncome': 5200, 'hasPets': False, 'hasEvictionOrFelony': False, 'agreesNoSmoking': True,
                'emergencyContactName': 'Rosa Garcia', 'emergencyContactRelationship': 'Mother',
                'emergencyContactPhone': '832-555-0177',
                'otherOccupantsList': [{'name': 'Luis Garcia', 'age': '35', 'email': 'luis@example.com'},
                                       {'name': 'Ana Garcia', 'age': '6'}],
            })

    def options(self, **opts):
        self.tenant.application_data = {**self.tenant.application_data, 'leaseOptions': opts}
        self.tenant.save()

    def make(self):
        pdf, text = generate_lease_pdf(self.tenant)
        return pdf.getvalue(), text

    def test_it_replaces_the_old_leases_but_not_the_notices(self):
        active = set(LeaseTemplate.objects.filter(is_active=True).values_list('name', flat=True))
        self.assertEqual(active, {nci_lease.TEMPLATE_NAME, 'Texas 3-Day Notice to Pay or Quit'})

    def test_the_older_server_start_command_also_brings_in_the_new_lease(self):
        LeaseTemplate.objects.filter(name=nci_lease.TEMPLATE_NAME).delete()
        LeaseTemplate.objects.update(is_active=True)
        call_command('seed_neela_texas_lease', stdout=StringIO())
        call_command('seed_texas_template_version', stdout=StringIO())
        self.assertTrue(LeaseTemplate.objects.get(name=nci_lease.TEMPLATE_NAME).is_active)
        self.assertFalse(LeaseTemplate.objects.get(name='Neela Texas Residential Lease').is_active)

    def test_staff_can_turn_an_old_lease_back_on(self):
        LeaseTemplate.objects.filter(name='Neela Texas Residential Lease').update(is_active=True)
        call_command('seed_nci_lease', stdout=StringIO())
        self.assertTrue(LeaseTemplate.objects.get(name='Neela Texas Residential Lease').is_active)

    def test_answers_land_on_the_lease_and_wording_is_untouched(self):
        pdf, text = self.make()
        pages = words(pdf)
        self.assertEqual(len(pages), 6)
        for want in ('Maria Garcia, Luis Garcia', '1,500.00', '750.00', '01/15/2027', '77011', '55.00', 'NONE'):
            self.assertIn(want, pages[3])
            self.assertIn(want, text)
        for want in ('Dallas, TX 75201', '04/02/1990', 'Rosa Garcia, Mother 832-555-0177', 'Ana Garcia'):
            self.assertIn(want, pages[1])
        # Every word of the master is still there
        with fitz.open(nci_lease.PDF_PATH) as master:
            for blank, page in zip(master, pages):
                missing = set(blank.get_text().split()) - set(page.split())
                self.assertEqual({w for w in missing if '_' not in w}, set())
        self.assertNotIn('{{', text)
        self.assertNotIn('real estate attorney', ' '.join(pages) + text)

    def test_questions_the_applicant_never_answered_stay_blank(self):
        _pdf, text = self.make()
        for q in ('declared bankruptcy?', 'broken a rental agreement?', 'drugs, or theft?', 'vaping products?'):
            self.assertIn(f'{q}  |  [ ] Yes   [ ] No', text)

    def test_everyone_signs_every_line(self):
        pdf, text = self.make()
        doc = LegalDocument(tenant=self.tenant, type='Lease Agreement', generated_content=text)
        self.assertNotIn('tenant_initials', {f['id'] for f in fields_for_role('tenant', legal_doc=doc)})
        for role, name, day, lines in (('tenant', 'Maria Garcia', '2026-12-30', 3),
                                       ('occupant', 'Luis Garcia', '2026-12-31', 3),
                                       ('landlord', '', '2027-01-02', 1)):
            fields = fields_for_role(role, legal_doc=doc)
            before = self.images(pdf)
            pdf = stamp_signed_pdf(pdf, fields, {
                f'{role}_signature': ink(), f'{role}_signature_date': day, f'{role}_print_name': name})
            self.assertEqual(self.images(pdf) - before, lines, role)
        pages = words(pdf)
        self.assertIn('Maria Garcia / 12/30/2026', pages[5])
        self.assertIn('Luis Garcia / 12/31/2026', pages[5])
        self.assertIn('01/02/2027', pages[5])
        self.assertIn('12/30/2026', pages[0])
        self.assertIn('12/30/2026', pages[2])

    @staticmethod
    def images(pdf):
        with fitz.open(stream=pdf, filetype='pdf') as doc:
            return sum(len(p.get_image_info()) for p in doc)

    def test_extra_terms_go_on_a_signed_addendum(self):
        self.options(termType='twelve_month', specialTermsNote='Free parking spot 4.\nNo lawn care.',
                     landlordPaysUtilities=True, utilitiesList='Water, trash')
        pdf, text = self.make()
        pages = words(pdf)
        self.assertEqual(len(pages), 7)
        for want in ('Free parking spot 4.', 'No lawn care.', '01/15/2027 and ends on 01/15/2028'):
            self.assertIn(want, pages[6])
            self.assertIn(want, ' '.join(text.split()))
        self.assertIn('Landlord pays: Water, trash', pages[4])
        signed = stamp_signed_pdf(pdf, [], {'tenant_signature': ink(), 'tenant_signature_date': '2026-12-30',
                                            'tenant_print_name': 'Maria Garcia'})
        self.assertEqual(self.images(signed) - self.images(pdf), 4)
        self.assertIn('Maria Garcia / 12/30/2026', words(signed)[6])

    def test_the_new_application_questions_reach_the_lease(self):
        self.tenant.application_data.update({
            'formerName': 'Maria Lopez', 'driverLicense': '12345678', 'driverLicenseState': 'TX',
            'currentLivingSince': '03/2023', 'currentRent': '1200', 'currentLandlordName': 'Oak Homes',
            'currentLandlordPhone': '214-555-0101', 'reasonForLeaving': 'New job',
            'employment': {'jobTitle': 'Cashier', 'startDate': '2024-05-06', 'supervisorName': 'Pat Lee',
                           'supervisorPhone': '214-555-0102', 'address': '9 Main St'},
            'otherIncome': '400 child support',
            'vehicles': [{'make': 'Kia', 'model': 'Rio', 'year': '2020', 'color': 'Red', 'plate': 'ABC123', 'state': 'TX'}],
            'hasPets': True, 'petCount': '1', 'petsWhich': 'Dog', 'petsVaccinated': True,
            'petBiteHistory': False, 'everEvicted': False, 'everBankrupt': True, 'everConvicted': False,
            'smokes': False, 'willInsure': True, 'activeMilitary': False,
            'otherOccupantsList': [{'name': 'Ana Garcia', 'age': '6', 'relationship': 'Daughter', 'dob': '2020-02-03'}],
        })
        self.tenant.save()
        pdf, text = self.make()
        printed = ' '.join(words(pdf)[1:3])
        for want in ('Maria Lopez', '12345678 TX', '03/2023 - present', '1,200.00', 'Oak Homes', '214-555-0101',
                     'New job', 'Cashier', '05/06/2024', 'Pat Lee', '214-555-0102', '9 Main St', '400 child support',
                     'Kia Rio 2020 Red', 'ABC123 TX', 'Daughter', '02/03/2020'):
            self.assertIn(want, printed)
            self.assertIn(want, text)
        self.assertIn('Vaccinations Current?  [✓] Yes   [ ] No', text)
        self.assertIn('declared bankruptcy?  |  [✓] Yes   [ ] No', text)
        for q in ('broken a rental agreement?', 'drugs, or theft?', 'vaping products?', 'active military duty?'):
            self.assertIn(f'{q}  |  [ ] Yes   [✓] No', text)

    def test_office_phone_is_the_one_on_the_lease(self):
        from api.payment_info import office_phone
        for saved in (None, '(832) 429-6309', '+1 832 429 6309'):
            with self.settings(LANDLORD_PHONE=saved):
                self.assertEqual(office_phone(), '(832) 621-6126')

    def test_vehicles_show_as_text_on_the_profile_page(self):
        from api.views import build_tenant_profile_details
        self.tenant.application_data['vehicles'] = [{'make': 'Kia', 'year': '2020', 'plate': 'ABC123', 'state': 'TX'}]
        self.assertEqual(build_tenant_profile_details(self.tenant)['vehicles'], '2020 Kia ABC123 TX')

    def test_a_normal_emergency_contact_needs_no_extra_page(self):
        self.tenant.application_data.update(emergencyContactName='Alexandria Newcomer', emergencyContactRelationship='Grandmother')
        self.tenant.save()
        pages = words(self.make()[0])
        self.assertEqual(len(pages), 6)
        self.assertIn('Alexandria Newcomer, Grandmother 832-555-0177', pages[1])

    def test_staff_can_add_the_zip_code(self):
        self.tenant.property_unit = '7401 Avenue F - Unit 1'
        self.options(propertyZip='77012')
        pdf, text = self.make()
        self.assertIn('77012', words(pdf)[3])
        self.assertIn('Houston, Texas  77012', text)

    def test_long_answers_are_never_cut(self):
        long_list = 'Water, electricity, gas, internet, trash pickup, lawn care and monthly pest control for the unit'
        self.options(landlordPaysUtilities=True, utilitiesList=long_list, specialTermsNote='Note. ' * 900)
        pages = words(self.make()[0])
        self.assertIn('See addendum', pages[4])
        self.assertGreater(len(pages), 7)
        self.assertIn('pest control for the unit', ' '.join(pages[6:]))

    def test_billing_follows_the_signed_lease_only(self):
        self.options(rentDueDay='3rd', lateFeeAmount='60', lateFeeDaily=True, lateFeeAfterDay='5th')
        _pdf, text = self.make()
        self.assertEqual(tenant_rent_rules(self.tenant)['due_day'], 3)
        _bill_by_signed_lease(self.tenant, LegalDocument(tenant=self.tenant, generated_content='old lease'))
        self.assertEqual(tenant_rent_rules(self.tenant)['due_day'], 3)
        _bill_by_signed_lease(self.tenant, LegalDocument(tenant=self.tenant, generated_content=text))
        self.tenant.refresh_from_db()
        rules = tenant_rent_rules(self.tenant)
        # Due the 1st, fee from the 6th, one fee and no daily fee: what the lease says
        self.assertEqual((rules['due_day'], rules['grace_period_days']), (1, 4))
        self.assertEqual((rules['late_fee_initial'], rules['late_fee_daily']), (Decimal('60.00'), Decimal('0')))

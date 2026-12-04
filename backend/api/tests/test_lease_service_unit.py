from types import SimpleNamespace

from django.test import SimpleTestCase

from api.lease_service import wants_branded_lease_pdf


class WantsBrandedLeasePdfTests(SimpleTestCase):
    def test_neela_residential_lease_uses_branded_pdf(self):
        tpl = SimpleNamespace(name='Neela Texas Residential Lease')
        self.assertTrue(wants_branded_lease_pdf(tpl))

    def test_texas_residential_name_uses_branded_pdf(self):
        tpl = SimpleNamespace(name='Texas Residential Lease Agreement')
        self.assertTrue(wants_branded_lease_pdf(tpl))

    def test_notices_and_applications_stay_text(self):
        for name in (
            'Notice to Vacate',
            'Pay or Quit',
            'Rental Application',
            'Authorization to Release',
            'Termination Letter',
        ):
            with self.subTest(name=name):
                self.assertFalse(wants_branded_lease_pdf(SimpleNamespace(name=name)))

    def test_missing_template_defaults_to_branded(self):
        self.assertTrue(wants_branded_lease_pdf(None))

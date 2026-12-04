from django.test import TestCase
from rest_framework.test import APIClient


class ApiRootSmokeTests(TestCase):
    def setUp(self):
        self.client = APIClient()

    def test_api_root_lists_resources_or_requires_auth(self):
        response = self.client.get('/api/')
        # Browsable API root may be public (200) or auth-gated (401/403) depending on settings.
        self.assertIn(response.status_code, (200, 401, 403))
        if response.status_code == 200:
            body = response.json()
            for key in ('tenants', 'payments', 'listings', 'legal-documents', 'inquiries'):
                self.assertIn(key, body)

    def test_unauthenticated_notifications_reject(self):
        response = self.client.get('/api/notifications/')
        self.assertIn(response.status_code, (401, 403))

    def test_site_settings_public_or_auth_gated(self):
        response = self.client.get('/api/site-settings/')
        self.assertIn(response.status_code, (200, 401, 403))

from django.test import SimpleTestCase, override_settings

from api.email_service import build_lease_signing_url


class BuildLeaseSigningUrlTests(SimpleTestCase):
    @override_settings(FRONTEND_URL='https://neelacapital.com/portal')
    def test_path_based_url(self):
        url = build_lease_signing_url('850a66fe-1111-2222-3333-444444444444')
        self.assertEqual(
            url,
            'https://neelacapital.com/portal/sign-lease/850a66fe-1111-2222-3333-444444444444',
        )
        self.assertNotIn('?', url)
        self.assertNotIn('token=', url)

    @override_settings(FRONTEND_URL='https://neelacapital.com/portal/')
    def test_strips_trailing_slash_on_base(self):
        url = build_lease_signing_url('abc')
        self.assertEqual(url, 'https://neelacapital.com/portal/sign-lease/abc')

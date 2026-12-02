"""
Canonical rent payment destinations — keep lease, share-payment email,
and tenant portal Zelle instructions in sync.
"""
from django.conf import settings

# Same address printed on the Neela Texas Residential Lease (Preferable).
DEFAULT_ZELLE_EMAIL = 'neelarealestatellc@gmail.com'
DEFAULT_ZELLE_NAME = 'Neela Real Estate LLC'


def zelle_email() -> str:
    return (
        (getattr(settings, 'ZELLE_PAYMENT_EMAIL', None) or '').strip()
        or (getattr(settings, 'RENT_PAYMENT_EMAIL', None) or '').strip()
        or DEFAULT_ZELLE_EMAIL
    )


def zelle_name() -> str:
    return (
        (getattr(settings, 'ZELLE_PAYMENT_NAME', None) or '').strip()
        or DEFAULT_ZELLE_NAME
    )


def zelle_lease_line() -> str:
    """Exact-style line used in lease PDF checkbox labels / seed text."""
    return f'Zelle: {zelle_email()}'


def rent_payment_instructions_public() -> dict:
    """Payload for site-settings / tenant portal."""
    email = zelle_email()
    return {
        'primary_method': 'zelle',
        'zelle': {
            'email': email,
            'name': zelle_name(),
            'label': zelle_lease_line(),
            'preferable': True,
            'memo_hint': 'Rent - [Your Unit Number]',
        },
        'methods_note': (
            f'Primary payment method is Zelle to {email} '
            f'(same details as your lease).'
        ),
    }

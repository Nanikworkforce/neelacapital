"""
Canonical rent payment destinations — keep lease, share-payment email,
and tenant portal Zelle instructions in sync.
"""
from django.conf import settings

# Same address printed on the Neela Texas Residential Lease (Preferable).
DEFAULT_ZELLE_EMAIL = 'neelarealestatellc@gmail.com'
DEFAULT_ZELLE_NAME = 'Neela Real Estate LLC'
DEFAULT_OFFICE_ADDRESS = '6705 Sherman Street, Houston, Texas 77011'
DEFAULT_OFFICE_PHONE = '(832) 621-6126'
OLD_OFFICE_PHONE = '8324296309'  # replaced by the number on the NCI lease; may still be set on the server
DEFAULT_OFFICE_HOURS = 'Monday–Friday, 9:00 AM – 5:00 PM'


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


def office_address() -> str:
    return (
        (getattr(settings, 'LANDLORD_ADDRESS', None) or '').strip()
        or DEFAULT_OFFICE_ADDRESS
    )


def office_phone() -> str:
    phone = (getattr(settings, 'LANDLORD_PHONE', None) or '').strip()
    if ''.join(c for c in phone if c.isdigit())[-10:] in ('', OLD_OFFICE_PHONE):
        return DEFAULT_OFFICE_PHONE
    return phone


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
        'office': {
            'address': office_address() if office_address() != 'Houston, Texas' else DEFAULT_OFFICE_ADDRESS,
            'phone': office_phone(),
            'hours': DEFAULT_OFFICE_HOURS,
        },
        'methods_note': (
            f'Preferred payment method is Zelle to {email}.'
        ),
    }

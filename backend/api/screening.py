"""
Tenant screening through an outside screening company.

The company collects the applicant's consent and Social Security number on its own site; neither
ever reaches us. We email the link, then staff record the result. Off until SCREENING_PROVIDER_NAME
and SCREENING_APPLY_URL are set.
"""
from __future__ import annotations

from django.conf import settings


def is_enabled() -> bool:
    return bool(
        getattr(settings, 'SCREENING_PROVIDER_NAME', '')
        and str(getattr(settings, 'SCREENING_APPLY_URL', '')).startswith('https://')
    )


def as_dict(row) -> dict:
    return {
        'id': row.id,
        'provider': row.provider,
        'status': row.status,
        'email_sent': row.email_sent,
        'credit_score': row.credit_score,
        'background_result': row.background_result,
        'notes': row.notes,
        'requested_at': row.created_at.isoformat(),
        'completed_at': row.completed_at.isoformat() if row.completed_at else None,
    }


def email_applicant(row) -> bool:
    from django.utils.html import escape

    from .email_service import send_email_with_logging

    tenant, url = row.tenant, settings.SCREENING_APPLY_URL
    lines = [
        f'Hi {tenant.name},',
        f'The next step in your rental application is a credit and background check with {row.provider}.',
        f'{row.provider} will ask for your permission and your details on its own secure site. '
        'Please do not send your Social Security number to us by email.',
    ]
    try:
        sent = send_email_with_logging(
            subject='Next step: your credit and background check',
            message='\n\n'.join([*lines, f'Start here: {url}']),
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=[tenant.email],
            html_message=''.join(f'<p>{escape(l)}</p>' for l in lines)
            + f'<p><a href="{escape(url)}">Start the check</a></p>',
            email_type='screening request',
            related_model='screening', related_id=row.id, tenant=tenant,
        )
        return bool(sent)
    except Exception:
        return False

"""Activity log + in-app notification helpers for Phase 1 portal ops."""
from __future__ import annotations

import logging
from typing import Any

from django.contrib.auth import get_user_model
from django.utils import timezone

logger = logging.getLogger(__name__)


def log_activity(
    *,
    action: str,
    summary: str = '',
    actor=None,
    tenant=None,
    property_obj=None,
    legal_document=None,
    metadata: dict | None = None,
):
    from .models import ActivityLog

    label = ''
    if actor is not None:
        label = (
            getattr(actor, 'get_full_name', lambda: '')()
            or getattr(actor, 'email', '')
            or getattr(actor, 'username', '')
            or str(actor.pk)
        )
    try:
        return ActivityLog.objects.create(
            actor=actor if getattr(actor, 'pk', None) else None,
            actor_label=label or 'System',
            action=action,
            summary=summary or action,
            tenant=tenant,
            property=property_obj or getattr(tenant, 'property', None),
            legal_document=legal_document,
            metadata=metadata or {},
        )
    except Exception as e:
        logger.warning('ActivityLog write failed (%s): %s', action, e)
        return None


def notify_user(
    user,
    *,
    title: str,
    body: str = '',
    category: str = 'general',
    link: str = '',
    tenant=None,
):
    from .models import PortalNotification

    if user is None or not getattr(user, 'pk', None):
        return None
    try:
        return PortalNotification.objects.create(
            user=user,
            title=title,
            body=body,
            category=category,
            link=link or '',
            tenant=tenant,
        )
    except Exception as e:
        logger.warning('PortalNotification write failed: %s', e)
        return None


def notify_tenant_user(tenant, *, title: str, body: str = '', category: str = 'general', link: str = ''):
    User = get_user_model()
    email = (getattr(tenant, 'email', None) or '').strip()
    if not email:
        return None
    user = User.objects.filter(email__iexact=email).first()
    return notify_user(user, title=title, body=body, category=category, link=link, tenant=tenant)


def mark_notification_read(notification_id: int, user) -> bool:
    from .models import PortalNotification

    n = PortalNotification.objects.filter(pk=notification_id, user=user).first()
    if not n:
        return False
    if not n.read_at:
        n.read_at = timezone.now()
        n.save(update_fields=['read_at'])
    return True


def ensure_adhoc_lease_template():
    """System template that owns one-off uploaded PDFs for portal signing."""
    from .models import LeaseTemplate

    tpl, _ = LeaseTemplate.objects.get_or_create(
        name='Ad-hoc Uploads',
        defaults={
            'content': (
                'Ad-hoc uploaded lease PDFs for portal e-sign. '
                'Content is the PDF file on each DocumentTemplateVersion.'
            ),
            'is_active': True,
        },
    )
    return tpl


def sync_tenant_lease_status(tenant, status: str):
    if not tenant:
        return
    if (tenant.lease_status or '') == status:
        return
    tenant.lease_status = status
    tenant.save(update_fields=['lease_status'])

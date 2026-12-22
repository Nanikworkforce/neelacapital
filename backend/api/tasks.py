from django.core.mail import send_mail
from django.conf import settings
import logging

from .email_service import run_async

logger = logging.getLogger(__name__)

try:
    from celery import shared_task
except ImportError:
    def shared_task(func=None, **_kwargs):
        if func is None:
            return lambda f: f
        return func


@shared_task
def send_test_email():
    try:
        result = send_mail(
            "Email Test",
            "This is a test email.",
            settings.DEFAULT_FROM_EMAIL,
            [settings.DEFAULT_FROM_EMAIL],
            fail_silently=False
        )
        logger.info(f"Email sent successfully, result={result}")
    except Exception as e:
        logger.error(f"Email sending failed: {e}")


@shared_task
def check_lease_renewals():
    """
    Periodic task to check for leases expiring at configured intervals.
    Default: 90, 60, 30 days (override with LEASE_RENEWAL_REMINDER_DAYS).
    """
    from django.conf import settings
    from django.utils import timezone
    from datetime import timedelta
    from .models import Tenant
    from .email_service import send_lease_renewal_reminder

    today = timezone.now().date()
    raw = getattr(settings, 'LEASE_RENEWAL_REMINDER_DAYS', None)
    if isinstance(raw, (list, tuple)) and raw:
        check_days = [int(d) for d in raw]
    elif isinstance(raw, str) and raw.strip():
        check_days = [int(x.strip()) for x in raw.split(',') if x.strip()]
    else:
        check_days = [90, 60, 30]

    sent_count = 0

    for days in check_days:
        target_date = today + timedelta(days=days)

        expiring_tenants = Tenant.objects.filter(
            lease_end=target_date,
            status='Active',
            archived_at__isnull=True,
        )

        for tenant in expiring_tenants:
            try:
                if not tenant.email:
                    continue

                logger.info(f"Sending lease renewal reminder to tenant {tenant.id} ({days} days remaining)")
                run_async(send_lease_renewal_reminder, tenant.id, days)
                sent_count += 1

            except Exception as e:
                logger.error(f"Error sending lease renewal reminder to tenant {tenant.id}: {e}")

    return f"Sent {sent_count} lease renewal reminders"


@shared_task
def send_rent_reminders():
    """Daily rent ops: monthly charges + reminders + late fees."""
    from .rent_ops import run_daily_rent_ops

    summary = run_daily_rent_ops()
    return summary


@shared_task
def run_rent_ops_task():
    """Alias for explicit cron / beat naming."""
    return send_rent_reminders()

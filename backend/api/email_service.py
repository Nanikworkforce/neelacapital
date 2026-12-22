"""
Email service for sending application-related emails.
"""
import threading
import time
import logging
import os
from django.core.mail import send_mail, EmailMessage, EmailMultiAlternatives
from django.template.loader import render_to_string
from django.conf import settings
from django.contrib.auth import get_user_model

logger = logging.getLogger(__name__)

try:
    from celery import shared_task
    CELERY_AVAILABLE = True
except ImportError:
    # Celery not available, use threading for async execution
    CELERY_AVAILABLE = False
    def shared_task(func):
        return func

User = get_user_model()


def get_site_url() -> str:
    """Marketing site root — admin/manager live here (not under /portal)."""
    return (getattr(settings, 'SITE_URL', None) or 'https://neelacapital.com').rstrip('/')


def get_frontend_url() -> str:
    """Portal SPA base URL (tenant listings, reset-password, etc.)."""
    return (getattr(settings, 'FRONTEND_URL', None) or 'https://neelacapital.com/portal').rstrip('/')


def get_backend_public_url() -> str:
    """Public API origin for absolute links in emails (PDF download, etc.)."""
    explicit = (
        getattr(settings, 'BACKEND_PUBLIC_URL', None)
        or os.environ.get('BACKEND_PUBLIC_URL')
        or ''
    ).strip().rstrip('/')
    if explicit:
        return explicit
    host = (
        getattr(settings, 'RENDER_EXTERNAL_HOSTNAME', None)
        or os.environ.get('RENDER_EXTERNAL_HOSTNAME')
        or ''
    ).strip()
    if host:
        return f"https://{host}"
    return 'https://neela-backend-dfmg.onrender.com'


def get_admin_login_url() -> str:
    return f"{get_site_url()}/admin"


def get_tenant_login_url() -> str:
    return f"{get_frontend_url()}/tenant"


def build_lease_signing_url(token: str) -> str:
    """
    Path-based lease signing URL for emails and admin copy-links.

    Query-string tokens (?token=) are often stripped or rewritten by Yahoo/Outlook
    Safe Links and ESP click trackers. Putting the UUID in the path survives that.
    Legacy /portal/sign-lease?token=… links still work in the SPA.
    """
    tok = (token or '').strip()
    return f"{get_frontend_url()}/sign-lease/{tok}"


# Shared email CTA style: black background, white text (readable in all clients)
EMAIL_CTA_STYLE = (
    "display:inline-block;background-color:#000000;color:#ffffff !important;"
    "padding:14px 28px;text-decoration:none;border-radius:6px;font-weight:600;"
    "font-size:16px;line-height:1.4;text-align:center;border:2px solid #000000;"
)


# tasks.py
from celery import shared_task
from django.core.mail import send_mail
import logging
logger = logging.getLogger(__name__)

@shared_task
def send_test_email():
    try:
        result = send_mail(
            "Celery Test",
            "This is a test email sent via Celery.",
            settings.DEFAULT_FROM_EMAIL,
            [settings.DEFAULT_FROM_EMAIL],
            fail_silently=False
        )
        logger.info(f"Email sent successfully, result={result}")
    except Exception as e:
        logger.error(f"Email sending failed: {e}")


def validate_email_config():
    """
    Validate email configuration before sending.
    Returns (is_valid, error_message) tuple.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', '')
    default_from = getattr(settings, 'DEFAULT_FROM_EMAIL', '')
    
    if not default_from:
        return False, "DEFAULT_FROM_EMAIL is not configured"
    
    if 'gmail_api' in email_backend.lower():
        missing = []
        if not (getattr(settings, 'GMAIL_OAUTH_CLIENT_ID', None) or '').strip():
            missing.append('GMAIL_OAUTH_CLIENT_ID')
        if not (getattr(settings, 'GMAIL_OAUTH_CLIENT_SECRET', None) or '').strip():
            missing.append('GMAIL_OAUTH_CLIENT_SECRET')
        if not (getattr(settings, 'GMAIL_OAUTH_REFRESH_TOKEN', None) or '').strip():
            missing.append('GMAIL_OAUTH_REFRESH_TOKEN')
        if missing:
            return False, "Gmail API missing: " + ", ".join(missing)

    # For SendGrid / Anymail, require API key
    if 'sendgrid' in email_backend.lower() or 'anymail' in email_backend.lower():
        sendgrid_key = getattr(settings, 'SENDGRID_API_KEY', None) or (
            (getattr(settings, 'ANYMAIL', {}) or {}).get('SENDGRID_API_KEY')
        )
        if not sendgrid_key:
            return False, "SENDGRID_API_KEY is not configured"

    # For SMTP backend, check if credentials are set
    if 'smtp' in email_backend.lower():
        email_host_user = getattr(settings, 'EMAIL_HOST_USER', '')
        if not email_host_user:
            return False, "EMAIL_HOST_USER is not configured for SMTP backend"
    
    return True, None


def _record_email_delivery(*, email_type, subject, recipient_list, status, error_message='', related_model='', related_id=None, tenant=None):
    try:
        from .models import EmailDeliveryLog
        for recipient in recipient_list or []:
            if not recipient:
                continue
            EmailDeliveryLog.objects.create(
                email_type=(email_type or 'email')[:80],
                subject=(subject or '')[:255],
                recipient=str(recipient)[:254],
                status=status,
                error_message=(error_message or '')[:500],
                related_model=(related_model or '')[:40],
                related_id=related_id,
                tenant=tenant,
            )
    except Exception as e:
        logger.warning('Could not write EmailDeliveryLog: %s', e)


def send_email_with_logging(
    subject,
    message,
    from_email,
    recipient_list,
    html_message=None,
    email_type="email",
    raise_on_failure=False,
    related_model='',
    related_id=None,
    tenant=None,
    track_clicks=None,
):
    """
    Wrapper around send_mail with proper logging, validation, and error handling.
    Falls back to console backend if SMTP fails in DEBUG mode.
    
    Args:
        subject: Email subject
        message: Plain text message
        from_email: Sender email
        recipient_list: List of recipient emails
        html_message: Optional HTML message
        email_type: Description of email type for logging
        raise_on_failure: If True, raise RuntimeError when send fails (admin-triggered flows)
        track_clicks: When False, disable ESP click/open tracking (Anymail + SendGrid).
            Use for lease signing links so wrappers cannot strip the token.
    
    Returns:
        Number of emails sent (0 on failure when raise_on_failure is False)
    """
    # Validate email configuration
    is_valid, error_msg = validate_email_config()
    if not is_valid:
        logger.error(f"Cannot send {email_type}: {error_msg}")
        _record_email_delivery(
            email_type=email_type, subject=subject, recipient_list=recipient_list,
            status='failed', error_message=error_msg, related_model=related_model,
            related_id=related_id, tenant=tenant,
        )
        if raise_on_failure:
            raise RuntimeError(error_msg)
        return 0
    
    # Log email attempt
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Attempting to send {email_type} to {len(recipient_list)} recipient(s) using {email_backend}")
    logger.debug(f"Recipients: {recipient_list}, From: {from_email}, Subject: {subject}")

    # Dummy backend never delivers — treat as hard failure for admin flows.
    if 'dummy' in email_backend.lower():
        msg = (
            "Email backend is dummy (not delivering). "
            "Set a working SENDGRID_API_KEY on Render."
        )
        logger.error(f"Cannot send {email_type}: {msg}")
        _record_email_delivery(
            email_type=email_type, subject=subject, recipient_list=recipient_list,
            status='failed', error_message=msg, related_model=related_model,
            related_id=related_id, tenant=tenant,
        )
        if raise_on_failure:
            raise RuntimeError(msg)
        return 0

    # Always surface errors when caller requires success (e.g. Send Lease);
    # otherwise fail_silently only in production.
    fail_silently = False if raise_on_failure else (not getattr(settings, 'DEBUG', False))

    def _send_via_anymail_message():
        """Send with optional ESP tracking overrides (lease signing links)."""
        msg = EmailMultiAlternatives(
            subject=subject,
            body=message,
            from_email=from_email,
            to=recipient_list,
        )
        if html_message:
            msg.attach_alternative(html_message, 'text/html')
        if track_clicks is False:
            # Anymail high-level flags (SendGrid / compatible backends)
            msg.track_clicks = False
            msg.track_opens = False
            # SendGrid v3 explicit payload (ignored by non-SendGrid backends)
            msg.esp_extra = {
                'tracking_settings': {
                    'click_tracking': {'enable': False, 'enable_text': False},
                    'open_tracking': {'enable': False},
                }
            }
        return msg.send(fail_silently=fail_silently)
    
    try:
        if track_clicks is False:
            result = _send_via_anymail_message()
        else:
            result = send_mail(
                subject=subject,
                message=message,
                from_email=from_email,
                recipient_list=recipient_list,
                html_message=html_message,
                fail_silently=fail_silently
            )
        
        if result > 0:
            logger.info(f"{email_type} sent successfully to {recipient_list} (sent {result} email(s))")
            _record_email_delivery(
                email_type=email_type, subject=subject, recipient_list=recipient_list,
                status='sent', related_model=related_model, related_id=related_id, tenant=tenant,
            )
        else:
            logger.error(f"Failed to send {email_type}: send_mail returned {result} (0 indicates failure)")
            _record_email_delivery(
                email_type=email_type, subject=subject, recipient_list=recipient_list,
                status='failed', error_message=f'send_mail returned {result}',
                related_model=related_model, related_id=related_id, tenant=tenant,
            )
            if raise_on_failure:
                raise RuntimeError(
                    f"Email could not be sent to {', '.join(recipient_list)}. "
                    "Check SendGrid/SMTP configuration (API key and from-address)."
                )
        
        return result
    except Exception as e:
        if raise_on_failure and isinstance(e, RuntimeError) and 'Email could not be sent' in str(e):
            raise

        error_type = type(e).__name__
        error_msg = str(e)
        
        # Provide more helpful error messages for common SMTP issues
        if 'SMTPServerDisconnected' in error_type or 'Connection unexpectedly closed' in error_msg:
            logger.error(
                f"SMTP connection error sending {email_type}: {error_msg}\n"
                f"Possible causes:\n"
                f"  - SMTP server rejected the connection\n"
                f"  - Incorrect EMAIL_HOST or EMAIL_PORT\n"
                f"  - Firewall blocking SMTP connection\n"
                f"  - Gmail requires app-specific password (not regular password)\n"
                f"  - EMAIL_HOST_USER or EMAIL_HOST_PASSWORD incorrect\n"
                f"Email backend: {email_backend}, Host: {getattr(settings, 'EMAIL_HOST', 'not set')}, "
                f"Port: {getattr(settings, 'EMAIL_PORT', 'not set')}, "
                f"User: {getattr(settings, 'EMAIL_HOST_USER', 'not set')}",
                exc_info=True
            )
            
            # In DEBUG mode, try falling back to console backend if SMTP fails
            if getattr(settings, 'DEBUG', False) and 'smtp' in email_backend.lower():
                logger.warning(f"SMTP failed in DEBUG mode. Falling back to console backend for {email_type}")
                try:
                    from django.core.mail import get_connection
                    console_connection = get_connection('django.core.mail.backends.console.EmailBackend')
                    email_message = EmailMessage(
                        subject=subject,
                        body=html_message if html_message else message,
                        from_email=from_email,
                        to=recipient_list,
                    )
                    if html_message:
                        email_message.content_subtype = 'html'
                    result = console_connection.send_messages([email_message])
                    if result > 0:
                        logger.info(f"{email_type} sent via console backend fallback (sent {result} email(s))")
                        _record_email_delivery(
                            email_type=email_type, subject=subject, recipient_list=recipient_list,
                            status='sent', related_model=related_model, related_id=related_id, tenant=tenant,
                        )
                        return result
                except Exception as fallback_error:
                    logger.error(f"Console backend fallback also failed: {fallback_error}", exc_info=True)
            
        elif 'SMTPAuthenticationError' in error_type or 'authentication failed' in error_msg.lower():
            logger.error(
                f"SMTP authentication error sending {email_type}: {error_msg}\n"
                f"Check EMAIL_HOST_USER and EMAIL_HOST_PASSWORD. "
                f"For Gmail, you may need to use an app-specific password.",
                exc_info=True
            )
        else:
            logger.error(f"Error sending {email_type}: {error_type}: {error_msg}", exc_info=True)
        
        _record_email_delivery(
            email_type=email_type, subject=subject, recipient_list=recipient_list,
            status='failed', error_message=error_msg, related_model=related_model,
            related_id=related_id, tenant=tenant,
        )
        if raise_on_failure:
            hint = "Check SendGrid/SMTP configuration."
            low = error_msg.lower()
            if 'network is unreachable' in low or 'errno 101' in low or 'connection refused' in low:
                hint = (
                    "Render cannot reach Gmail SMTP (ports blocked). "
                    "Use SendGrid API (HTTPS) for production email."
                )
            elif 'maximum credits exceeded' in low or 'credits exceeded' in low:
                hint = (
                    "SendGrid account has no sending credits left. "
                    "Upgrade the SendGrid plan or replace SENDGRID_API_KEY with a key that has credits."
                )
            elif 'from' in low and ('verified' in low or 'does not match' in low or 'forbidden' in low):
                hint = (
                    "From-address must be a verified SendGrid sender "
                    "(e.g. neelacapital@outlook.com)."
                )
            elif 'gmail api' in low or 'gmail_oauth' in low or 'invalid_grant' in low:
                hint = (
                    "Gmail API OAuth failed. Re-run: python manage.py gmail_oauth_setup "
                    "and update GMAIL_OAUTH_* on Render."
                )
            raise RuntimeError(
                f"Email could not be sent to {', '.join(recipient_list)}: {error_msg}. {hint}"
            ) from e
        return 0


# ==================== Contact Manager (Email-only) ====================

def _send_contact_message_to_manager(*, tenant_id=None, sender_name=None, sender_email=None, message: str):
    """
    Internal function to send a contact message email to the manager/landlord.
    Uses DEFAULT_FROM_EMAIL as the sender and sets Reply-To to the tenant's email (if provided).
    """
    from .models import Tenant

    # Validate email configuration
    is_valid, error_msg = validate_email_config()
    if not is_valid:
        raise RuntimeError(error_msg)

    tenant = None
    if tenant_id:
        try:
            tenant = Tenant.objects.filter(id=tenant_id).first()
        except Exception:
            tenant = None

    # Choose recipient (manager inbox)
    manager_email = getattr(settings, 'LANDLORD_EMAIL', None) or getattr(settings, 'DEFAULT_FROM_EMAIL', None)
    if not manager_email:
        raise RuntimeError("No manager email configured (LANDLORD_EMAIL or DEFAULT_FROM_EMAIL)")

    # Build context
    subject = "Tenant Portal: New Contact Message"
    if tenant and getattr(tenant, 'property_unit', None):
        subject += f" ({tenant.property_unit})"

    sender_label = sender_name or (tenant.name if tenant else "Unknown Sender")
    reply_to = sender_email or (tenant.email if tenant and getattr(tenant, 'email', None) else None)

    lines = [
        "You received a new message from the Tenant Portal.",
        "",
        f"From: {sender_label}",
    ]
    if reply_to:
        lines.append(f"Reply-To: {reply_to}")
    if tenant:
        lines.extend([
            f"Tenant ID: {tenant.id}",
            f"Tenant Name: {tenant.name}",
            f"Property Unit: {getattr(tenant, 'property_unit', 'N/A')}",
            f"Tenant Email: {getattr(tenant, 'email', 'N/A')}",
            f"Tenant Phone: {getattr(tenant, 'phone', 'N/A')}",
        ])
    lines.extend([
        "",
        "Message:",
        message.strip(),
        "",
        "--",
        "Neela Tenant App",
    ])
    plain_message = "\n".join(lines)
    html_message = "<br/>".join([l.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;") for l in lines])

    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Attempting to send contact message to manager using {email_backend}")

    fail_silently = not getattr(settings, 'DEBUG', False)
    email = EmailMultiAlternatives(
        subject=subject,
        body=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        to=[manager_email],
        reply_to=[reply_to] if reply_to else None,
    )
    email.attach_alternative(html_message, "text/html")
    result = email.send(fail_silently=fail_silently)
    if result <= 0:
        raise RuntimeError("Email send failed (send() returned 0)")


@shared_task
def send_contact_message_to_manager(*, tenant_id=None, sender_name=None, sender_email=None, message: str):
    """
    Celery task wrapper for sending contact messages.
    """
    return _send_contact_message_to_manager(
        tenant_id=tenant_id,
        sender_name=sender_name,
        sender_email=sender_email,
        message=message,
    )


def _send_manager_message_to_tenant(tenant_id, manager_name, subject, message):
    """Email a tenant directly from their property manager."""
    from .models import Tenant

    tenant = Tenant.objects.filter(id=tenant_id).first()
    if not tenant or not tenant.email:
        raise ValueError('Tenant not found or has no email')

    plain = f"""Message from {manager_name}

{message}

---
{tenant.property_unit}
Reply to this email if you have questions.
"""
    html = f"""
    <p><strong>Message from {manager_name}</strong></p>
    <p style="white-space:pre-wrap">{message}</p>
    <hr>
    <p style="color:#666;font-size:12px">{tenant.property_unit}</p>
    """
    send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', None),
        recipient_list=[tenant.email],
        html_message=html,
        email_type='manager message to tenant',
    )


def send_manager_message_to_tenant(tenant_id, manager_name, subject, message):
    return _send_manager_message_to_tenant(tenant_id, manager_name, subject, message)


BACKGROUND_THREAD = 'neela-background-work'


def wait_for_background_work(seconds=60):
    """For one-off commands, which would otherwise exit before their emails are sent."""
    deadline = time.monotonic() + seconds
    for thread in threading.enumerate():
        if thread.name == BACKGROUND_THREAD:
            thread.join(max(0, deadline - time.monotonic()))


def send_email_in_thread(email_func, *args, **kwargs):

    email_backend = getattr(settings, 'EMAIL_BACKEND', '')
    
    # For console backend, send synchronously to ensure output is visible
    if 'console' in email_backend.lower():
        logger.info(f"Sending email synchronously (console backend) for {getattr(email_func, '__name__', email_func)}")
        try:
            email_func(*args, **kwargs)
        except Exception as e:
            logger.error(f"Error sending email: {e}", exc_info=True)
        return
    
    # For other backends, use threading
    def _send_email():
        try:
            email_func(*args, **kwargs)
        except Exception as e:
            logger.error(f"Error sending email in thread: {e}", exc_info=True)
    
    thread = threading.Thread(target=_send_email, name=BACKGROUND_THREAD, daemon=True)
    thread.start()
    logger.info(f"Email sending started in background thread for {getattr(email_func, '__name__', email_func)}")


def run_async(task, *args, **kwargs):
    """
    Fire-and-forget without Redis/Celery.

    Runs the task body in a background thread so API responses stay fast.
    Accepts a Celery @shared_task or a plain function.
    """
    func = getattr(task, 'run', None)
    if not callable(func):
        func = task
    name = getattr(func, '__name__', getattr(task, 'name', 'task'))
    logger.info(f"Queueing background work (thread): {name}")
    send_email_in_thread(func, *args, **kwargs)
    return None


def get_admin_emails():
    """
    Get admin email addresses for notifications.
    Prefer ADMIN_EMAIL / LANDLORD_EMAIL (info@neelacapital.com), then staff users.
    """
    for key in ('ADMIN_EMAIL', 'LANDLORD_EMAIL'):
        configured = getattr(settings, key, None) or ''
        if isinstance(configured, str) and configured.strip():
            return [configured.strip()]

    try:
        # Get all staff users' emails - only fetch email field for performance
        staff_users = User.objects.filter(is_staff=True, is_active=True).only('email')
        admin_emails = [user.email for user in staff_users if user.email]
        
        if not admin_emails:
            # Fallback to superuser emails - only fetch email field for performance
            superusers = User.objects.filter(is_superuser=True, is_active=True).only('email')
            admin_emails = [user.email for user in superusers if user.email]
        
        return admin_emails if admin_emails else [settings.DEFAULT_FROM_EMAIL]
    except Exception as e:
        # If User table doesn't exist or query fails, use DEFAULT_FROM_EMAIL
        # This prevents crashes during development when tables aren't set up yet
        logger.warning(f"Error fetching admin emails: {e}")
        default_email = getattr(settings, 'DEFAULT_FROM_EMAIL', 'admin@example.com')
        if default_email:
            return [default_email]
        return ['admin@example.com']  # Final fallback


def get_configured_manager_emails() -> list:
    """Always-notify property manager inbox(es) from PROPERTY_MANAGER_EMAIL."""
    raw = getattr(settings, 'PROPERTY_MANAGER_EMAIL', None) or ''
    emails = []
    for part in str(raw).split(','):
        cleaned = part.strip()
        if cleaned:
            emails.append(cleaned)
    return emails


def get_manager_emails_for_tenant(tenant) -> list:
    """
    Property manager notification recipients.

    Only the configured PROPERTY_MANAGER_EMAIL inbox(es) — do not fan out to
    every assigned PM user account (e.g. personal Gmails on the dashboard).
    """
    return merge_email_recipients(get_configured_manager_emails())


def merge_email_recipients(*groups) -> list:
    """Flatten email lists and dedupe (case-insensitive)."""
    seen = set()
    out = []
    for group in groups:
        for email in group or []:
            if not email or not isinstance(email, str):
                continue
            cleaned = email.strip()
            if not cleaned:
                continue
            key = cleaned.lower()
            if key in seen:
                continue
            seen.add(key)
            out.append(cleaned)
    return out


def _send_application_notification_to_admin(tenant_id):
    """
    Internal function to send email notification to admin.
    This is the actual email sending logic.
    """
    from .models import Tenant
    
    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        return
    
    # Staff new-application notices: admin (info@) + configured PM only.
    recipients = merge_email_recipients(
        get_admin_emails(),
        get_configured_manager_emails(),
    )
    
    if not recipients:
        return

    from .property_units_service import tenant_property_display_label
    property_label = tenant_property_display_label(tenant)
    
    subject = f'New Property Application: {tenant.name} — {property_label}'
    
    # Get admin login URL (base frontend URL - admin can click Admin Login button)
    admin_login_url = get_admin_login_url()
    
    # Render email template
    context = {
        'tenant': tenant,
        'property_unit': property_label,
        'email': tenant.email,
        'phone': tenant.phone,
        'admin_login_url': admin_login_url,
    }
    
    html_message = render_to_string('emails/application_notification.html', context)
    plain_message = f"""
    New Property Application Received
    
    Applicant: {tenant.name}
    Email: {tenant.email}
    Phone: {tenant.phone}
    Property: {property_label}
    Status: {tenant.status}
    
    Please log in to review the application:
    {admin_login_url}
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=recipients,
        html_message=html_message,
        email_type="application notification email"
    )


@shared_task
def send_application_notification_to_admin(tenant_id):
    """
    Celery task to send email notification to admin when a user applies for a property.
    This function is decorated with @shared_task, so it runs as a Celery task.
    When called from views with .delay(), it will be executed by Celery worker.
    
    Args:
        tenant_id: ID of the Tenant (application) instance
    """
    # Log email backend being used
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_application_notification_to_admin for tenant {tenant_id}, using email backend: {email_backend}")
    
    # Directly call the internal function - this runs in the Celery worker context
    _send_application_notification_to_admin(tenant_id)


@shared_task
def send_password_reset_email(user_id, recipients):
    """Email a one-time link to set a new password. The link is never written to the logs."""
    from django.utils.html import escape

    from accounts.user_service import generate_password_reset_token, get_password_reset_url

    user = User.objects.filter(pk=user_id, is_active=True).first()
    if not user:
        return
    token, uidb64 = generate_password_reset_token(user)
    url = get_password_reset_url(uidb64, token, get_frontend_url())
    days = max(1, round(settings.PASSWORD_RESET_TIMEOUT / 86400))
    name = (user.first_name or '').strip() or 'there'
    good_for = f'The link works once and expires in {days} day{"" if days == 1 else "s"}.'
    ignore = "If you didn't ask for this, you can ignore this email. Your password has not changed."
    send_email_with_logging(
        subject='Set a new password for your Neela Capital account',
        message=f'Hi {name},\n\nUse this link to set a new password:\n{url}\n\n{good_for}\n\n{ignore}\n',
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=recipients,
        html_message=(
            f'<p>Hi {escape(name)},</p><p>Use this button to set a new password:</p>'
            f'<p><a href="{url}" style="display:inline-block;padding:12px 20px;background:#4f46e5;'
            f'color:#ffffff;border-radius:8px;text-decoration:none;font-weight:bold">Set a new password</a></p>'
            f'<p>{good_for}</p><p>{ignore}</p>'
        ),
        email_type='password reset',
        track_clicks=False,
    )


@shared_task
def send_online_payment_failed(online_payment_id):
    from django.utils.html import escape

    from .models import OnlinePayment

    attempt = OnlinePayment.objects.select_related('tenant').filter(pk=online_payment_id).first()
    if not attempt or not attempt.tenant.email:
        return
    kind = 'automatic payment' if attempt.kind == 'autopay' else 'online payment'
    lines = [
        f'Hi {attempt.tenant.name},',
        f'Your {kind} of ${attempt.amount} did not go through. {attempt.error}',
        f'Nothing was collected, so this amount is still due. You can pay it here: {get_tenant_login_url()}',
    ]
    send_email_with_logging(
        subject='Your payment did not go through',
        message='\n\n'.join(lines),
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[attempt.tenant.email],
        html_message=''.join(f'<p>{escape(line)}</p>' for line in lines),
        email_type='online payment failed',
        related_model='online_payment', related_id=attempt.id, tenant=attempt.tenant,
    )


def _send_acceptance_email_to_user(tenant_id, reset_token, reset_url):
    """
    Internal function to send acceptance email to user.
    This is the actual email sending logic.
    """
    from .models import Tenant
    
    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        return
    
    if not tenant.email:
        return
    
    subject = 'Your Property Application Has Been Approved!'
    
    # Render email template
    context = {
        'tenant': tenant,
        'name': tenant.name,
        'property_unit': tenant.property_unit,
        'reset_url': reset_url,
    }
    
    html_message = render_to_string('emails/application_acceptance.html', context)
    plain_message = f"""
    Congratulations {tenant.name}!
    
    Your application for {tenant.property_unit} has been approved!
    
    To get started, please set up your account password by clicking the link below:
    {reset_url}
    
    This link will expire in 48 hours.
    
    If you did not apply for this property, please ignore this email.
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[tenant.email],
        html_message=html_message,
        email_type="acceptance email"
    )


@shared_task
def send_acceptance_email_to_user(tenant_id, reset_token, reset_url):
    """
    Celery task to send acceptance email to user with password reset link when application is approved.
    
    Args:
        tenant_id: ID of the Tenant instance
        reset_token: Password reset token
        reset_url: Full URL for password reset
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_acceptance_email_to_user for tenant {tenant_id}, using email backend: {email_backend}")
    _send_acceptance_email_to_user(tenant_id, reset_token, reset_url)


def _send_application_approval_notification_to_admin(tenant_id):
    """
    Internal function to send email notification to admin when application is approved.
    """
    from .models import Tenant
    
    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error(f"Tenant with ID {tenant_id} not found for approval notification.")
        return
        
    admin_emails = get_admin_emails()
    if not admin_emails:
        return
        
    subject = f'Application Approved: {tenant.name} - {tenant.property_unit}'
    
    admin_login_url = get_admin_login_url()
    
    plain_message = f"""
    Application Approved
    
    The application for {tenant.name} has been approved.
    
    Tenant: {tenant.name}
    Property Unit: {tenant.property_unit}
    Email: {tenant.email}
    Phone: {tenant.phone}
    
    Please proceed with lease generation if not already done.
    
    Log in to view: {admin_login_url}
    """
    
    # Use a simple HTML template or just plain text if no template exists
    # For now, we'll reuse application_notification structure or send as plain/simple HTML
    # Let's create a simple HTML message inline or use render_to_string if we had a template.
    # We'll stick to simple plain text for admin notifications to be safe, or reuse application_notification.
    
    # Reusing application_notification.html but with different title
    context = {
        'tenant': tenant,
        'property_unit': tenant.property_unit,
        'email': tenant.email,
        'phone': tenant.phone,
        'admin_login_url': admin_login_url,
        'title': 'Application Approved'
    }
    
    try:
        html_message = render_to_string('emails/application_notification.html', context)
    except:
        html_message = None
        
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=admin_emails,
        html_message=html_message,
        email_type=f"application approval admin notification (tenant {tenant.id})"
    )


@shared_task
def send_application_approval_notification_to_admin(tenant_id):
    """
    Celery task to send email notification to admin when application is approved.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_application_approval_notification_to_admin for tenant {tenant_id}, using email backend: {email_backend}")
    _send_application_approval_notification_to_admin(tenant_id)


# ==================== Maintenance Request Email Functions ====================

def _send_maintenance_ticket_notification_to_manager(maintenance_request_id):
    """
    Internal function to send email notification to manager when tenant submits maintenance ticket.
    """
    from .models import MaintenanceRequest
    
    try:
        maintenance_request = MaintenanceRequest.objects.select_related('tenant').get(id=maintenance_request_id)
    except MaintenanceRequest.DoesNotExist:
        logger.error(f"Maintenance request with ID {maintenance_request_id} not found for manager notification.")
        return
    
    admin_emails = list(get_admin_emails() or [])
    try:
        from .models import PropertyManagerProfile, Tenant
        from .permissions import filter_tenants_for_user

        tenant_qs = Tenant.objects.filter(id=maintenance_request.tenant_id)
        for profile in PropertyManagerProfile.objects.select_related('user'):
            mgr_email = (getattr(profile.user, 'email', '') or '').strip()
            if not mgr_email or mgr_email.lower() in {e.lower() for e in admin_emails}:
                continue
            if filter_tenants_for_user(tenant_qs, profile.user).exists():
                admin_emails.append(mgr_email)
    except Exception as e:
        logger.warning(f"Could not resolve property manager emails for maintenance request {maintenance_request_id}: {e}")
    if not admin_emails:
        logger.warning("No admin or manager emails configured for maintenance ticket notification.")
        return
    
    subject = f'New Maintenance Request: {maintenance_request.category} - {maintenance_request.tenant.name}'
    
    admin_login_url = get_admin_login_url()
    
    context = {
        'tenant': maintenance_request.tenant,
        'category': maintenance_request.category,
        'description': maintenance_request.description,
        'priority': maintenance_request.priority,
        'created_at': maintenance_request.created_at,
        'admin_login_url': admin_login_url,
    }
    
    html_message = render_to_string('emails/maintenance_ticket_submitted.html', context)
    plain_message = f"""
    New Maintenance Request Received
    
    Tenant: {maintenance_request.tenant.name}
    Property Unit: {maintenance_request.tenant.property_unit}
    Category: {maintenance_request.category}
    Priority: {maintenance_request.priority}
    Description: {maintenance_request.description}
    Submitted: {maintenance_request.created_at}
    
    Please log in to review and manage this request:
    {admin_login_url}
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=admin_emails,
        html_message=html_message,
        email_type=f"maintenance ticket notification email (request {maintenance_request.id})"
    )


@shared_task
def send_maintenance_ticket_notification_to_manager(maintenance_request_id):
    """
    Celery task to send email notification to manager when tenant submits maintenance ticket.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_maintenance_ticket_notification_to_manager for request {maintenance_request_id}, using email backend: {email_backend}")
    _send_maintenance_ticket_notification_to_manager(maintenance_request_id)


def _send_maintenance_ticket_confirmation_to_tenant(maintenance_request_id):
    """
    Internal function to send confirmation email to tenant when maintenance ticket is created.
    """
    from .models import MaintenanceRequest
    
    try:
        maintenance_request = MaintenanceRequest.objects.select_related('tenant').get(id=maintenance_request_id)
    except MaintenanceRequest.DoesNotExist:
        logger.error(f"Maintenance request with ID {maintenance_request_id} not found for tenant confirmation.")
        return
    
    if not maintenance_request.tenant.email:
        logger.warning(f"Tenant {maintenance_request.tenant.id} has no email address for maintenance confirmation.")
        return
    
    subject = f'Maintenance Request Confirmation - Ticket #{maintenance_request.id}'
    
    frontend_url = get_frontend_url()
    tenant_portal_url = f"{frontend_url.rstrip('/')}"
    
    context = {
        'tenant_name': maintenance_request.tenant.name,
        'ticket_id': maintenance_request.id,
        'category': maintenance_request.category,
        'description': maintenance_request.description,
        'priority': maintenance_request.priority,
        'status': maintenance_request.status,
        'created_at': maintenance_request.created_at,
        'tenant_portal_url': tenant_portal_url,
    }
    
    html_message = render_to_string('emails/maintenance_ticket_confirmation.html', context)
    plain_message = f"""
    Maintenance Request Confirmation
    
    Dear {maintenance_request.tenant.name},
    
    Your maintenance request has been submitted successfully.
    
    Ticket #: {maintenance_request.id}
    Category: {maintenance_request.category}
    Priority: {maintenance_request.priority}
    Status: {maintenance_request.status}
    Description: {maintenance_request.description}
    Submitted: {maintenance_request.created_at}
    
    You can track the status of your request in your tenant portal:
    {tenant_portal_url}
    
    Thank you,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[maintenance_request.tenant.email],
        html_message=html_message,
        email_type=f"maintenance ticket confirmation email (request {maintenance_request.id})"
    )


@shared_task
def send_maintenance_ticket_confirmation_to_tenant(maintenance_request_id):
    """
    Celery task to send confirmation email to tenant when maintenance ticket is created.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_maintenance_ticket_confirmation_to_tenant for request {maintenance_request_id}, using email backend: {email_backend}")
    _send_maintenance_ticket_confirmation_to_tenant(maintenance_request_id)


def _send_maintenance_status_update_to_tenant(maintenance_request_id, old_status, new_status, update_message=None):
    """
    Internal function to send email to tenant when maintenance ticket status changes.
    """
    from .models import MaintenanceRequest
    
    try:
        maintenance_request = MaintenanceRequest.objects.select_related('tenant').get(id=maintenance_request_id)
    except MaintenanceRequest.DoesNotExist:
        logger.error(f"Maintenance request with ID {maintenance_request_id} not found for status update email.")
        return
    
    if not maintenance_request.tenant.email:
        logger.warning(f"Tenant {maintenance_request.tenant.id} has no email address for maintenance status update.")
        return
    
    subject = f'Maintenance Request Status Update - Ticket #{maintenance_request.id}'
    
    frontend_url = get_frontend_url()
    tenant_portal_url = f"{frontend_url.rstrip('/')}"
    
    context = {
        'tenant_name': maintenance_request.tenant.name,
        'ticket_id': maintenance_request.id,
        'category': maintenance_request.category,
        'description': maintenance_request.description,
        'status': new_status,
        'assigned_to': maintenance_request.assigned_to,
        'update_message': update_message,
        'tenant_portal_url': tenant_portal_url,
    }
    
    html_message = render_to_string('emails/maintenance_status_update.html', context)
    plain_message = f"""
    Maintenance Request Status Update
    
    Dear {maintenance_request.tenant.name},
    
    Your maintenance request status has been updated.
    
    Ticket #: {maintenance_request.id}
    Category: {maintenance_request.category}
    Previous Status: {old_status}
    New Status: {new_status}
    """
    
    if update_message:
        plain_message += f"\nUpdate: {update_message}\n"
    
    if maintenance_request.assigned_to:
        plain_message += f"Assigned To: {maintenance_request.assigned_to}\n"
    
    plain_message += f"""
    You can view the full details in your tenant portal:
    {tenant_portal_url}
    
    Best regards,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[maintenance_request.tenant.email],
        html_message=html_message,
        email_type=f"maintenance status update email (request {maintenance_request.id})"
    )


@shared_task
def send_maintenance_status_update_to_tenant(maintenance_request_id, old_status, new_status, update_message=None):
    """
    Celery task to send email to tenant when maintenance ticket status changes.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_maintenance_status_update_to_tenant for request {maintenance_request_id}, using email backend: {email_backend}")
    _send_maintenance_status_update_to_tenant(maintenance_request_id, old_status, new_status, update_message)


def _send_maintenance_comment_notification_to_tenant(maintenance_request_id, comment_author, comment_message, comment_date):
    """
    Internal function to send email to tenant when manager adds a comment to maintenance ticket.
    """
    from .models import MaintenanceRequest
    
    try:
        maintenance_request = MaintenanceRequest.objects.select_related('tenant').get(id=maintenance_request_id)
    except MaintenanceRequest.DoesNotExist:
        logger.error(f"Maintenance request with ID {maintenance_request_id} not found for comment notification.")
        return
    
    if not maintenance_request.tenant.email:
        logger.warning(f"Tenant {maintenance_request.tenant.id} has no email address for maintenance comment notification.")
        return
    
    subject = f'New Comment on Maintenance Request - Ticket #{maintenance_request.id}'
    
    frontend_url = get_frontend_url()
    tenant_portal_url = f"{frontend_url.rstrip('/')}"
    
    context = {
        'tenant_name': maintenance_request.tenant.name,
        'ticket_id': maintenance_request.id,
        'category': maintenance_request.category,
        'description': maintenance_request.description,
        'status': maintenance_request.status,
        'comment_author': comment_author,
        'comment_message': comment_message,
        'comment_date': comment_date,
        'tenant_portal_url': tenant_portal_url,
    }
    
    html_message = render_to_string('emails/maintenance_comment_added.html', context)
    plain_message = f"""
    New Comment on Maintenance Request
    
    Dear {maintenance_request.tenant.name},
    
    A new comment has been added to your maintenance request.
    
    Ticket #: {maintenance_request.id}
    Category: {maintenance_request.category}
    Status: {maintenance_request.status}
    
    Comment from {comment_author} ({comment_date}):
    {comment_message}
    
    You can view and reply to comments in your tenant portal:
    {tenant_portal_url}
    
    Best regards,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[maintenance_request.tenant.email],
        html_message=html_message,
        email_type=f"maintenance comment notification email (request {maintenance_request.id})"
    )


@shared_task
def send_maintenance_comment_notification_to_tenant(maintenance_request_id, comment_author, comment_message, comment_date):
    """
    Celery task to send email to tenant when manager adds a comment to maintenance ticket.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_maintenance_comment_notification_to_tenant for request {maintenance_request_id}, using email backend: {email_backend}")
    _send_maintenance_comment_notification_to_tenant(maintenance_request_id, comment_author, comment_message, comment_date)


# ==================== Payment Email Functions ====================

def _send_payment_invoice_to_tenant(payment_id):
    """
    Internal function to send invoice email to tenant when payment is created.
    """
    from .models import Payment
    
    try:
        payment = Payment.objects.select_related('tenant').get(id=payment_id)
    except Payment.DoesNotExist:
        logger.error(f"Payment with ID {payment_id} not found for invoice email.")
        return
    
    if not payment.tenant.email:
        logger.warning(f"Tenant {payment.tenant.id} has no email address for payment invoice.")
        return
    
    subject = f'Payment Invoice - ${payment.amount} - {payment.type}'
    
    frontend_url = get_frontend_url()
    payment_url = f"{frontend_url.rstrip('/')}"
    
    context = {
        'tenant_name': payment.tenant.name,
        'amount': payment.amount,
        'payment_type': payment.type,
        'due_date': payment.date,
        'status': payment.status,
        'property_unit': payment.tenant.property_unit,
        'reference': payment.reference,
        'payment_url': payment_url,
    }
    
    html_message = render_to_string('emails/payment_invoice.html', context)
    plain_message = f"""
    Payment Invoice
    
    Dear {payment.tenant.name},
    
    A new invoice has been generated for your account.
    
    Amount: ${payment.amount}
    Payment Type: {payment.type}
    Due Date: {payment.date}
    Status: {payment.status}
    Property Unit: {payment.tenant.property_unit}
    """
    
    if payment.reference:
        plain_message += f"Reference: {payment.reference}\n"
    
    plain_message += f"""
    Please make your payment by the due date to avoid late fees.
    
    Pay online: {payment_url}
    
    Thank you,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[payment.tenant.email],
        html_message=html_message,
        email_type=f"payment invoice email (payment {payment.id})",
        related_model='payment',
        related_id=payment.id,
        tenant=payment.tenant,
    )


@shared_task
def send_payment_invoice_to_tenant(payment_id):
    """
    Celery task to send invoice email to tenant when payment is created.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_payment_invoice_to_tenant for payment {payment_id}, using email backend: {email_backend}")
    _send_payment_invoice_to_tenant(payment_id)


def _send_payment_reminder_to_tenant(payment_id):
    """
    Internal function to send reminder email to tenant for pending/overdue payments.
    """
    from .models import Payment
    from django.utils import timezone
    
    try:
        payment = Payment.objects.select_related('tenant').get(id=payment_id)
    except Payment.DoesNotExist:
        logger.error(f"Payment with ID {payment_id} not found for reminder email.")
        return
    
    if not payment.tenant.email:
        logger.warning(f"Tenant {payment.tenant.id} has no email address for payment reminder.")
        return
    
    is_overdue = payment.status == 'Overdue' or (payment.status == 'Pending' and payment.date < timezone.now().date())
    
    subject = f'Payment Reminder - ${payment.amount} - {payment.type}'
    if is_overdue:
        subject = f'⚠️ Overdue Payment - ${payment.amount} - {payment.type}'
    
    frontend_url = get_frontend_url()
    payment_url = f"{frontend_url.rstrip('/')}"
    
    context = {
        'tenant_name': payment.tenant.name,
        'amount': payment.amount,
        'payment_type': payment.type,
        'due_date': payment.date,
        'status': payment.status,
        'property_unit': payment.tenant.property_unit,
        'is_overdue': is_overdue,
        'payment_url': payment_url,
    }
    
    html_message = render_to_string('emails/payment_reminder.html', context)
    plain_message = f"""
    Payment Reminder
    
    Dear {payment.tenant.name},
    
    """
    
    if is_overdue:
        plain_message += "⚠️ This payment is OVERDUE. Please make payment as soon as possible to avoid additional fees.\n\n"
    else:
        plain_message += "This is a friendly reminder that you have a pending payment.\n\n"
    
    plain_message += f"""
    Amount: ${payment.amount}
    Payment Type: {payment.type}
    Due Date: {payment.date}
    Status: {payment.status}
    Property Unit: {payment.tenant.property_unit}
    
    Please make your payment: {payment_url}
    
    Thank you,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[payment.tenant.email],
        html_message=html_message,
        email_type=f"payment reminder email (payment {payment.id})",
        related_model='payment',
        related_id=payment.id,
        tenant=payment.tenant,
    )


@shared_task
def send_payment_reminder_to_tenant(payment_id):
    """
    Celery task to send reminder email to tenant for pending/overdue payments.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_payment_reminder_to_tenant for payment {payment_id}, using email backend: {email_backend}")
    _send_payment_reminder_to_tenant(payment_id)


def _send_payment_receipt_to_tenant(payment_id):
    """
    Internal function to send receipt email to tenant when payment status changes to 'Paid'.
    """
    from .models import Payment
    
    try:
        payment = Payment.objects.select_related('tenant').get(id=payment_id)
    except Payment.DoesNotExist:
        logger.error(f"Payment with ID {payment_id} not found for receipt email.")
        return
    
    if not payment.tenant.email:
        logger.warning(f"Tenant {payment.tenant.id} has no email address for payment receipt.")
        return
    
    subject = f'Payment Receipt - ${payment.amount} - {payment.type}'
    
    context = {
        'tenant_name': payment.tenant.name,
        'amount': payment.amount,
        'payment_type': payment.type,
        'payment_date': payment.date,
        'payment_method': payment.method,
        'property_unit': payment.tenant.property_unit,
        'reference': payment.reference,
        'status': payment.status,
    }
    
    html_message = render_to_string('emails/payment_receipt.html', context)
    plain_message = f"""
    Payment Receipt
    
    Dear {payment.tenant.name},
    
    Thank you for your payment!
    
    Amount: ${payment.amount}
    Payment Type: {payment.type}
    Payment Date: {payment.date}
    Payment Method: {payment.method}
    Property Unit: {payment.tenant.property_unit}
    Status: {payment.status}
    """
    
    if payment.reference:
        plain_message += f"Transaction Reference: {payment.reference}\n"
    
    plain_message += """
    A PDF receipt is attached. You can also re-download it anytime from your tenant portal Payments tab.
    
    Thank you,
    Neela Property Management Team
    """

    pdf_bytes = None
    try:
        from .payment_documents import build_payment_pdf
        pdf_bytes, _kind = build_payment_pdf(payment)
    except Exception as e:
        logger.warning('Could not build receipt PDF for payment %s: %s', payment_id, e)

    if pdf_bytes:
        from django.core.mail import EmailMultiAlternatives

        is_valid, error_msg = validate_email_config()
        if not is_valid:
            logger.error('Cannot send payment receipt: %s', error_msg)
            _record_email_delivery(
                email_type=f'payment receipt email (payment {payment.id})',
                subject=subject,
                recipient_list=[payment.tenant.email],
                status='failed',
                error_message=error_msg,
                related_model='payment',
                related_id=payment.id,
                tenant=payment.tenant,
            )
            return
        msg = EmailMultiAlternatives(
            subject=subject,
            body=plain_message,
            from_email=settings.DEFAULT_FROM_EMAIL,
            to=[payment.tenant.email],
        )
        msg.attach_alternative(html_message, 'text/html')
        msg.attach(f'receipt_{payment.id}.pdf', pdf_bytes, 'application/pdf')
        try:
            sent = msg.send(fail_silently=False)
            _record_email_delivery(
                email_type=f'payment receipt email (payment {payment.id})',
                subject=subject,
                recipient_list=[payment.tenant.email],
                status='sent' if sent else 'failed',
                error_message='' if sent else 'send returned 0',
                related_model='payment',
                related_id=payment.id,
                tenant=payment.tenant,
            )
        except Exception as e:
            logger.error('Receipt email with PDF failed: %s', e)
            _record_email_delivery(
                email_type=f'payment receipt email (payment {payment.id})',
                subject=subject,
                recipient_list=[payment.tenant.email],
                status='failed',
                error_message=str(e)[:500],
                related_model='payment',
                related_id=payment.id,
                tenant=payment.tenant,
            )
        return

    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[payment.tenant.email],
        html_message=html_message,
        email_type=f"payment receipt email (payment {payment.id})",
        related_model='payment',
        related_id=payment.id,
        tenant=payment.tenant,
    )


@shared_task
def send_payment_receipt_to_tenant(payment_id):
    """
    Celery task to send receipt email to tenant when payment status changes to 'Paid'.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_payment_receipt_to_tenant for payment {payment_id}, using email backend: {email_backend}")
    _send_payment_receipt_to_tenant(payment_id)


def _send_payment_confirmation_to_tenant(payment_id):
    """
    Internal function to send confirmation email to tenant when payment is submitted.
    """
    from .models import Payment
    
    try:
        payment = Payment.objects.select_related('tenant').get(id=payment_id)
    except Payment.DoesNotExist:
        logger.error(f"Payment with ID {payment_id} not found for confirmation email.")
        return
    
    if not payment.tenant.email:
        logger.warning(f"Tenant {payment.tenant.id} has no email address for payment confirmation.")
        return
    
    subject = f'Payment Confirmation - ${payment.amount} - {payment.type}'
    
    context = {
        'tenant_name': payment.tenant.name,
        'amount': payment.amount,
        'payment_type': payment.type,
        'payment_method': payment.method,
        'property_unit': payment.tenant.property_unit,
        'reference': payment.reference,
    }
    
    html_message = render_to_string('emails/payment_confirmation.html', context)
    plain_message = f"""
    Payment Confirmation
    
    Dear {payment.tenant.name},
    
    Your payment has been submitted and is being processed.
    
    Amount: ${payment.amount}
    Payment Type: {payment.type}
    Payment Method: {payment.method}
    Property Unit: {payment.tenant.property_unit}
    """
    
    if payment.reference:
        plain_message += f"Transaction Reference: {payment.reference}\n"
    
    plain_message += """
    You will receive a receipt via email once the payment is confirmed.
    
    Thank you,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[payment.tenant.email],
        html_message=html_message,
        email_type=f"payment confirmation email (payment {payment.id})"
    )


@shared_task
def send_payment_confirmation_to_tenant(payment_id):
    """
    Celery task to send confirmation email to tenant when payment is submitted.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_payment_confirmation_to_tenant for payment {payment_id}, using email backend: {email_backend}")
    _send_payment_confirmation_to_tenant(payment_id)


# ==================== Lease Email Functions ====================

def _send_lease_ready_for_signing(legal_document_id, token=None):
    """
    Send email to tenant when their lease is ready to sign in-house.
    token: UUID string from LeaseSigningToken — builds a direct sign link.

    Raises RuntimeError if the tenant has no email or delivery fails.
    Returns the recipient email address on success.
    """
    from .models import LegalDocument

    try:
        legal_doc = LegalDocument.objects.select_related('tenant').get(id=legal_document_id)
    except LegalDocument.DoesNotExist:
        logger.error(f"Legal document with ID {legal_document_id} not found for lease ready email.")
        raise RuntimeError(f"Lease document {legal_document_id} not found.")

    recipient = (legal_doc.tenant.email or '').strip()
    if not recipient:
        logger.warning(f"Tenant {legal_doc.tenant.id} has no email address for lease ready email.")
        raise RuntimeError(
            f"Cannot send lease: {legal_doc.tenant.name} has no email address on file. "
            "Update the application email and try again."
        )

    if token:
        signing_url = build_lease_signing_url(str(token))
    else:
        # Fallback: send tenant to the login page with instructions
        signing_url = get_tenant_login_url()

    subject = f'Your Lease Agreement is Ready to Sign – {legal_doc.tenant.property_unit}'

    context = {
        'tenant_name': legal_doc.tenant.name,
        'property_unit': legal_doc.tenant.property_unit,
        'lease_type': legal_doc.type,
        'rent_amount': legal_doc.tenant.rent_amount,
        'signing_url': signing_url,
        'cta_style': EMAIL_CTA_STYLE,
    }

    html_message = render_to_string('emails/lease_ready_for_signing.html', context)
    plain_message = f"""Your Lease Agreement is Ready to Sign

Dear {legal_doc.tenant.name},

Your lease agreement for {legal_doc.tenant.property_unit} has been prepared and is ready for your review and signature.

Please click the link below to review and sign your lease. No login is required — the link is unique to you.

Sign your lease: {signing_url}

This link expires in 7 days. If it expires, please contact your property manager.

Best regards,
Neela Property Management Team
"""

    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[recipient],
        html_message=html_message,
        email_type=f"lease ready email (document {legal_doc.id})",
        raise_on_failure=True,
        # Keep raw hrefs — ESP click wrappers strip path/query tokens for some inboxes.
        track_clicks=False,
    )
    return recipient


@shared_task
def send_lease_ready_for_signing(legal_document_id, token=None):
    """
    Celery task to send email to tenant when lease is ready for in-house signing.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_lease_ready_for_signing for document {legal_document_id}, using email backend: {email_backend}")
    _send_lease_ready_for_signing(legal_document_id, token=token)


def _send_lease_signed_confirmation(legal_document_id):
    """
    Internal function to send email to tenant and manager when lease is signed.
    Always includes account setup link + absolute signed-PDF download link.
    """
    from .lease_signing import create_lease_download_token
    from .models import LegalDocument
    from accounts.user_service import create_user_from_tenant, generate_password_reset_token, get_password_reset_url
    
    try:
        legal_doc = LegalDocument.objects.select_related('tenant').get(id=legal_document_id)
    except LegalDocument.DoesNotExist:
        logger.error(f"Legal document with ID {legal_document_id} not found for signed confirmation email.")
        return
    
    # Notify admin + assigned property managers (final signed packet)
    staff_recipients = merge_email_recipients(
        get_admin_emails(),
        get_manager_emails_for_tenant(legal_doc.tenant),
    )
    if staff_recipients:
        admin_subject = (
            f'ACTION: Finalize Move-In — {legal_doc.tenant.name} '
            f'({legal_doc.tenant.property_unit})'
        )
        
        admin_plain_message = f"""
        Lease Agreement Fully Signed — Finalize Move-In

        The lease agreement has been signed by both parties.
        Application status is now Approved.

        Tenant: {legal_doc.tenant.name}
        Property Unit: {legal_doc.tenant.property_unit}
        Signed Date: {legal_doc.signed_at or legal_doc.created_at}

        Next step: open Applications in the portal and use Finalize Move-In
        when the tenant is ready to become an Active resident.

        Log in: {get_frontend_url()}/portal/#tenants
        """
        
        send_email_with_logging(
            subject=admin_subject,
            message=admin_plain_message,
            from_email=settings.DEFAULT_FROM_EMAIL,
            recipient_list=staff_recipients,
            email_type=f"lease signed admin notification (document {legal_doc.id})"
        )

    recipient = (legal_doc.tenant.email or '').strip()
    if not recipient:
        logger.warning(f"Tenant {legal_doc.tenant.id} has no email address for lease signed confirmation.")
        return
    
    subject = f'Lease Signed - Confirmation - {legal_doc.tenant.property_unit}'

    # Always create/ensure user + password setup link after full execution
    setup_url = None
    try:
        user, created = create_user_from_tenant(legal_doc.tenant)
        # Always include a fresh setup/reset link so the confirmation email is actionable
        token, uidb64 = generate_password_reset_token(user)
        setup_url = get_password_reset_url(uidb64, token, get_frontend_url())
        logger.info(
            "Generated setup URL for tenant %s in confirmation email (created=%s, has_password=%s)",
            legal_doc.tenant.id,
            created,
            user.has_usable_password(),
        )
    except Exception as e:
        logger.error(
            f"Error generating setup URL for tenant {legal_doc.tenant.id}: {e}",
            exc_info=True,
        )

    # Absolute PDF URL with download token (relative /api/... links fail in email clients)
    signed_pdf_url = None
    try:
        dl_token = create_lease_download_token(legal_doc, days=30)
        signed_pdf_url = (
            f"{get_backend_public_url()}/api/legal-documents/{legal_doc.id}/pdf/"
            f"?token={dl_token.token}"
        )
        # Keep a usable absolute URL on the document for later portal/email reuse
        legal_doc.signed_pdf_url = signed_pdf_url
        legal_doc.save(update_fields=['signed_pdf_url'])
    except Exception as e:
        logger.error(
            f"Error creating download link for document {legal_doc.id}: {e}",
            exc_info=True,
        )
        # Fallback: site-relative path won't work in most mail clients, but keep something
        if legal_doc.signed_pdf_url and str(legal_doc.signed_pdf_url).startswith('http'):
            signed_pdf_url = legal_doc.signed_pdf_url

    context = {
        'tenant_name': legal_doc.tenant.name,
        'property_unit': legal_doc.tenant.property_unit,
        'signed_date': legal_doc.signed_at or legal_doc.created_at,
        'lease_start': legal_doc.tenant.lease_start,
        'lease_end': legal_doc.tenant.lease_end,
        'signed_pdf_url': signed_pdf_url,
        'setup_url': setup_url,
        'cta_style': EMAIL_CTA_STYLE,
    }
    
    html_message = render_to_string('emails/lease_signed_confirmation.html', context)
    plain_message = f"""
        Lease Signed - Confirmation
        
        Dear {legal_doc.tenant.name},
        
        Congratulations! Your lease agreement has been successfully signed by all parties.
        
        Property Unit: {legal_doc.tenant.property_unit}
        Signed Date: {legal_doc.signed_at or legal_doc.created_at}
        """
    
    if legal_doc.tenant.lease_start:
        plain_message += f"Lease Start: {legal_doc.tenant.lease_start}\n"
    if legal_doc.tenant.lease_end:
        plain_message += f"Lease End: {legal_doc.tenant.lease_end}\n"
    
    plain_message += """
        A copy of your signed lease agreement has been saved to your account.
        """
    
    if setup_url:
        plain_message += f"""
            
            To access your tenant portal and view your lease, please set up your password using the link below:
            {setup_url}
            """
    if signed_pdf_url:
        plain_message += f"""
            
            Download your signed lease:
            {signed_pdf_url}
            """

    plain_message += """
        Welcome! We're excited to have you as a tenant.
        
        Best regards,
        Neela Property Management Team
        """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[recipient],
        html_message=html_message,
        email_type=f"lease signed confirmation email (document {legal_doc.id})",
        raise_on_failure=True,
    )


def _send_landlord_lease_ready_to_sign(legal_document_id: int, token: str | None = None):
    """
    Notify landlord/admin that the tenant has signed and they must counter-sign.
    Includes a one-time signing link when `token` is provided.
    """
    from .models import LegalDocument

    try:
        legal_doc = LegalDocument.objects.select_related('tenant').get(id=legal_document_id)
    except LegalDocument.DoesNotExist:
        logger.error(f"Legal document with ID {legal_document_id} not found for landlord signing notification.")
        return

    recipients = merge_email_recipients(
        [(getattr(settings, 'LANDLORD_EMAIL', None) or '').strip()] if (getattr(settings, 'LANDLORD_EMAIL', None) or '').strip() else get_admin_emails(),
        get_manager_emails_for_tenant(legal_doc.tenant),
    )

    if not recipients:
        logger.warning("No landlord/admin/manager emails configured; cannot send signing notification.")
        return

    signing_url = None
    if token:
        signing_url = build_lease_signing_url(str(token))

    subject = (
        f"[Neela Capital] Signature needed — "
        f"{legal_doc.tenant.name} · {legal_doc.tenant.property_unit}"
    )

    message = f"""
Tenant Signed — Counter-Signature Required

{legal_doc.tenant.name} has signed the lease for {legal_doc.tenant.property_unit}.

Their signature is already on the document. Open the link below to review the tenant-signed lease and complete the remaining signature.

"""
    if signing_url:
        message += f"Review & sign:\n{signing_url}\n\n"
    else:
        message += "Open the portal lease for this applicant to complete the remaining signature.\n\n"

    message += """Only after this signature is complete will both parties be marked done and the tenant receive their account setup email.

Thanks,
Neela Property Management Team
"""

    html_message = f"""
    <p><strong>{legal_doc.tenant.name}</strong> has signed the lease for <strong>{legal_doc.tenant.property_unit}</strong>.</p>
    <p>Their signature is already on the document. Please review it and complete the remaining signature.</p>
    """
    if signing_url:
        html_message += f"""
        <p style="margin:24px 0;">
          <a href="{signing_url}" style="{EMAIL_CTA_STYLE}">
            Review &amp; Complete Signature
          </a>
        </p>
        <p style="color:#64748b;font-size:13px;">Or open this link:<br>
          <a href="{signing_url}" style="color:#0f172a;word-break:break-all;">{signing_url}</a>
        </p>
        """
    html_message += """
    <p>Only after this signature is complete will both parties be marked done and the tenant receive their account setup email.</p>
    """

    send_email_with_logging(
        subject=subject,
        message=message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=recipients,
        html_message=html_message,
        email_type=f"landlord signing notification (document {legal_doc.id})",
        track_clicks=False,
    )


def _send_admin_lease_sent_counter_sign_notice(legal_document_id: int):
    """Remind admin that after the tenant signs they must check email to counter-sign."""
    from .models import LegalDocument

    try:
        legal_doc = LegalDocument.objects.select_related('tenant').get(id=legal_document_id)
    except LegalDocument.DoesNotExist:
        return

    recipients = merge_email_recipients(
        get_admin_emails(),
        get_manager_emails_for_tenant(legal_doc.tenant),
    )
    if not recipients:
        return

    subject = (
        f"[Neela Capital] Lease sent to tenant — counter-sign next "
        f"({legal_doc.tenant.name} · {legal_doc.tenant.property_unit})"
    )
    message = f"""
Lease Sent to Tenant

The lease for {legal_doc.tenant.name} ({legal_doc.tenant.property_unit}) was emailed for signature.

What happens next:
1. Tenant signs via their email link.
2. You will receive a separate email with a signing link to complete the remaining signature.
3. After that signature, both parties are complete, the application is approved in the system, and the tenant gets their account setup email.
4. Then use Finalize Move-In when they are ready to move in.

Please watch your inbox for the signature request after the tenant signs.
"""
    send_email_with_logging(
        subject=subject,
        message=message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=recipients,
        email_type=f"admin lease sent counter-sign notice (document {legal_doc.id})",
    )


@shared_task
def send_landlord_lease_ready_to_sign(legal_document_id: int, token: str | None = None):
    """
    Celery task to notify landlord/admin to sign after tenant has signed.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(
        f"Celery task executing: send_landlord_lease_ready_to_sign for document {legal_document_id}, using email backend: {email_backend}"
    )
    _send_landlord_lease_ready_to_sign(legal_document_id, token=token)


def _send_occupant_lease_ready_for_signing(legal_document_id: int, token: str | None = None):
    """
    Email the adult occupant when it is their turn to sign the lease.
    """
    from .lease_signing import first_adult_occupant
    from .models import LegalDocument

    try:
        legal_doc = LegalDocument.objects.select_related('tenant').get(id=legal_document_id)
    except LegalDocument.DoesNotExist:
        logger.error(f"Legal document with ID {legal_document_id} not found for occupant signing email.")
        raise RuntimeError(f"Lease document {legal_document_id} not found.")

    occ = first_adult_occupant(legal_doc.tenant) or {}
    recipient = (occ.get('email') or '').strip()
    occupant_name = (occ.get('name') or 'Occupant').strip()
    if not recipient:
        raise RuntimeError(
            f"Cannot send occupant signing email: no adult occupant email on file for {legal_doc.tenant.name}."
        )

    if not token:
        raise RuntimeError("Occupant signing token is required.")

    signing_url = build_lease_signing_url(str(token))
    subject = f'Please Sign the Lease – {legal_doc.tenant.property_unit}'

    plain_message = f"""Lease Agreement — Occupant Signature Needed

Dear {occupant_name},

{legal_doc.tenant.name} has signed the lease for {legal_doc.tenant.property_unit}.
As an adult occupant listed on the lease, please review and sign as well.

Sign here (no login required): {signing_url}

This link expires in 7 days. If it expires, contact the property manager.

Best regards,
Neela Property Management Team
"""

    html_message = f"""
    <p>Dear <strong>{occupant_name}</strong>,</p>
    <p><strong>{legal_doc.tenant.name}</strong> has signed the lease for
    <strong>{legal_doc.tenant.property_unit}</strong>. As an adult occupant listed
    on the lease, please review and add your signature.</p>
    <p style="margin:24px 0;">
      <a href="{signing_url}" style="{EMAIL_CTA_STYLE}">
        Review &amp; Sign Lease
      </a>
    </p>
    <p style="color:#64748b;font-size:13px;">Or open this link:<br>
      <a href="{signing_url}" style="color:#0f172a;word-break:break-all;">{signing_url}</a>
    </p>
    <p>This link expires in 7 days.</p>
    """

    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[recipient],
        html_message=html_message,
        email_type=f"occupant lease ready email (document {legal_doc.id})",
        raise_on_failure=True,
        track_clicks=False,
    )
    return recipient


@shared_task
def send_occupant_lease_ready_for_signing(legal_document_id: int, token: str | None = None):
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(
        f"Celery task executing: send_occupant_lease_ready_for_signing for document {legal_document_id}, using email backend: {email_backend}"
    )
    _send_occupant_lease_ready_for_signing(legal_document_id, token=token)


@shared_task
def send_admin_lease_sent_counter_sign_notice(legal_document_id: int):
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(
        f"Celery task executing: send_admin_lease_sent_counter_sign_notice for document {legal_document_id}, using email backend: {email_backend}"
    )
    _send_admin_lease_sent_counter_sign_notice(legal_document_id)



@shared_task
def send_lease_signed_confirmation(legal_document_id):
    """
    Celery task to send email to tenant when lease is signed.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_lease_signed_confirmation for document {legal_document_id}, using email backend: {email_backend}")
    _send_lease_signed_confirmation(legal_document_id)


def _payment_pay_to_email() -> str:
    from .payment_info import zelle_email
    return zelle_email()


PAYMENT_DETAIL_FIELDS = (
    'subject', 'tenant_name', 'property', 'rent', 'deposit', 'lease_start',
    'rent_due', 'pay_to', 'memo', 'methods', 'note', 'company',
)


def payment_details_defaults(tenant) -> dict:
    """Editable draft of the payment-details email shown to staff before sending."""
    from .payment_info import zelle_email, zelle_name

    company = getattr(settings, 'PROPERTY_MANAGER_NAME', None) or 'Neela Capital'
    pay_to = zelle_email()
    zelle_who = zelle_name()
    portal_url = f"{get_frontend_url()}/tenant"
    return {
        'subject': f'Payment Details — {tenant.property_unit}',
        'tenant_name': tenant.name or '',
        'property': tenant.property_unit or '',
        'rent': f"{float(tenant.rent_amount or 0):,.2f}",
        'deposit': f"{float(tenant.deposit or 0):,.2f}",
        'lease_start': tenant.lease_start.strftime('%m/%d/%Y') if tenant.lease_start else 'TBD',
        'rent_due': '1st of each month',
        'pay_to': pay_to,
        'memo': f'Rent - {tenant.property_unit}',
        'methods': '\n'.join([
            f'PRIMARY — Zelle to {pay_to} ({zelle_who})',
            f'Tenant portal (upload proof after paying): {portal_url}',
            'Cash, check, or money order only if arranged with your property manager',
        ]),
        'note': (
            'Please pay by Zelle first using the details above. '
            'After you pay, upload proof of payment in the tenant portal so we can confirm receipt.'
        ),
        'company': company,
    }


def _money_text(value: str) -> str:
    v = (value or '').strip().lstrip('$').strip()
    return f'${v}' if v else ''


def _send_lease_payment_details_to_tenant(tenant_id, overrides=None):
    """Email tenant rent/deposit/payment instructions after lease is fully signed."""
    from html import escape
    from .models import Tenant

    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error(f"Tenant {tenant_id} not found for payment-details email.")
        return

    if not tenant.email:
        raise RuntimeError('Tenant has no email on file.')

    d = payment_details_defaults(tenant)
    for key in PAYMENT_DETAIL_FIELDS:
        if isinstance(overrides, dict) and isinstance(overrides.get(key), str):
            d[key] = overrides[key].strip()

    methods = [m.strip(' •-\t') for m in (d['methods'] or '').splitlines() if m.strip(' •-\t')]
    rows = [
        ('Property', d['property'], True),
        ('Monthly rent', _money_text(d['rent']), True),
        ('Deposit', _money_text(d['deposit']), True),
        ('Lease start', d['lease_start'], False),
        ('Rent due', d['rent_due'], False),
        ('Zelle (primary)', d['pay_to'], True),
        ('Payment memo', d['memo'], False),
    ]
    rows = [r for r in rows if r[1]]
    subject = d['subject'] or f'Payment Details — {tenant.property_unit}'
    company = d['company'] or 'Neela Capital'
    name = d['tenant_name'] or tenant.name

    plain_rows = '\n'.join(f'{label}: {val}' for label, val, _ in rows)
    plain_methods = '\n'.join(f'• {m}' for m in methods)
    plain = f"""Hello {name},

Your lease for {d['property']} is fully signed. Here are your payment details:

{plain_rows}
"""
    if methods:
        plain += f"\nHow to pay:\n{plain_methods}\n"
    if d['note']:
        plain += f"\n{d['note']}\n"
    plain += f"\nQuestions? Reply to this email or contact {company}.\n\nThank you,\n{company}\n"

    cell = 'padding:8px;border:1px solid #e2e8f0;'
    html_rows = ''.join(
        f'<tr><td style="{cell}">{escape(label)}</td><td style="{cell}">'
        + (f'<strong>{escape(val)}</strong>' if bold else escape(val))
        + '</td></tr>'
        for label, val, bold in rows
    )
    html_methods = ''.join(f'<li>{escape(m)}</li>' for m in methods)
    html_note = ''.join(f'<p>{escape(p)}</p>' for p in d['note'].splitlines() if p.strip()) if d['note'] else ''
    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a;">
      <h2 style="margin:0 0 12px;">Payment details for your lease</h2>
      <p>Hello {escape(name)},</p>
      <p>Your lease for <strong>{escape(d['property'])}</strong> is fully signed. Please use the details below for rent payments.</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;">{html_rows}</table>
      {f'<h3 style="margin:20px 0 8px;">How to pay</h3><ul>{html_methods}</ul>' if methods else ''}
      {html_note}
      <p style="color:#64748b;font-size:13px;">— {escape(company)}</p>
    </div>
    """
    send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[tenant.email],
        html_message=html,
        email_type=f"lease payment details to tenant {tenant.id}",
        raise_on_failure=True,
    )


def _send_payment_details_shared_staff_notice(tenant_id, shared_by: str = ''):
    """Remind landlord + property manager that payment details were shared with the tenant."""
    from .models import Tenant

    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error(f"Tenant {tenant_id} not found for payment-details staff notice.")
        return

    recipients = merge_email_recipients(
        get_admin_emails(),
        get_manager_emails_for_tenant(tenant),
        [(getattr(settings, 'LANDLORD_EMAIL', None) or '').strip()] if (getattr(settings, 'LANDLORD_EMAIL', None) or '').strip() else [],
    )
    if not recipients:
        logger.warning('No landlord/PM recipients for payment-details staff notice.')
        return

    rent = float(tenant.rent_amount or 0)
    deposit = float(tenant.deposit or 0)
    who = (shared_by or 'Property manager').strip()
    subject = f'Reminder: Payment details shared — {tenant.name} — {tenant.property_unit}'
    plain = f"""Payment details were shared with the tenant.

Shared by: {who}
Tenant: {tenant.name} ({tenant.email or 'no email'})
Property: {tenant.property_unit}
Monthly rent: ${rent:,.2f}
Deposit: ${deposit:,.2f}

The tenant received an email with rent amount, deposit, due date, and how to pay.
Please follow up if first payment or deposit is still outstanding.

Portal: {get_frontend_url()}
"""
    send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=recipients,
        email_type=f"payment details shared staff notice tenant {tenant.id}",
    )


def send_lease_payment_details_to_tenant(tenant_id, overrides=None):
    _send_lease_payment_details_to_tenant(tenant_id, overrides=overrides)


def send_payment_details_shared_staff_notice(tenant_id, shared_by: str = ''):
    _send_payment_details_shared_staff_notice(tenant_id, shared_by=shared_by)


# ==================== Application Decline Email Function ====================

def _send_application_declined_email_to_user(tenant_id):
    """
    Internal function to send email to user when application is declined.
    """
    from .models import Tenant
    
    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error(f"Tenant with ID {tenant_id} not found for declined email.")
        return
    
    if not tenant.email:
        logger.warning(f"Tenant {tenant.id} has no email address for declined email.")
        return
    
    subject = 'Application Update - ' + tenant.property_unit
    
    context = {
        'tenant_name': tenant.name,
        'property_unit': tenant.property_unit,
        'application_date': tenant.created_at if hasattr(tenant, 'created_at') else None,
    }
    
    html_message = render_to_string('emails/application_declined.html', context)
    plain_message = f"""
    Application Update
    
    Dear {tenant.name},
    
    Thank you for your interest in {tenant.property_unit}. After careful review of your application, we regret to inform you that we are unable to proceed with your application at this time.
    
    We appreciate the time you took to submit your application. If you have any questions about this decision, please feel free to contact our office.
    
    We wish you the best in your search for housing.
    
    Best regards,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[tenant.email],
        html_message=html_message,
        email_type=f"application declined email (tenant {tenant.id})"
    )


@shared_task
def send_application_declined_email_to_user(tenant_id):
    """
    Celery task to send email to user when application is declined.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_application_declined_email_to_user for tenant {tenant_id}, using email backend: {email_backend}")
    _send_application_declined_email_to_user(tenant_id)


# ==================== Notice Email Function ====================

def _send_notice_to_tenant(legal_document_id, pdf_path=None, pdf_bytes_b64=None):
    """
    Internal function to send notice email to tenant with PDF attachment.
    """
    from .models import LegalDocument
    
    try:
        legal_doc = LegalDocument.objects.select_related('tenant').get(id=legal_document_id)
    except LegalDocument.DoesNotExist:
        logger.error(f"Legal document with ID {legal_document_id} not found for notice email.")
        return
    
    # Refresh tenant from database to get the latest email address
    legal_doc.tenant.refresh_from_db()
    
    if not legal_doc.tenant.email:
        logger.warning(f"Tenant {legal_doc.tenant.id} has no email address for notice email.")
        return
    
    subject = f'Legal Notice - {legal_doc.type} - {legal_doc.tenant.property_unit}'
    
    context = {
        'tenant_name': legal_doc.tenant.name,
        'notice_type': legal_doc.type,
        'property_unit': legal_doc.tenant.property_unit,
        'sent_date': legal_doc.created_at,
    }
    
    html_message = render_to_string('emails/notice_sent.html', context)
    plain_message = f"""
    Legal Notice
    
    Dear {legal_doc.tenant.name},
    
    A legal notice has been sent to you regarding your tenancy.
    
    Notice Type: {legal_doc.type}
    Property Unit: {legal_doc.tenant.property_unit}
    Date Sent: {legal_doc.created_at}
    
    A PDF copy of this notice is attached to this email. Please review it carefully and take any required action within the specified timeframe.
    
    If you have any questions about this notice, please contact the property management office immediately.
    
    Best regards,
    Neela Property Management Team
    """
    
    # Validate email configuration
    is_valid, error_msg = validate_email_config()
    if not is_valid:
        logger.error(f"Cannot send notice email: {error_msg}")
        return
    
    # Log email attempt
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Attempting to send notice email to {legal_doc.tenant.email} using {email_backend}")
    
    # Use fail_silently=False in DEBUG mode to catch errors, True in production
    fail_silently = not getattr(settings, 'DEBUG', False)
    
    try:
        email = EmailMultiAlternatives(
            subject=subject,
            body=plain_message,
            from_email=settings.DEFAULT_FROM_EMAIL,
            to=[legal_doc.tenant.email],
        )
        email.attach_alternative(html_message, "text/html")
        
        # Attach PDF if available.
        # Prefer pdf_bytes_b64 (avoids fetching from remote storage like Cloudinary).
        if pdf_bytes_b64:
            try:
                import base64
                pdf_content = base64.b64decode(pdf_bytes_b64.encode("utf-8"))
                email.attach(
                    filename=f"notice_{legal_doc.id}.pdf",
                    content=pdf_content,
                    mimetype='application/pdf'
                )
                logger.info(f"Attached PDF from provided bytes for document {legal_doc.id}")
            except Exception as e:
                logger.warning(f"Could not attach PDF bytes to notice email: {e}")
        # Fallback to stored file (may fail if storage requires signed/auth URL)
        elif legal_doc.pdf_file:
            try:
                # Read file content and attach as bytes (works with SendGrid backend)
                legal_doc.pdf_file.open('rb')
                try:
                    pdf_content = legal_doc.pdf_file.read()
                finally:
                    legal_doc.pdf_file.close()
                email.attach(
                    filename=os.path.basename(legal_doc.pdf_file.name),
                    content=pdf_content,
                    mimetype='application/pdf'
                )
                logger.info(f"Attached PDF: {legal_doc.pdf_file.name}")
            except Exception as e:
                logger.warning(f"Could not attach PDF to notice email: {e}")
        elif pdf_path:
            try:
                with open(pdf_path, 'rb') as f:
                    pdf_content = f.read()
                email.attach(
                    filename=os.path.basename(pdf_path),
                    content=pdf_content,
                    mimetype='application/pdf'
                )
                logger.info(f"Attached PDF: {pdf_path}")
            except Exception as e:
                logger.warning(f"Could not attach PDF to notice email: {e}")
        
        result = email.send(fail_silently=fail_silently)
        
        if result > 0:
            logger.info(f"Notice email sent successfully to {legal_doc.tenant.email} for document {legal_doc.id} (sent {result} email(s))")
        else:
            logger.error(f"Failed to send notice email: EmailMessage.send returned {result} (0 indicates failure)")
    except Exception as e:
        logger.error(f"Error sending notice email to tenant {legal_doc.tenant.email} for document {legal_doc.id}: {e}", exc_info=True)


@shared_task
def send_notice_to_tenant(legal_document_id, pdf_path=None, pdf_bytes_b64=None):
    """
    Celery task to send notice email to tenant with PDF attachment.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_notice_to_tenant for document {legal_document_id}, using email backend: {email_backend}")
    _send_notice_to_tenant(legal_document_id, pdf_path, pdf_bytes_b64)


# ==================== Application Received Email Function ====================

def _send_application_received_email_to_tenant(tenant_id):
    """
    Internal function to send email to tenant when application is received.
    """
    from .models import Tenant
    
    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error(f"Tenant with ID {tenant_id} not found for application received email.")
        return
    
    if not tenant.email:
        logger.warning(f"Tenant {tenant.id} has no email address for application received email.")
        return
    
    from .property_units_service import tenant_property_display_label
    property_label = tenant_property_display_label(tenant)

    subject = f'Application Received - {property_label}'
    
    context = {
        'tenant': tenant,
        'property_unit': property_label,
    }
    
    html_message = render_to_string('emails/application_received.html', context)
    plain_message = f"""
    Application Received
    
    Dear {tenant.name},
    
    Thank you for submitting your application. We have successfully received your details and our team will review them shortly.
    
    Property: {property_label}
    Date Submitted: {tenant.created_at if hasattr(tenant, 'created_at') else 'Today'}
    Status: Under Review
    
    We will contact you if we need any additional information. You will receive another email once a decision has been made on your application.
    
    If you have any questions in the meantime, please don't hesitate to contact us.
    
    Best regards,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[tenant.email],
        html_message=html_message,
        email_type=f"application received email (tenant {tenant.id})"
    )


@shared_task
def send_application_received_email_to_tenant(tenant_id):
    """
    Celery task to send email to tenant when application is received.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_application_received_email_to_tenant for tenant {tenant_id}, using email backend: {email_backend}")
    _send_application_received_email_to_tenant(tenant_id)


# ==================== Lease Renewal Email Function ====================

def _send_lease_renewal_reminder(tenant_id, days_remaining):
    """
    Internal function to send lease renewal reminder to tenant.
    """
    from .models import Tenant
    from django.utils import timezone
    
    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error(f"Tenant with ID {tenant_id} not found for lease renewal reminder.")
        return
    
    if not tenant.email:
        logger.warning(f"Tenant {tenant.id} has no email address for lease renewal reminder.")
        return
        
    if not tenant.lease_end:
        logger.warning(f"Tenant {tenant.id} has no lease end date for renewal reminder.")
        return
    
    subject = f'Lease Renewal Reminder - {tenant.property_unit}'
    
    frontend_url = get_frontend_url()
    tenant_portal_url = f"{frontend_url.rstrip('/')}"
    
    context = {
        'tenant_name': tenant.name,
        'property_unit': tenant.property_unit,
        'lease_end_date': tenant.lease_end,
        'days_remaining': days_remaining,
        'tenant_portal_url': tenant_portal_url,
    }
    
    html_message = render_to_string('emails/lease_renewal_reminder.html', context)
    plain_message = f"""
    Lease Renewal Reminder
    
    Dear {tenant.name},
    
    We hope you are enjoying your stay at {tenant.property_unit}. This email is a friendly reminder that your current lease agreement is approaching its expiration date.
    
    Property Unit: {tenant.property_unit}
    Lease End Date: {tenant.lease_end}
    Days Remaining: {days_remaining}
    
    We would love to have you renew. Sign in to your tenant portal → Overview → Lease renewal to accept or decline when an offer is ready.
    
    If you plan to vacate at the end of your lease term, please ensure you provide the required notice as outlined in your lease agreement.
    
    Please let us know your intentions as soon as possible so we can make the necessary arrangements.
    
    Best regards,
    Neela Property Management Team
    """
    
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[tenant.email],
        html_message=html_message,
        email_type=f"lease renewal reminder (tenant {tenant.id}, {days_remaining} days)",
        related_model='tenant',
        related_id=tenant.id,
        tenant=tenant,
    )


@shared_task
def send_lease_renewal_reminder(tenant_id, days_remaining):
    """
    Celery task to send lease renewal reminder to tenant.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_lease_renewal_reminder for tenant {tenant_id}, using email backend: {email_backend}")
    _send_lease_renewal_reminder(tenant_id, days_remaining)


def _send_renewal_offer_to_tenant(tenant_id, legal_document_id=None):
    """Email tenant that a renewal offer is waiting in the portal."""
    from .models import Tenant

    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        logger.error('Tenant %s not found for renewal offer email', tenant_id)
        return
    if not tenant.email:
        return

    app = tenant.application_data if isinstance(tenant.application_data, dict) else {}
    offer = app.get('renewalOffer') or {}
    frontend_url = get_frontend_url().rstrip('/')
    portal_url = f'{frontend_url}'
    start = offer.get('lease_start') or ''
    end = offer.get('lease_end') or ''
    rent = offer.get('rent_amount') or tenant.rent_amount

    subject = f'Lease renewal offer — {tenant.property_unit}'
    plain = f"""Dear {tenant.name},

We'd like to offer you a lease renewal for {tenant.property_unit}.

Proposed term: {start} to {end}
Monthly rent: ${rent}

Sign in to your tenant portal → Overview → Lease renewal to accept or decline:
{portal_url}

If you accept, we will send the renewal lease for e-signature.

Neela Capital
"""
    html_message = f"""
    <p>Dear {tenant.name},</p>
    <p>We'd like to offer you a lease renewal for <strong>{tenant.property_unit}</strong>.</p>
    <ul>
      <li>Proposed term: <strong>{start}</strong> to <strong>{end}</strong></li>
      <li>Monthly rent: <strong>${rent}</strong></li>
    </ul>
    <p><a href="{portal_url}">Open your tenant portal → Overview → Lease renewal</a> to accept or decline.</p>
    <p>If you accept, we will send the renewal lease for e-signature.</p>
    <p>Neela Capital</p>
    """
    send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[tenant.email],
        html_message=html_message,
        email_type=f'renewal offer (tenant {tenant.id})',
        related_model='legal_document' if legal_document_id else 'tenant',
        related_id=legal_document_id or tenant.id,
        tenant=tenant,
    )


@shared_task
def send_renewal_offer_to_tenant(tenant_id, legal_document_id=None):
    _send_renewal_offer_to_tenant(tenant_id, legal_document_id)


def notify_staff_renewal_decision(tenant_id, decision: str):
    """Notify admin that a tenant accepted or declined a renewal offer."""
    from .models import Tenant

    try:
        tenant = Tenant.objects.get(id=tenant_id)
    except Tenant.DoesNotExist:
        return
    recipients = []
    for key in ('ADMIN_EMAIL', 'LANDLORD_EMAIL'):
        val = (getattr(settings, key, None) or '').strip()
        if val and val not in recipients:
            recipients.append(val)
    if not recipients:
        return
    label = 'accepted' if decision == 'renew' else ('declined' if decision == 'not_renew' else decision)
    subject = f'Renewal {label}: {tenant.name} ({tenant.property_unit})'
    body = (
        f'{tenant.name} ({tenant.email}) {label} the renewal offer for {tenant.property_unit}.\n'
        f'Open the admin portal Residents tab to send the renewal lease or start move-out.'
    )
    send_email_with_logging(
        subject=subject,
        message=body,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=recipients,
        html_message=None,
        email_type=f'renewal decision staff notify ({decision})',
        related_model='tenant',
        related_id=tenant.id,
        tenant=tenant,
    )


# ==================== Admin Payment Notification Email Function ====================

def _send_payment_received_notification_to_admin(payment_id):
    """
    Internal function to send email notification to admin when payment is received/confirmed.
    """
    from .models import Payment
    
    try:
        payment = Payment.objects.select_related('tenant').get(id=payment_id)
    except Payment.DoesNotExist:
        logger.error(f"Payment with ID {payment_id} not found for admin notification.")
        return
        
    admin_emails = get_admin_emails()
    if not admin_emails:
        return
        
    subject = f'Payment Received: ${payment.amount} - {payment.tenant.name} - {payment.tenant.property_unit}'
    
    admin_login_url = get_admin_login_url()
    
    plain_message = f"""
    Payment Received
    
    A payment has been received and confirmed.
    
    Tenant: {payment.tenant.name}
    Property Unit: {payment.tenant.property_unit}
    Amount: ${payment.amount}
    Type: {payment.type}
    Date: {payment.date}
    Method: {payment.method}
    Status: {payment.status}
    
    """
    
    if payment.reference:
        plain_message += f"Reference: {payment.reference}\n"
        
    plain_message += f"""
    Log in to view details: {admin_login_url}
    """
    
    # Simple notification, no HTML template required for internal use, but could add one
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=admin_emails,
        email_type=f"payment received admin notification (payment {payment.id})"
    )


@shared_task
def send_payment_received_notification_to_admin(payment_id):
    """
    Celery task to send email notification to admin when payment is received/confirmed.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_payment_received_notification_to_admin for payment {payment_id}, using email backend: {email_backend}")
    _send_payment_received_notification_to_admin(payment_id)


# ==================== Proof of Payment Admin Notification ====================

def _send_proof_of_payment_notification_to_admin(payment_id):
    """
    Internal function to send email notification to admin when tenant uploads proof of payment.
    """
    from .models import Payment

    try:
        payment = Payment.objects.select_related('tenant').get(id=payment_id)
    except Payment.DoesNotExist:
        logger.error(f"Payment with ID {payment_id} not found for proof-of-payment admin notification.")
        return

    admin_emails = get_admin_emails()
    if not admin_emails:
        logger.warning("No admin emails configured for proof-of-payment notification.")
        return

    proof_count = len(payment.proof_of_payment_files) if payment.proof_of_payment_files else 0
    if proof_count == 0:
        return

    subject = f'Proof of Payment Uploaded: {payment.tenant.name} - ${payment.amount}'

    admin_login_url = get_admin_login_url()

    context = {
        'tenant_name': payment.tenant.name,
        'property_unit': payment.tenant.property_unit,
        'amount': payment.amount,
        'method': payment.method,
        'date': payment.date,
        'reference': payment.reference or '',
        'proof_count': proof_count,
        'admin_login_url': admin_login_url,
    }

    html_message = render_to_string('emails/proof_of_payment_notification.html', context)
    plain_message = f"""
Tenant Uploaded Proof of Payment

A tenant has submitted proof of payment for your review.

Tenant: {payment.tenant.name}
Property Unit: {payment.tenant.property_unit}
Amount: ${payment.amount}
Payment Method: {payment.method}
Date: {payment.date}
Proof Files: {proof_count} file(s) attached
"""

    if payment.reference:
        plain_message += f"Reference: {payment.reference}\n"

    plain_message += f"\nLog in to review and confirm: {admin_login_url}\n"

    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=admin_emails,
        html_message=html_message,
        email_type=f"proof of payment admin notification (payment {payment.id})"
    )


@shared_task
def send_proof_of_payment_notification_to_admin(payment_id):
    """
    Celery task to send email notification to admin when tenant uploads proof of payment.
    """
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_proof_of_payment_notification_to_admin for payment {payment_id}, using email backend: {email_backend}")
    _send_proof_of_payment_notification_to_admin(payment_id)


# ==================== Short Stay Proof Admin Notification ====================

def _send_short_stay_proof_notification_to_admin(booking_id):
    from .models import ShortStayBooking

    try:
        booking = ShortStayBooking.objects.select_related('property').get(id=booking_id)
    except ShortStayBooking.DoesNotExist:
        logger.error(f"ShortStayBooking {booking_id} not found for admin notification.")
        return

    admin_emails = get_admin_emails()
    if not admin_emails:
        logger.warning("No admin emails configured for short-stay proof notification.")
        return

    subject = f'Short Stay Booking — Proof Uploaded: {booking.guest_name}'
    plain_message = f"""
New short-stay booking with proof of payment uploaded.

Guest: {booking.guest_name}
Email: {booking.guest_email}
Phone: {booking.guest_phone}
Property: {booking.property.name}
Dates: {booking.check_in} to {booking.check_out} ({booking.nights} nights)
Guests: {booking.num_guests}
Total: ${booking.total_amount}
Payment method: {booking.payment_method or 'Not specified'}

Please review and confirm in the admin Short Stays section.
"""
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=admin_emails,
        html_message=plain_message.replace('\n', '<br>'),
        email_type=f"short stay proof admin notification (booking {booking.id})"
    )


@shared_task
def send_short_stay_proof_notification_to_admin(booking_id):
    email_backend = getattr(settings, 'EMAIL_BACKEND', 'unknown')
    logger.info(f"Celery task executing: send_short_stay_proof_notification_to_admin for booking {booking_id}, using email backend: {email_backend}")
    _send_short_stay_proof_notification_to_admin(booking_id)


# ==================== Short Stay Guest Confirmation (access PIN) ====================

def _send_short_stay_confirmation_to_guest(booking_id):
    from .models import ShortStayBooking
    from .guest_portal import build_guest_property_payload

    try:
        booking = ShortStayBooking.objects.select_related('property').get(id=booking_id)
    except ShortStayBooking.DoesNotExist:
        logger.error(f"ShortStayBooking {booking_id} not found for guest confirmation email.")
        return

    if booking.status != 'confirmed' or not booking.access_pin:
        logger.warning(f"Booking {booking_id} not confirmed or missing PIN; skipping guest email.")
        return

    guest_portal_url = getattr(
        settings, 'NEELAGUEST_URL',
        getattr(settings, 'FRONTEND_URL', 'http://localhost:3000'),
    ).rstrip('/')

    prop = booking.property
    check_in_time = prop.get_short_stay_check_in_time()
    check_out_time = prop.get_short_stay_check_out_time()
    host_phone = build_guest_property_payload(prop, booking)['contact_phone']

    subject = f'Your stay is confirmed — access code inside ({prop.name})'
    plain_message = f"""
Hi {booking.guest_name},

Your short stay at {prop.name} is confirmed!

Property: {prop.name}
Address: {prop.address}, {prop.city}, {prop.state}
Check-in: {booking.check_in} (from {check_in_time})
Check-out: {booking.check_out} (by {check_out_time})
Guests: {booking.num_guests}

YOUR ACCESS CODE: {booking.access_pin}

At the property, open the guest portal on the iPad or your phone and enter this 4-digit code to access house rules, local guide, and more.

Guest portal: {guest_portal_url}

For WiFi details or any help, call your host at {host_phone}.

We hope you enjoy your stay!
— Neela Capital Investments
"""

    html_message = f"""
<div style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; color: #1a2332;">
  <div style="background: linear-gradient(135deg, #037582, #0496a6); padding: 32px; border-radius: 16px 16px 0 0; text-align: center;">
    <p style="color: rgba(255,255,255,0.8); margin: 0 0 8px; font-size: 14px; letter-spacing: 2px;">NEELA CAPITAL</p>
    <h1 style="color: white; margin: 0; font-size: 28px; font-weight: normal;">Your stay is confirmed</h1>
  </div>
  <div style="background: #faf8f5; padding: 32px; border-radius: 0 0 16px 16px; border: 1px solid #e8e4df;">
    <p style="font-size: 16px;">Hi <strong>{booking.guest_name}</strong>,</p>
    <p>You're all set for your stay at <strong>{prop.name}</strong>.</p>
    <table style="width: 100%; font-size: 14px; margin: 20px 0;">
      <tr><td style="color: #666; padding: 4px 0;">Address</td><td>{prop.address}, {prop.city}</td></tr>
      <tr><td style="color: #666; padding: 4px 0;">Check-in</td><td>{booking.check_in} · from {check_in_time}</td></tr>
      <tr><td style="color: #666; padding: 4px 0;">Check-out</td><td>{booking.check_out} · by {check_out_time}</td></tr>
      <tr><td style="color: #666; padding: 4px 0;">Guests</td><td>{booking.num_guests}</td></tr>
    </table>
    <div style="text-align: center; margin: 28px 0; padding: 24px; background: white; border-radius: 12px; border: 2px dashed #0496a6;">
      <p style="margin: 0 0 8px; font-size: 13px; color: #666; letter-spacing: 1px;">YOUR ACCESS CODE</p>
      <p style="margin: 0; font-size: 42px; font-weight: bold; letter-spacing: 12px; color: #0496a6;">{booking.access_pin}</p>
      <p style="margin: 12px 0 0; font-size: 13px; color: #888;">Enter this on the in-home guest portal</p>
    </div>
    <p style="text-align: center;">
      <a href="{guest_portal_url}" style="display: inline-block; background: #0496a6; color: white; padding: 14px 28px; border-radius: 10px; text-decoration: none; font-weight: bold;">Open Guest Portal</a>
    </p>
    <div style="margin-top: 24px; padding: 16px; background: white; border-radius: 10px; font-size: 14px;">
      <p style="margin: 0 0 8px; font-weight: bold;">WiFi and help</p>
      <p style="margin: 0;">Call your host at <strong>{host_phone}</strong>.</p>
    </div>
  </div>
</div>
"""

    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[booking.guest_email],
        html_message=html_message,
        email_type=f"short stay guest confirmation (booking {booking.id})",
    )


@shared_task
def send_short_stay_confirmation_to_guest(booking_id):
    logger.info(f"Sending short-stay confirmation email for booking {booking_id}")
    _send_short_stay_confirmation_to_guest(booking_id)


def _send_short_stay_pin_update_to_guest(booking_id):
    """PIN-only notice after staff replaces an access code (not a full confirmation)."""
    from .models import ShortStayBooking
    from .guest_portal import build_guest_property_payload

    try:
        booking = ShortStayBooking.objects.select_related('property').get(id=booking_id)
    except ShortStayBooking.DoesNotExist:
        logger.error(f"ShortStayBooking {booking_id} not found for PIN update email.")
        return

    if not booking.access_pin or not booking.pin_active:
        logger.warning(f"Booking {booking_id} missing active PIN; skipping PIN update email.")
        return

    guest_portal_url = getattr(
        settings, 'NEELAGUEST_URL',
        getattr(settings, 'FRONTEND_URL', 'http://localhost:3000'),
    ).rstrip('/')
    prop = booking.property
    host_phone = build_guest_property_payload(prop, booking)['contact_phone']

    subject = f'Updated access code for your stay at {prop.name}'
    plain_message = f"""
Hi {booking.guest_name},

Your guest access code for {prop.name} has been updated.

YOUR NEW ACCESS CODE: {booking.access_pin}

Valid: {booking.check_in} through {booking.check_out}
Guest portal: {guest_portal_url}

For WiFi details or any help, call your host at {host_phone}.

(The previous code no longer works.)
— Neela Capital Investments
"""
    html_message = f"""
<div style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; color: #1a2332;">
  <div style="background: #037582; padding: 24px; border-radius: 16px 16px 0 0; text-align: center;">
    <h1 style="color: white; margin: 0; font-size: 22px; font-weight: normal;">Access code updated</h1>
  </div>
  <div style="background: #faf8f5; padding: 28px; border-radius: 0 0 16px 16px; border: 1px solid #e8e4df;">
    <p>Hi <strong>{booking.guest_name}</strong>,</p>
    <p>Staff issued a new access code for <strong>{prop.name}</strong>.</p>
    <div style="text-align: center; margin: 24px 0; padding: 20px; background: white; border-radius: 12px; border: 2px dashed #0496a6;">
      <p style="margin: 0 0 8px; font-size: 12px; color: #666;">NEW ACCESS CODE</p>
      <p style="margin: 0; font-size: 40px; font-weight: bold; letter-spacing: 10px; color: #0496a6;">{booking.access_pin}</p>
      <p style="margin: 10px 0 0; font-size: 12px; color: #888;">{booking.check_in} → {booking.check_out}</p>
    </div>
    <p style="font-size: 13px; color: #666;">For WiFi details or any help, call your host at <strong>{host_phone}</strong>.</p>
    <p style="text-align: center; margin-top: 16px;">
      <a href="{guest_portal_url}" style="display:inline-block;background:#0496a6;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:bold;">Open Guest Portal</a>
    </p>
  </div>
</div>
"""
    send_email_with_logging(
        subject=subject,
        message=plain_message,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[booking.guest_email],
        html_message=html_message,
        email_type=f"short stay PIN update (booking {booking.id})",
    )


@shared_task
def send_short_stay_pin_update_to_guest(booking_id):
    logger.info(f"Sending short-stay PIN update email for booking {booking_id}")
    _send_short_stay_pin_update_to_guest(booking_id)


def _send_manager_signup_notification_to_admin(profile_id):
    from .models import PropertyManagerProfile

    try:
        profile = PropertyManagerProfile.objects.select_related('user').get(id=profile_id)
    except PropertyManagerProfile.DoesNotExist:
        logger.error(f"Manager profile {profile_id} not found for signup notification")
        return

    user = profile.user
    name = profile.full_name or user.email
    admin_emails = get_admin_emails()
    site_url = getattr(settings, 'SITE_URL', 'https://neelacapital.com').rstrip('/')
    admin_url = f'{site_url}/admin'

    subject = f'New property manager signup — {name}'
    plain = (
        f'A property manager has signed up and is awaiting approval.\n\n'
        f'Name: {name}\n'
        f'Email: {user.email}\n'
        f'Phone: {profile.phone or "—"}\n\n'
        f'Review and assign properties in the admin dashboard:\n{admin_url}\n'
    )
    html = f"""
<div style="font-family: Arial, sans-serif; max-width: 560px; color: #0f172a;">
  <h2 style="margin: 0 0 12px;">New property manager signup</h2>
  <p style="margin: 0 0 16px;">Someone requested access to the Property Manager portal and is <strong>pending approval</strong>.</p>
  <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
    <tr><td style="padding: 8px 0; color: #64748b;">Name</td><td style="padding: 8px 0; font-weight: 600;">{name}</td></tr>
    <tr><td style="padding: 8px 0; color: #64748b;">Email</td><td style="padding: 8px 0;">{user.email}</td></tr>
    <tr><td style="padding: 8px 0; color: #64748b;">Phone</td><td style="padding: 8px 0;">{profile.phone or '—'}</td></tr>
  </table>
  <p style="margin: 0 0 16px;">
    <a href="{admin_url}" style="display: inline-block; background: #4f46e5; color: #fff; text-decoration: none; padding: 12px 18px; border-radius: 8px; font-weight: 600;">
      Review in Admin Dashboard
    </a>
  </p>
  <p style="margin: 0; color: #64748b; font-size: 13px;">Approve their account and assign properties when ready.</p>
</div>
"""
    send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=admin_emails,
        html_message=html,
        email_type=f'manager signup notification (profile {profile_id})',
    )


def send_manager_signup_notification_to_admin(profile_id):
    run_async(_send_manager_signup_notification_to_admin, profile_id)


@shared_task
def send_manager_signup_notification_to_admin_task(profile_id):
    _send_manager_signup_notification_to_admin(profile_id)


def _send_manager_approved_email(profile_id):
    from .models import PropertyManagerProfile

    try:
        profile = PropertyManagerProfile.objects.select_related('user').get(id=profile_id)
    except PropertyManagerProfile.DoesNotExist:
        logger.error(f"Manager profile {profile_id} not found for approval email")
        return

    user = profile.user
    if not user.email:
        return

    name = (user.first_name or '').strip() or 'there'
    site_url = getattr(settings, 'SITE_URL', 'https://neelacapital.com').rstrip('/')
    login_url = f'{site_url}/manager/login'

    subject = 'Your Neela Capital property manager account is approved'
    plain = (
        f'Hi {name},\n\n'
        f'Great news — your property manager account has been approved.\n\n'
        f'You can sign in here:\n{login_url}\n\n'
        f'Once you are in, you will see the properties assigned to you by the Neela Capital team.\n\n'
        f'Welcome aboard,\n'
        f'Neela Capital Investments\n'
    )
    html = f"""
<div style="font-family: Arial, sans-serif; max-width: 560px; color: #0f172a;">
  <h2 style="margin: 0 0 12px;">You're approved</h2>
  <p style="margin: 0 0 12px;">Hi <strong>{name}</strong>,</p>
  <p style="margin: 0 0 16px;">
    Great news — your <strong>Neela Capital</strong> property manager account has been approved.
    You can now sign in to the manager portal and manage the properties assigned to you.
  </p>
  <p style="margin: 0 0 20px;">
    <a href="{login_url}" style="display: inline-block; background: #059669; color: #fff; text-decoration: none; padding: 12px 18px; border-radius: 8px; font-weight: 600;">
      Sign in to Manager Portal
    </a>
  </p>
  <p style="margin: 0; color: #64748b; font-size: 13px;">
    If you have any questions, reply to this email or contact us at info@neelacapital.com.
  </p>
  <p style="margin: 24px 0 0; color: #0f172a;">Welcome aboard,<br><strong>Neela Capital Investments</strong></p>
</div>
"""
    send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=settings.DEFAULT_FROM_EMAIL,
        recipient_list=[user.email],
        html_message=html,
        email_type=f'manager approved email (profile {profile_id})',
    )


def send_manager_approved_email(profile_id):
    run_async(_send_manager_approved_email, profile_id)


@shared_task
def send_manager_approved_email_task(profile_id):
    _send_manager_approved_email(profile_id)


# ==================== Tour booking emails ====================

def _tour_visitor_name(inquiry) -> str:
    return f'{(inquiry.first_name or "").strip()} {(inquiry.last_name or "").strip()}'.strip() or inquiry.email


def _tour_property_label(inquiry) -> str:
    if inquiry.property_id and inquiry.property:
        prop = inquiry.property
        bits = [prop.name or '', prop.address or '', prop.city or '']
        return ', '.join(b for b in bits if b) or inquiry.property_address or 'the property'
    return inquiry.property_address or 'the property'


def _tour_type_label(inquiry) -> str:
    return 'Virtual tour' if inquiry.tour_type == 'virtual' else 'In-person tour'


def _format_dt(value) -> str:
    if not value:
        return 'TBD'
    try:
        return value.astimezone().strftime('%a, %b %d, %Y at %I:%M %p')
    except Exception:
        return str(value)


def get_tour_staff_recipients(inquiry=None) -> list:
    """Tour staff notify: office/admin (info@) + Will (PROPERTY_MANAGER_EMAIL) only.

    Do not fan out to assigned property-manager user accounts.
    """
    return merge_email_recipients(get_admin_emails(), get_configured_manager_emails())


def _send_tour_request_ack_to_visitor(inquiry_id):
    from .models import Inquiry

    inquiry = Inquiry.objects.filter(id=inquiry_id).first()
    if not inquiry or not inquiry.email:
        return 0
    name = _tour_visitor_name(inquiry)
    prop = _tour_property_label(inquiry)
    preferred = inquiry.preferred_times or []
    preferred_lines = '\n'.join(f'  • {p}' for p in preferred) or '  • (none listed)'
    subject = f'Tour request received — {prop}'
    plain = f"""Hi {name},

Your tour request has been received. We'll contact you to confirm your appointment.

Property: {prop}
Tour type: {_tour_type_label(inquiry)}
Preferred times:
{preferred_lines}

— Neela Capital
"""
    html = f"""
    <p>Hi {name},</p>
    <p>Your tour request has been received. We'll contact you to confirm your appointment.</p>
    <p><strong>Property:</strong> {prop}<br/>
    <strong>Tour type:</strong> {_tour_type_label(inquiry)}</p>
    <p><strong>Preferred times:</strong></p>
    <ul>{''.join(f'<li>{p}</li>' for p in preferred) or '<li>(none listed)</li>'}</ul>
    <p style="color:#666;font-size:12px">Neela Capital</p>
    """
    return send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', None),
        recipient_list=[inquiry.email],
        html_message=html,
        email_type='tour request ack',
        related_model='Inquiry',
        related_id=inquiry.id,
    )


def _send_tour_request_notify_staff(inquiry_id):
    from .models import Inquiry

    inquiry = Inquiry.objects.filter(id=inquiry_id).first()
    if not inquiry:
        return 0
    recipients = get_tour_staff_recipients(inquiry)
    if not recipients:
        return 0
    name = _tour_visitor_name(inquiry)
    prop = _tour_property_label(inquiry)
    preferred = inquiry.preferred_times or []
    preferred_lines = '\n'.join(f'  • {p}' for p in preferred) or '  • (none listed)'
    subject = f'New tour request — {prop}'
    plain = f"""A new tour request was submitted in the portal.

Visitor: {name}
Email: {inquiry.email}
Phone: {inquiry.phone or '—'}
Property: {prop}
Tour type: {_tour_type_label(inquiry)}
Preferred times:
{preferred_lines}

Open Inquiries in the app to review and confirm.

— Neela Capital
"""
    return send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', None),
        recipient_list=recipients,
        email_type='tour request staff notify',
        related_model='Inquiry',
        related_id=inquiry.id,
    )


def _send_tour_status_email_to_visitor(inquiry_id, *, kind: str):
    """kind: confirmed | rescheduled | cancelled"""
    from .models import Inquiry

    inquiry = Inquiry.objects.filter(id=inquiry_id).first()
    if not inquiry or not inquiry.email:
        return 0
    name = _tour_visitor_name(inquiry)
    prop = _tour_property_label(inquiry)
    when = _format_dt(inquiry.confirmed_starts_at)
    end = _format_dt(inquiry.confirmed_ends_at) if inquiry.confirmed_ends_at else ''
    tour_type = _tour_type_label(inquiry)

    if kind == 'cancelled':
        subject = f'Tour cancelled — {prop}'
        plain = f"""Hi {name},

Your tour for {prop} has been cancelled.
{f'Reason: {inquiry.cancel_reason}' if inquiry.cancel_reason else ''}

Reply to this email if you'd like to request another time.

— Neela Capital
"""
    elif kind == 'rescheduled':
        subject = f'Tour rescheduled — {prop}'
        plain = f"""Hi {name},

Your tour for {prop} has been rescheduled.

New time: {when}{f' – {end}' if end and end != 'TBD' else ''}
Tour type: {tour_type}

— Neela Capital
"""
    else:
        subject = f'Tour confirmed — {prop}'
        plain = f"""Hi {name},

Your tour is confirmed.

Property: {prop}
When: {when}{f' – {end}' if end and end != 'TBD' else ''}
Tour type: {tour_type}

We look forward to meeting you.

— Neela Capital
"""
    return send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', None),
        recipient_list=[inquiry.email],
        email_type=f'tour {kind} visitor',
        related_model='Inquiry',
        related_id=inquiry.id,
    )


def _send_tour_status_email_to_staff(inquiry_id, *, kind: str):
    from .models import Inquiry

    inquiry = Inquiry.objects.filter(id=inquiry_id).first()
    if not inquiry:
        return 0
    recipients = get_tour_staff_recipients(inquiry)
    if not recipients:
        return 0
    name = _tour_visitor_name(inquiry)
    prop = _tour_property_label(inquiry)
    when = _format_dt(inquiry.confirmed_starts_at)
    subject = f'Tour {kind} — {prop}'
    plain = f"""Tour {kind} in the portal.

Visitor: {name} ({inquiry.email})
Property: {prop}
When: {when}
Tour type: {_tour_type_label(inquiry)}
Status: {inquiry.tour_status or kind}

— Neela Capital
"""
    return send_email_with_logging(
        subject=subject,
        message=plain,
        from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', None),
        recipient_list=recipients,
        email_type=f'tour {kind} staff',
        related_model='Inquiry',
        related_id=inquiry.id,
    )


def send_tour_request_ack_to_visitor(inquiry_id):
    run_async(_send_tour_request_ack_to_visitor, inquiry_id)


def send_tour_request_notify_staff(inquiry_id):
    run_async(_send_tour_request_notify_staff, inquiry_id)


def send_tour_status_email_to_visitor(inquiry_id, kind: str):
    run_async(_send_tour_status_email_to_visitor, inquiry_id, kind=kind)


def send_tour_status_email_to_staff(inquiry_id, kind: str):
    run_async(_send_tour_status_email_to_staff, inquiry_id, kind=kind)


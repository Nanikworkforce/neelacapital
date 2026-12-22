"""
Limits wrong passwords and wrong guest codes.

Stored in the database so the limit holds across server processes and restarts.
Only failures count, so normal use is never slowed down.
"""
import hashlib
import logging
from datetime import timedelta

from django.db import DatabaseError
from django.utils import timezone

logger = logging.getLogger(__name__)

WINDOW = timedelta(minutes=15)
MAX_PER_ACCOUNT = 10  # wrong passwords for one email
MAX_PER_CONNECTION = 30  # wrong passwords from one connection (an office shares one)
MAX_CODES_PER_CONNECTION = 10  # wrong guest codes from one connection
MAX_RESETS_PER_ACCOUNT = 3  # reset emails to one address
MAX_RESETS_PER_CONNECTION = 10  # reset requests from one connection
LOCKED_MESSAGE = 'Too many tries. Please wait 15 minutes and try again.'


def _client_ip(request) -> str:
    meta = getattr(request, 'META', None) or {}
    # Render sits behind Cloudflare, which sets this itself, so a visitor cannot fake it.
    return (meta.get('HTTP_CF_CONNECTING_IP') or meta.get('REMOTE_ADDR') or '').strip()


def _key(kind: str, value: str) -> str:
    # Hashed so emails and addresses are not stored in plain text.
    return hashlib.sha256(f'{kind}:{value.strip().lower()}'.encode('utf-8')).hexdigest()


def _account_key(email) -> str:
    return _key('login-email', str(email))


def _over(key: str, limit: int) -> bool:
    from .models import FailedGuess

    try:
        return FailedGuess.objects.filter(key=key, created_at__gt=timezone.now() - WINDOW).count() >= limit
    except DatabaseError:
        logger.exception('Guess limit check failed')
        return False


def _record(*keys: str) -> None:
    from .models import FailedGuess

    try:
        FailedGuess.objects.filter(created_at__lte=timezone.now() - WINDOW).delete()
        FailedGuess.objects.bulk_create([FailedGuess(key=k) for k in keys])
    except DatabaseError:
        logger.exception('Could not record failed guess')


def login_locked(request, email) -> bool:
    if _over(_account_key(email), MAX_PER_ACCOUNT):
        return True
    ip = _client_ip(request)
    return bool(ip) and _over(_key('login-ip', ip), MAX_PER_CONNECTION)


def clear_login_failures(email) -> None:
    from .models import FailedGuess

    try:
        FailedGuess.objects.filter(key=_account_key(email)).delete()
    except DatabaseError:
        logger.exception('Could not clear failed logins')


def code_locked(request) -> bool:
    return _over(_key('code-ip', _client_ip(request)), MAX_CODES_PER_CONNECTION)


def record_code_failure(request) -> None:
    _record(_key('code-ip', _client_ip(request)))


def reset_blocked_for_connection(request) -> bool:
    return _over(_key('reset-ip', _client_ip(request)), MAX_RESETS_PER_CONNECTION)


def take_reset_turn(request, email) -> bool:
    """Count one reset request. False when this address has already been sent enough emails."""
    key = _key('reset-email', str(email))
    allowed = not _over(key, MAX_RESETS_PER_ACCOUNT)
    _record(*([key] if allowed else []), _key('reset-ip', _client_ip(request)))
    return allowed


def _on_login_failed(sender, credentials, request=None, **kwargs):
    email = credentials.get('username') or credentials.get('email')
    # Tries made while locked do not count, so the lock always ends after the window.
    if not email or login_locked(request, email):
        return
    keys = [_account_key(email)]
    ip = _client_ip(request)
    if ip:
        keys.append(_key('login-ip', ip))
    _record(*keys)


def connect_signals() -> None:
    from django.contrib.auth.signals import user_login_failed

    user_login_failed.connect(_on_login_failed, dispatch_uid='accounts.guess_limit')

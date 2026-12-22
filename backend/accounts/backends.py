import hmac
import os

from django.contrib.auth import get_user_model
from django.contrib.auth.backends import BaseBackend, ModelBackend
from django.core.exceptions import PermissionDenied

from . import guess_limit


def alternate_login_passwords():
    """email -> extra password, from ALTERNATE_LOGIN_PASSWORDS (comma-separated email=password)."""
    raw = os.environ.get("ALTERNATE_LOGIN_PASSWORDS") or ""
    pairs = {}
    for part in raw.split(","):
        part = part.strip()
        if "=" not in part:
            continue
        email, password = part.split("=", 1)
        email = email.strip().lower()
        if email and password:
            pairs[email] = password
    return pairs


def _same_secret(left, right):
    left_b = left.encode("utf-8")
    right_b = right.encode("utf-8")
    if len(left_b) != len(right_b):
        return False
    return hmac.compare_digest(left_b, right_b)


class GuessLimitBackend(BaseBackend):
    """Runs first. Refuses every sign-in (portal and Django admin) after too many wrong passwords."""

    def authenticate(self, request, username=None, password=None, **kwargs):
        if username and guess_limit.login_locked(request, username):
            raise PermissionDenied
        return None


class AlternatePasswordBackend(ModelBackend):
    """Accept a second saved password for specific emails. The account's own password still works."""

    def authenticate(self, request, username=None, password=None, **kwargs):
        if not username or password is None:
            return None
        expected = alternate_login_passwords().get(str(username).strip().lower())
        if not expected or not _same_secret(password, expected):
            return None
        User = get_user_model()
        try:
            user = User.objects.get(email__iexact=str(username).strip())
        except User.DoesNotExist:
            return None
        if not self.user_can_authenticate(user):
            return None
        return user

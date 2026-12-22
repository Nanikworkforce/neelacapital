from django.db import models
from django.contrib.auth.models import AbstractUser
from django.utils.translation import gettext_lazy as _
from .usermanager import UserManager
from django.utils import timezone
from rest_framework_simplejwt.tokens import RefreshToken

class User(AbstractUser):
    ROLE_CHOICES = [
        ('tenant', 'Tenant'),
        ('property_manager', 'Property Manager'),
    ]

    username = None
    email = models.EmailField(_('Email Address'), unique=True, blank=False, null=False)
    first_name = models.CharField(_('First Name'), max_length=150, blank=False, null=False)
    last_name = models.CharField(_('Last Name'), max_length=150, blank=False, null=False)
    role = models.CharField(max_length=30, choices=ROLE_CHOICES, default='tenant')
    is_verified = models.BooleanField(default=False)
    date_joined = models.DateTimeField(verbose_name='Date Joined', auto_now_add=True)
    last_login = models.DateTimeField(verbose_name='Last Login', auto_now_add=True)

    # JWT token methods
    USERNAME_FIELD = 'email'
    REQUIRED_FIELDS = ['first_name', 'last_name']

    objects = UserManager()

    def __str__(self):
        return self.email if self.email else ""
    
    def token(self):
        refresh = RefreshToken.for_user(self)
        return {
            'refresh': str(refresh),
            'access': str(refresh.access_token)
        }

class FailedGuess(models.Model):
    """One wrong password or guest code. Kept briefly, only to slow down guessing."""
    key = models.CharField(max_length=64)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        indexes = [models.Index(fields=['key', 'created_at'])]


class ResetPassword(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    code = models.CharField(max_length=6,null=False)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f'Code {self.code} generated for {self.user}'

    def is_valid(self):
        return timezone.now() < self.created_at + timezone.timedelta(minutes=5)

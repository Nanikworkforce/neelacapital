from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('api', '0044_email_delivery_log'),
    ]

    operations = [
        migrations.CreateModel(
            name='PortfolioFinanceSettings',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('due_day', models.PositiveSmallIntegerField(default=1, help_text='Day of month rent is due (1–28 recommended).')),
                ('grace_period_days', models.PositiveSmallIntegerField(default=3, help_text='Days after due date before late fees / overdue treatment.')),
                ('late_fee_initial', models.DecimalField(decimal_places=2, default=50, max_digits=10)),
                ('late_fee_daily', models.DecimalField(decimal_places=2, default=10, max_digits=10)),
                ('remind_days_before', models.PositiveSmallIntegerField(default=3, help_text='Send upcoming-rent reminder this many days before due.')),
                ('auto_rent_charges', models.BooleanField(default=True, help_text='Create monthly Pending rent invoices for Active tenants.')),
                ('auto_reminders', models.BooleanField(default=True)),
                ('auto_late_fees', models.BooleanField(default=True)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('updated_by', models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='+', to=settings.AUTH_USER_MODEL)),
            ],
            options={
                'verbose_name': 'Portfolio finance settings',
                'verbose_name_plural': 'Portfolio finance settings',
            },
        ),
    ]

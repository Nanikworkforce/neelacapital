from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):

    dependencies = [
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
        ('api', '0047_inquiry_tour_category'),
    ]

    operations = [
        migrations.AddField(
            model_name='inquiry',
            name='cancel_reason',
            field=models.TextField(blank=True, default=''),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='confirmed_ends_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='confirmed_starts_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='preferred_times',
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='tour_history',
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='tour_internal_notes',
            field=models.TextField(blank=True, default=''),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='tour_status',
            field=models.CharField(
                blank=True,
                choices=[
                    ('new', 'New'),
                    ('reviewing', 'Reviewing'),
                    ('awaiting_response', 'Awaiting response'),
                    ('confirmed', 'Confirmed'),
                    ('rescheduled', 'Rescheduled'),
                    ('completed', 'Completed'),
                    ('cancelled', 'Cancelled'),
                ],
                default='',
                max_length=30,
            ),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='tour_type',
            field=models.CharField(
                blank=True,
                choices=[('in_person', 'In-person tour'), ('virtual', 'Virtual tour')],
                default='',
                max_length=20,
            ),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='calendar_event',
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name='tour_inquiries',
                to='api.calendarevent',
            ),
        ),
        migrations.AddField(
            model_name='inquiry',
            name='property',
            field=models.ForeignKey(
                blank=True,
                null=True,
                on_delete=django.db.models.deletion.SET_NULL,
                related_name='tour_inquiries',
                to='api.property',
            ),
        ),
    ]

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0046_legal_document_pdf_path_length'),
    ]

    operations = [
        migrations.AlterField(
            model_name='inquiry',
            name='lead_category',
            field=models.CharField(
                choices=[
                    ('rental', 'Rental enquiry'),
                    ('application', 'Rental application'),
                    ('tour', 'Tour request'),
                    ('lease_question', 'Lease signing question'),
                    ('management', 'Property management'),
                    ('owner', 'Property owner lead'),
                    ('investor', 'Investor'),
                    ('acquisition', 'Acquisition'),
                    ('rehab', 'Rehabilitation'),
                    ('short_stay', 'Short-stay'),
                    ('general', 'General business'),
                ],
                default='rental',
                max_length=30,
            ),
        ),
    ]

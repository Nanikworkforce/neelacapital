from django.core.management.base import BaseCommand

from api.models import LeaseTemplate
from api.nci_lease import TEMPLATE_NAME, TEXT_PATH

# Leases the NCI lease replaces. Switched off once, so staff can still turn one back on.
OLD_LEASES = (
    'Neela Texas Residential Lease',
    'Standard Residential Lease',
    'Texas Standard Residential Lease',
    'Residential Lease Application',
    'Wills Lease Packet',
)


class Command(BaseCommand):
    help = 'Make the NCI Comprehensive Lease and Application the lease the app uses'

    def handle(self, *args, **options):
        text = TEXT_PATH.read_text(encoding='utf-8')
        template, created = LeaseTemplate.objects.get_or_create(
            name=TEMPLATE_NAME, defaults={'content': text, 'is_active': True},
        )
        if created:
            LeaseTemplate.objects.filter(name__in=OLD_LEASES).update(is_active=False)
        elif template.content != text or not template.is_active:
            template.content = text
            template.is_active = True
            template.save(update_fields=['content', 'is_active', 'updated_at'])
        self.stdout.write(self.style.SUCCESS(f'{TEMPLATE_NAME} ready (id={template.id})'))

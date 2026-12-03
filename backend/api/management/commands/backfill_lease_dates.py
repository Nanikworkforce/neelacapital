from django.core.management.base import BaseCommand

from api.lease_service import ensure_tenant_lease_dates
from api.models import Tenant


class Command(BaseCommand):
    help = 'Fill missing lease_start / lease_end on tenants from application data or signed lease text.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--status',
            default='Active,Approved',
            help='Comma-separated tenant statuses to include (default: Active,Approved).',
        )

    def handle(self, *args, **options):
        statuses = [s.strip() for s in str(options.get('status') or '').split(',') if s.strip()]
        qs = Tenant.objects.all()
        if statuses:
            qs = qs.filter(status__in=statuses)
        updated = 0
        checked = 0
        for tenant in qs.iterator():
            checked += 1
            if ensure_tenant_lease_dates(tenant):
                updated += 1
                self.stdout.write(
                    self.style.SUCCESS(
                        f'Updated {tenant.id} {tenant.name}: {tenant.lease_start} → {tenant.lease_end}'
                    )
                )
        self.stdout.write(self.style.SUCCESS(f'Done. Checked {checked}, updated {updated}.'))

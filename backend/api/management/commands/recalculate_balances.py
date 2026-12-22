from django.core.management.base import BaseCommand

from api.models import Tenant


class Command(BaseCommand):
    help = 'Recalculate all tenant balances (Paid collections only; Pending proof ignored).'

    def add_arguments(self, parser):
        parser.add_argument('--preview', action='store_true', help='Show what would change; save nothing.')

    def handle(self, *args, **options):
        updated = 0
        for tenant in Tenant.objects.all().iterator():
            before = tenant.balance
            if options['preview']:
                after = tenant.calculate_balance()
                if before != after:
                    updated += 1
                    self.stdout.write(f'  {tenant.id} {tenant.name}: {before} -> {after}')
                continue
            tenant.update_balance()
            tenant.refresh_from_db()
            if before != tenant.balance:
                updated += 1
                self.stdout.write(f'  {tenant.id} {tenant.name}: {before} -> {tenant.balance}')
        if options['preview']:
            self.stdout.write(f'{updated} balances would change. Nothing was saved.')
            return
        self.stdout.write(self.style.SUCCESS(f'Recalculated balances ({updated} changed).'))

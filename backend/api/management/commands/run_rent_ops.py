from django.core.management.base import BaseCommand

from api.email_service import wait_for_background_work
from api.rent_ops import run_daily_rent_ops
from api.tasks import check_lease_renewals


class Command(BaseCommand):
    help = 'Create monthly rent charges, send rent reminders, apply late fees, and (optionally) renewal emails.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--skip-renewals',
            action='store_true',
            help='Only run rent charge / reminder / late-fee pipeline.',
        )

    def handle(self, *args, **options):
        summary = run_daily_rent_ops()
        self.stdout.write(self.style.SUCCESS(f'Rent ops: {summary}'))
        if not options.get('skip_renewals'):
            result = check_lease_renewals()
            self.stdout.write(self.style.SUCCESS(f'Renewals: {result}'))
        wait_for_background_work()

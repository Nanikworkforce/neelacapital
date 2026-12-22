import time

from django.core.management import call_command
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    """
    Everything the server must do before it starts, in one process.

    Running these as separate commands loaded the whole app again for each one, which made a
    sleeping server take much longer to wake up.
    """

    help = 'Apply database changes and seed required templates before the web server starts.'

    STEPS = (
        ('migrate', {'interactive': False}),
        ('seed_neela_texas_lease', {}),
        ('seed_texas_template_version', {}),
        ('backfill_lease_dates', {}),
    )

    def handle(self, *args, **options):
        for name, kwargs in self.STEPS:
            started = time.monotonic()
            call_command(name, stdout=self.stdout, stderr=self.stderr, **kwargs)
            self.stdout.write(f'{name}: {time.monotonic() - started:.1f}s')

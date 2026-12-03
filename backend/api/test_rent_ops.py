from datetime import date
from decimal import Decimal

from django.test import SimpleTestCase, TestCase

from api.rent_ops import (
    _parse_due_day,
    due_date_for_month,
    late_fee_daily_reference,
    late_fee_initial_reference,
    rent_reference,
)


class RentOpsHelpersTests(SimpleTestCase):
    def test_parse_due_day(self):
        self.assertEqual(_parse_due_day('3rd', 1), 3)
        self.assertEqual(_parse_due_day(15, 1), 15)
        self.assertEqual(_parse_due_day(None, 1), 1)
        self.assertEqual(_parse_due_day(99, 1), 28)

    def test_due_date_for_month(self):
        self.assertEqual(due_date_for_month(2026, 2, 3), date(2026, 2, 3))
        self.assertEqual(due_date_for_month(2026, 2, 31), date(2026, 2, 28))

    def test_references(self):
        self.assertEqual(rent_reference(9, 2026, 3), 'rent-auto-9-2026-03')
        self.assertEqual(late_fee_initial_reference(9, 2026, 3), 'late-fee-initial-9-2026-03')
        self.assertEqual(
            late_fee_daily_reference(9, 2026, 3, date(2026, 3, 10)),
            'late-fee-daily-9-2026-03-2026-03-10',
        )


class PortfolioFinanceSettingsTests(TestCase):
    def test_get_solo_defaults(self):
        from api.models import PortfolioFinanceSettings
        from api.rent_ops import finance_settings_dict

        obj = PortfolioFinanceSettings.get_solo()
        self.assertEqual(obj.pk, 1)
        data = finance_settings_dict(obj)
        self.assertEqual(data['due_day'], 1)
        self.assertEqual(data['grace_period_days'], 3)
        self.assertEqual(Decimal(str(data['late_fee_initial'])), Decimal('50'))

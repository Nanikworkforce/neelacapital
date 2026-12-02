"""Soft income guideline: monthly income should be ~3× rent (does not block apply)."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation

INCOME_TO_RENT_MIN_MULTIPLIER = Decimal('3')


def _as_decimal(value) -> Decimal:
    if value is None or value == '':
        return Decimal('0')
    try:
        if isinstance(value, Decimal):
            return value
        text = str(value).replace('$', '').replace(',', '').strip()
        return Decimal(text or '0')
    except (InvalidOperation, TypeError, ValueError):
        return Decimal('0')


def income_guideline_snapshot(monthly_income, rent_amount) -> dict:
    income = _as_decimal(monthly_income)
    rent = _as_decimal(rent_amount)
    required = rent * INCOME_TO_RENT_MIN_MULTIPLIER if rent > 0 else Decimal('0')
    ratio = (income / rent) if rent > 0 else Decimal('0')
    below = bool(rent > 0 and income > 0 and income < required)
    return {
        'incomeBelow3xRent': below,
        'incomeToRentRatio': float(round(ratio, 2)),
        'incomeRequiredFor3x': float(round(required, 2)),
        'rentAmount': float(rent),
        'monthlyIncome': float(income),
    }


def apply_income_guideline_flags(application_data: dict | None, rent_amount) -> dict:
    """Merge soft 3× rent flags into application_data (mutates a copy)."""
    app = dict(application_data or {})
    monthly = app.get('monthlyIncome')
    if monthly in (None, ''):
        emp = app.get('employment') if isinstance(app.get('employment'), dict) else {}
        monthly = emp.get('monthlyIncome')
    snap = income_guideline_snapshot(monthly, rent_amount)
    app.update(snap)
    return app

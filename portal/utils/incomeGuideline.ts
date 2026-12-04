/** Soft guideline: monthly income should be at least 3× rent. Does not block apply. */

export const INCOME_TO_RENT_MIN_MULTIPLIER = 3;

export function parseMonthlyIncome(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const n = parseFloat(raw.replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

export function incomeMeetsRentGuideline(monthlyIncome: number, rentAmount: number): boolean {
  if (!rentAmount || rentAmount <= 0) return true;
  if (!monthlyIncome || monthlyIncome <= 0) return false;
  return monthlyIncome >= rentAmount * INCOME_TO_RENT_MIN_MULTIPLIER;
}

export function incomeGuidelineSnapshot(monthlyIncome: number, rentAmount: number) {
  const income = Math.max(0, Number(monthlyIncome) || 0);
  const rent = Math.max(0, Number(rentAmount) || 0);
  const required = rent > 0 ? rent * INCOME_TO_RENT_MIN_MULTIPLIER : 0;
  const ratio = rent > 0 ? income / rent : 0;
  const below = rent > 0 && income > 0 ? income < required : false;
  return {
    incomeBelow3xRent: below,
    /** How many times monthly income covers rent (e.g. 4.5 means income is 4.5× rent). */
    incomeToRentRatio: Math.round(ratio * 100) / 100,
    incomeRequiredFor3x: Math.round(required * 100) / 100,
    rentAmount: rent,
    monthlyIncome: income,
  };
}

/** Format income÷rent for staff UI, e.g. 4.5 → "4.5", 3 → "3". */
export function formatIncomeToRentMultiple(ratio: number): string {
  if (!Number.isFinite(ratio) || ratio <= 0) return '—';
  const rounded = Math.round(ratio * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Staff-facing rent:income style ratio, e.g. "1 : 4.5". */
export function formatRentToIncomeColonRatio(ratio: number): string {
  const multiple = formatIncomeToRentMultiple(ratio);
  if (multiple === '—') return '—';
  return `1 : ${multiple}`;
}

export function applicantIncome(app: {
  monthlyIncome?: number;
  employment?: { monthlyIncome?: number };
} | null | undefined): number {
  if (!app) return 0;
  return parseMonthlyIncome(app.monthlyIncome ?? app.employment?.monthlyIncome ?? 0);
}

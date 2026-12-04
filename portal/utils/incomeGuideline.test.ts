import { describe, expect, it } from 'vitest';
import {
  formatIncomeToRentMultiple,
  incomeGuidelineSnapshot,
  incomeMeetsRentGuideline,
  parseMonthlyIncome,
} from './incomeGuideline';

describe('income guideline (3x rent soft rule)', () => {
  it('parses currency-like income strings', () => {
    expect(parseMonthlyIncome('$4,500.00')).toBe(4500);
    expect(parseMonthlyIncome(3200)).toBe(3200);
  });

  it('passes when income is at least 3× rent', () => {
    expect(incomeMeetsRentGuideline(4500, 1500)).toBe(true);
    expect(incomeMeetsRentGuideline(4499, 1500)).toBe(false);
  });

  it('snapshots below-guideline applicants for staff UI', () => {
    const snap = incomeGuidelineSnapshot(2000, 1000);
    expect(snap.incomeBelow3xRent).toBe(true);
    expect(snap.incomeRequiredFor3x).toBe(3000);
    expect(formatIncomeToRentMultiple(snap.incomeToRentRatio)).toBe('2');
  });
});

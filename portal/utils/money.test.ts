import { describe, expect, it } from 'vitest';
import { money } from './money';

describe('money', () => {
  it('always shows two decimals and separators', () => {
    expect(money(14025.75)).toBe('$14,025.75');
    expect(money(1500)).toBe('$1,500.00');
    expect(money('1200.5')).toBe('$1,200.50');
    expect(money(undefined)).toBe('$0.00');
  });
});

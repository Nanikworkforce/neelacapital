import { describe, expect, it } from 'vitest';
import { formatDateMMDDYYYY } from './date';

describe('formatDateMMDDYYYY', () => {
  it('formats date-only strings without timezone shift', () => {
    expect(formatDateMMDDYYYY('2026-12-04')).toBe('12/04/2026');
  });

  it('returns empty for blank values', () => {
    expect(formatDateMMDDYYYY(null)).toBe('');
    expect(formatDateMMDDYYYY(undefined)).toBe('');
    expect(formatDateMMDDYYYY('')).toBe('');
  });
});

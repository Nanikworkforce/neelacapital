import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatDateMMDDYYYY, toLocalInputValue } from './date';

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

describe('toLocalInputValue', () => {
  const originalZone = process.env.TZ;
  beforeEach(() => { process.env.TZ = 'America/Chicago'; });
  afterEach(() => {
    if (originalZone === undefined) delete process.env.TZ;
    else process.env.TZ = originalZone;
  });

  it('shows a saved visit in Houston time, winter and summer', () => {
    expect(toLocalInputValue('2026-12-23T20:00:00Z')).toBe('2026-12-23T14:00');
    expect(toLocalInputValue('2026-07-23T19:00:00+00:00')).toBe('2026-07-23T14:00');
  });

  it('gives back the same moment when saved again unchanged', () => {
    const saved = '2026-12-24T03:30:00.000Z';
    expect(new Date(toLocalInputValue(saved)).toISOString()).toBe(saved);
  });

  it('is blank when nothing is scheduled', () => {
    expect(toLocalInputValue('')).toBe('');
    expect(toLocalInputValue(null)).toBe('');
  });
});

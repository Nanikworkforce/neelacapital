import { describe, expect, it } from 'vitest';
import { monthKey, occupancyLabel, percentChange, portfolioOccupancy, revenueForMonth } from './dashboardNumbers';

const home = (id: string, name: string, address: string, extra = {}) => ({ id, name, address, units: 1, ...extra }) as any;
const person = (propertyUnit: string, status = 'Active', extra = {}) => ({ propertyUnit, status, ...extra }) as any;

describe('dashboard numbers', () => {
  it('counts homes, not people on file', () => {
    const homes = [home('1', 'Unit 1', '10 Oak St'), home('2', 'Unit 2', '10 Oak St'), home('3', 'Pine', '20 Pine St'), home('4', 'Elm', '30 Elm St')];
    const people = [person('10 Oak St - Unit 1'), person('Pine', 'Applicant'), person('Pine', 'Past'), person('Elm')];
    expect(portfolioOccupancy(homes, people)).toEqual({ occupied: 2, doors: 4, percent: 50 });
  });

  it('does not count roommates twice, and says when there is nothing to measure', () => {
    expect(portfolioOccupancy([home('1', 'Pine', '20 Pine St')], [person('Pine'), person('Pine')]).percent).toBe(100);
    const none = portfolioOccupancy([], []);
    expect(none.percent).toBeNull();
    expect(occupancyLabel(none.percent)).toBe('No data');
    expect(occupancyLabel(50)).toBe('Vacancies');
  });

  it('uses the linked property when there is one', () => {
    const homes = [home('1', 'Unit 1', '10 Oak St'), home('2', 'Unit 1', '99 Ash St')];
    expect(portfolioOccupancy(homes, [person('Unit 1', 'Active', { property: 2 })]).occupied).toBe(1);
  });

  it('adds up one month of received money, without deposits', () => {
    const pay = (date: string, amount: number, extra = {}) => ({ date, amount, status: 'Paid', type: 'Rent', ...extra }) as any;
    const rows = [
      pay('2026-12-01', 1000), pay('2026-12-05', 1000, { confirmedAmount: 900 }), pay('2026-12-06', 500, { type: 'Deposit' }),
      pay('2026-12-07', 800, { status: 'Pending' }), pay('2026-11-30', 700),
    ];
    expect(revenueForMonth(rows, '2026-12')).toBe(1900);
    expect(revenueForMonth(rows, '2026-11')).toBe(700);
  });

  it('handles January and a first month with no history', () => {
    expect(monthKey(new Date(2027, 0, 31), -1)).toBe('2026-12');
    expect(percentChange(110, 100)).toBe(10);
    expect(percentChange(100, 0)).toBeNull();
  });
});

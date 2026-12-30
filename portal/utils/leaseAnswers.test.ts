import { describe, expect, it } from 'vitest';
import { EMPTY_LEASE_ANSWERS, EMPTY_VEHICLE, leaseAnswerRows, leaseAnswersError, leaseAnswersPayload } from './leaseAnswers';

const done = {
  ...EMPTY_LEASE_ANSWERS,
  everEvicted: false, everBankrupt: false, everConvicted: false, smokes: false, willInsure: true, activeMilitary: false,
};

describe('lease answers', () => {
  it('needs every yes/no question answered', () => {
    expect(leaseAnswersError(EMPTY_LEASE_ANSWERS, false)).toMatch(/evicted/);
    expect(leaseAnswersError({ ...done, activeMilitary: null }, false)).toMatch(/military/);
    expect(leaseAnswersError(done, false)).toBeNull();
  });
  it('asks pet questions only when there are pets', () => {
    expect(leaseAnswersError(done, true)).toMatch(/vaccinations/);
    expect(leaseAnswersError({ ...done, petsVaccinated: true, petBiteHistory: true }, true)).toMatch(/details/);
    expect(leaseAnswersPayload({ ...done, petBiteHistory: true, petBiteDetails: 'x' }, false).petBiteDetails).toBe('');
  });
  it('needs an explanation after a yes', () => {
    expect(leaseAnswersError({ ...done, everEvicted: true }, false)).toMatch(/explain/);
  });
  it('drops empty vehicles and shows staff only what was answered', () => {
    const saved = leaseAnswersPayload({ ...done, vehicles: [EMPTY_VEHICLE, { ...EMPTY_VEHICLE, make: 'Kia', plate: 'ABC1', state: 'TX' }] }, false);
    expect(saved.vehicles).toHaveLength(1);
    const rows = Object.fromEntries(leaseAnswerRows(saved));
    expect(rows.Vehicles).toBe('Kia plate ABC1 TX');
    expect(rows['Smokes or vapes']).toBe('No');
    expect(rows).not.toHaveProperty('Supervisor');
    expect(leaseAnswerRows(undefined)).toEqual([]);
  });
});

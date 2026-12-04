import { describe, expect, it } from 'vitest';
import { TenantStatus } from '../types';
import { isRentCollectionResident } from './tenantStatus';

describe('isRentCollectionResident', () => {
  it('includes active residents and exit/eviction states', () => {
    expect(isRentCollectionResident(TenantStatus.ACTIVE)).toBe(true);
    expect(isRentCollectionResident(TenantStatus.MOVING_OUT)).toBe(true);
    expect(isRentCollectionResident(TenantStatus.EVICTION_PENDING)).toBe(true);
  });

  it('excludes applicants and pre-move-in statuses from rents Attention Needed', () => {
    expect(isRentCollectionResident(TenantStatus.APPLICANT)).toBe(false);
    expect(isRentCollectionResident(TenantStatus.APPROVED)).toBe(false);
    expect(isRentCollectionResident(TenantStatus.PAST)).toBe(false);
    expect(isRentCollectionResident(TenantStatus.DECLINED)).toBe(false);
  });

  it('treats missing status as not a rent resident', () => {
    expect(isRentCollectionResident(undefined)).toBe(false);
    expect(isRentCollectionResident(null)).toBe(false);
    expect(isRentCollectionResident('')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { pickPrimaryLeaseDocument } from './leaseDocument';

describe('pickPrimaryLeaseDocument', () => {
  it('prefers AwaitingLandlord over a newer Sent lease', () => {
    const primary = pickPrimaryLeaseDocument([
      { id: 60, type: 'Lease Agreement', status: 'Sent' },
      { id: 54, type: 'Lease Agreement', status: 'AwaitingLandlord' },
      { id: 50, type: 'Lease Agreement', status: 'Voided' },
    ]);
    expect(primary?.id).toBe(54);
    expect(primary?.status).toBe('AwaitingLandlord');
  });

  it('prefers Signed over AwaitingLandlord', () => {
    const primary = pickPrimaryLeaseDocument([
      { id: 54, type: 'Lease Agreement', status: 'AwaitingLandlord' },
      { id: 61, type: 'Lease Agreement', status: 'Signed' },
    ]);
    expect(primary?.id).toBe(61);
  });

  it('ignores voided when a live lease exists', () => {
    const primary = pickPrimaryLeaseDocument([
      { id: 99, type: 'Lease Agreement', status: 'Voided' },
      { id: 54, type: 'Lease Agreement', status: 'Sent' },
    ]);
    expect(primary?.id).toBe(54);
  });
});

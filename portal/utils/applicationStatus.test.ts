import { describe, expect, it } from 'vitest';
import { resolveApplicantStage } from './applicationStatus';

describe('resolveApplicantStage', () => {
  it('allows signing when lease is Sent', () => {
    const stage = resolveApplicantStage({
      tenantStatus: 'Approved',
      leaseStatus: 'Sent',
    });
    expect(stage.canSignLease).toBe(true);
    expect(stage.id).toBe('lease_ready_to_sign');
  });

  it('marks declined applications clearly', () => {
    const stage = resolveApplicantStage({ tenantStatus: 'Declined' });
    expect(stage.id).toBe('declined');
    expect(stage.canSignLease).toBe(false);
  });

  it('treats active residents as complete', () => {
    const stage = resolveApplicantStage({ tenantStatus: 'Active' });
    expect(stage.id).toBe('active');
    expect(stage.canSignLease).toBe(false);
  });
});

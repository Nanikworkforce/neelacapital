import { TenantStatus } from '../types';

/** Residents who belong in rents / overdue / collections — not applicants or pre-move-in. */
export function isRentCollectionResident(status: string | TenantStatus | undefined | null): boolean {
  return (
    status === TenantStatus.ACTIVE ||
    status === TenantStatus.MOVING_OUT ||
    status === TenantStatus.EVICTION_PENDING
  );
}

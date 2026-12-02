/** Prefer the lease a tenant should open from overview / signing. */

const ACTIVE_STATUSES = new Set([
  'Signed',
  'Sent',
  'AwaitingOccupant',
  'AwaitingLandlord',
]);

function leaseId(doc: any): number {
  const n = Number(doc?.id);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Pick the primary Lease Agreement for a tenant.
 * Prefers Signed, then in-progress signing, then newest non-Voided draft.
 * Never prefers Voided / replaced history rows over a live signed lease.
 */
export function pickPrimaryLeaseDocument(docs: any[] | null | undefined): any | null {
  const leases = (docs || []).filter((d) => d && d.type === 'Lease Agreement');
  if (!leases.length) return null;

  const byNewest = [...leases].sort((a, b) => leaseId(b) - leaseId(a));
  const signed = byNewest.find((d) => d.status === 'Signed');
  if (signed) return signed;

  const inProgress = byNewest.find((d) => ACTIVE_STATUSES.has(String(d.status || '')));
  if (inProgress) return inProgress;

  const live = byNewest.find((d) => String(d.status || '') !== 'Voided');
  return live || byNewest[0] || null;
}

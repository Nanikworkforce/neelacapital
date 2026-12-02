/** Prefer the lease a tenant should open from overview / signing / Documents. */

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

function isLeaseAgreement(doc: any): boolean {
  return Boolean(doc && doc.type === 'Lease Agreement');
}

/**
 * Pick the primary Lease Agreement for a tenant.
 * Prefers Signed, then in-progress signing, then newest non-Voided draft.
 * Never prefers Voided / replaced history rows over a live signed lease.
 */
export function pickPrimaryLeaseDocument(docs: any[] | null | undefined): any | null {
  const leases = (docs || []).filter(isLeaseAgreement);
  if (!leases.length) return null;

  const byNewest = [...leases].sort((a, b) => leaseId(b) - leaseId(a));
  const signed = byNewest.find((d) => String(d.status || '') === 'Signed');
  if (signed) return signed;

  const inProgress = byNewest.find((d) => ACTIVE_STATUSES.has(String(d.status || '')));
  if (inProgress) return inProgress;

  const live = byNewest.find((d) => String(d.status || '') !== 'Voided');
  return live || byNewest[0] || null;
}

/**
 * Tenant Documents tab: one current lease + other notices.
 * Hides superseded draft/sent lease rows so the list isn't full of duplicates.
 */
export function filterDocumentsForTenantPortal(docs: any[] | null | undefined): any[] {
  const list = Array.isArray(docs) ? docs : [];
  const primaryLease = pickPrimaryLeaseDocument(list);
  const primaryId = primaryLease ? String(primaryLease.id) : null;

  return list.filter((d) => {
    if (!d) return false;
    if (!isLeaseAgreement(d)) return true;
    if (String(d.status || '') === 'Voided') return false;
    if (!primaryId) return false;
    return String(d.id) === primaryId;
  });
}

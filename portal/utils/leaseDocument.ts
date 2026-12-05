/** Prefer the lease a tenant should open from overview / signing / Documents. */

function filenamePart(raw: unknown, maxLen = 48): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return (cleaned || 'Unknown').slice(0, maxLen);
}

function filenameDate(raw: unknown): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const parsed = s ? new Date(s) : null;
  if (parsed && !Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Download name for lease PDFs, e.g.
 * Signed_Lease_Jane_Doe_6705_Sherman_Street_2026-03-02.pdf
 */
export function buildLeaseDownloadFilename(opts: {
  tenantName?: string | null;
  propertyUnit?: string | null;
  signedAt?: string | null;
  prefix?: string;
}): string {
  const prefix = opts.prefix || 'Signed_Lease';
  const name = filenamePart(opts.tenantName, 48);
  const unit = filenamePart(opts.propertyUnit, 48);
  const date = filenameDate(opts.signedAt);
  return `${prefix}_${name}_${unit}_${date}.pdf`;
}

function leaseId(doc: any): number {
  const n = Number(doc?.id);
  return Number.isFinite(n) ? n : 0;
}

function isLeaseAgreement(doc: any): boolean {
  return Boolean(doc && doc.type === 'Lease Agreement');
}

/** Lower number = more advanced in the signing flow (prefer over a newer Sent). */
function signingRank(status: unknown): number {
  switch (String(status || '')) {
    case 'Signed':
      return 0;
    case 'AwaitingLandlord':
      return 1;
    case 'AwaitingOccupant':
      return 2;
    case 'Sent':
      return 3;
    case 'Draft':
      return 4;
    default:
      return 9;
  }
}

/**
 * Pick the primary Lease Agreement for a tenant.
 * Prefers furthest-along signing status (Signed → AwaitingLandlord → Occupant → Sent),
 * then newest id. Never prefers Voided / replaced history rows over a live lease.
 */
export function pickPrimaryLeaseDocument(docs: any[] | null | undefined): any | null {
  const leases = (docs || []).filter(isLeaseAgreement);
  if (!leases.length) return null;

  const live = leases.filter((d) => String(d.status || '') !== 'Voided');
  const pool = live.length ? live : leases;

  const ranked = [...pool].sort((a, b) => {
    const rankDiff = signingRank(a.status) - signingRank(b.status);
    if (rankDiff !== 0) return rankDiff;
    return leaseId(b) - leaseId(a);
  });
  return ranked[0] || null;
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

/** Non-lease LegalDocuments (rent reminders, late notices, violations, etc.). */
export function isLegalNotice(doc: any): boolean {
  if (!doc || isLeaseAgreement(doc)) return false;
  if (String(doc.status || '') === 'Voided') return false;
  return true;
}

/** Resident notice mailbox — newest first. */
export function filterNoticesForTenantPortal(docs: any[] | null | undefined): any[] {
  return (docs || [])
    .filter(isLegalNotice)
    .sort((a, b) => {
      const da = String(a.created_at || a.createdAt || '');
      const db = String(b.created_at || b.createdAt || '');
      if (da !== db) return db.localeCompare(da);
      return leaseId(b) - leaseId(a);
    });
}

/** Primary lease only (for Official Documents section). */
export function filterLeasesForTenantPortal(docs: any[] | null | undefined): any[] {
  const primary = pickPrimaryLeaseDocument(docs);
  return primary ? [primary] : [];
}

export function noticeDownloadPrefix(docType: string | null | undefined): string {
  const t = String(docType || 'Notice')
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 48);
  return t || 'Notice';
}

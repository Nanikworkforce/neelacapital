/**
 * Format a date as MM/DD/YYYY.
 * Accepts Date, date-only (YYYY-MM-DD), or full ISO strings (…T…Z).
 */
export function formatDateMMDDYYYY(value: Date | string | null | undefined): string {
  if (value == null || value === '') return '';

  if (typeof value === 'string') {
    // Date-only — avoid UTC timezone shifting the calendar day
    const dateOnly = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnly) {
      return `${dateOnly[2]}/${dateOnly[3]}/${dateOnly[1]}`;
    }
    // ISO datetime — take calendar parts from the parsed local time
    const iso = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})T/);
    if (iso) {
      const date = new Date(value);
      if (!Number.isNaN(date.getTime())) {
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const year = date.getFullYear();
        return `${month}/${day}/${year}`;
      }
      return `${iso[2]}/${iso[3]}/${iso[1]}`;
    }
  }

  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return String(value);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const year = date.getFullYear();
  return `${month}/${day}/${year}`;
}

/**
 * Format date + time for activity / ticket timestamps.
 * Example: 09/02/2026 1:36 PM
 */
export function formatDateTime(value: Date | string | null | undefined): string {
  if (value == null || value === '') return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return formatDateMMDDYYYY(value);

  // Date-only strings: no useful time — show date only
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return formatDateMMDDYYYY(value);
  }

  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 || 12;
  return `${formatDateMMDDYYYY(date)} ${displayHours}:${minutes} ${ampm}`;
}

/**
 * Format date + time in UTC (admin application timestamps).
 * Example: 10/19/2026 1:09 AM UTC
 */
export function formatDateTimeUTC(value: Date | string | null | undefined): string {
  if (value == null || value === '') return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return String(value);

  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return formatDateMMDDYYYY(value);
  }

  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const year = date.getUTCFullYear();
  const hours = date.getUTCHours();
  const minutes = String(date.getUTCMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const displayHours = hours % 12 || 12;
  return `${month}/${day}/${year} ${displayHours}:${minutes} ${ampm} UTC`;
}

/** A saved time as the viewer's own clock time, for <input type="datetime-local">. */
export function toLocalInputValue(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Normalize to YYYY-MM-DD for <input type="date"> / API fields. */
export function toDateInputValue(value: Date | string | null | undefined): string {
  if (value == null || value === '') return '';
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const us = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (us) {
    const [, m, d, y] = us;
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  const date = new Date(s);
  if (Number.isNaN(date.getTime())) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Add N calendar months to a YYYY-MM-DD (or Date); returns YYYY-MM-DD. */
export function addMonthsToDateString(rawDate: string | null | undefined, months: number): string {
  const start = toDateInputValue(rawDate);
  if (!start) return '';
  const [y, m, d] = start.split('-').map(Number);
  if (!y || !m || !d) return '';
  const base = new Date(y, m - 1, d);
  const targetMonth = base.getMonth() + months;
  const result = new Date(base.getFullYear(), targetMonth, 1);
  const lastDay = new Date(result.getFullYear(), result.getMonth() + 1, 0).getDate();
  result.setDate(Math.min(d, lastDay));
  return toDateInputValue(result);
}

/**
 * Agreement start for prefills: saved lease_start, else approved early move-in,
 * else desired move-in.
 */
export function resolveAgreementStartDate(input: {
  leaseStart?: string | null;
  applicationData?: Record<string, unknown> | null;
}): string {
  const app = (input.applicationData || {}) as Record<string, unknown>;
  const opts = (app.leaseOptions && typeof app.leaseOptions === 'object')
    ? (app.leaseOptions as Record<string, unknown>)
    : {};

  const saved = toDateInputValue(input.leaseStart);
  if (saved) return saved;

  // Staff-approved early move-in becomes the lease/agreement start
  if (opts.earlyMoveInAllowed === true) {
    const early = toDateInputValue(opts.earlyMoveInDate as string | undefined);
    if (early) return early;
  }

  return (
    toDateInputValue(app.desiredMoveInDate as string | undefined)
    || toDateInputValue(app.earlyMoveInDate as string | undefined)
    || ''
  );
}

/**
 * Prefer saved lease_start/end; otherwise derive from approved early move-in /
 * desiredMoveInDate + desiredLeaseMonths (default 12).
 */
export function resolveLeaseDatesFromApplication(input: {
  leaseStart?: string | null;
  leaseEnd?: string | null;
  applicationData?: Record<string, unknown> | null;
}): { leaseStart: string; leaseEnd: string } {
  const app = (input.applicationData || {}) as Record<string, unknown>;
  const start = resolveAgreementStartDate(input);
  let months = 12;
  try {
    months = Math.max(1, Math.min(60, parseInt(String(app.desiredLeaseMonths ?? 12), 10) || 12));
  } catch {
    months = 12;
  }
  const opts = (app.leaseOptions && typeof app.leaseOptions === 'object')
    ? (app.leaseOptions as Record<string, unknown>)
    : {};
  if (String(opts.termType || '').toLowerCase() === 'twelve_month') months = 12;

  const end =
    toDateInputValue(input.leaseEnd) ||
    (start ? addMonthsToDateString(start, months) : '');
  return { leaseStart: start, leaseEnd: end };
}

/**
 * Human-readable relative time for activity feeds (e.g. "5m ago", "Yesterday").
 * Future or invalid dates fall back to MM/DD/YYYY — never negative "Xm ago".
 */
export function formatRelativeTimeAgo(value: Date | string | null | undefined): string {
  if (value == null) return '';
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';

  const diffMs = Date.now() - date.getTime();
  if (diffMs < 0) {
    return formatDateMMDDYYYY(date);
  }

  const diffMins = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) {
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const ampm = hours >= 12 ? 'PM' : 'AM';
    const displayHours = hours % 12 || 12;
    return `${displayHours}:${minutes.toString().padStart(2, '0')} ${ampm}`;
  }
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  return formatDateMMDDYYYY(date);
}

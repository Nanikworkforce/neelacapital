import { Tenant, Payment, MaintenanceRequest, Listing, Property, LeaseSigningMetadata, ShortStayBooking, ShortStayBlockedDate, OperatingExpense, IncomeStatementSummary, PropertyManagerProfile, CreatePropertyManagerInput, PropertyManagerSignupInput, PropertyUnit, PropertyMonthInput, PropertyMonthInputLine, Inquiry, ShortStayGuest, ShortStayGuestMessage, ShortStayCleaningTask, ShortStayGuestFeedback, ShortStayPricingRecommendation } from '../types';
import { getAuthHeader, clearInvalidTokens, refreshAccessToken, refreshTokenIfNeeded } from './auth';
import { applyListingImages } from '../utils/listingImages';
import { getApiOrigin } from '../utils/apiOrigin';
import { browserFetch, isNetworkFailure, isRequestTimeout } from '../utils/userFacingError';
import { resolveLeaseDatesFromApplication } from '../utils/date';

// In dev, use Vite proxy (/api → backend) unless VITE_API_URL is set explicitly.
const BASE_URL = getApiOrigin();
const API_URL = `${BASE_URL}/api`;

export interface OnlinePaymentSummary {
  enabled: boolean;
  charges: { id: number; label: string; amount: string; due: string }[];
  moveInAmount: string;
  processing: { amount: string; started: string }[];
  autopay: { enabled: boolean; method: string; problem: string };
}

export interface TextReminders { enabled: boolean; optedIn: boolean; phone: string }

export interface PropertyCalendars {
  exportUrl: string;
  calendars: { id: number; name: string; error: string; lastSyncedAt: string | null }[];
}

export interface ScreeningState {
  enabled: boolean;
  provider: string;
  requests: {
    id: number; provider: string; status: 'sent' | 'completed' | 'cancelled'; creditScore: number | null;
    backgroundResult: string; notes: string; requestedAt: string;
  }[];
}

/** Signed-in JSON request that throws the server's own message when it says no. */
async function sendJson(path: string, method: string, body: unknown, fallback: string): Promise<any> {
  const response = await fetchWithAuth(`${API_URL}${path}`, {
    method,
    headers: getHeaders(body !== undefined, true),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(parseApiErrorBody(data, fallback));
  return data;
}

const toTextReminders = (d: any): TextReminders => ({
  enabled: Boolean(d.enabled), optedIn: Boolean(d.opted_in), phone: d.phone || '',
});

const toPropertyCalendars = (d: any): PropertyCalendars => ({
  exportUrl: d.export_url,
  calendars: (d.calendars || []).map((c: any) => ({
    id: c.id, name: c.name, error: c.error || '', lastSyncedAt: c.last_synced_at,
  })),
});

function parseApiErrorBody(data: unknown, fallback: string): string {
  if (!data || typeof data !== 'object') return fallback;
  const err = data as Record<string, unknown>;
  if (typeof err.error === 'string') return err.error;
  if (typeof err.detail === 'string') return err.detail;
  if (Array.isArray(err.detail) && err.detail.length > 0) return String(err.detail[0]);
  const firstField = Object.values(err).find((v) => Array.isArray(v) && v.length > 0);
  if (Array.isArray(firstField)) return String(firstField[0]);
  return fallback;
}

function mapPropertyManagerRow(row: Record<string, unknown>): PropertyManagerProfile {
  const statusRaw = String(row.status || 'approved');
  const status = (['pending', 'approved', 'declined'].includes(statusRaw)
    ? statusRaw
    : 'approved') as PropertyManagerProfile['status'];
  return {
    id: String(row.id),
    user: Number(row.user),
    userEmail: String(row.user_email || ''),
    userName: String(row.user_name || ''),
    firstName: row.first_name != null ? String(row.first_name) : undefined,
    middleName: row.middle_name != null ? String(row.middle_name) : undefined,
    lastName: row.last_name != null ? String(row.last_name) : undefined,
    phone: String(row.phone || ''),
    status,
    propertyIds: ((row.property_ids as number[]) || []).map(String),
    assignedProperties: ((row.assigned_properties as Record<string, unknown>[]) || []).map((p) => ({
      id: String(p.id),
      name: String(p.name || ''),
      address: String(p.address || ''),
      city: String(p.city || ''),
      state: String(p.state || ''),
      image: (p.image as string) || null,
    })),
    createdAt: String(row.created_at || ''),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
  };
}

// Track if we're currently refreshing to avoid multiple simultaneous refresh attempts
let isRefreshing = false;
let refreshPromise: Promise<void> | null = null;

/** In-memory lease PDF blobs — reopen / View Signed Lease without re-downloading. */
/**
 * Lease PDFs by document id. `version` is the lease's signing stage (status + signed date):
 * the same document id gets new bytes each time a party signs, so a cached copy from an
 * earlier stage must never be served once the stage changes.
 */
const _pdfBlobCache = new Map<string, { blob: Blob; at: number; version: string }>();
/** Signing-stage key for a lease document, used to keep the PDF cache in step with signatures. */
export const leasePdfVersion = (doc: any): string =>
  doc
    ? [
        String(doc.status || ''),
        String(doc.signedAt || doc.signed_at || ''),
        String(doc.signedPdfUrl || doc.signed_pdf_url || ''),
        String(doc.updatedAt || doc.updated_at || ''),
      ].join('|')
    : '';
const _PDF_BLOB_CACHE_MS = 15 * 60 * 1000;
const _pdfCacheHitUsable = (
  hit: { at: number; version: string },
  version: string | undefined,
): boolean => {
  if (Date.now() - hit.at >= _PDF_BLOB_CACHE_MS) return false;
  if (version !== undefined) return hit.version === version;
  // No version given: only a fully signed copy is safe to reuse.
  return hit.version.toLowerCase().startsWith('signed|');
};

/**
 * Helper function to get headers with authentications.
 * @param includeContentType - Whether to include Content-Type headers
 * @param includeAuth - Whether to include Authorization header (default: true)
 */
const getHeaders = (includeContentType: boolean = true, includeAuth: boolean = true): HeadersInit => {
  const headers: HeadersInit = {};
  if (includeContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (includeAuth) {
    const authHeader = getAuthHeader();
    if (authHeader) {
      headers['Authorization'] = authHeader;
    }
  }
  return headers;
};

/**
 * Wrapper for fetch that automatically handles token refresh on 401 errors.
 * Proactively refreshes tokens if they're expiring soon.
 */
const withFreshAuthHeaders = (headers: HeadersInit | undefined): HeadersInit => {
  const next: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      next[key] = value;
    });
  } else if (Array.isArray(headers)) {
    for (const [key, value] of headers) next[key] = value;
  } else if (headers) {
    Object.assign(next, headers);
  }
  const authHeader = getAuthHeader();
  if (authHeader) {
    next['Authorization'] = authHeader;
  }
  return next;
};

const isNetworkFetchError = isNetworkFailure;

const fetchWithAuth = async (
  url: string,
  options: RequestInit = {},
  retryOn401: boolean = true
): Promise<Response> => {
  const wantsAuth =
    !!options.headers &&
    (Object.prototype.hasOwnProperty.call(options.headers as object, 'Authorization') ||
      (typeof (options.headers as Headers).has === 'function' &&
        (options.headers as Headers).has('Authorization')));

  // Proactively refresh, then always stamp the latest token onto headers.
  if (wantsAuth) {
    await refreshTokenIfNeeded();
  }
  let headers = wantsAuth ? withFreshAuthHeaders(options.headers) : options.headers;
  const run = () => browserFetch(url, { ...options, headers });

  let response: Response;
  try {
    response = await run();
  } catch (error) {
    // One retry for transient browser/network failures (common under connection pressure).
    // Not after a timeout: we already waited a full minute, and a second wait only doubles it.
    if (!isNetworkFetchError(error) || isRequestTimeout(error) || options.signal?.aborted) throw error;
    await new Promise((r) => setTimeout(r, 600));
    if (wantsAuth) {
      await refreshTokenIfNeeded();
      headers = withFreshAuthHeaders(options.headers);
    }
    response = await browserFetch(url, { ...options, headers });
  }

  // If we get a 401 and retry is enabled, try to refresh token and retry
  if (response.status === 401 && retryOn401 && wantsAuth) {
    // Check if we're already refreshing
    if (isRefreshing && refreshPromise) {
      await refreshPromise;
      headers = withFreshAuthHeaders(options.headers);
      response = await browserFetch(url, { ...options, headers });
    } else {
      isRefreshing = true;
      refreshPromise = (async () => {
        try {
          await refreshAccessToken();
        } catch (error) {
          clearInvalidTokens();
          throw error;
        } finally {
          isRefreshing = false;
          refreshPromise = null;
        }
      })();

      try {
        await refreshPromise;
        headers = withFreshAuthHeaders(options.headers);
        response = await browserFetch(url, { ...options, headers });
      } catch {
        return response;
      }
    }
  }

  return response;
};

export interface PaymentDetailsDraft {
  subject: string;
  tenant_name: string;
  property: string;
  rent: string;
  deposit: string;
  lease_start: string;
  rent_due: string;
  pay_to: string;
  memo: string;
  methods: string;
  note: string;
  company: string;
}

export const api = {
  mapOperatingExpense: (item: any): OperatingExpense => ({
    id: String(item.id),
    property: item.property != null ? String(item.property) : null,
    propertyName: item.property_name || '',
    unit: item.unit != null ? String(item.unit) : null,
    unitLabel: item.unit_label || '',
    amount: parseFloat(item.amount),
    category: item.category,
    visibility: item.visibility,
    date: item.date,
    notes: item.notes || '',
    createdByName: item.created_by_name || '',
    createdByIsManager: !!item.created_by_is_manager,
    createdAt: item.created_at,
    approvalStatus: item.approval_status || 'approved',
    approvalNotes: item.approval_notes || '',
    approvedAt: item.approved_at || '',
  }),

  getTenants: async (opts?: { archived?: boolean }): Promise<Tenant[]> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${opts?.archived ? '?archived=1' : ''}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch tenants');
    const data = await response.json();
    // Map backend fields to frontend types if necessary (e.g. snake_case to camelCase)
    // Django Rest Framework defaults to snake_case, but our types are camelCase.
    // We need to map them or configure DRF to use camelCase.
    // For now, let's map manually to be safe and explicit.
    return data.map((item: any) => {
      const dates = resolveLeaseDatesFromApplication({
        leaseStart: item.lease_start,
        leaseEnd: item.lease_end,
        applicationData: item.application_data,
      });
      return {
        ...item,
        id: String(item.id), // Ensure ID is always a string
        propertyUnit: item.property_unit,
        leaseStart: dates.leaseStart || item.lease_start,
        leaseEnd: dates.leaseEnd || item.lease_end,
        rentAmount: parseFloat(item.rent_amount),
        deposit: parseFloat(item.deposit),
        balance: parseFloat(item.balance),
        depositPaid: !!item.deposit_paid,
        depositPending: !!item.deposit_pending,
        creditScore: item.credit_score,
        backgroundCheckStatus: item.background_check_status,
        applicationData: item.application_data,
        leaseStatus: item.lease_status,
        signedLeaseUrl: item.signed_lease_url,
        photoIdFiles: item.photo_id_files || [],
        incomeVerificationFiles: item.income_verification_files || [],
        backgroundCheckFiles: item.background_check_files || [],
        archivedAt: item.archived_at || null,
      };
    });
  },

  mapPaymentFromBackend: (item: any): Payment => ({
    id: String(item.id),
    tenantId: String(item.tenant?.id ?? item.tenant ?? ''),
    tenantName: item.tenant_name || undefined,
    tenantPropertyUnit: item.tenant_property_unit || undefined,
    amount: parseFloat(item.amount),
    confirmedAmount: item.confirmed_amount != null ? parseFloat(item.confirmed_amount) : null,
    date: item.date,
    status: item.status,
    reviewLabel: item.review_label || undefined,
    type: item.type,
    method: item.method,
    reference: item.reference || undefined,
    proofOfPaymentFiles: item.proof_of_payment_files || [],
    hasProof: Boolean(
      item.has_proof
      || (Array.isArray(item.proof_of_payment_files) && item.proof_of_payment_files.length > 0)
      || item.review_label === 'under_review',
    ),
    confirmedByName: item.confirmed_by_name || undefined,
    confirmedAt: item.confirmed_at || undefined,
    varianceNotes: item.variance_notes || undefined,
    rejectionReason: item.rejection_reason || undefined,
  }),

  getPayments: async (): Promise<Payment[]> => {
    const response = await fetchWithAuth(`${API_URL}/payments/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch payments');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    return rows.map((item: any) => api.mapPaymentFromBackend(item));
  },

  confirmPayment: async (
    id: string,
    opts?: { confirmedAmount?: number; varianceNotes?: string },
  ): Promise<Payment> => {
    const body: Record<string, unknown> = {};
    if (opts?.confirmedAmount != null) body.confirmed_amount = opts.confirmedAmount;
    if (opts?.varianceNotes) body.variance_notes = opts.varianceNotes;
    const response = await fetchWithAuth(`${API_URL}/payments/${id}/confirm/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to confirm payment' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to confirm payment');
    }
    return api.mapPaymentFromBackend(await response.json());
  },

  createPayment: async (paymentData: Partial<Payment> & { proofFiles?: File[] }): Promise<Payment & { invoice_email_sent?: boolean }> => {
    const hasProofFiles = paymentData.proofFiles && paymentData.proofFiles.length > 0;
    
    let body: FormData | string;
    let headers: HeadersInit;
    
    if (hasProofFiles) {
      const formData = new FormData();
      formData.append('tenant', paymentData.tenantId!);
      formData.append('amount', String(paymentData.amount ?? 0));
      formData.append('date', paymentData.date!);
      formData.append('status', paymentData.status ?? 'Pending');
      formData.append('type', paymentData.type ?? 'Rent');
      formData.append('method', paymentData.method!);
      if (paymentData.reference) formData.append('reference', paymentData.reference);
      paymentData.proofFiles!.forEach((file: File) => {
        formData.append('proof_of_payment_files_upload', file);
      });
      body = formData;
      headers = getHeaders(false);
    } else {
      const backendData = {
        tenant: paymentData.tenantId,
        amount: paymentData.amount?.toString(),
        date: paymentData.date,
        status: paymentData.status,
        type: paymentData.type,
        method: paymentData.method,
        reference: paymentData.reference || null,
      };
      body = JSON.stringify(backendData);
      headers = getHeaders();
    }
    
    const response = await fetchWithAuth(`${API_URL}/payments/`, {
      method: 'POST',
      headers,
      body,
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to create payment' }));
      throw new Error(error.detail || error.message || 'Failed to create payment');
    }
    
    const data = await response.json();
    return {
      ...data,
      id: String(data.id),
      tenantId: String(data.tenant),
      amount: parseFloat(data.amount),
      invoice_email_sent: data.invoice_email_sent,
    };
  },

  updatePayment: async (id: string, paymentData: Partial<Payment>): Promise<Payment> => {
    const backendData: any = {};
    if (paymentData.tenantId) backendData.tenant = paymentData.tenantId;
    if (paymentData.amount !== undefined) backendData.amount = paymentData.amount.toString();
    if (paymentData.date) backendData.date = paymentData.date;
    if (paymentData.status) backendData.status = paymentData.status;
    if (paymentData.type) backendData.type = paymentData.type;
    if (paymentData.method) backendData.method = paymentData.method;
    if (paymentData.reference !== undefined) backendData.reference = paymentData.reference || null;
    
    const response = await fetchWithAuth(`${API_URL}/payments/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(backendData),
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update payment' }));
      throw new Error(error.detail || error.message || 'Failed to update payment');
    }
    
    return api.mapPaymentFromBackend(await response.json());
  },

  deletePayment: async (id: string): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/payments/${id}/`, {
      method: 'DELETE',
      headers: getHeaders(false),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to delete payment' }));
      throw new Error(error.detail || error.message || 'Failed to delete payment');
    }
  },

  getIncomeStatement: async (year?: number, options?: { summary?: boolean }): Promise<IncomeStatementSummary> => {
    const params = new URLSearchParams();
    if (year) params.set('year', String(year));
    if (options?.summary) params.set('summary', '1');
    const query = params.toString();
    const response = await fetchWithAuth(`${API_URL}/payments/income-statement/${query ? `?${query}` : ''}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) {
      const errBody = await response.json().catch(() => null);
      throw new Error(parseApiErrorBody(errBody, 'Failed to fetch income statement'));
    }
    const data = await response.json();
    return {
      year: data.year,
      isAdminView: data.is_admin_view !== false,
      portfolio: {
        rentIncome: parseFloat(data.portfolio?.rent_income || 0),
        shortStayIncome: parseFloat(data.portfolio?.short_stay_income || 0),
        totalIncome: parseFloat(data.portfolio?.total_income || 0),
        totalExpenses: parseFloat(data.portfolio?.total_expenses || 0),
        netIncome: parseFloat(data.portfolio?.net_income || 0),
      },
      byProperty: (data.by_property || []).map((row: any) => ({
        propertyId: String(row.property_id),
        propertyName: row.property_name,
        address: row.address,
        city: row.city,
        state: row.state,
        unitsCount: row.units_count,
        imageUrl: row.image_url,
        rentIncome: parseFloat(row.rent_income || 0),
        shortStayIncome: parseFloat(row.short_stay_income || 0),
        totalIncome: parseFloat(row.total_income || 0),
        totalExpenses: parseFloat(row.total_expenses || 0),
        netIncome: parseFloat(row.net_income || 0),
        units: (row.units || []).map((u: any) => ({
          unitId: String(u.unit_id),
          propertyId: String(u.property_id),
          label: u.label,
          monthlyRent: parseFloat(u.monthly_rent || 0),
          status: u.status,
          rentIncome: parseFloat(u.rent_income || 0),
          totalExpenses: parseFloat(u.total_expenses || 0),
          netIncome: parseFloat(u.net_income || 0),
        })),
        financials: row.financials ? {
          purchasePrice: row.financials.purchase_price || 0,
          downPayment: row.financials.down_payment || 0,
          closingCost: row.financials.closing_cost || 0,
          loanAmount: row.financials.loan_amount || 0,
          interestRate: row.financials.interest_rate || 0,
          loanTermYears: row.financials.loan_term_years,
          monthlyMortgagePayment: row.financials.monthly_mortgage_payment || 0,
          landValue: row.financials.land_value || 0,
          annualDepreciationYears: row.financials.annual_depreciation_years || 27.5,
          escrowNotes: row.financials.escrow_notes || '',
        } : null,
        monthly: (row.monthly || []).map((m: any) => ({
          month: m.month,
          income: parseFloat(m.income || 0),
          expenses: parseFloat(m.expenses || 0),
          net: parseFloat(m.net || 0),
        })),
      })),
      byUnit: (data.by_unit || []).map((u: any) => ({
        unitId: String(u.unit_id),
        propertyId: String(u.property_id),
        label: u.label,
        monthlyRent: parseFloat(u.monthly_rent || 0),
        status: u.status,
        rentIncome: parseFloat(u.rent_income || 0),
        totalExpenses: parseFloat(u.total_expenses || 0),
        netIncome: parseFloat(u.net_income || 0),
      })),
      expensesByCategory: Object.entries(data.expenses_by_category || {}).reduce((acc, [k, v]) => {
        acc[k] = parseFloat(String(v || 0));
        return acc;
      }, {} as Record<string, number>),
      monthly: (data.monthly || []).map((m: any) => ({
        month: Number(m.month),
        income: parseFloat(m.income || 0),
        expenses: parseFloat(m.expenses || 0),
        net: parseFloat(m.net || 0),
      })),
    };
  },

  mapPropertyMonthInput: (row: any): PropertyMonthInput => {
    const c = row.computed && typeof row.computed === 'object' ? row.computed : null;
    return {
      id: String(row.id),
      property: String(row.property),
      propertyName: row.property_name || undefined,
      unit: row.unit != null ? String(row.unit) : null,
      unitLabel: String(row.unit_label || 'Door 1'),
      year: Number(row.year),
      month: Number(row.month),
      incomeLines: Array.isArray(row.income_lines) ? row.income_lines : [],
      opexLines: Array.isArray(row.opex_lines) ? row.opex_lines : [],
      financingLines: Array.isArray(row.financing_lines) ? row.financing_lines : [],
      computed: c
        ? {
            totalEffectiveIncome: parseFloat(c.total_effective_income ?? 0),
            totalOpex: parseFloat(c.total_opex ?? 0),
            mortgageInterest: parseFloat(c.mortgage_interest ?? 0),
            principalRepayment: parseFloat(c.principal_repayment ?? 0),
            noi: parseFloat(c.noi ?? 0),
            cashFlowBeforeTax: parseFloat(c.cash_flow_before_tax ?? 0),
            annualDepreciation: parseFloat(c.annual_depreciation ?? 0),
            depreciation: parseFloat(c.depreciation ?? 0),
            netProfit: parseFloat(c.net_profit ?? 0),
            cashInvested: parseFloat(c.cash_invested ?? 0),
            capRatePct: c.cap_rate_pct == null ? null : parseFloat(c.cap_rate_pct),
            cashOnCashPct: c.cash_on_cash_pct == null ? null : parseFloat(c.cash_on_cash_pct),
          }
        : null,
      updatedBy: row.updated_by != null ? Number(row.updated_by) : null,
      updatedByName: row.updated_by_name || null,
      updatedAt: row.updated_at || undefined,
      createdAt: row.created_at || undefined,
    };
  },

  getPropertyMonthInput: async (opts: {
    property: string;
    year: number;
    month: number;
    unitLabel?: string;
  }): Promise<PropertyMonthInput | null> => {
    const params = new URLSearchParams({
      property: opts.property,
      year: String(opts.year),
      month: String(opts.month),
      unit_label: opts.unitLabel || 'Door 1',
    });
    const response = await fetchWithAuth(`${API_URL}/property-month-inputs/?${params}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) {
      // 404 usually means the backend deploy is behind (route not registered yet).
      if (response.status === 404) {
        const err = new Error('Month inputs API not available on server yet') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      throw new Error('Failed to fetch month inputs');
    }
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    if (!rows.length) return null;
    return api.mapPropertyMonthInput(rows[0]);
  },

  listPropertyMonthInputs: async (opts: {
    property: string;
    year: number;
    unitLabel?: string;
  }): Promise<PropertyMonthInput[]> => {
    const params = new URLSearchParams({
      property: opts.property,
      year: String(opts.year),
      unit_label: opts.unitLabel || 'Door 1',
    });
    const response = await fetchWithAuth(`${API_URL}/property-month-inputs/?${params}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) {
      if (response.status === 404) {
        const err = new Error('Month inputs API not available on server yet') as Error & { status?: number };
        err.status = 404;
        throw err;
      }
      throw new Error('Failed to fetch month inputs');
    }
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    return rows.map((row: any) => api.mapPropertyMonthInput(row));
  },

  upsertPropertyMonthInput: async (payload: {
    property: string;
    year: number;
    month: number;
    unitLabel?: string;
    incomeLines?: PropertyMonthInputLine[];
    opexLines?: PropertyMonthInputLine[];
    financingLines?: PropertyMonthInputLine[];
  }): Promise<PropertyMonthInput> => {
    const response = await fetchWithAuth(`${API_URL}/property-month-inputs/upsert/`, {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify({
        property: payload.property,
        year: payload.year,
        month: payload.month,
        unit_label: payload.unitLabel || 'Door 1',
        income_lines: payload.incomeLines,
        opex_lines: payload.opexLines,
        financing_lines: payload.financingLines,
      }),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(parseApiErrorBody(err, 'Failed to save month inputs'));
    }
    return api.mapPropertyMonthInput(await response.json());
  },

  upsertPropertyFinancials: async (
    propertyId: string,
    payload: {
      purchasePrice?: number;
      downPayment?: number;
      closingCost?: number;
      loanAmount?: number;
      interestRate?: number;
      loanTermYears?: number | null;
      monthlyMortgagePayment?: number;
      landValue?: number;
      annualDepreciationYears?: number;
      escrowNotes?: string;
    },
  ): Promise<import('../types').PropertyFinancials> => {
    const response = await fetchWithAuth(`${API_URL}/properties/${propertyId}/financials/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify({
        purchase_price: payload.purchasePrice,
        down_payment: payload.downPayment,
        closing_cost: payload.closingCost,
        loan_amount: payload.loanAmount,
        interest_rate: payload.interestRate,
        loan_term_years: payload.loanTermYears,
        monthly_mortgage_payment: payload.monthlyMortgagePayment,
        land_value: payload.landValue,
        annual_depreciation_years: payload.annualDepreciationYears,
        escrow_notes: payload.escrowNotes,
      }),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(parseApiErrorBody(err, 'Failed to save property overview'));
    }
    const row = await response.json();
    return {
      purchasePrice: parseFloat(row.purchase_price || 0),
      downPayment: parseFloat(row.down_payment || 0),
      closingCost: parseFloat(row.closing_cost || 0),
      loanAmount: parseFloat(row.loan_amount || 0),
      interestRate: parseFloat(row.interest_rate || 0),
      loanTermYears: row.loan_term_years ?? null,
      monthlyMortgagePayment: parseFloat(row.monthly_mortgage_payment || 0),
      landValue: parseFloat(row.land_value || 0),
      annualDepreciationYears: parseFloat(row.annual_depreciation_years || 27.5),
      escrowNotes: row.escrow_notes || '',
    };
  },

  getOperatingExpenses: async (opts?: { year?: number; limit?: number }): Promise<OperatingExpense[]> => {
    const params = new URLSearchParams();
    if (opts?.year) params.set('year', String(opts.year));
    if (opts?.limit) params.set('limit', String(opts.limit));
    const query = params.toString();
    const response = await fetchWithAuth(`${API_URL}/operating-expenses/${query ? `?${query}` : ''}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch operating expenses');
    const data = await response.json();
    return data.map((item: any) => api.mapOperatingExpense(item));
  },

  createOperatingExpense: async (payload: {
    property?: string;
    unit?: string;
    amount: number;
    category: OperatingExpense['category'];
    date: string;
    notes?: string;
    visibility?: OperatingExpense['visibility'];
  }): Promise<OperatingExpense> => {
    const response = await fetchWithAuth(`${API_URL}/operating-expenses/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        property: payload.property || null,
        unit: payload.unit || null,
        amount: payload.amount,
        category: payload.category,
        date: payload.date,
        notes: payload.notes || '',
        visibility: payload.visibility || 'operating',
      }),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(parseApiErrorBody(err, 'Failed to create expense'));
    }
    const data = await response.json();
    return api.mapOperatingExpense(data);
  },

  updateOperatingExpense: async (
    id: string,
    payload: {
      property?: string | null;
      unit?: string | null;
      amount?: number;
      category?: OperatingExpense['category'];
      date?: string;
      notes?: string;
      visibility?: OperatingExpense['visibility'];
    },
  ): Promise<OperatingExpense> => {
    const body: Record<string, unknown> = {};
    if (payload.property !== undefined) body.property = payload.property || null;
    if (payload.unit !== undefined) body.unit = payload.unit || null;
    if (payload.amount !== undefined) body.amount = payload.amount;
    if (payload.category !== undefined) body.category = payload.category;
    if (payload.date !== undefined) body.date = payload.date;
    if (payload.notes !== undefined) body.notes = payload.notes;
    if (payload.visibility !== undefined) body.visibility = payload.visibility;
    const response = await fetchWithAuth(`${API_URL}/operating-expenses/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(parseApiErrorBody(err, 'Failed to update expense'));
    }
    const data = await response.json();
    return api.mapOperatingExpense(data);
  },

  mapPropertyUnit: (item: any): PropertyUnit => ({
    id: String(item.id),
    property: String(item.property),
    propertyName: item.property_name || '',
    label: item.label,
    monthlyRent: parseFloat(item.monthly_rent || 0),
    status: item.status || 'vacant',
    sortOrder: item.sort_order ?? 0,
    bedrooms: item.bedrooms != null ? Number(item.bedrooms) : null,
    bathrooms: item.bathrooms != null ? parseFloat(item.bathrooms) : null,
    squareFootage: item.square_footage != null ? Number(item.square_footage) : null,
    notes: item.notes || '',
  }),

  getPropertyUnits: async (propertyId: string): Promise<PropertyUnit[]> => {
    const params = new URLSearchParams({ property: propertyId });
    const response = await fetchWithAuth(`${API_URL}/property-units/?${params}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch property units');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : (data.results || []);
    return rows.map((item: any) => api.mapPropertyUnit(item));
  },

  createPropertyUnit: async (payload: {
    property: string;
    label: string;
    monthlyRent?: number;
    status?: string;
    bedrooms?: number | null;
    bathrooms?: number | null;
    squareFootage?: number | null;
    notes?: string;
  }): Promise<PropertyUnit> => {
    const response = await fetchWithAuth(`${API_URL}/property-units/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        property: payload.property,
        label: payload.label,
        monthly_rent: payload.monthlyRent ?? 0,
        status: payload.status || 'vacant',
        bedrooms: payload.bedrooms ?? null,
        bathrooms: payload.bathrooms ?? null,
        square_footage: payload.squareFootage ?? null,
        notes: payload.notes || '',
      }),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to create unit'));
    }
    return api.mapPropertyUnit(await response.json());
  },

  updatePropertyUnit: async (
    id: string,
    payload: Partial<{
      label: string;
      monthlyRent: number;
      status: string;
      bedrooms: number | null;
      bathrooms: number | null;
      squareFootage: number | null;
      notes: string;
    }>,
  ): Promise<PropertyUnit> => {
    const body: Record<string, unknown> = {};
    if (payload.label !== undefined) body.label = payload.label;
    if (payload.monthlyRent !== undefined) body.monthly_rent = payload.monthlyRent;
    if (payload.status !== undefined) body.status = payload.status;
    if (payload.bedrooms !== undefined) body.bedrooms = payload.bedrooms;
    if (payload.bathrooms !== undefined) body.bathrooms = payload.bathrooms;
    if (payload.squareFootage !== undefined) body.square_footage = payload.squareFootage;
    if (payload.notes !== undefined) body.notes = payload.notes;
    const response = await fetchWithAuth(`${API_URL}/property-units/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to update unit'));
    }
    return api.mapPropertyUnit(await response.json());
  },

  deletePropertyUnit: async (id: string): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/property-units/${id}/`, {
      method: 'DELETE',
      headers: getHeaders(false),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to delete unit'));
    }
  },

  getRentAging: async (): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/payments/aging/`, { headers: getHeaders(false) });
    if (!response.ok) throw new Error('Failed to load rent aging');
    return response.json();
  },

  downloadRentAgingCsv: async (): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/payments/aging/export/`, { headers: getHeaders(false) });
    if (!response.ok) throw new Error('Failed to export aging CSV');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rent_aging_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  downloadPaymentsLedgerCsv: async (opts?: { from?: string; to?: string }): Promise<void> => {
    const params = new URLSearchParams();
    if (opts?.from) params.set('from', opts.from);
    if (opts?.to) params.set('to', opts.to);
    const q = params.toString();
    const response = await fetchWithAuth(`${API_URL}/payments/export/${q ? `?${q}` : ''}`, {
      headers: getHeaders(false),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || 'Failed to export payments CSV');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `payments_ledger_${opts?.from || 'all'}_${opts?.to || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  getEmailLogs: async (failedOnly = false): Promise<any[]> => {
    const q = failedOnly ? '?failed=1' : '';
    const response = await fetchWithAuth(`${API_URL}/email-logs/${q}`, { headers: getHeaders(false) });
    if (!response.ok) throw new Error('Failed to load email logs');
    const data = await response.json();
    return Array.isArray(data) ? data : data.results || [];
  },

  retryEmailLog: async (id: string | number): Promise<{ message?: string }> => {
    const response = await fetchWithAuth(`${API_URL}/email-logs/${id}/retry/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.detail || 'Retry failed');
    return data;
  },

  getAcquisitionDeals: async (): Promise<any[]> => {
    const r = await fetchWithAuth(`${API_URL}/acquisition-deals/`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load acquisition deals');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createAcquisitionDeal: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/acquisition-deals/`, {
      method: 'POST', headers: getHeaders(), body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create deal');
    return r.json();
  },
  updateAcquisitionDeal: async (id: string | number, payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/acquisition-deals/${id}/`, {
      method: 'PATCH', headers: getHeaders(), body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to update deal');
    return r.json();
  },
  getRehabProjects: async (): Promise<any[]> => {
    const r = await fetchWithAuth(`${API_URL}/rehab-projects/`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load rehab projects');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createRehabProject: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/rehab-projects/`, {
      method: 'POST', headers: getHeaders(), body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create rehab project');
    return r.json();
  },
  completeRehabProject: async (id: string | number, spent?: number): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/rehab-projects/${id}/mark-complete/`, {
      method: 'POST', headers: getHeaders(), body: JSON.stringify(spent != null ? { spent } : {}),
    });
    if (!r.ok) throw new Error('Failed to complete rehab project');
    return r.json();
  },
  expireStaleShortStayPins: async (): Promise<{ expired: number }> => {
    const r = await fetchWithAuth(`${API_URL}/short-stay-bookings/expire-stale-pins/`, {
      method: 'POST', headers: getHeaders(),
    });
    if (!r.ok) throw new Error('Failed to expire stale PINs');
    return r.json();
  },

  sendPaymentReceipt: async (paymentId: string): Promise<{ status: string; message: string; receipt_email_sent?: boolean }> => {
    const response = await fetchWithAuth(`${API_URL}/payments/${paymentId}/send-receipt/`, {
      method: 'POST',
      headers: getHeaders(),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to send receipt email' }));
      throw new Error(error.detail || error.message || 'Failed to send receipt email');
    }
    return await response.json();
  },

  /** Real PDF invoice (open charge) or receipt (Paid). */
  downloadPaymentDocument: async (paymentId: string): Promise<Blob> => {
    const response = await fetchWithAuth(`${API_URL}/payments/${paymentId}/document/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to download document' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to download document');
    }
    return response.blob();
  },

  sendPaymentReminder: async (paymentId: string): Promise<{ status: string; message: string; reminder_email_sent?: boolean }> => {
    const response = await fetchWithAuth(`${API_URL}/payments/${paymentId}/send-reminder/`, {
      method: 'POST',
      headers: getHeaders(),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to send rent reminder' }));
      throw new Error(error.detail || error.message || error.error || 'Failed to send rent reminder');
    }
    return await response.json();
  },

  sendTenantRentNotice: async (
    tenantId: string,
    noticeType: 'Rent Reminder' | 'Notice of Late Rent' = 'Notice of Late Rent',
  ): Promise<{ status: string; message: string; notice_email_sent?: boolean }> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/send-rent-notice/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ notice_type: noticeType }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to send notice' }));
      throw new Error(error.detail || error.message || error.error || 'Failed to send notice');
    }
    return await response.json();
  },

  sendTenantMessage: async (
    tenantId: string,
    message: string,
    subject?: string,
  ): Promise<{ status: string; message: string }> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/send-message/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ message, subject: subject || 'Message from your property manager' }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to send message' }));
      throw new Error(error.detail || error.message || error.error || 'Failed to send message');
    }
    return await response.json();
  },

  /** After lease is fully signed: email payment details to tenant + remind landlord/PM. */
  getLiveChanges: async (): Promise<Record<string, number>> => {
    const response = await fetchWithAuth(`${API_URL}/live-changes/`, {
      headers: getHeaders(true, true),
    });
    if (!response.ok) throw new Error('Failed to check for changes');
    const data = await response.json();
    return data.versions || {};
  },

  getPaymentDetailsDraft: async (
    tenantId: string,
  ): Promise<{ sent_to: string; details: PaymentDetailsDraft }> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/share-payment-details/`, {
      headers: getHeaders(true, true),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to load payment details' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to load payment details');
    }
    return await response.json();
  },

  sharePaymentDetails: async (
    tenantId: string,
    details?: PaymentDetailsDraft,
  ): Promise<{ status: string; message: string; sent_to?: string }> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/share-payment-details/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify(details ? { details } : {}),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to share payment details' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to share payment details');
    }
    return await response.json();
  },

  markPaymentReceived: async (
    paymentId: string,
    method: 'Cash' | 'Zelle' | 'Check' | 'Money Order',
    reference?: string,
  ): Promise<Payment> => {
    return api.updatePayment(paymentId, { status: 'Paid', method, reference: reference || undefined });
  },

  recordTenantPayment: async (input: {
    tenantId: string;
    amount: number;
    method: 'Cash' | 'Zelle' | 'Check' | 'Money Order';
    type?: Payment['type'];
    reference?: string;
    date?: string;
  }): Promise<Payment> => {
    return api.createPayment({
      tenantId: input.tenantId,
      amount: input.amount,
      status: 'Paid',
      method: input.method,
      type: input.type || 'Rent',
      reference: input.reference,
      date: input.date || new Date().toISOString().slice(0, 10),
    });
  },

  getMaintenanceRequests: async (): Promise<MaintenanceRequest[]> => {
    try {
      const response = await fetchWithAuth(`${API_URL}/maintenance/`, {
        headers: getHeaders(false, true),
      });
      if (!response.ok) {
        const errorText = await response.text().catch(() => 'Unknown error');
        throw new Error(`Failed to fetch maintenance requests: ${response.status} ${errorText}`);
      }
      const data = await response.json();
      // Handle case where data might be null or not an array
      if (!data || !Array.isArray(data)) {
        return [];
      }
      return data.map((item: any) => api.mapMaintenanceFromBackend(item));
    } catch (error: any) {
      // If it's already our error, rethrow it
      if (error.message?.includes('Failed to fetch maintenance requests')) {
        throw error;
      }
      // Otherwise wrap it
      throw new Error(`Failed to fetch maintenance requests: ${error.message || 'Network error'}`);
    }
  },

  mapInquiryFromBackend: (item: any): Inquiry => ({
    id: String(item.id),
    firstName: item.first_name || '',
    lastName: item.last_name || '',
    email: item.email || '',
    phone: item.phone || '',
    message: item.message || '',
    source: item.source || 'website',
    propertyAddress: item.property_address || '',
    propertyId: item.property != null ? String(item.property) : null,
    status: (item.status as Inquiry['status']) || 'new',
    stage: item.stage || 'new',
    leadCategory: item.lead_category || 'rental',
    followUpAt: item.follow_up_at || '',
    nextAction: item.next_action || '',
    assignedToId: item.assigned_to != null ? String(item.assigned_to) : null,
    tourType: item.tour_type || '',
    tourStatus: item.tour_status || '',
    preferredTimes: Array.isArray(item.preferred_times) ? item.preferred_times : [],
    confirmedStartsAt: item.confirmed_starts_at || '',
    confirmedEndsAt: item.confirmed_ends_at || '',
    calendarEventId: item.calendar_event != null ? String(item.calendar_event) : null,
    cancelReason: item.cancel_reason || '',
    tourInternalNotes: item.tour_internal_notes || '',
    tourHistory: Array.isArray(item.tour_history) ? item.tour_history : [],
    createdAt: item.created_at,
    updatedAt: item.updated_at,
  }),

  getInquiryUnreadCount: async (): Promise<number> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/unread-count/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) return 0;
    const data = await response.json().catch(() => ({ count: 0 }));
    return Number(data.count) || 0;
  },

  markAllInquiriesRead: async (): Promise<number> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/mark-all-read/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({}),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || err.detail || 'Failed to mark inquiries as read');
    }
    const data = await response.json().catch(() => ({ updated: 0 }));
    return Number(data.updated) || 0;
  },

  getInquiries: async (): Promise<Inquiry[]> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) {
      const errorText = await response.text().catch(() => 'Unknown error');
      throw new Error(`Failed to fetch inquiries: ${response.status} ${errorText}`);
    }
    const data = await response.json();
    if (!data || !Array.isArray(data)) return [];
    return data.map(api.mapInquiryFromBackend);
  },

  createInquiry: async (payload: {
    firstName: string;
    lastName: string;
    email: string;
    message: string;
    phone?: string;
    source?: 'website' | 'portal';
    propertyAddress?: string;
    propertyId?: string | number;
    leadCategory?: 'tour' | 'rental';
    followUpAt?: string;
    nextAction?: string;
    tourType?: 'in_person' | 'virtual';
    preferredTimes?: string[];
    smsOptIn?: boolean;
  }): Promise<Inquiry> => {
    const response = await browserFetch(`${API_URL}/inquiries/`, {
      method: 'POST',
      headers: getHeaders(true, false),
      body: JSON.stringify({
        first_name: payload.firstName,
        last_name: payload.lastName,
        email: payload.email,
        message: payload.message,
        phone: payload.phone || '',
        source: payload.source || 'website',
        property_address: payload.propertyAddress || '',
        ...(payload.propertyId != null && payload.propertyId !== ''
          ? { property: payload.propertyId }
          : {}),
        ...(payload.leadCategory ? { lead_category: payload.leadCategory } : {}),
        ...(payload.followUpAt ? { follow_up_at: payload.followUpAt } : {}),
        ...(payload.nextAction ? { next_action: payload.nextAction } : {}),
        ...(payload.tourType ? { tour_type: payload.tourType } : {}),
        ...(payload.preferredTimes ? { preferred_times: payload.preferredTimes } : {}),
        ...(payload.smsOptIn ? { sms_opt_in: true } : {}),
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to send inquiry' }));
      throw new Error(error.error || error.detail || 'Failed to send inquiry');
    }
    return api.mapInquiryFromBackend(await response.json());
  },

  confirmTour: async (
    id: string,
    payload: {
      startsAt: string;
      endsAt?: string;
      tourType?: 'in_person' | 'virtual';
      assignedTo?: string | number | null;
      notes?: string;
      force?: boolean;
    },
  ): Promise<Inquiry> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/${id}/confirm-tour/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({
        starts_at: payload.startsAt,
        ...(payload.endsAt ? { ends_at: payload.endsAt } : {}),
        ...(payload.tourType ? { tour_type: payload.tourType } : {}),
        ...(payload.assignedTo != null && payload.assignedTo !== ''
          ? { assigned_to: payload.assignedTo }
          : {}),
        ...(payload.notes ? { notes: payload.notes } : {}),
        ...(payload.force ? { force: true } : {}),
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to confirm tour' }));
      const err = new Error(error.error || error.detail || 'Failed to confirm tour') as Error & {
        conflict?: boolean;
        raw?: any;
      };
      if (response.status === 409) {
        err.conflict = true;
        err.raw = error;
      }
      throw err;
    }
    return api.mapInquiryFromBackend(await response.json());
  },

  cancelTour: async (id: string, reason?: string): Promise<Inquiry> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/${id}/cancel-tour/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({ reason: reason || '' }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to cancel tour' }));
      throw new Error(error.error || error.detail || 'Failed to cancel tour');
    }
    return api.mapInquiryFromBackend(await response.json());
  },

  updateTourStatus: async (
    id: string,
    tourStatus: string,
    notes?: string,
  ): Promise<Inquiry> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/${id}/update-tour-status/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({
        tour_status: tourStatus,
        ...(notes ? { notes } : {}),
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to update tour status' }));
      throw new Error(error.error || error.detail || 'Failed to update tour status');
    }
    return api.mapInquiryFromBackend(await response.json());
  },

  updateInquiry: async (
    id: string,
    updates: Partial<Pick<Inquiry, 'status' | 'stage' | 'leadCategory' | 'followUpAt' | 'nextAction'>>,
  ): Promise<Inquiry> => {
    const response = await fetchWithAuth(`${API_URL}/inquiries/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(true, true),
      body: JSON.stringify({
        ...(updates.status ? { status: updates.status } : {}),
        ...(updates.stage ? { stage: updates.stage } : {}),
        ...(updates.leadCategory ? { lead_category: updates.leadCategory } : {}),
        ...(updates.followUpAt !== undefined ? { follow_up_at: updates.followUpAt || null } : {}),
        ...(updates.nextAction !== undefined ? { next_action: updates.nextAction } : {}),
      }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update inquiry' }));
      throw new Error(error.detail || error.error || 'Failed to update inquiry');
    }
    return api.mapInquiryFromBackend(await response.json());
  },

  getListings: async (): Promise<Listing[]> => {
    const response = await browserFetch(`${API_URL}/listings/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to fetch listings');
    const data = await response.json();
    return data.map((item: any) => ({
      ...item,
      price: parseFloat(item.price),
      baths: parseFloat(item.baths)
    }));
  },

  // Helper function to map frontend camelCase to backend snake_case.
  // Only includes keys that were actually provided — never sends application_data: null
  // on partial updates (that was wiping the submitted application).
  mapTenantToBackend: (tenant: Partial<Tenant>): any => {
    const out: Record<string, unknown> = {};

    if (tenant.name !== undefined) out.name = tenant.name;
    if (tenant.email !== undefined) out.email = tenant.email;
    if (tenant.phone !== undefined) out.phone = tenant.phone;
    if (tenant.status !== undefined) out.status = tenant.status;
    if (tenant.propertyUnit !== undefined) out.property_unit = tenant.propertyUnit;
    if (tenant.leaseStart !== undefined) {
      out.lease_start = tenant.leaseStart && String(tenant.leaseStart).trim() !== '' ? tenant.leaseStart : null;
    }
    if (tenant.leaseEnd !== undefined) {
      out.lease_end = tenant.leaseEnd && String(tenant.leaseEnd).trim() !== '' ? tenant.leaseEnd : null;
    }
    if (tenant.rentAmount !== undefined) out.rent_amount = tenant.rentAmount?.toString();
    if (tenant.deposit !== undefined) out.deposit = tenant.deposit?.toString();
    if (tenant.creditScore !== undefined) out.credit_score = tenant.creditScore ?? null;
    if (tenant.backgroundCheckStatus !== undefined) {
      out.background_check_status = tenant.backgroundCheckStatus ?? null;
    }
    // Never coerce missing applicationData to null — that wiped applicant fields on Approve/Move-In.
    if (tenant.applicationData !== undefined && tenant.applicationData !== null) {
      out.application_data = tenant.applicationData;
    }
    if (tenant.leaseStatus !== undefined) out.lease_status = tenant.leaseStatus ?? null;
    if (tenant.signedLeaseUrl !== undefined) out.signed_lease_url = tenant.signedLeaseUrl ?? null;

    return out;
  },

  createTenant: async (tenantData: any): Promise<Tenant> => {
    // Check if we have files to upload
    const hasFiles = (tenantData.photoIdFiles && tenantData.photoIdFiles.length > 0) ||
                     (tenantData.incomeVerificationFiles && tenantData.incomeVerificationFiles.length > 0) ||
                     tenantData.backgroundCheckFile;
    
    let body: FormData | string;
    let headers: HeadersInit;
    
    if (hasFiles) {
      // Use FormData for file upload
      const formData = new FormData();
      
      // Add basic tenant fields
      formData.append('name', tenantData.name || '');
      formData.append('email', tenantData.email || '');
      formData.append('phone', tenantData.phone || '');
      formData.append('status', tenantData.status || 'Applicant');
      formData.append('property_unit', tenantData.propertyUnit || '');
      formData.append('rent_amount', String(tenantData.rentAmount || 0));
      formData.append('deposit', String(tenantData.deposit || 0));
      // balance is auto-calculated on the backend, don't send it
      
      // Add application data as JSON string
      if (tenantData.applicationData) {
        formData.append('application_data', JSON.stringify(tenantData.applicationData));
      }
      
      // Add file uploads
      if (tenantData.photoIdFiles && tenantData.photoIdFiles.length > 0) {
        tenantData.photoIdFiles.forEach((file: File) => {
          formData.append('photo_id_files_upload', file);
        });
      }
      
      if (tenantData.incomeVerificationFiles && tenantData.incomeVerificationFiles.length > 0) {
        tenantData.incomeVerificationFiles.forEach((file: File) => {
          formData.append('income_verification_files_upload', file);
        });
      }
      
      if (tenantData.backgroundCheckFile) {
        formData.append('background_check_files_upload', tenantData.backgroundCheckFile);
      }
      
      body = formData;
      headers = {}; // Don't set Content-Type for FormData, browser will set it with boundary
    } else {
      // Use JSON for regular submission without files
      const backendData = api.mapTenantToBackend(tenantData);
      body = JSON.stringify(backendData);
      headers = getHeaders();
    }
    
    const response = await browserFetch(`${API_URL}/tenants/`, {
      method: 'POST',
      headers,
      body,
    });
    
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ detail: 'Failed to create tenant' }));
      const fieldError = Object.values(errorData).find((value) => {
        if (typeof value === 'string' && value.trim()) return true;
        return Array.isArray(value) && typeof value[0] === 'string' && value[0].trim();
      });
      const fieldText = Array.isArray(fieldError) ? fieldError[0] : fieldError;
      const errorMessage = errorData.detail || errorData.message ||
        (errorData.non_field_errors && errorData.non_field_errors[0]) ||
        (Array.isArray(errorData.email) && errorData.email[0]) ||
        (typeof fieldText === 'string' ? fieldText : 'Application failed. Please try again.');
      throw new Error(errorMessage);
    }
    
    const data = await response.json();
    // Map backend response to frontend format
    return {
      ...data,
      id: String(data.id),
      propertyUnit: data.property_unit,
      leaseStart: data.lease_start,
      leaseEnd: data.lease_end,
      rentAmount: parseFloat(data.rent_amount),
      deposit: parseFloat(data.deposit),
      balance: parseFloat(data.balance),
      creditScore: data.credit_score,
      backgroundCheckStatus: data.background_check_status,
      applicationData: data.application_data,
      leaseStatus: data.lease_status,
      signedLeaseUrl: data.signed_lease_url,
    };
  },

  updateTenant: async (id: string, tenantData: Partial<Tenant>): Promise<Tenant> => {
    const backendData = api.mapTenantToBackend(tenantData);
    const response = await fetchWithAuth(`${API_URL}/tenants/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(backendData),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update tenant' }));
      throw new Error(error.detail || error.message || 'Failed to update tenant');
    }
    const data = await response.json();
    console.log('API updateTenant response:', data);
    console.log('Parsed balance:', parseFloat(data.balance));
    // Map backend response to frontend format
    return {
      ...data,
      id: String(data.id), // Ensure ID is always a string
      propertyUnit: data.property_unit,
      leaseStart: data.lease_start,
      leaseEnd: data.lease_end,
      rentAmount: parseFloat(data.rent_amount),
      deposit: parseFloat(data.deposit),
      balance: parseFloat(data.balance),
      creditScore: data.credit_score,
      backgroundCheckStatus: data.background_check_status,
      applicationData: data.application_data,
      leaseStatus: data.lease_status,
      signedLeaseUrl: data.signed_lease_url,
    };
  },

  getTextReminders: async () => toTextReminders(await sendJson('/text-reminders/', 'GET', undefined, 'Could not load text settings.')),
  setTextReminders: async (optedIn: boolean) =>
    toTextReminders(await sendJson('/text-reminders/', 'POST', { opted_in: optedIn }, 'Could not save. Please try again.')),

  /** Public: whether the office has switched on text messages. */
  getTextsEnabled: async (): Promise<boolean> => {
    const response = await browserFetch(`${API_URL}/site-settings/`);
    return response.ok ? Boolean((await response.json()).texts_enabled) : false;
  },

  getPropertyCalendars: async (propertyId: string) =>
    toPropertyCalendars(await sendJson(`/properties/${propertyId}/calendars/`, 'GET', undefined, 'Could not load calendars.')),
  linkPropertyCalendar: async (propertyId: string, name: string, url: string) =>
    toPropertyCalendars(await sendJson(`/properties/${propertyId}/calendars/`, 'POST', { name, url }, 'Could not link that calendar.')),
  syncPropertyCalendar: async (propertyId: string, id: number) =>
    toPropertyCalendars(await sendJson(`/properties/${propertyId}/calendars/${id}/`, 'POST', {}, 'Could not update that calendar.')),
  unlinkPropertyCalendar: async (propertyId: string, id: number) =>
    toPropertyCalendars(await sendJson(`/properties/${propertyId}/calendars/${id}/`, 'DELETE', undefined, 'Could not unlink that calendar.')),

  getScreening: async (tenantId: string): Promise<ScreeningState> => {
    const d = await sendJson(`/tenants/${tenantId}/screening/`, 'GET', undefined, 'Could not load screening.');
    return {
      enabled: Boolean(d.enabled),
      provider: d.provider || '',
      requests: (d.requests || []).map((r: any) => ({
        id: r.id, provider: r.provider, status: r.status, creditScore: r.credit_score,
        backgroundResult: r.background_result, notes: r.notes, requestedAt: r.requested_at,
      })),
    };
  },
  requestScreening: async (tenantId: string) => {
    await sendJson(`/tenants/${tenantId}/screening/`, 'POST', {}, 'Could not send the request.');
  },
  saveScreeningResult: async (id: number, r: { creditScore: string; backgroundResult: string; notes: string }) => {
    await sendJson(`/screening/${id}/`, 'POST', {
      credit_score: r.creditScore, background_result: r.backgroundResult, notes: r.notes,
    }, 'Could not save the result.');
  },
  cancelScreening: async (id: number) => {
    await sendJson(`/screening/${id}/`, 'POST', { cancel: true }, 'Could not cancel the request.');
  },

  getMaintenancePhotos: async (ticketId: string): Promise<string[]> =>
    (await sendJson(`/maintenance/${ticketId}/`, 'GET', undefined, 'Could not load photos.')).images || [],

  getOnlinePayments: async (): Promise<OnlinePaymentSummary> => {
    const response = await fetchWithAuth(`${API_URL}/online-payments/`, { headers: getHeaders(false, true) });
    if (!response.ok) throw new Error('Could not load online payments.');
    const d = await response.json();
    return {
      enabled: Boolean(d.enabled),
      charges: d.charges || [],
      moveInAmount: d.move_in_amount || '0',
      processing: d.processing || [],
      autopay: d.autopay || { enabled: false, method: '', problem: '' },
    };
  },

  /** Returns the address of Stripe's payment page. */
  startOnlinePayment: async (input: {
    chargeIds: number[]; includeMoveIn: boolean; useForAutopay: boolean;
  }): Promise<string> => {
    const response = await fetchWithAuth(`${API_URL}/online-payments/checkout/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        charge_ids: input.chargeIds,
        include_move_in: input.includeMoveIn,
        use_for_autopay: input.useForAutopay,
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(parseApiErrorBody(data, 'Could not start the payment. Nothing was charged.'));
    return data.url;
  },

  /** Returns Stripe's page for saving a payment method, or null when one is already saved. */
  startAutopay: async (): Promise<string | null> => {
    const response = await fetchWithAuth(`${API_URL}/online-payments/autopay/`, { method: 'POST', headers: getHeaders() });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(parseApiErrorBody(data, 'Could not set up autopay.'));
    return data.url;
  },

  stopAutopay: async (): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/online-payments/autopay/`, { method: 'DELETE', headers: getHeaders() });
    if (!response.ok) throw new Error('Autopay could not be turned off. Please try again or call the office.');
  },

  restoreTenant: async (id: string): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${id}/restore/`, {
      method: 'POST',
      headers: getHeaders(),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Could not restore this tenant.'));
    }
  },

  /** Takes someone off the lists. The server keeps all of their records. */
  archiveTenant: async (id: string): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${id}/`, {
      method: 'DELETE',
      headers: getHeaders(false),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Could not archive this tenant.' }));
      throw new Error(error.detail || error.message || 'Could not archive this tenant.');
    }
  },

  mapMaintenanceFromBackend: (item: any): MaintenanceRequest => ({
    id: String(item.id),
    tenantId: String(item.tenant),
    category: item.category,
    description: item.description,
    status: item.status,
    priority: item.priority,
    createdAt: item.created_at,
    assignedTo: item.assigned_to || undefined,
    completionAttachments: item.completion_attachments || [],
    // Undefined in lists, where the server sends only the count. Never send that back as "no photos".
    images: item.images,
    imageCount: item.image_count ?? (item.images || []).length,
    updates: item.updates || [],
    workOrderNumber: item.work_order_number || '',
    scheduledFor: item.scheduled_for || '',
    estimatedCost: item.estimated_cost != null ? parseFloat(item.estimated_cost) : null,
    actualCost: item.actual_cost != null ? parseFloat(item.actual_cost) : null,
    vendorId: item.vendor != null ? String(item.vendor) : null,
    vendorName: item.vendor_name || '',
    scopeOfWork: item.scope_of_work || '',
  }),

  // Helper function to map frontend camelCase to backend snake_case for maintenance requests
  mapMaintenanceToBackend: (request: Partial<MaintenanceRequest>): any => {
    const body: Record<string, unknown> = {};
    if (request.tenantId !== undefined) body.tenant = request.tenantId;
    if (request.category !== undefined) body.category = request.category;
    if (request.description !== undefined) body.description = request.description;
    if (request.status !== undefined) body.status = request.status;
    if (request.priority !== undefined) body.priority = request.priority;
    if (request.images !== undefined) body.images = request.images;
    if (request.updates !== undefined) body.updates = request.updates;
    if (request.assignedTo !== undefined) body.assigned_to = request.assignedTo || null;
    if (request.completionAttachments !== undefined) body.completion_attachments = request.completionAttachments;
    if (request.workOrderNumber !== undefined) body.work_order_number = request.workOrderNumber;
    if (request.scheduledFor !== undefined) body.scheduled_for = request.scheduledFor || null;
    if (request.estimatedCost !== undefined) body.estimated_cost = request.estimatedCost;
    if (request.actualCost !== undefined) body.actual_cost = request.actualCost;
    if (request.vendorId !== undefined) body.vendor = request.vendorId || null;
    if (request.scopeOfWork !== undefined) body.scope_of_work = request.scopeOfWork;
    return body;
  },

  createMaintenanceRequest: async (requestData: Partial<MaintenanceRequest>): Promise<MaintenanceRequest> => {
    const backendData = api.mapMaintenanceToBackend(requestData);
    const response = await browserFetch(`${API_URL}/maintenance/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(backendData),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to create maintenance request' }));
      throw new Error(error.detail || error.message || 'Failed to create maintenance request');
    }
    return api.mapMaintenanceFromBackend(await response.json());
  },

  updateMaintenanceRequest: async (id: string, requestData: Partial<MaintenanceRequest>): Promise<MaintenanceRequest> => {
    const backendData = api.mapMaintenanceToBackend(requestData);
    const response = await browserFetch(`${API_URL}/maintenance/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(backendData),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update maintenance request' }));
      throw new Error(error.detail || error.message || 'Failed to update maintenance request');
    }
    return api.mapMaintenanceFromBackend(await response.json());
  },

  deleteMaintenanceRequest: async (id: string): Promise<void> => {
    const response = await browserFetch(`${API_URL}/maintenance/${id}/`, {
      method: 'DELETE',
      headers: getHeaders(false),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to delete maintenance request' }));
      throw new Error(error.detail || error.message || 'Failed to delete maintenance request');
    }
  },

  getManagerMe: async (): Promise<{
    role: string;
    status?: string;
    middle_name?: string;
    managed_property_ids: string[];
    phone?: string;
    user?: { id: number; email: string; first_name: string; last_name: string };
  }> => {
    const response = await fetchWithAuth(`${API_URL}/manager/me/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to load manager profile'));
    }
    const data = await response.json();
    const u = data.user as Record<string, unknown> | undefined;
    return {
      role: String(data.role || ''),
      status: data.status ? String(data.status) : undefined,
      middle_name: data.middle_name ? String(data.middle_name) : undefined,
      managed_property_ids: ((data.managed_property_ids as Array<string | number>) || []).map(String),
      phone: data.phone ? String(data.phone) : undefined,
      user: u
        ? {
            id: Number(u.id),
            email: String(u.email || ''),
            first_name: String(u.first_name || ''),
            last_name: String(u.last_name || ''),
          }
        : undefined,
    };
  },

  // Property CRUD operations
  getProperties: async (): Promise<Property[]> => {
    // Listings are public-facing; allow a longer wait so a cold API start can finish.
    const PROPERTIES_TIMEOUT_MS = 75_000;
    const url = `${API_URL}/properties/`;
    const loadOnce = async () => {
      if (getAuthHeader()) await refreshTokenIfNeeded();
      return browserFetch(url, { headers: getHeaders(false, !!getAuthHeader()) }, PROPERTIES_TIMEOUT_MS);
    };

    let response: Response;
    try {
      response = await loadOnce();
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
      await new Promise((r) => setTimeout(r, 1200));
      response = await loadOnce();
    }

    if (response.status === 401 && getAuthHeader()) {
      try {
        await refreshAccessToken();
        response = await browserFetch(url, { headers: getHeaders(false, true) }, PROPERTIES_TIMEOUT_MS);
      } catch {
        /* fall through to error below */
      }
    }

    if (!response.ok) throw new Error('Failed to fetch properties');
    const data = await response.json();
    const mapped = data.map((item: any) => {
      // Handle display_image from serializer (returns uploaded file URL or external URL)
      const imageUrl = item.display_image || item.image || item.image_url || undefined;
      return {
        ...item,
        id: String(item.id), // Ensure ID is always a string
        price: item.price ? parseFloat(item.price) : undefined,
        priceWithUtilities: item.price_with_utilities ? parseFloat(item.price_with_utilities) : undefined,
        deposit: item.deposit != null && item.deposit !== '' ? parseFloat(item.deposit) : undefined,
        standardDeposit: item.standard_deposit != null ? parseFloat(item.standard_deposit) : undefined,
        image: imageUrl,
        status: (item.status === 'occupied' || item.status === 'coming_soon' ? item.status : 'vacant') as 'vacant' | 'occupied' | 'coming_soon',
        furnishingType: item.furnishing_type || undefined,
        furnishingsBreakdown: item.furnishings_breakdown || [],
        area: item.area || undefined,
        shortStayEnabled: item.short_stay_enabled !== false,
        shortStayNightlyRate: item.short_stay_nightly_rate != null ? parseFloat(item.short_stay_nightly_rate) : undefined,
        shortStayMaxGuests: item.short_stay_max_guests ?? undefined,
        effectiveNightlyRate: item.effective_nightly_rate != null ? parseFloat(item.effective_nightly_rate) : undefined,
        effectiveMaxGuests: item.effective_max_guests ?? undefined,
        effectiveCleaningFee: item.effective_cleaning_fee != null ? parseFloat(item.effective_cleaning_fee) : undefined,
        shortStayCheckInTime: item.effective_check_in_time || item.short_stay_check_in_time || undefined,
        shortStayCheckOutTime: item.effective_check_out_time || item.short_stay_check_out_time || undefined,
        effectiveCheckInTime: item.effective_check_in_time || undefined,
        effectiveCheckOutTime: item.effective_check_out_time || undefined,
        shortStayCleaningFee: item.short_stay_cleaning_fee != null ? parseFloat(item.short_stay_cleaning_fee) : 75,
        shortStayListingTitle: item.guest_listing_title || item.short_stay_listing_title || undefined,
        shortStayListingDescription: item.guest_listing_description || item.short_stay_listing_description || undefined,
        shortStayListingArea: item.guest_listing_area || item.short_stay_listing_area || undefined,
        shortStayListingLocation: item.guest_listing_location || undefined,
        createdAt: item.created_at,
        updatedAt: item.updated_at,
      };
    });
    return applyListingImages(mapped);
  },

  createProperty: async (propertyData: Partial<Property>, imageFile?: File): Promise<Property> => {
    let body: FormData | string;
    let headers: HeadersInit;

    if (imageFile) {
      // Use FormData for file upload
      const formData = new FormData();
      formData.append('name', propertyData.name || '');
      formData.append('address', propertyData.address || '');
      formData.append('city', propertyData.city || '');
      formData.append('state', propertyData.state || '');
      if (propertyData.area !== undefined && propertyData.area !== null) formData.append('area', propertyData.area);
      formData.append('units', String(propertyData.units || 1));
      if (propertyData.price !== undefined) formData.append('price', String(propertyData.price));
      if (propertyData.priceWithUtilities !== undefined) formData.append('price_with_utilities', propertyData.priceWithUtilities == null ? '' : String(propertyData.priceWithUtilities));
      if (propertyData.deposit !== undefined) formData.append('deposit', propertyData.deposit == null ? '' : String(propertyData.deposit));
      formData.append('bedrooms', String(propertyData.bedrooms || 2));
      formData.append('bathrooms', String(propertyData.bathrooms || 2));
      formData.append('square_footage', String(propertyData.square_footage || 1000));
      formData.append('status', propertyData.status === 'occupied' || propertyData.status === 'coming_soon' ? propertyData.status : 'vacant');
      if (propertyData.furnishingType) formData.append('furnishing_type', propertyData.furnishingType);
      if (propertyData.furnishingsBreakdown?.length) formData.append('furnishings_breakdown', JSON.stringify(propertyData.furnishingsBreakdown));
      formData.append('image', imageFile);
      formData.append('image_url', ''); // Clear URL when uploading file
      body = formData;
      headers = {}; // Don't set Content-Type, browser will set it with boundary
    } else {
      // Use JSON for URL or no image
      body = JSON.stringify({
        name: propertyData.name,
        address: propertyData.address,
        city: propertyData.city,
        state: propertyData.state,
        area: propertyData.area !== undefined && propertyData.area !== null ? propertyData.area : null,
        units: propertyData.units || 1,
        price: propertyData.price !== undefined ? propertyData.price : null,
        price_with_utilities: propertyData.priceWithUtilities ?? null,
        deposit: propertyData.deposit ?? null,
        bedrooms: propertyData.bedrooms || 2,
        bathrooms: propertyData.bathrooms || 2,
        square_footage: propertyData.square_footage || 1000,
        status: propertyData.status === 'occupied' || propertyData.status === 'coming_soon' ? propertyData.status : 'vacant',
        furnishing_type: propertyData.furnishingType || null,
        furnishings_breakdown: propertyData.furnishingsBreakdown || [],
        image_url: propertyData.image || null, // Use image_url for URL input
      });
      headers = {
        'Content-Type': 'application/json',
      };
    }

    const authHeader = getAuthHeader();
    if (authHeader && typeof headers === 'object' && !Array.isArray(headers)) {
      headers['Authorization'] = authHeader;
    }
    
    const response = await browserFetch(`${API_URL}/properties/`, {
      method: 'POST',
      headers,
      body,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to create property' }));
      throw new Error(error.detail || error.message || 'Failed to create property');
    }
    const data = await response.json();
    // Handle display_image from serializer (returns uploaded file URL or external URL)
    const imageUrl = data.display_image || data.image || data.image_url || undefined;
    return {
      ...data,
      id: String(data.id),
      price: data.price ? parseFloat(data.price) : undefined,
      priceWithUtilities: data.price_with_utilities ? parseFloat(data.price_with_utilities) : undefined,
      deposit: data.deposit != null && data.deposit !== '' ? parseFloat(data.deposit) : undefined,
      standardDeposit: data.standard_deposit != null ? parseFloat(data.standard_deposit) : undefined,
      image: imageUrl,
      status: (data.status === 'occupied' || data.status === 'coming_soon' ? data.status : 'vacant') as 'vacant' | 'occupied' | 'coming_soon',
      furnishingType: data.furnishing_type || undefined,
      furnishingsBreakdown: data.furnishings_breakdown || [],
      area: data.area || undefined,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  },

  updateProperty: async (id: string, propertyData: Partial<Property>, imageFile?: File): Promise<Property> => {
    let body: FormData | string;
    let headers: HeadersInit;

    if (imageFile) {
      // Use FormData for file upload
      const formData = new FormData();
      if (propertyData.name) formData.append('name', propertyData.name);
      if (propertyData.address) formData.append('address', propertyData.address);
      if (propertyData.city) formData.append('city', propertyData.city);
      if (propertyData.state) formData.append('state', propertyData.state);
      if (propertyData.area !== undefined) formData.append('area', propertyData.area ?? '');
      if (propertyData.units !== undefined) formData.append('units', String(propertyData.units));
      if (propertyData.price !== undefined) formData.append('price', String(propertyData.price));
      if (propertyData.priceWithUtilities !== undefined) formData.append('price_with_utilities', propertyData.priceWithUtilities == null ? '' : String(propertyData.priceWithUtilities));
      if (propertyData.deposit !== undefined) formData.append('deposit', propertyData.deposit == null ? '' : String(propertyData.deposit));
      if (propertyData.bedrooms !== undefined) formData.append('bedrooms', String(propertyData.bedrooms));
      if (propertyData.bathrooms !== undefined) formData.append('bathrooms', String(propertyData.bathrooms));
      if (propertyData.square_footage !== undefined) formData.append('square_footage', String(propertyData.square_footage));
      if (propertyData.furnishingType !== undefined) formData.append('furnishing_type', propertyData.furnishingType);
      if (propertyData.furnishingsBreakdown !== undefined) formData.append('furnishings_breakdown', JSON.stringify(propertyData.furnishingsBreakdown));
      if (propertyData.status !== undefined) formData.append('status', propertyData.status === 'occupied' || propertyData.status === 'coming_soon' ? propertyData.status : 'vacant');
      formData.append('image', imageFile);
      formData.append('image_url', ''); // Clear URL when uploading file
      body = formData;
      headers = {}; // Don't set Content-Type, browser will set it with boundary
    } else {
      // Use JSON for URL or no image
      const jsonData: any = {};
      if (propertyData.name !== undefined) jsonData.name = propertyData.name;
      if (propertyData.address !== undefined) jsonData.address = propertyData.address;
      if (propertyData.city !== undefined) jsonData.city = propertyData.city;
      if (propertyData.state !== undefined) jsonData.state = propertyData.state;
      if (propertyData.area !== undefined) jsonData.area = propertyData.area;
      if (propertyData.units !== undefined) jsonData.units = propertyData.units;
      if (propertyData.price !== undefined) jsonData.price = propertyData.price;
      if (propertyData.priceWithUtilities !== undefined) jsonData.price_with_utilities = propertyData.priceWithUtilities ?? null;
      if (propertyData.deposit !== undefined) jsonData.deposit = propertyData.deposit ?? null;
      if (propertyData.bedrooms !== undefined) jsonData.bedrooms = propertyData.bedrooms;
      if (propertyData.bathrooms !== undefined) jsonData.bathrooms = propertyData.bathrooms;
      if (propertyData.square_footage !== undefined) jsonData.square_footage = propertyData.square_footage;
      if (propertyData.status !== undefined) jsonData.status = propertyData.status === 'occupied' || propertyData.status === 'coming_soon' ? propertyData.status : 'vacant';
      if (propertyData.image !== undefined) {
        jsonData.image_url = propertyData.image || null; // Use image_url for URL input
      }
      if (propertyData.furnishingType !== undefined) jsonData.furnishing_type = propertyData.furnishingType;
      if (propertyData.furnishingsBreakdown !== undefined) jsonData.furnishings_breakdown = propertyData.furnishingsBreakdown;
      if (propertyData.shortStayEnabled !== undefined) jsonData.short_stay_enabled = propertyData.shortStayEnabled;
      if (propertyData.shortStayNightlyRate !== undefined) jsonData.short_stay_nightly_rate = propertyData.shortStayNightlyRate;
      if (propertyData.shortStayMaxGuests !== undefined) jsonData.short_stay_max_guests = propertyData.shortStayMaxGuests;
      if (propertyData.shortStayCheckInTime !== undefined) jsonData.short_stay_check_in_time = propertyData.shortStayCheckInTime;
      if (propertyData.shortStayCheckOutTime !== undefined) jsonData.short_stay_check_out_time = propertyData.shortStayCheckOutTime;
      if (propertyData.shortStayCleaningFee !== undefined) jsonData.short_stay_cleaning_fee = propertyData.shortStayCleaningFee;
      body = JSON.stringify(jsonData);
      headers = {
        'Content-Type': 'application/json',
      };
    }

    const authHeader = getAuthHeader();
    if (authHeader && typeof headers === 'object' && !Array.isArray(headers)) {
      headers['Authorization'] = authHeader;
    }
    
    const response = await browserFetch(`${API_URL}/properties/${id}/`, {
      method: 'PATCH',
      headers,
      body,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update property' }));
      throw new Error(error.detail || error.message || 'Failed to update property');
    }
    const data = await response.json();
    // Handle display_image from serializer (returns uploaded file URL or external URL)
    const imageUrl = data.display_image || data.image || data.image_url || undefined;
    return {
      ...data,
      id: String(data.id),
      price: data.price ? parseFloat(data.price) : undefined,
      priceWithUtilities: data.price_with_utilities ? parseFloat(data.price_with_utilities) : undefined,
      deposit: data.deposit != null && data.deposit !== '' ? parseFloat(data.deposit) : undefined,
      standardDeposit: data.standard_deposit != null ? parseFloat(data.standard_deposit) : undefined,
      image: imageUrl,
      status: (data.status === 'occupied' || data.status === 'coming_soon' ? data.status : 'vacant') as 'vacant' | 'occupied' | 'coming_soon',
      furnishingType: data.furnishing_type || undefined,
      furnishingsBreakdown: data.furnishings_breakdown || [],
      area: data.area || undefined,
      createdAt: data.created_at,
      updatedAt: data.updated_at,
    };
  },

  deleteProperty: async (id: string): Promise<void> => {
    const response = await browserFetch(`${API_URL}/properties/${id}/`, {
      method: 'DELETE',
      headers: getHeaders(false),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to delete property' }));
      throw new Error(error.detail || error.message || 'Failed to delete property');
    }
  },

  // Lease Template APIs (admin-only on backend)
  getLeaseTemplates: async (): Promise<any[]> => {
    const response = await fetchWithAuth(`${API_URL}/lease-templates/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to fetch lease templates');
    return await response.json();
  },

  createLeaseTemplate: async (templateData: { name: string; content: string; is_active?: boolean }): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/lease-templates/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(templateData),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to create lease template' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to create lease template');
    }
    return await response.json();
  },

  updateLeaseTemplate: async (
    id: string,
    templateData: { name?: string; content?: string; is_active?: boolean },
  ): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/lease-templates/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(templateData),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update lease template' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to update lease template');
    }
    return await response.json();
  },

  getLeaseTemplateVersions: async (templateId: string | number): Promise<any[]> => {
    const response = await fetchWithAuth(`${API_URL}/lease-templates/${templateId}/versions/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to fetch template versions');
    return await response.json();
  },

  uploadLeaseTemplateVersion: async (
    templateId: string | number,
    file: File,
    copyFieldsFrom?: string | number,
  ): Promise<any> => {
    const form = new FormData();
    form.append('pdf', file);
    if (copyFieldsFrom != null) form.append('copy_fields_from', String(copyFieldsFrom));
    const response = await fetchWithAuth(`${API_URL}/lease-templates/${templateId}/versions/`, {
      method: 'POST',
      headers: getHeaders(false), // multipart — let browser set boundary
      body: form,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to upload PDF version' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to upload PDF version');
    }
    return await response.json();
  },

  getLeaseTemplateVersionPdfBlob: async (
    templateId: string | number,
    versionId: string | number,
  ): Promise<Blob> => {
    const response = await fetchWithAuth(
      `${API_URL}/lease-templates/${templateId}/versions/${versionId}/pdf/`,
      { headers: getHeaders(false) },
    );
    if (!response.ok) {
      const err = await response.json().catch(() => ({} as Record<string, string>));
      throw new Error(
        err.error || err.detail || 'Could not open the template PDF. Upload a PDF for this version or pick Neela Texas Residential Lease.',
      );
    }
    const blob = await response.blob();
    if (!blob || blob.size < 100) {
      throw new Error('Template PDF was empty. Re-upload the lease PDF for this version.');
    }
    // Some proxies return JSON/HTML with a 200 — reject non-PDF payloads early.
    if (blob.type && !blob.type.includes('pdf') && !blob.type.includes('octet-stream')) {
      throw new Error('Server did not return a PDF for this template version.');
    }
    return blob;
  },

  suggestLeaseTemplateVersionFields: async (
    templateId: string | number,
    versionId: string | number,
  ): Promise<{ fields: any[]; source?: string; warnings?: string[]; count?: number }> => {
    const response = await fetchWithAuth(
      `${API_URL}/lease-templates/${templateId}/versions/${versionId}/suggest_fields/`,
      { method: 'POST', headers: getHeaders() },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Could not suggest signature fields' }));
      throw new Error(error.detail || error.error || error.message || 'Could not suggest signature fields');
    }
    return await response.json();
  },

  saveLeaseTemplateVersionFields: async (
    templateId: string | number,
    versionId: string | number,
    fields: any[],
  ): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/lease-templates/${templateId}/versions/${versionId}/fields/`,
      {
        method: 'PUT',
        headers: getHeaders(),
        body: JSON.stringify({ fields }),
      },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to save fields' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to save fields');
    }
    return await response.json();
  },

  publishLeaseTemplateVersion: async (
    templateId: string | number,
    versionId: string | number,
  ): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/lease-templates/${templateId}/versions/${versionId}/publish/`,
      { method: 'POST', headers: getHeaders() },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to publish version' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to publish version');
    }
    return await response.json();
  },

  // Lease Generation API
  addExistingTenant: async (
    payload: any,
    signedDocs: { file: File; type: string }[] = [],
  ): Promise<any> => {
    const form = new FormData();
    form.append('data', JSON.stringify(payload));
    signedDocs.forEach(d => form.append('signed_docs', d.file));
    form.append('doc_types', JSON.stringify(signedDocs.map(d => d.type)));
    const response = await fetchWithAuth(`${API_URL}/tenants/add-existing/`, {
      method: 'POST',
      headers: getHeaders(false, true),
      body: form,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.detail || 'Failed to add tenant');
    return data;
  },

  /** Download a blob from an authenticated GET and trigger a browser save. */
  downloadAuthenticatedBlob: async (path: string, fallbackFilename: string): Promise<void> => {
    const url = path.startsWith('http') ? path : `${API_URL}${path.startsWith('/') ? '' : '/'}${path}`;
    const response = await fetchWithAuth(url, { headers: getHeaders(false) });
    if (!response.ok) {
      let detail = 'Download failed';
      try {
        const err = await response.json();
        detail = err.detail || err.error || detail;
      } catch {
        /* ignore */
      }
      throw new Error(detail);
    }
    const blob = await response.blob();
    let filename = fallbackFilename;
    const disposition = response.headers.get('Content-Disposition') || '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    if (match?.[1]) filename = match[1];
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  },

  /** CSV roster of tenants in staff scope. */
  exportTenantsCsv: async (status?: string): Promise<void> => {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    await api.downloadAuthenticatedBlob(`/tenants/export/${q}`, 'neela_tenants.csv');
  },

  /** ZIP packet (or CSV) for one tenant. */
  exportTenantPacket: async (tenantId: string, format: 'zip' | 'csv' = 'zip'): Promise<void> => {
    const q = format === 'csv' ? '?format=csv' : '';
    await api.downloadAuthenticatedBlob(
      `/tenants/${tenantId}/export/${q}`,
      format === 'csv' ? `neela_tenant_${tenantId}.csv` : `neela_tenant_${tenantId}.zip`,
    );
  },

  /** Parse a signed lease PDF/photo into Add Existing Tenant autofill fields. */
  extractLeaseForTenant: async (file: File): Promise<{
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
    property_address?: string;
    unit_label?: string;
    rent_amount?: string;
    deposit?: string;
    lease_start?: string;
    lease_end?: string;
    other_occupants?: string;
    fields_found?: number;
    source?: string | null;
    warnings?: string[];
  }> => {
    const form = new FormData();
    form.append('lease', file);
    const response = await fetchWithAuth(`${API_URL}/tenants/extract-from-lease/`, {
      method: 'POST',
      headers: getHeaders(false, true),
      body: form,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.detail || 'Could not read lease');
    return data;
  },

  sendTenantProfileLink: async (tenantId: string): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/send-profile-link/`, {
      method: 'POST',
      headers: getHeaders(),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.detail || 'Failed to send link');
    return data;
  },

  getTenantProfileByToken: async (token: string): Promise<any> => {
    const response = await browserFetch(`${API_URL}/tenant-profile/?token=${encodeURIComponent(token)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'This link is invalid or has expired.');
    return data;
  },

  submitTenantProfileByToken: async (token: string, payload: any, photoIdFiles: File[] = []): Promise<any> => {
    const form = new FormData();
    form.append('data', JSON.stringify(payload));
    photoIdFiles.forEach(f => form.append('photo_id_files', f));
    const response = await browserFetch(`${API_URL}/tenant-profile/?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      body: form,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Failed to save your details');
    return data;
  },

  getLandlordSignature: async (): Promise<{ image: string; updated_at: string | null; signer_name: string }> => {
    const response = await fetchWithAuth(`${API_URL}/landlord-signature/`, { headers: getHeaders() });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.detail || 'Failed to load saved signature');
    return data;
  },

  saveLandlordSignature: async (image: string, signerName = ''): Promise<{ image: string; updated_at: string | null; signer_name: string }> => {
    const response = await fetchWithAuth(`${API_URL}/landlord-signature/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ image, signer_name: signerName }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.detail || 'Failed to save signature');
    return data;
  },

  deleteLandlordSignature: async (): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/landlord-signature/`, {
      method: 'DELETE',
      headers: getHeaders(),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || data.detail || 'Failed to remove signature');
    }
  },

  generateLease: async (tenantId: string, templateId?: string, customContent?: string, fillValues?: string[], isNotice?: boolean, signLandlord?: boolean, replaceDocumentId?: string): Promise<any> => {
    const body: any = {
      tenant_id: tenantId,
    };
    if (replaceDocumentId) {
      body.replace_document_id = replaceDocumentId;
    }
    if (isNotice) {
      body.is_notice = true;
    }
    if (signLandlord) {
      body.sign_landlord = true;
    }
    if (templateId) {
      body.template_id = templateId;
    }
    if (customContent) {
      body.custom_content = customContent;
    }
    if (fillValues && fillValues.length) {
      body.fill_values = fillValues;
    }
    const response = await fetchWithAuth(`${API_URL}/legal-documents/generate_lease/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to generate lease' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to generate lease');
    }
    return await response.json();
  },

  // Update legal document (e.g. for manual signing)
  updateLegalDocument: async (id: string, data: any): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/legal-documents/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update legal document' }));
      throw new Error(error.detail || error.message || 'Failed to update legal document');
    }
    return await response.json();
  },

  uploadLeaseForSigning: async (
    tenantId: string,
    file: File,
    opts?: { kind?: string; parentDocumentId?: string | number },
  ): Promise<any> => {
    const form = new FormData();
    form.append('pdf', file);
    form.append('tenant_id', tenantId);
    if (opts?.kind) form.append('kind', opts.kind);
    if (opts?.parentDocumentId != null) form.append('parent_document_id', String(opts.parentDocumentId));
    const response = await fetchWithAuth(`${API_URL}/legal-documents/upload_for_signing/`, {
      method: 'POST',
      headers: getHeaders(false),
      body: form,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to upload lease PDF' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to upload lease PDF');
    }
    return await response.json();
  },

  getExpiringLeases: async (days = 90): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/legal-documents/expiring/?days=${days}`, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to load expiring leases');
    return await response.json();
  },

  createLeaseRenewal: async (
    legalDocumentId: string,
    payload: {
      lease_start?: string;
      lease_end?: string;
      rent_amount?: string | number;
      email_tenant?: boolean;
    },
  ): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/create_renewal/`,
      { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to create renewal' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to create renewal');
    }
    return await response.json();
  },

  createLeaseAmendment: async (legalDocumentId: string, note: string): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/create_amendment/`,
      { method: 'POST', headers: getHeaders(), body: JSON.stringify({ note }) },
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to create amendment' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to create amendment');
    }
    return await response.json();
  },

  downloadAccountStatement: async (
    tenantId?: string,
    format: 'pdf' | 'csv' = 'pdf',
  ): Promise<Blob> => {
    // Residents use my-account-statement (no pk). Staff can pass a tenant id.
    // Use export= so DRF does not treat format= as content negotiation.
    const path = tenantId
      ? `${API_URL}/tenants/${tenantId}/account-statement/?export=${format}`
      : `${API_URL}/tenants/my-account-statement/?export=${format}`;
    const response = await fetchWithAuth(path, { headers: getHeaders(false) });
    if (!response.ok) {
      let detail = 'Failed to download statement';
      try {
        const err = await response.json();
        detail = err.detail || err.error || err.message || detail;
      } catch {
        /* non-JSON error body */
      }
      throw new Error(detail);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const err = await response.json().catch(() => null);
      throw new Error(err?.detail || err?.error || 'Failed to download statement');
    }
    return await response.blob();
  },

  setRenewalDecision: async (
    tenantId: string,
    decision: 'renew' | 'not_renew' | 'undecided',
    notes = '',
  ): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/renewal-decision/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ decision, notes }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to save renewal decision' }));
      throw new Error(error.error || error.detail || 'Failed to save renewal decision');
    }
    return response.json();
  },

  offerLeaseRenewal: async (
    tenantId: string,
    payload: { lease_start?: string; lease_end?: string; rent_amount?: string | number } = {},
  ): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/offer-renewal/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to offer renewal' }));
      throw new Error(error.error || error.detail || 'Failed to offer renewal');
    }
    return response.json();
  },

  getFinanceSettings: async (): Promise<{
    due_day: number;
    grace_period_days: number;
    late_fee_initial: number;
    late_fee_daily: number;
    remind_days_before: number;
    auto_rent_charges: boolean;
    auto_reminders: boolean;
    auto_late_fees: boolean;
    updated_at?: string | null;
  }> => {
    const response = await fetchWithAuth(`${API_URL}/finance-settings/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to load payment rules');
    return response.json();
  },

  saveFinanceSettings: async (payload: Record<string, unknown>): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/finance-settings/`, {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to save payment rules' }));
      throw new Error(error.error || error.detail || 'Failed to save payment rules');
    }
    return response.json();
  },

  runRentOpsNow: async (): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/run-rent-ops/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ include_renewals: true }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to run rent ops' }));
      throw new Error(error.error || error.detail || 'Failed to run rent ops');
    }
    return response.json();
  },

  startMoveOut: async (tenantId: string, payload: Record<string, unknown>): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/start-move-out/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to start move-out' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to start move-out');
    }
    return await response.json();
  },

  completeMoveOut: async (tenantId: string, payload: Record<string, unknown> = {}): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/complete-move-out/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to complete move-out' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to complete move-out');
    }
    return await response.json();
  },

  rejectPaymentProof: async (paymentId: string, reason: string): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/payments/${paymentId}/reject-proof/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ reason }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to reject proof' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to reject proof');
    }
    return await response.json();
  },

  getActivityLogs: async (tenantId?: string): Promise<any[]> => {
    const q = tenantId ? `?tenant=${tenantId}` : '';
    const response = await fetchWithAuth(`${API_URL}/activity-logs/${q}`, { headers: getHeaders(false) });
    if (!response.ok) throw new Error('Failed to load activity');
    return await response.json();
  },

  getNotifications: async (): Promise<{ unread_count: number; results: any[] }> => {
    const response = await fetchWithAuth(`${API_URL}/notifications/`, { headers: getHeaders(false) });
    if (!response.ok) throw new Error('Failed to load notifications');
    return await response.json();
  },

  markNotificationRead: async (id: string | number): Promise<void> => {
    await fetchWithAuth(`${API_URL}/notifications/${id}/mark-read/`, {
      method: 'POST',
      headers: getHeaders(),
    });
  },

  markAllNotificationsRead: async (): Promise<void> => {
    await fetchWithAuth(`${API_URL}/notifications/mark-all-read/`, {
      method: 'POST',
      headers: getHeaders(),
    });
  },

  // Send lease via in-house signing (generates a one-time token link and emails tenant)
  sendLeaseInhouse: async (legalDocumentId: string): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/send_lease_inhouse/`,
      {
        method: 'POST',
        headers: getHeaders(true, true),
      }
    );
    if (!response.ok) {
      let error: any = { detail: 'Failed to send lease' };
      try { error = await response.json(); } catch { /* keep default */ }
      const message = error.error || error.detail || error.message || 'Failed to send lease';
      const err = new Error(message) as Error & { signingUrl?: string; sentTo?: string };
      if (error.signing_url) err.signingUrl = String(error.signing_url);
      if (error.sent_to) err.sentTo = String(error.sent_to);
      throw err;
    }
    return await response.json();
  },

  /** Mark lease Sent for Acrobat web Request e-signatures (manual hand-off). */
  prepareAcrobatSigning: async (legalDocumentId: string): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/prepare_acrobat_signing/`,
      {
        method: 'POST',
        headers: getHeaders(true, true),
      }
    );
    if (!response.ok) {
      let error: any = { detail: 'Failed to prepare Acrobat signing' };
      try { error = await response.json(); } catch { /* keep default */ }
      throw new Error(error.error || error.detail || error.message || 'Failed to prepare Acrobat signing');
    }
    return await response.json();
  },

  /** Upload fully signed PDF from Acrobat and mark lease Signed. */
  uploadAcrobatSignedPdf: async (legalDocumentId: string, file: File): Promise<any> => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/upload_acrobat_signed/`,
      {
        method: 'POST',
        headers: getHeaders(false, true),
        body: formData,
      }
    );
    if (!response.ok) {
      let error: any = { detail: 'Failed to upload signed PDF' };
      try { error = await response.json(); } catch { /* keep default */ }
      throw new Error(error.error || error.detail || error.message || 'Failed to upload signed PDF');
    }
    return await response.json();
  },

  /** Admin/PM: open landlord counter-sign link after tenant has signed. */
  getLandlordSigningLink: async (legalDocumentId: string): Promise<{ signing_url: string }> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/landlord_signing_link/`,
      {
        method: 'POST',
        headers: getHeaders(true, true),
      }
    );
    if (!response.ok) {
      let error: any = { detail: 'Failed to get signing link' };
      try { error = await response.json(); } catch { /* keep default */ }
      throw new Error(error.error || error.detail || error.message || 'Failed to get signing link');
    }
    return await response.json();
  },

  // Get legal documents for a tenant (uses auth and same API base URL)
  getLegalDocuments: async (
    tenantId?: string,
    opts?: { status?: string; type?: string; hasPdf?: boolean },
  ): Promise<any[]> => {
    const params = new URLSearchParams();
    if (tenantId) params.set('tenant', tenantId);
    if (opts?.status) params.set('status', opts.status);
    if (opts?.type) params.set('type', opts.type);
    if (opts?.hasPdf) params.set('has_pdf', '1');
    const qs = params.toString();
    const url = `${API_URL}/legal-documents/${qs ? `?${qs}` : ''}`;
    const response = await fetchWithAuth(url, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to fetch legal documents');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data?.results || [];
    return rows.map((item: any) => ({
      ...item,
      id: String(item.id),
      tenantId: String(item.tenant),
      tenantName: item.tenant_name ?? item.tenantName ?? '',
      tenantUnit: item.tenant_unit ?? item.tenantUnit ?? '',
      tenantStatus: item.tenant_status ?? item.tenantStatus ?? '',
      pdfUrl: item.pdf_url,
      signedPdfUrl: item.signed_pdf_url,
      signedAt: item.signed_at,
      createdAt: item.created_at ?? item.createdAt,
      deliveryMethod: item.delivery_method ?? item.deliveryMethod ?? null,
      generatedContent: item.generated_content ?? item.generatedContent ?? '',
      kind: item.kind || 'original',
    }));
  },

  /** Fully signed lease PDFs (both parties) for Legal & Compliance library. */
  getSignedLeases: async (): Promise<any[]> => {
    return api.getLegalDocuments(undefined, {
      status: 'Signed',
      type: 'Lease',
      hasPdf: true,
    });
  },

  // Fetch lease/legal document PDF with auth (for viewing in portal without 401)
  /**
   * Pass `version` (see leasePdfVersion) whenever you know the lease's current state.
   * A cached copy is reused only when its version matches; without a version only fully
   * signed copies are reused, since earlier stages change with every signature.
   */
  getLegalDocumentPdfAsBlob: async (documentId: string, version?: string): Promise<Blob> => {
    const id = String(documentId);
    const hit = _pdfBlobCache.get(id);
    if (hit && _pdfCacheHitUsable(hit, version)) {
      return hit.blob;
    }
    const response = await fetchWithAuth(`${API_URL}/legal-documents/${id}/pdf/`, {
      headers: getHeaders(false),
    });
    if (!response.ok) throw new Error('Failed to load PDF');
    const blob = await response.blob();
    _pdfBlobCache.set(id, { blob, at: Date.now(), version: version ?? '' });
    // Cap cache size (branded leases are large)
    if (_pdfBlobCache.size > 8) {
      const oldest = [..._pdfBlobCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (oldest) _pdfBlobCache.delete(oldest[0]);
    }
    return blob;
  },

  /** Sync peek for UI — avoid "Loading PDF…" when we already have the bytes. */
  peekLegalDocumentPdfBlob: (documentId: string, version?: string): Blob | null => {
    const hit = _pdfBlobCache.get(String(documentId));
    if (hit && _pdfCacheHitUsable(hit, version)) return hit.blob;
    return null;
  },

  invalidateLegalDocumentPdfBlob: (documentId?: string) => {
    if (documentId == null) {
      _pdfBlobCache.clear();
      return;
    }
    _pdfBlobCache.delete(String(documentId));
  },

  // In-house e-signing: fetch PDF URL + normalized field definitions
  getLeaseSigningMetadata: async (documentId: string): Promise<LeaseSigningMetadata> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${documentId}/signing_metadata/`,
      {
        method: 'GET',
        headers: getHeaders(false, false),
      }
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to load signing metadata' }));
      throw new Error(error.detail || error.error || error.message || 'Failed to load signing metadata');
    }
    const data = await response.json();
    return {
      id: String(data.id),
      tenantId: String(data.tenant_id),
      type: data.type,
      status: data.status,
      pdfUrl: data.pdf_url,
      fields: (data.fields || []).map((f: any) => ({
        id: String(f.id),
        type: f.type,
        label: f.label,
        page: Number(f.page || 1),
        x: Number(f.x),
        y: Number(f.y),
        width: Number(f.width),
        height: Number(f.height),
        required: !!f.required,
      })),
    };
  },

  // Submit signed lease: send values + field definitions; backend stamps PDF and stores it
  submitSignedLease: async (
    documentId: string,
    payload: { values: Record<string, string | boolean>; fields: { id: string; type: string; page: number; x: number; y: number; width: number; height: number }[] }
  ): Promise<{ pdf_url: string; status: string; signed_at: string | null }> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${documentId}/submit_signed/`,
      {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ values: payload.values, fields: payload.fields }),
      }
    );
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to submit signed lease' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to submit signed lease');
    }
    const data = await response.json();
    return {
      pdf_url: data.pdf_url,
      status: data.status,
      signed_at: data.signed_at ?? null,
    };
  },

  // Generate and send legal notice to tenant
  generateLegalNotice: async (tenantId: string, noticeType: string): Promise<any> => {
    const response = await fetchWithAuth(`${API_URL}/legal-documents/generate_notice/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        tenant_id: tenantId,
        notice_type: noticeType,
      }),
    });
    
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to generate and send notice' }));
      throw new Error(error.detail || error.message || 'Failed to generate and send notice');
    }
    
    const data = await response.json();
    return {
      ...data,
      id: String(data.id),
      tenantId: String(data.tenant),
      pdfUrl: data.pdf_url,
      notice_email_sent: data.notice_email_sent,
    };
  },

  // Send an existing legal document PDF as a tenant legal notice (no e-sign provider).
  sendNoticeEmail: async (
    legalDocumentId: string,
    payload: { deliveryMethod: string; noticeType: string; trackingNumber?: string }
  ): Promise<any> => {
    const response = await fetchWithAuth(
      `${API_URL}/legal-documents/${legalDocumentId}/send_notice_email/`,
      {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          delivery_method: payload.deliveryMethod,
          notice_type: payload.noticeType,
          tracking_number: payload.trackingNumber,
        }),
      }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to send notice email' }));
      throw new Error(error.detail || error.message || error.error || 'Failed to send notice email');
    }

    const data = await response.json();
    return {
      ...data,
      id: String(data.id),
      tenantId: String(data.tenant),
      pdfUrl: data.pdf_url,
    };
  },

  requestApplicationResubmit: async (tenantId: string, message: string): Promise<Tenant> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/${tenantId}/request-resubmit/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({ message }),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to request update' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to request update');
    }
    const data = await response.json();
    return {
      ...data,
      id: String(data.id),
      propertyUnit: data.property_unit,
      leaseStart: data.lease_start,
      leaseEnd: data.lease_end,
      rentAmount: parseFloat(data.rent_amount),
      deposit: parseFloat(data.deposit),
      balance: parseFloat(data.balance),
      applicationData: data.application_data,
      leaseStatus: data.lease_status,
      incomeVerificationFiles: data.income_verification_files || [],
      photoIdFiles: data.photo_id_files || [],
    } as Tenant;
  },

  resubmitApplication: async (input: {
    tenantId: string;
    email: string;
    phone: string;
    monthlyIncome?: number | string;
    currentEmployer?: string;
    additionalIncomeNote?: string;
    incomeFiles?: File[];
  }): Promise<{ ok: boolean; incomeBelow3xRent?: boolean; message?: string }> => {
    const formData = new FormData();
    formData.append('email', input.email);
    formData.append('phone', input.phone);
    if (input.monthlyIncome != null && input.monthlyIncome !== '') {
      formData.append('monthlyIncome', String(input.monthlyIncome));
    }
    if (input.currentEmployer) formData.append('currentEmployer', input.currentEmployer);
    if (input.additionalIncomeNote) formData.append('additionalIncomeNote', input.additionalIncomeNote);
    (input.incomeFiles || []).forEach((file) => {
      formData.append('income_verification_files_upload', file);
    });
    const response = await browserFetch(`${API_URL}/tenants/${input.tenantId}/resubmit/`, {
      method: 'POST',
      body: formData,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ detail: 'Failed to update application' }));
      throw new Error(error.error || error.detail || error.message || 'Failed to update application');
    }
    return await response.json();
  },

  // Check Application Status
  checkApplicationStatus: async (email: string, phone: string): Promise<any> => {
    const response = await browserFetch(`${API_URL}/tenants/check_status/`, {
      method: 'POST',
      headers: getHeaders(true, false), // Public endpoint
      body: JSON.stringify({ email, phone }),
    });
    if (!response.ok) {
      if (response.status === 404) return null; // Not found
      // Try to parse error message from response
      let errorMessage = 'Failed to check status';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorMessage;
      } catch {
        // If response is not JSON, use default message
      }
      throw new Error(errorMessage);
    }
    return await response.json();
  },

  // Get current user's tenant
  getMyTenant: async (): Promise<Tenant> => {
    const response = await fetchWithAuth(`${API_URL}/tenants/me/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) {
      // If 401 after refresh attempt, clear invalid tokens - user is not authenticated
      if (response.status === 401) {
        clearInvalidTokens();
        const error = await response.json().catch(() => ({ detail: 'Not authenticated' }));
        throw new Error(error.detail || error.message || 'Not authenticated');
      }
      const error = await response.json().catch(() => ({ detail: 'Failed to fetch tenant' }));
      throw new Error(error.detail || error.message || 'Failed to fetch tenant');
    }
    const data = await response.json();
    // Map backend response to frontend format
    return {
      ...data,
      id: String(data.id),
      propertyUnit: data.property_unit,
      leaseStart: data.lease_start,
      leaseEnd: data.lease_end,
      rentAmount: parseFloat(data.rent_amount),
      deposit: parseFloat(data.deposit),
      balance: parseFloat(data.balance),
      depositPaid: !!data.deposit_paid,
      depositPending: !!data.deposit_pending,
      creditScore: data.credit_score,
      backgroundCheckStatus: data.background_check_status,
      applicationData: data.application_data,
      leaseStatus: data.lease_status,
      signedLeaseUrl: data.signed_lease_url,
    };
  },

  // Contact Manager (email-only)
  sendContactManagerMessage: async (payload: { message: string; tenant_id?: string; sender_name?: string; sender_email?: string; }): Promise<{ status: string }> => {
    const response = await fetchWithAuth(`${API_URL}/contact-manager/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to send message' }));
      throw new Error(error.error || error.detail || 'Failed to send message');
    }
    return await response.json();
  },

  mapShortStayBooking: (item: any): ShortStayBooking => ({
    id: String(item.id),
    property: String(item.property),
    propertyName: item.property_name,
    propertyAddress: item.property_address,
    guestProfileId: item.guest_profile_id ?? item.guest ?? null,
    guestName: item.guest_name,
    guestEmail: item.guest_email,
    guestPhone: item.guest_phone,
    checkIn: item.check_in,
    checkOut: item.check_out,
    numGuests: item.num_guests,
    nights: item.nights,
    nightlyRate: parseFloat(item.nightly_rate),
    discountPercent: parseFloat(item.discount_percent),
    cleaningFee: item.cleaning_fee != null ? parseFloat(item.cleaning_fee) : undefined,
    totalAmount: parseFloat(item.total_amount),
    paymentMethod: item.payment_method || '',
    status: item.status,
    bookingSource: item.booking_source || 'portal',
    specialRequests: item.special_requests || '',
    proofOfPaymentFiles: item.proof_of_payment_files || [],
    guestIdFiles: item.guest_id_files || [],
    notes: item.notes || '',
    accessPin: item.access_pin || '',
    pinActive: !!item.pin_active,
    pinValid: !!item.pin_valid,
    pinDeliveredAt: item.pin_delivered_at || '',
    pinRevokedAt: item.pin_revoked_at || '',
    checkedInAt: item.checked_in_at || '',
    checkedOutAt: item.checked_out_at || '',
    hasCleaningTask: !!item.has_cleaning_task,
    hasFeedback: !!item.has_feedback,
    createdAt: item.created_at,
  }),

  getShortStayDocumentUrl: (bookingId: string, path: string, filename?: string, download = false) => {
    const base = getApiOrigin();
    const params = new URLSearchParams({ path });
    if (filename) params.set('filename', filename);
    if (download) params.set('download', '1');
    return `${base.replace(/\/+$/, '')}/api/short-stay-bookings/${bookingId}/document/?${params}`;
  },

  getShortStayBookings: async (): Promise<ShortStayBooking[]> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch short-stay bookings');
    const data = await response.json();
    return data.map((item: any) => api.mapShortStayBooking(item));
  },

  createShortStayBooking: async (payload: {
    propertyId: string;
    guestName: string;
    guestEmail: string;
    guestPhone: string;
    checkIn: string;
    checkOut: string;
    numGuests: number;
    paymentMethod: string;
    notes?: string;
    proofFiles?: File[];
    idFiles?: File[];
  }): Promise<ShortStayBooking> => {
    const formData = new FormData();
    formData.append('property', payload.propertyId);
    formData.append('guest_name', payload.guestName);
    formData.append('guest_email', payload.guestEmail);
    formData.append('guest_phone', payload.guestPhone);
    formData.append('check_in', payload.checkIn);
    formData.append('check_out', payload.checkOut);
    formData.append('num_guests', String(payload.numGuests));
    formData.append('payment_method', payload.paymentMethod);
    if (payload.notes) formData.append('notes', payload.notes);
    payload.proofFiles?.forEach((file) => formData.append('proof_of_payment_files_upload', file));
    payload.idFiles?.forEach((file) => formData.append('guest_id_files_upload', file));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 90000);
    let response: Response;
    try {
      response = await browserFetch(`${API_URL}/short-stay-bookings/`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        throw new Error('Submission timed out — try smaller photos or check your connection.');
      }
      throw e;
    } finally {
      clearTimeout(timeoutId);
    }
    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Failed to submit booking' }));
      const msg = typeof error === 'object'
        ? (error.detail || error.error || Object.values(error).flat().join(' '))
        : 'Failed to submit booking';
      throw new Error(String(msg));
    }
    const data = await response.json();
    if (data.property_name != null) {
      return api.mapShortStayBooking(data);
    }
    return {
      id: String(data.id),
      property: String(data.property),
      guestName: data.guest_name || '',
      guestEmail: '',
      guestPhone: '',
      checkIn: data.check_in,
      checkOut: data.check_out,
      numGuests: 0,
      nights: 0,
      nightlyRate: 0,
      discountPercent: 0,
      totalAmount: parseFloat(data.total_amount) || 0,
      paymentMethod: '',
      status: data.status,
      proofOfPaymentFiles: [],
      guestIdFiles: [],
      notes: '',
      accessPin: '',
      createdAt: '',
    };
  },

  updateShortStayBooking: async (id: string, updates: { status?: string; notes?: string }): Promise<ShortStayBooking> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(updates),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.status?.[0] || err.detail || err.error || 'Failed to update booking');
    }
    const data = await response.json();
    if (data.property_name != null) {
      return api.mapShortStayBooking(data);
    }
    return {
      id: String(data.id),
      status: data.status,
      accessPin: data.access_pin || '',
      notes: data.notes || '',
    } as ShortStayBooking;
  },

  checkShortStayAvailability: async (propertyId: string, checkIn: string, checkOut: string): Promise<boolean> => {
    const params = new URLSearchParams({ property_id: propertyId, check_in: checkIn, check_out: checkOut });
    const response = await browserFetch(`${API_URL}/short-stay-bookings/check-availability/?${params}`);
    if (!response.ok) throw new Error('Failed to check availability');
    const data = await response.json();
    return !!data.available;
  },

  getShortStayQuote: async (
    propertyId: string,
    checkIn: string,
    checkOut: string,
    numGuests = 1,
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({
      property_id: propertyId,
      check_in: checkIn,
      check_out: checkOut,
      num_guests: String(numGuests),
    });
    const timeoutMs = 60000;
    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(), timeoutMs);
    const onExternalAbort = () => timeoutController.abort();
    signal?.addEventListener('abort', onExternalAbort);

    let response: Response;
    try {
      response = await browserFetch(`${API_URL}/short-stay-bookings/quote/?${params}`, {
        signal: timeoutController.signal,
      });
    } catch (e) {
      if (signal?.aborted) {
        throw new Error('Quote request cancelled');
      }
      if (timeoutController.signal.aborted) {
        throw new Error('Quote request timed out. Make sure the backend is running (py manage.py runserver).');
      }
      throw new Error('Could not reach the server. Start the backend at http://127.0.0.1:8000');
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', onExternalAbort);
    }

    const contentType = response.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');
    const data = isJson ? await response.json().catch(() => null) : null;

    if (!response.ok) {
      if (response.status === 404) {
        throw new Error(
          'Short-stay quote API not found. Run the backend locally or deploy the latest backend code.',
        );
      }
      const message = parseApiErrorBody(data, 'Failed to get quote');
      throw new Error(message);
    }

    if (!data) {
      throw new Error('Invalid response from quote service');
    }
    return data;
  },

  /** Staff get guest names and block reasons too, so only their screens send the sign-in. */
  getShortStayBookedDates: async (propertyId: string, asStaff = false): Promise<{
    bookings: { id?: number; checkIn: string; checkOut: string; status: string; guestName?: string }[];
    blocked: { id: number; startDate: string; endDate: string; reason: string; blockType?: string; imported?: boolean }[];
  }> => {
    const params = new URLSearchParams({ property_id: propertyId });
    const path = `${API_URL}/short-stay-bookings/booked-dates/?${params}`;
    const response = asStaff ? await fetchWithAuth(path, { headers: getHeaders(false, true) }) : await browserFetch(path);
    if (!response.ok) throw new Error('Failed to fetch booked dates');
    const data = await response.json();
    return {
      bookings: (data.bookings || []).map((b: any) => ({
        id: b.id,
        checkIn: b.check_in,
        checkOut: b.check_out,
        status: b.status,
        guestName: b.guest_name,
      })),
      blocked: (data.blocked || []).map((b: any) => ({
        id: b.id,
        startDate: b.start_date,
        endDate: b.end_date,
        reason: b.reason || '',
        blockType: b.block_type || 'blocked',
        imported: Boolean(b.imported),
      })),
    };
  },

  getShortStayBlocks: async (propertyId?: string): Promise<ShortStayBlockedDate[]> => {
    const params = propertyId ? `?property_id=${propertyId}` : '';
    const response = await fetchWithAuth(`${API_URL}/short-stay-blocks/${params}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch blocked dates');
    const data = await response.json();
    return data.map((item: any) => ({
      id: String(item.id),
      property: String(item.property),
      propertyName: item.property_name,
      startDate: item.start_date,
      endDate: item.end_date,
      reason: item.reason || '',
      blockType: item.block_type || 'blocked',
      createdAt: item.created_at,
    }));
  },

  createShortStayBlock: async (payload: {
    propertyId: string;
    startDate: string;
    endDate: string;
    reason?: string;
    blockType?: string;
  }): Promise<ShortStayBlockedDate> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-blocks/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({
        property: payload.propertyId,
        start_date: payload.startDate,
        end_date: payload.endDate,
        reason: payload.reason || '',
        block_type: payload.blockType || 'blocked',
      }),
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.end_date?.[0] || err.detail || 'Failed to block dates');
    }
    const item = await response.json();
    return {
      id: String(item.id),
      property: String(item.property),
      propertyName: item.property_name,
      startDate: item.start_date,
      endDate: item.end_date,
      reason: item.reason || '',
      blockType: item.block_type || 'blocked',
      createdAt: item.created_at,
    };
  },

  deleteShortStayBlock: async (id: string): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-blocks/${id}/`, {
      method: 'DELETE',
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to remove blocked dates');
  },

  shortStayCheckIn: async (id: string): Promise<ShortStayBooking> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${id}/check-in/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({}),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Check-in failed'));
    return api.mapShortStayBooking(await response.json());
  },

  shortStayCheckOut: async (id: string): Promise<ShortStayBooking> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${id}/check-out/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({}),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Check-out failed'));
    return api.mapShortStayBooking(await response.json());
  },

  shortStayRevokePin: async (id: string): Promise<ShortStayBooking> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${id}/revoke-pin/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({}),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Revoke failed'));
    return api.mapShortStayBooking(await response.json());
  },

  shortStayReplacePin: async (id: string): Promise<ShortStayBooking> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${id}/replace-pin/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({}),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Replace PIN failed'));
    return api.mapShortStayBooking(await response.json());
  },

  getShortStayMessages: async (bookingId: string): Promise<ShortStayGuestMessage[]> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${bookingId}/messages/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to load messages');
    const data = await response.json();
    return (Array.isArray(data) ? data : []).map((m: any) => ({
      id: String(m.id),
      booking: String(m.booking),
      direction: m.direction,
      subject: m.subject || '',
      body: m.body,
      createdByEmail: m.created_by_email || '',
      createdAt: m.created_at,
    }));
  },

  postShortStayMessage: async (bookingId: string, body: string, subject = ''): Promise<ShortStayGuestMessage> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${bookingId}/messages/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({ body, subject, direction: 'staff' }),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to send message'));
    const m = await response.json();
    return {
      id: String(m.id),
      booking: String(m.booking),
      direction: m.direction,
      subject: m.subject || '',
      body: m.body,
      createdByEmail: m.created_by_email || '',
      createdAt: m.created_at,
    };
  },

  requestShortStayFeedback: async (bookingId: string): Promise<void> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-bookings/${bookingId}/request-feedback/`, {
      method: 'POST',
      headers: getHeaders(true, true),
      body: JSON.stringify({}),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to request feedback'));
  },

  getShortStayGuests: async (q?: string): Promise<ShortStayGuest[]> => {
    const params = q ? `?q=${encodeURIComponent(q)}` : '';
    const response = await fetchWithAuth(`${API_URL}/short-stay-guests/${params}`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch guests');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    return rows.map((g: any) => ({
      id: String(g.id),
      email: g.email,
      fullName: g.full_name || '',
      phone: g.phone || '',
      notes: g.notes || '',
      stayCount: g.stay_count || g.booking_count || 0,
      updatedAt: g.updated_at,
    }));
  },

  getShortStayCleaningTasks: async (): Promise<ShortStayCleaningTask[]> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-cleaning-tasks/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch cleaning tasks');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    return rows.map((t: any) => ({
      id: String(t.id),
      booking: String(t.booking),
      property: String(t.property),
      propertyName: t.property_name,
      guestName: t.guest_name,
      bookingStatus: t.booking_status,
      checkoutDate: t.checkout_date,
      status: t.status,
      assignedTo: t.assigned_to || '',
      checklist: t.checklist || {},
      linenNotes: t.linen_notes || '',
      damageNotes: t.damage_notes || '',
      notes: t.notes || '',
      completedAt: t.completed_at || '',
      verifiedAt: t.verified_at || '',
    }));
  },

  updateShortStayCleaningTask: async (
    id: string,
    updates: Partial<{ status: string; assignedTo: string; notes: string; linenNotes: string; damageNotes: string; checklist: Record<string, boolean> }>,
  ): Promise<ShortStayCleaningTask> => {
    const body: Record<string, unknown> = {};
    if (updates.status != null) body.status = updates.status;
    if (updates.assignedTo != null) body.assigned_to = updates.assignedTo;
    if (updates.notes != null) body.notes = updates.notes;
    if (updates.linenNotes != null) body.linen_notes = updates.linenNotes;
    if (updates.damageNotes != null) body.damage_notes = updates.damageNotes;
    if (updates.checklist != null) body.checklist = updates.checklist;
    const response = await fetchWithAuth(`${API_URL}/short-stay-cleaning-tasks/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(true, true),
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to update cleaning task'));
    const t = await response.json();
    return {
      id: String(t.id),
      booking: String(t.booking),
      property: String(t.property),
      propertyName: t.property_name,
      guestName: t.guest_name,
      bookingStatus: t.booking_status,
      checkoutDate: t.checkout_date,
      status: t.status,
      assignedTo: t.assigned_to || '',
      checklist: t.checklist || {},
      linenNotes: t.linen_notes || '',
      damageNotes: t.damage_notes || '',
      notes: t.notes || '',
      completedAt: t.completed_at || '',
      verifiedAt: t.verified_at || '',
    };
  },

  getShortStayFeedback: async (): Promise<ShortStayGuestFeedback[]> => {
    const response = await fetchWithAuth(`${API_URL}/short-stay-feedback/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error('Failed to fetch feedback');
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    return rows.map((f: any) => ({
      id: String(f.id),
      booking: String(f.booking),
      guestName: f.guest_name,
      propertyName: f.property_name,
      cleanlinessRating: f.cleanliness_rating || 0,
      conditionRating: f.condition_rating || 0,
      communicationRating: f.communication_rating || 0,
      overallRating: f.overall_rating || 0,
      comments: f.comments || '',
      createdAt: f.created_at,
    }));
  },

  getShortStayPricingRecommendation: async (
    propertyId: string,
    checkIn: string,
    checkOut: string,
    numGuests = 1,
  ): Promise<ShortStayPricingRecommendation> => {
    const params = new URLSearchParams({
      property_id: propertyId,
      check_in: checkIn,
      check_out: checkOut,
      num_guests: String(numGuests),
    });
    const response = await browserFetch(`${API_URL}/short-stay-bookings/pricing-recommendation/?${params}`);
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to get pricing tip'));
    const d = await response.json();
    return {
      baseNightlyRate: d.base_nightly_rate,
      suggestedNightlyRate: d.suggested_nightly_rate,
      upliftPercent: d.uplift_percent,
      nights: d.nights,
      reasons: d.reasons || [],
      baseTotal: d.base_total,
      suggestedTotal: d.suggested_total,
      staffControlsFinalPrice: !!d.staff_controls_final_price,
    };
  },

  getPropertyManagers: async (): Promise<PropertyManagerProfile[]> => {
    const response = await fetchWithAuth(`${API_URL}/property-managers/`, {
      headers: getHeaders(false, true),
    });
    if (!response.ok) throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to fetch property managers'));
    const data = await response.json();
    const rows = Array.isArray(data) ? data : data.results || [];
    return rows.map((row: Record<string, unknown>) => mapPropertyManagerRow(row));
  },

  signupPropertyManager: async (input: PropertyManagerSignupInput): Promise<{ status: string; message: string; email: string }> => {
    const response = await browserFetch(`${API_URL}/property-managers/signup/`, {
      method: 'POST',
      headers: getHeaders(true, false),
      body: JSON.stringify({
        email: input.email,
        first_name: input.firstName,
        middle_name: input.middleName || '',
        last_name: input.lastName,
        password: input.password,
        phone: input.phone,
      }),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to create account'));
    }
    return await response.json();
  },

  createPropertyManager: async (input: CreatePropertyManagerInput): Promise<PropertyManagerProfile> => {
    const response = await fetchWithAuth(`${API_URL}/property-managers/`, {
      method: 'POST',
      headers: getHeaders(),
      body: JSON.stringify({
        email: input.email,
        first_name: input.firstName,
        middle_name: input.middleName || '',
        last_name: input.lastName,
        password: input.password,
        phone: input.phone || '',
        property_ids: (input.propertyIds || []).map(Number),
      }),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to create property manager'));
    }
    return mapPropertyManagerRow(await response.json());
  },

  updatePropertyManager: async (
    id: string,
    patch: Partial<Pick<CreatePropertyManagerInput, 'firstName' | 'middleName' | 'lastName' | 'phone' | 'propertyIds'> & { status?: 'pending' | 'approved' | 'declined' }>,
  ): Promise<PropertyManagerProfile> => {
    const body: Record<string, unknown> = {};
    if (patch.firstName !== undefined) body.first_name = patch.firstName;
    if (patch.middleName !== undefined) body.middle_name = patch.middleName;
    if (patch.lastName !== undefined) body.last_name = patch.lastName;
    if (patch.phone !== undefined) body.phone = patch.phone;
    if (patch.propertyIds !== undefined) body.property_ids = patch.propertyIds.map(Number);
    if (patch.status !== undefined) body.status = patch.status;

    const response = await fetchWithAuth(`${API_URL}/property-managers/${id}/`, {
      method: 'PATCH',
      headers: getHeaders(),
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(parseApiErrorBody(await response.json().catch(() => null), 'Failed to update property manager'));
    }
    return mapPropertyManagerRow(await response.json());
  },

  // ── Phase 2 ops ──────────────────────────────────────────────────────────
  getVendors: async (): Promise<any[]> => {
    const r = await fetchWithAuth(`${API_URL}/vendors/?active=1`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load vendors');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createVendor: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/vendors/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create vendor');
    return r.json();
  },
  getStaffTasks: async (mine = false): Promise<any[]> => {
    const q = mine ? '?mine=1' : '';
    const r = await fetchWithAuth(`${API_URL}/staff-tasks/${q}`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load tasks');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createStaffTask: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/staff-tasks/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create task');
    return r.json();
  },
  completeStaffTask: async (id: string | number): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/staff-tasks/${id}/complete/`, { method: 'POST', headers: getHeaders() });
    if (!r.ok) throw new Error('Failed to complete task');
    return r.json();
  },
  getUnifiedCalendar: async (start: string, end: string): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/calendar/?start=${start}&end=${end}`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load calendar');
    return r.json();
  },
  createCalendarEvent: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/calendar-events/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create event');
    return r.json();
  },
  getDepositRecords: async (tenantId?: string): Promise<any[]> => {
    const q = tenantId ? `?tenant=${tenantId}` : '';
    const r = await fetchWithAuth(`${API_URL}/deposit-records/${q}`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load deposits');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createDepositRecord: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/deposit-records/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create deposit record');
    return r.json();
  },
  reconcileDeposit: async (id: string | number, payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/deposit-records/${id}/reconcile/`, {
      method: 'POST', headers: getHeaders(), body: JSON.stringify(payload),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to reconcile deposit');
    return r.json();
  },
  getBudgetVsActual: async (year?: number): Promise<any> => {
    const y = year || new Date().getFullYear();
    const r = await fetchWithAuth(`${API_URL}/budget-lines/vs-actual/?year=${y}`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load budgets');
    return r.json();
  },
  createBudgetLine: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/budget-lines/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create budget line');
    return r.json();
  },
  getInspections: async (): Promise<any[]> => {
    const r = await fetchWithAuth(`${API_URL}/inspections/`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load inspections');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createInspection: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/inspections/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create inspection');
    return r.json();
  },
  getPreventiveSchedules: async (): Promise<any[]> => {
    const r = await fetchWithAuth(`${API_URL}/preventive-schedules/`, { headers: getHeaders(false) });
    if (!r.ok) throw new Error('Failed to load preventive schedules');
    const data = await r.json();
    return Array.isArray(data) ? data : data.results || [];
  },
  createPreventiveSchedule: async (payload: Record<string, unknown>): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/preventive-schedules/`, { method: 'POST', headers: getHeaders(), body: JSON.stringify(payload) });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to create schedule');
    return r.json();
  },
  completePreventiveSchedule: async (id: string | number): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/preventive-schedules/${id}/mark-complete/`, { method: 'POST', headers: getHeaders() });
    if (!r.ok) throw new Error('Failed to mark complete');
    return r.json();
  },
  approveExpense: async (id: string | number, decision: 'approved' | 'rejected', notes = ''): Promise<any> => {
    const r = await fetchWithAuth(`${API_URL}/operating-expenses/${id}/approve/`, {
      method: 'POST', headers: getHeaders(), body: JSON.stringify({ decision, notes }),
    });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Failed to approve expense');
    return r.json();
  },
};

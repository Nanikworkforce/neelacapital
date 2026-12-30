import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2, Users, CreditCard, Receipt, LogOut, Menu, X, Home, Plus,
  MapPin, Wallet, Calendar, FileText, Tag, Wrench, ChevronRight, ChevronDown, ChevronUp,
  AlertCircle, TrendingUp, Mail, Loader2, CheckCircle, XCircle, MessageSquare, DollarSign,
  ArrowUpRight, Zap, CalendarDays, MessageSquareText, Gavel, Settings, ClipboardList, MoreHorizontal,
} from 'lucide-react';
import NeelaLogo from './NeelaLogo';
import LoadErrorBanner from './LoadErrorBanner';
import MaintenanceView from './MaintenanceView';
import TenantsView from './TenantsView';
import AddExpenseModal from './AddExpenseModal';
import ViewportPortal from './ViewportPortal';
import PropertyMonthIncomeOpexEditor from './PropertyMonthIncomeOpexEditor';
import ShortStaysView from './ShortStaysView';
import InquiriesView from './InquiriesView';
import LegalComplianceView from './LegalComplianceView';
import SettingsView from './SettingsView';
import OperationsView from './OperationsView';
import { isAuthenticated, getCurrentUser, logout, updateStoredUser } from '../services/auth';
import { api } from '../services/api';
import { Property, Tenant, Payment, OperatingExpense, MaintenanceRequest, TenantStatus } from '../types';
import {
  CATEGORY_LABELS,
  getPropertyGroupKeyFromProperty,
  groupPropertiesForSelect,
  unitBaseKey,
} from '../utils/propertyGrouping';
import { SEO_PAGES, usePageMeta } from '../utils/seo';
import { usePollWhileVisible } from '../hooks/usePollWhileVisible';
import { useLiveChanges } from '../utils/useLiveChanges';
import { formatDateMMDDYYYY } from '../utils/date';
import { formatTenantPropertyLabel } from '../utils/propertyLabel';
import { revenueForMonth } from '../utils/dashboardNumbers';

const formatMoney = (v: number) =>
  `$${(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const FALLBACK_PROPERTY_IMAGE =
  'https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=800&q=80';

/** Synthetic tenants created by Excel P&L import (not real residents). */
function isExcelImportTenant(t: { email?: string; name?: string }) {
  const email = (t.email || '').toLowerCase();
  const name = (t.name || '').toLowerCase();
  return (
    email.startsWith('excel-import-')
    || email.endsWith('@neela.local')
    || name.startsWith('rent roll')
  );
}

type Tab =
  | 'overview' | 'properties' | 'applications' | 'payments' | 'expenses' | 'maintenance'
  | 'operations' | 'short-stays' | 'inquiries' | 'legal' | 'settings';

function ManagerStatCard({
  label,
  value,
  icon: Icon,
  variant,
  badge,
  footer,
  onClick,
}: {
  label: string;
  value: string | number;
  icon: React.ElementType;
  variant: 'revenue' | 'overdue' | 'occupancy' | 'tickets' | 'pnl';
  badge?: string;
  footer?: React.ReactNode;
  onClick: () => void;
}) {
  const iconTone =
    variant === 'revenue' ? 'dash-stat-icon--emerald'
    : variant === 'overdue' ? 'dash-stat-icon--rose'
    : variant === 'occupancy' ? 'dash-stat-icon--indigo'
    : variant === 'tickets' ? 'dash-stat-icon--amber'
    : 'dash-stat-icon--teal';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`dash-stat dash-stat--${variant} w-full text-left group min-h-[7.5rem] sm:min-h-0 touch-manipulation`}
    >
      <div className="flex items-start justify-between gap-2 sm:gap-3 mb-2 sm:mb-3">
        <div className={`dash-stat-icon ${iconTone} group-hover:scale-105 transition-transform`}>
          <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
        </div>
        {badge && (
          <span className="text-[10px] sm:text-xs font-bold px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 truncate max-w-[45%]">
            {badge}
          </span>
        )}
      </div>
      <p className="text-lg sm:text-2xl lg:text-3xl font-bold text-slate-900 tracking-tight break-words tabular-nums leading-tight">{value}</p>
      <p className="text-[11px] sm:text-sm text-slate-500 font-semibold mt-1 truncate">{label}</p>
      {footer && (
        <div className="mt-3 sm:mt-4 pt-2.5 sm:pt-3 border-t border-slate-100 text-[11px] sm:text-xs text-slate-600 font-medium">
          {footer}
        </div>
      )}
    </button>
  );
}

function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = '',
  headerClassName = '',
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  headerClassName?: string;
}) {
  return (
    <div className={`rounded-2xl sm:rounded-3xl bg-white border border-slate-200 shadow-sm overflow-hidden min-w-0 ${className}`}>
      <div className={`flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 sm:gap-3 px-4 sm:px-6 py-3.5 sm:py-5 border-b border-slate-100 bg-slate-50/60 ${headerClassName}`}>
        <div className="min-w-0 flex-1">
          <h3 className="font-bold text-slate-900 text-base sm:text-lg tracking-tight">{title}</h3>
          {subtitle && <p className="text-xs sm:text-sm text-slate-500 mt-0.5 line-clamp-2">{subtitle}</p>}
        </div>
        {action && <div className="w-full sm:w-auto flex-shrink-0 self-stretch sm:self-center min-w-0">{action}</div>}
      </div>
      <div className="p-3.5 sm:p-6 min-w-0 overflow-x-auto overscroll-x-contain">{children}</div>
    </div>
  );
}

function PageHeader({
  title,
  subtitle,
  icon: Icon,
  accent = 'from-emerald-600 via-teal-600 to-cyan-700',
}: {
  title: string;
  subtitle?: string;
  icon: React.ElementType;
  accent?: string;
}) {
  return (
    <div className={`relative overflow-hidden rounded-2xl sm:rounded-3xl bg-gradient-to-br ${accent} text-white p-5 sm:p-7 shadow-lg shadow-emerald-900/10`}>
      <div className="absolute -top-12 -right-12 w-40 h-40 bg-white/10 rounded-full blur-2xl" aria-hidden />
      <div className="absolute -bottom-8 -left-8 w-32 h-32 bg-black/10 rounded-full blur-2xl" aria-hidden />
      <div className="relative flex items-start gap-4">
        <div className="hidden sm:flex p-3 rounded-2xl bg-white/15 backdrop-blur-sm ring-1 ring-white/20 flex-shrink-0">
          <Icon className="w-6 h-6" />
        </div>
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight">{title}</h2>
          {subtitle && <p className="text-white/85 text-sm sm:text-base mt-1.5 max-w-2xl leading-relaxed">{subtitle}</p>}
        </div>
      </div>
    </div>
  );
}

function TenantAvatar({ name }: { name: string }) {
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-emerald-100 to-teal-100 flex items-center justify-center text-emerald-800 font-bold text-sm flex-shrink-0 ring-2 ring-white shadow-sm">
      {initials || '?'}
    </div>
  );
}

function paymentStatusClass(status: string) {
  switch (status) {
    case 'Paid':
      return 'bg-emerald-100 text-emerald-800 ring-emerald-200';
    case 'Overdue':
      return 'bg-rose-100 text-rose-800 ring-rose-200';
    case 'Pending':
      return 'bg-amber-100 text-amber-800 ring-amber-200';
    default:
      return 'bg-slate-100 text-slate-700 ring-slate-200';
  }
}

function EmptyState({ message, icon: Icon }: { message: string; icon: React.ElementType }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center">
      <div className="p-4 rounded-2xl bg-slate-100/80 text-slate-400 mb-3">
        <Icon className="w-8 h-8" />
      </div>
      <p className="text-sm text-slate-500 font-medium max-w-xs">{message}</p>
    </div>
  );
}

const PropertyManagerView: React.FC = () => {
  const navigate = useNavigate();
  usePageMeta(SEO_PAGES.managerPortal);
  const [activeTab, setActiveTab] = useState<Tab>('overview');
  const [inquiryUnreadCount, setInquiryUnreadCount] = useState(0);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [properties, setProperties] = useState<Property[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [expenses, setExpenses] = useState<OperatingExpense[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRequest[]>([]);
  const [noticeSending, setNoticeSending] = useState<string | null>(null);
  const [noticeFeedback, setNoticeFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [expenseSuccessPopup, setExpenseSuccessPopup] = useState<OperatingExpense | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [messageTenant, setMessageTenant] = useState<Tenant | null>(null);
  const [messageText, setMessageText] = useState('');
  const [markPaidTarget, setMarkPaidTarget] = useState<{ payment?: Payment; tenant: Tenant } | null>(null);
  const [markPaidMethod, setMarkPaidMethod] = useState<'Cash' | 'Zelle' | 'Check' | 'Money Order'>('Cash');
  const [markPaidReference, setMarkPaidReference] = useState('');
  const [managedIds, setManagedIds] = useState<string[]>([]);
  const [showAddExpense, setShowAddExpense] = useState(false);
  const [expandedProperty, setExpandedProperty] = useState<string | null>(null);
  const [avenueQPnlMonth, setAvenueQPnlMonth] = useState(1);
  const [shermanPnlMonth, setShermanPnlMonth] = useState(1);
  const [seventiethPnlMonth, setSeventiethPnlMonth] = useState(1);
  const [avenueHPnlMonth, setAvenueHPnlMonth] = useState(1);
  const [woodingPnlMonth, setWoodingPnlMonth] = useState(1);
  const [avenueFPnlMonth, setAvenueFPnlMonth] = useState(1);
  const [user, setUser] = useState(() => getCurrentUser('manager'));
  const [accountStatus, setAccountStatus] = useState<'pending' | 'approved' | 'declined' | null>(null);

  useEffect(() => {
    if (!isAuthenticated('manager')) {
      navigate('/manager/login', { replace: true });
      return;
    }
    const u = getCurrentUser('manager');
    if (!u || u.role !== 'property_manager' || u.is_staff || u.is_superuser) {
      navigate('/manager/login', { replace: true });
      return;
    }
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const meRes = await api.getManagerMe();
        if (cancelled) return;
        const status = (meRes.status || 'approved') as 'pending' | 'approved' | 'declined';
        setAccountStatus(status);
        if (meRes.user) {
          const synced = updateStoredUser({
            first_name: meRes.user.first_name,
            last_name: meRes.user.last_name,
            email: meRes.user.email,
          }, 'manager');
          if (synced) setUser(synced);
        }
        if (status !== 'approved') {
          setManagedIds([]);
          setProperties([]);
          setTenants([]);
          setPayments([]);
          setExpenses([]);
          setMaintenance([]);
          return;
        }
        const year = new Date().getFullYear();
        const [props, t, p, ex, m] = await Promise.all([
          api.getProperties(),
          api.getTenants(),
          api.getPayments(),
          api.getOperatingExpenses({ year, limit: 100 }),
          api.getMaintenanceRequests(),
        ]);
        if (cancelled) return;
        setManagedIds(meRes.managed_property_ids || []);
        setProperties(props);
        setTenants(t.filter((x) => !isExcelImportTenant(x)));
        setPayments(p);
        setExpenses(ex);
        setMaintenance(m);
        setLoadError(false);
      } catch (e) {
        console.error(e);
        if (cancelled) return;
        // A slow server is not a sign-out: only go to login when the session is really gone.
        if (!isAuthenticated('manager')) navigate('/manager/login', { replace: true });
        else setLoadError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    load();
    return () => { cancelled = true; };
  }, [navigate, reloadKey]);

  // Tenant/payment/maintenance lists are already scoped by the backend for property managers.
  // Hide Excel P&L "Rent Roll" placeholders — those are bookkeeping stubs, not real residents.
  const myTenants = useMemo(() => tenants.filter((t) => !isExcelImportTenant(t)), [tenants]);
  const excelImportTenantIds = useMemo(
    () => new Set(tenants.filter(isExcelImportTenant).map((t) => t.id)),
    [tenants],
  );

  const applicants = useMemo(() => myTenants.filter((t) => t.status === 'Applicant'), [myTenants]);
  const approvedTenants = useMemo(() => myTenants.filter((t) => t.status === TenantStatus.APPROVED), [myTenants]);
  const residents = useMemo(() => myTenants.filter((t) => t.status === 'Active'), [myTenants]);

  const refreshMaintenance = useCallback(async () => {
    try {
      const data = await api.getMaintenanceRequests();
      setMaintenance(data);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const refreshTenants = useCallback(async () => {
    try {
      const data = await api.getTenants();
      setTenants(data);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const refreshPayments = useCallback(async () => {
    try {
      const data = await api.getPayments();
      setPayments(data);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const showActionFeedback = (type: 'success' | 'error', text: string) => {
    setNoticeFeedback({ type, text });
  };

  const handleTenantStatus = async (tenant: Tenant, newStatus: TenantStatus) => {
    const key = `status-${tenant.id}-${newStatus}`;
    setActionLoading(key);
    setNoticeFeedback(null);
    try {
      await api.updateTenant(tenant.id, { status: newStatus });
      await refreshTenants();
      showActionFeedback('success', `${tenant.name} updated to ${newStatus}.`);
    } catch (e: unknown) {
      showActionFeedback('error', e instanceof Error ? e.message : 'Could not update tenant.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSendTenantMessage = async () => {
    if (!messageTenant || !messageText.trim()) return;
    const key = `msg-${messageTenant.id}`;
    setActionLoading(key);
    try {
      const res = await api.sendTenantMessage(messageTenant.id, messageText.trim());
      showActionFeedback('success', res.message || 'Message sent.');
      setMessageTenant(null);
      setMessageText('');
    } catch (e: unknown) {
      showActionFeedback('error', e instanceof Error ? e.message : 'Could not send message.');
    } finally {
      setActionLoading(null);
    }
  };

  const handleMarkPaid = async () => {
    if (!markPaidTarget) return;
    const key = `paid-${markPaidTarget.tenant.id}`;
    setActionLoading(key);
    try {
      if (markPaidTarget.payment) {
        await api.markPaymentReceived(markPaidTarget.payment.id, markPaidMethod, markPaidReference || undefined);
      } else {
        await api.recordTenantPayment({
          tenantId: markPaidTarget.tenant.id,
          amount: markPaidTarget.tenant.rentAmount || markPaidTarget.tenant.balance || 0,
          method: markPaidMethod,
          reference: markPaidReference || undefined,
        });
      }
      await Promise.all([refreshPayments(), refreshTenants()]);
      showActionFeedback('success', `Payment recorded for ${markPaidTarget.tenant.name}.`);
      setMarkPaidTarget(null);
      setMarkPaidReference('');
      setMarkPaidMethod('Cash');
    } catch (e: unknown) {
      showActionFeedback('error', e instanceof Error ? e.message : 'Could not record payment.');
    } finally {
      setActionLoading(null);
    }
  };

  const myPayments = useMemo(
    () => payments.filter((p) => !excelImportTenantIds.has(p.tenantId)),
    [payments, excelImportTenantIds],
  );

  const delinquentResidents = useMemo(() => {
    return residents.filter((t) => {
      const hasBalance = (t.balance || 0) > 0;
      const hasOpenRent = myPayments.some(
        (p) => p.tenantId === t.id && p.type === 'Rent' && p.status !== 'Paid',
      );
      return hasBalance || hasOpenRent;
    });
  }, [residents, myPayments]);

  const latestOpenRentPayment = useCallback(
    (tenantId: string) =>
      myPayments
        .filter((p) => p.tenantId === tenantId && p.type === 'Rent' && p.status !== 'Paid')
        .sort((a, b) => b.date.localeCompare(a.date))[0],
    [myPayments],
  );

  const handleSendRentReminder = async (tenant: Tenant) => {
    const payment = latestOpenRentPayment(tenant.id);
    const key = `reminder-${tenant.id}`;
    setNoticeSending(key);
    setNoticeFeedback(null);
    try {
      if (payment) {
        const res = await api.sendPaymentReminder(payment.id);
        setNoticeFeedback({ type: 'success', text: res.message || `Reminder sent to ${tenant.name}.` });
      } else {
        const res = await api.sendTenantRentNotice(tenant.id, 'Rent Reminder');
        setNoticeFeedback({ type: 'success', text: res.message || `Rent reminder sent to ${tenant.name}.` });
      }
    } catch (e: unknown) {
      setNoticeFeedback({
        type: 'error',
        text: e instanceof Error ? e.message : 'Could not send rent reminder.',
      });
    } finally {
      setNoticeSending(null);
    }
  };

  const handleSendLateNotice = async (tenant: Tenant) => {
    const key = `late-${tenant.id}`;
    setNoticeSending(key);
    setNoticeFeedback(null);
    try {
      const res = await api.sendTenantRentNotice(tenant.id, 'Notice of Late Rent');
      setNoticeFeedback({ type: 'success', text: res.message || `Late notice sent to ${tenant.name}.` });
    } catch (e: unknown) {
      setNoticeFeedback({
        type: 'error',
        text: e instanceof Error ? e.message : 'Could not send late notice.',
      });
    } finally {
      setNoticeSending(null);
    }
  };

  const myMaintenance = maintenance;

  const openMaintenanceCount = useMemo(
    () => myMaintenance.filter((m) => m.status !== 'Resolved').length,
    [myMaintenance],
  );

  const propertyGroups = useMemo(() => groupPropertiesForSelect(properties), [properties]);

  /** Manager-entered costs only — hide Excel imports and tax/insurance (admin-only). */
  const managerRecordedExpenses = useMemo(
    () =>
      expenses.filter((e) => {
        if (e.notes?.startsWith('excel-import-')) return false;
        const cat = String(e.category || '').toLowerCase();
        if (cat.includes('tax') || cat.includes('insurance')) return false;
        return true;
      }),
    [expenses],
  );

  const now = new Date();
  const currentMonthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

  const monthExpenseTotal = useMemo(
    () => managerRecordedExpenses
      .filter((e) => e.date?.startsWith(currentMonthKey))
      .reduce((sum, e) => sum + (e.amount || 0), 0),
    [managerRecordedExpenses, currentMonthKey],
  );

  const monthRevenueTotal = useMemo(
    () => revenueForMonth(myPayments, currentMonthKey),
    [myPayments, currentMonthKey],
  );

  const overdueBalance = useMemo(
    () => residents.reduce((sum, t) => sum + (t.balance || 0), 0),
    [residents],
  );

  const managerName = user?.first_name?.trim() || 'there';

  const refreshExpenses = useCallback(async () => {
    try {
      const year = new Date().getFullYear();
      const data = await api.getOperatingExpenses({ year, limit: 100 });
      setExpenses(data);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const silentRefresh = useCallback(async () => {
    const meRes = await api.getManagerMe();
    const status = (meRes.status || 'approved') as 'pending' | 'approved' | 'declined';
    setAccountStatus((prev) => (prev === status ? prev : status));
    if (meRes.user) {
      const synced = updateStoredUser({
        first_name: meRes.user.first_name,
        last_name: meRes.user.last_name,
        email: meRes.user.email,
      }, 'manager');
      if (
        synced &&
        (synced.first_name !== user?.first_name ||
          synced.last_name !== user?.last_name ||
          synced.email !== user?.email)
      ) {
        setUser(synced);
      }
    }
    if (status !== 'approved') {
      setManagedIds([]);
      setProperties([]);
      setTenants([]);
      setPayments([]);
      setExpenses([]);
      setMaintenance([]);
      return;
    }
    const year = new Date().getFullYear();
    const [props, t, p, ex, m] = await Promise.all([
      api.getProperties(),
      api.getTenants(),
      api.getPayments(),
      api.getOperatingExpenses({ year, limit: 100 }),
      api.getMaintenanceRequests(),
    ]);
    const nextIds = (meRes.managed_property_ids || []).map(String);
    setManagedIds((prev) => (prev.join(',') === nextIds.join(',') ? prev : nextIds));
    setProperties(props);
    setTenants(t);
    setPayments(p);
    setExpenses(ex);
    setMaintenance(m);
  }, [user?.email, user?.first_name, user?.last_name]);

  // Account status / property assignments: rare, so a slow check is enough.
  usePollWhileVisible(silentRefresh, 300_000, !loading && accountStatus === 'approved', { runOnFocus: false });
  useLiveChanges(!loading && accountStatus === 'approved', (areas) => {
    if (areas.includes('tenants')) refreshTenants();
    if (areas.includes('payments')) refreshPayments();
    if (areas.includes('maintenance')) refreshMaintenance();
    if (areas.includes('expenses')) refreshExpenses();
    if (areas.includes('properties')) api.getProperties().then(setProperties).catch(() => {});
    if (areas.includes('inquiries')) {
      api.getInquiryUnreadCount().then(setInquiryUnreadCount).catch(() => {});
    }
  });

  useEffect(() => {
    if (loading || accountStatus !== 'approved') {
      setInquiryUnreadCount(0);
      return;
    }
    let cancelled = false;
    const refresh = () => {
      api.getInquiryUnreadCount()
        .then((n) => { if (!cancelled) setInquiryUnreadCount(n); })
        .catch(() => {});
    };
    refresh();
    const id = window.setInterval(refresh, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [loading, accountStatus, activeTab]);

  const handleLogout = () => {
    logout('manager');
    navigate('/manager/login', { replace: true });
  };

  const navItems: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: 'overview', label: 'Overview', icon: Home },
    { id: 'properties', label: 'My Properties', icon: Building2 },
    { id: 'applications', label: 'Tenants & Leases', icon: Users },
    { id: 'maintenance', label: 'Maintenance', icon: Wrench },
    { id: 'payments', label: 'Rent & Payments', icon: CreditCard },
    { id: 'expenses', label: 'Expenses', icon: Receipt },
    { id: 'operations', label: 'Operations', icon: ClipboardList },
    { id: 'short-stays', label: 'Short Stays', icon: CalendarDays },
    { id: 'inquiries', label: 'Inquiries', icon: MessageSquareText },
    { id: 'legal', label: 'Legal & Compliance', icon: Gavel },
    { id: 'settings', label: 'Setup & Config', icon: Settings },
  ];

  if (loading) {
    return (
      <div className="min-h-screen flex bg-slate-50 overflow-x-hidden">
        <aside className="hidden lg:flex lg:w-72 flex-col bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 text-white border-r border-slate-800/50">
          <div className="flex flex-col items-center justify-center min-h-[4.75rem] px-4 py-5 border-b border-white/5">
            <NeelaLogo variant="full" size="sm" showGlow className="shrink-0" />
            <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/90 mt-3">
              Property Manager
            </p>
          </div>
        </aside>
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="text-center space-y-3">
            <div className="relative mx-auto w-10 h-10">
              <div className="absolute inset-0 rounded-full border-4 border-emerald-100 border-t-emerald-600 animate-spin" />
            </div>
            <p className="text-sm font-medium text-slate-500">Loading…</p>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-xl">
          <LoadErrorBanner failed={['dashboard']} onRetry={() => setReloadKey((n) => n + 1)} />
        </div>
      </div>
    );
  }

  if (accountStatus === 'pending' || accountStatus === 'declined') {
    const isPending = accountStatus === 'pending';
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-emerald-50/40 to-teal-50/30 flex flex-col">
        <header className="border-b border-slate-200 bg-white/80 backdrop-blur-sm">
          <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
            <NeelaLogo variant="full" size="md" showGlow={false} />
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600 hover:text-slate-900"
            >
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-8 text-center space-y-4">
            <div className={`mx-auto w-14 h-14 rounded-full flex items-center justify-center ${isPending ? 'bg-amber-100 text-amber-700' : 'bg-rose-100 text-rose-700'}`}>
              <AlertCircle className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              {isPending ? 'Account pending approval' : 'Account not approved'}
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              {isPending
                ? 'Thanks for signing up. An admin has been notified and will review your request. Once approved, you will receive an email and your assigned properties will appear here.'
                : 'Your property manager request was not approved. Contact Neela Capital at info@neelacapital.com if you believe this is a mistake.'}
            </p>
            <p className="text-xs text-slate-400">
              Signed in as {user?.email || 'manager'}
            </p>
          </div>
        </main>
      </div>
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case 'properties': {
        const buildingCount = propertyGroups.length;
        const unitCount = propertyGroups.reduce((sum, g) => sum + Math.max(g.units.length, 1), 0);
        return (
          <div className="space-y-6 sm:space-y-8 animate-fade-in">
            <PageHeader
              icon={Building2}
              title="My Properties"
              subtitle={`${buildingCount} building${buildingCount === 1 ? '' : 's'} · ${unitCount} unit${unitCount === 1 ? '' : 's'} under your management`}
              accent="from-teal-600 via-emerald-600 to-cyan-700"
            />
            <div className="flex flex-col gap-4 max-w-4xl">
              {propertyGroups.map((group) => {
                const parent = properties.find((p) => p.id === group.propertyId);
                const unitRows = group.units.length > 0
                  ? group.units
                  : [{ label: group.label, propertyId: group.propertyId }];
                const multiUnit = unitRows.length > 1;
                const expanded = expandedProperty === group.groupKey;
                const img =
                  group.image ||
                  properties.find((p) => unitRows.some((u) => u.propertyId === p.id) && p.image)?.image ||
                  FALLBACK_PROPERTY_IMAGE;

                return (
                  <div
                    key={group.groupKey}
                    className="rounded-2xl sm:rounded-3xl bg-white/90 backdrop-blur-sm border border-slate-200/70 overflow-hidden shadow-sm hover:shadow-md hover:border-emerald-200/60 transition-all duration-300"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedProperty(expanded ? null : group.groupKey)}
                      className="w-full text-left flex flex-col min-[420px]:flex-row gap-0 min-[420px]:gap-3 sm:gap-4 items-stretch touch-manipulation"
                    >
                      <div className="w-full min-[420px]:w-[34%] sm:w-40 md:w-48 flex-shrink-0 overflow-hidden bg-slate-200 self-stretch h-36 min-[420px]:h-auto min-[420px]:min-h-[7.5rem]">
                        <img
                          src={img}
                          alt={group.label}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <div className="flex-1 min-w-0 p-3.5 sm:p-5 flex flex-col justify-center gap-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="font-bold text-base sm:text-lg text-slate-900 truncate">{group.label}</h3>
                            {(group.address || parent?.city) && (
                              <p className="text-xs sm:text-sm text-slate-500 flex items-start gap-1.5 mt-1">
                                <MapPin className="w-3.5 h-3.5 flex-shrink-0 mt-0.5 text-emerald-600" />
                                <span className="line-clamp-2">
                                  {[group.address, parent?.city, parent?.state].filter(Boolean).join(', ')}
                                </span>
                              </p>
                            )}
                          </div>
                          {expanded
                            ? <ChevronUp className="w-5 h-5 text-slate-400 flex-shrink-0 mt-0.5" />
                            : <ChevronDown className="w-5 h-5 text-slate-400 flex-shrink-0 mt-0.5" />}
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600">
                            <Home className="w-3.5 h-3.5" />
                          </div>
                          <p className="text-sm font-semibold text-emerald-700">
                            {multiUnit
                              ? `${unitRows.length} units`
                              : (parent?.status || 'Active')}
                          </p>
                          <span className="text-xs text-slate-400 ml-auto font-medium hidden min-[420px]:inline">
                            {expanded ? 'Hide units' : 'View units'}
                          </span>
                        </div>
                      </div>
                    </button>

                    {expanded && (
                      <div className="border-t border-slate-100 bg-slate-50/60 px-4 sm:px-5 py-3 space-y-2">
                        {unitRows.map((unit) => {
                          const siblings = properties.filter(
                            (p) => getPropertyGroupKeyFromProperty(p) === group.groupKey,
                          );
                          const unitProp =
                            siblings.find((p) => (p.name || '').toLowerCase() === unit.label.toLowerCase())
                            || siblings.find((p) => unitBaseKey(p.name || '') === unitBaseKey(unit.label))
                            || (unitRows.length === 1 ? parent : undefined);
                          const status = unitProp?.status || 'vacant';
                          const price = unitProp?.price;
                          return (
                            <div
                              key={`${group.groupKey}-${unit.label}`}
                              className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5"
                            >
                              <div className="min-w-0 flex items-center gap-2.5">
                                <div className="p-1.5 rounded-lg bg-teal-50 text-teal-700 flex-shrink-0">
                                  <Home className="w-3.5 h-3.5" />
                                </div>
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-slate-900 truncate">{unit.label}</p>
                                  <p className="text-[11px] text-slate-500 capitalize">{status}</p>
                                </div>
                              </div>
                              {price != null && price > 0 && (
                                <p className="text-sm font-bold text-emerald-700 flex-shrink-0">
                                  {formatMoney(price)}
                                  <span className="text-[10px] font-semibold text-slate-400">/mo</span>
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
              {propertyGroups.length === 0 && (
                <SectionCard title="No properties yet">
                  <EmptyState icon={Building2} message="No properties assigned yet. Contact admin to get buildings linked to your account." />
                </SectionCard>
              )}
            </div>
          </div>
        );
      }
      case 'applications':
        return (
          <div className="space-y-6 sm:space-y-8 animate-fade-in">
            <PageHeader
              icon={Users}
              title="Tenants & Leases"
              subtitle={`${applicants.length} pending application${applicants.length === 1 ? '' : 's'} · ${residents.length} active resident${residents.length === 1 ? '' : 's'}`}
              accent="from-violet-600 via-indigo-600 to-blue-700"
            />
            <div className="rounded-2xl sm:rounded-3xl bg-white/90 backdrop-blur-sm border border-slate-200/70 shadow-sm overflow-hidden p-4 sm:p-6">
              <TenantsView
                tenants={myTenants}
                initialTab="applicants"
                mode="manager"
                onTenantsChange={refreshTenants}
              />
            </div>
          </div>
        );
      case 'maintenance':
        return (
          <div className="space-y-6 sm:space-y-8 animate-fade-in">
            <PageHeader
              icon={Wrench}
              title="Maintenance"
              subtitle={`${openMaintenanceCount} open ticket${openMaintenanceCount === 1 ? '' : 's'} across your properties`}
              accent="from-amber-600 via-emerald-700 to-teal-700"
            />
            <div className="rounded-2xl sm:rounded-3xl bg-white/90 backdrop-blur-sm border border-slate-200/70 shadow-sm overflow-hidden p-4 sm:p-6">
              <MaintenanceView
                requests={maintenance}
                tenants={myTenants}
                onMaintenanceChange={refreshMaintenance}
              />
            </div>
          </div>
        );
      case 'payments':
        return (
          <div className="space-y-6 sm:space-y-8 animate-fade-in">
            <PageHeader
              icon={CreditCard}
              title="Rent & Payments"
              subtitle="Follow up on overdue rent — send reminders or formal late notices by email"
              accent="from-emerald-600 via-teal-600 to-cyan-700"
            />

            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
              <ManagerStatCard label="Overdue" value={delinquentResidents.length} icon={AlertCircle} variant="overdue" onClick={() => {}} />
              <ManagerStatCard label="Payments" value={myPayments.length} icon={CreditCard} variant="revenue" onClick={() => {}} />
              <ManagerStatCard label="Collected" value={myPayments.filter((p) => p.status === 'Paid').length} icon={TrendingUp} variant="pnl" onClick={() => {}} />
            </div>

            {noticeFeedback && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-center gap-2 ${
                  noticeFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {noticeFeedback.type === 'success' ? (
                  <TrendingUp className="w-4 h-4 flex-shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                )}
                {noticeFeedback.text}
              </div>
            )}

            <SectionCard
              title="Needs follow-up"
              subtitle="Tenants with balance due or unpaid rent"
              headerClassName="from-amber-50/90 to-orange-50/50"
            >
              {delinquentResidents.length === 0 ? (
                <EmptyState icon={CreditCard} message="No overdue rent on your properties — you're all caught up." />
              ) : (
                <div className="space-y-3 -m-1">
                  {delinquentResidents.map((tenant) => {
                    const openPayment = latestOpenRentPayment(tenant.id);
                    const reminderKey = `reminder-${tenant.id}`;
                    const lateKey = `late-${tenant.id}`;
                    return (
                      <div
                        key={tenant.id}
                        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-2xl border border-amber-100/80 bg-gradient-to-r from-white to-amber-50/40 p-4 hover:shadow-md hover:shadow-amber-500/5 transition-all"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <TenantAvatar name={tenant.name} />
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{tenant.name}</p>
                            <p className="text-xs text-slate-500 truncate flex items-center gap-1">
                              <MapPin className="w-3 h-3 flex-shrink-0" />
                              {formatTenantPropertyLabel(tenant)}
                            </p>
                            <p className="text-sm font-bold text-rose-700 mt-1">
                              {formatMoney(tenant.balance || 0)} due
                              {openPayment ? (
                                <span className="font-medium text-slate-500 text-xs ml-1">
                                  · {openPayment.status} {formatMoney(openPayment.amount)}
                                </span>
                              ) : null}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2 shrink-0 sm:pl-2">
                          <button
                            type="button"
                            disabled={!!actionLoading}
                            onClick={() => {
                              setMarkPaidTarget({ payment: openPayment, tenant });
                              setMarkPaidMethod('Cash');
                              setMarkPaidReference('');
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                          >
                            <CheckCircle className="w-3.5 h-3.5" />
                            Mark paid
                          </button>
                          <button
                            type="button"
                            disabled={!!noticeSending}
                            onClick={() => handleSendRentReminder(tenant)}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700 disabled:opacity-50 shadow-md shadow-emerald-600/20 transition-all"
                          >
                            {noticeSending === reminderKey ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Mail className="w-3.5 h-3.5" />
                            )}
                            Rent reminder
                          </button>
                          <button
                            type="button"
                            disabled={!!noticeSending}
                            onClick={() => handleSendLateNotice(tenant)}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-amber-500 to-orange-500 text-white hover:from-amber-600 hover:to-orange-600 disabled:opacity-50 shadow-md shadow-amber-500/20 transition-all"
                          >
                            {noticeSending === lateKey ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <AlertCircle className="w-3.5 h-3.5" />
                            )}
                            Late notice
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            <SectionCard title="Recent payments" subtitle="Latest rent and fee activity">
              {myPayments.length === 0 ? (
                <EmptyState icon={CreditCard} message="No payments recorded yet." />
              ) : (
                <div className="divide-y divide-slate-100 -mx-1 rounded-xl overflow-hidden border border-slate-100">
                  {myPayments.slice(0, 20).map((p) => {
                    const tenant = myTenants.find((t) => t.id === p.tenantId);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 px-4 py-3.5 bg-white hover:bg-emerald-50/30 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-100 to-teal-100 flex items-center justify-center flex-shrink-0">
                            <CreditCard className="w-4 h-4 text-emerald-700" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-slate-800 truncate">{tenant?.name || 'Tenant'}</p>
                            <p className="text-xs text-slate-500">{formatDateMMDDYYYY(p.date)} · {p.type}</p>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0 space-y-1">
                          <p className="font-bold text-slate-900">{formatMoney(p.amount)}</p>
                          <span className={`inline-flex mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ring-1 ${paymentStatusClass(p.status)}`}>
                            {p.status}
                          </span>
                          {p.status !== 'Paid' && tenant && (
                            <button
                              type="button"
                              onClick={() => {
                                setMarkPaidTarget({ payment: p, tenant });
                                setMarkPaidMethod('Cash');
                                setMarkPaidReference('');
                              }}
                              className="block mt-2 min-h-10 lg:min-h-0 px-3 -mx-3 text-xs font-semibold text-emerald-700 hover:text-emerald-900"
                            >
                              Mark paid
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          </div>
        );
      case 'expenses':
        return (
          <div className="space-y-6 sm:space-y-8 animate-fade-in max-w-4xl">
            <PageHeader
              icon={Receipt}
              title="Record Expenses"
              subtitle="Log day-to-day operating costs — repairs, utilities, cleaning, and supplies for your properties"
              accent="from-violet-600 via-purple-600 to-indigo-700"
            />

            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-3 sm:gap-4">
              <ManagerStatCard label="This month" value={formatMoney(monthExpenseTotal)} icon={Receipt} variant="pnl" onClick={() => {}} />
              <ManagerStatCard label="Recorded" value={managerRecordedExpenses.length} icon={TrendingUp} variant="revenue" onClick={() => {}} />
            </div>

            {noticeFeedback && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm font-medium flex items-center gap-2 ${
                  noticeFeedback.type === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {noticeFeedback.type === 'success' ? (
                  <TrendingUp className="w-4 h-4 flex-shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                )}
                {noticeFeedback.text}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowAddExpense(true)}
              className="w-full rounded-2xl sm:rounded-3xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 text-white p-4 sm:p-6 text-left shadow-lg shadow-emerald-600/20 hover:shadow-xl hover:shadow-emerald-600/25 transition-all group touch-manipulation"
            >
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="p-2.5 sm:p-3 rounded-2xl bg-white/15 ring-1 ring-white/20 group-hover:scale-105 transition-transform flex-shrink-0">
                  <Plus className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-bold text-base sm:text-lg">Add expense</h3>
                  <p className="text-emerald-100 text-xs sm:text-sm mt-0.5 line-clamp-2">
                    Property → unit → type → amount. Add multiple in one go.
                  </p>
                </div>
                <ChevronRight className="w-5 h-5 text-white/80 flex-shrink-0" />
              </div>
            </button>

            {(() => {
              const avenueQ = properties.find((p) => /\bavenue\s*q\b|\bave\.?\s*q\b/i.test(p.name || ''));
              if (!avenueQ) return null;
              const monthNames = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December',
              ];
              return (
                <SectionCard
                  title="Avenue Q — monthly P&L inputs (4-plex)"
                  action={
                    <select
                      value={avenueQPnlMonth}
                      onChange={(e) => setAvenueQPnlMonth(Number(e.target.value))}
                      className="w-full sm:w-auto min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                    >
                      {monthNames.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name} 2026
                        </option>
                      ))}
                    </select>
                  }
                >
                  <PropertyMonthIncomeOpexEditor
                    key={`avenueq-${avenueQPnlMonth}`}
                    propertyId={avenueQ.id}
                    year={2026}
                    month={avenueQPnlMonth}
                    unitLabel="Door 1"
                    monthTitle={`${monthNames[avenueQPnlMonth - 1]} 2026`}
                    overview={{
                      purchasePrice: 555000,
                      downPayment: 145522.37,
                      closingCost: 25693.33,
                      landValue: 85000,
                      depreciationYears: 27.5,
                      loanAmount: 416250,
                      interestRate: 0.07375,
                      monthlyMortgagePayment: 3685.79,
                    }}
                    showPerformanceMetrics={false}
                    showFinancingAndSummary={false}
                    hideTaxInsurance
                    useSheetDefaults
                    sheetKind="avenueq"
                  />
                </SectionCard>
              );
            })()}

            {(() => {
              const sherman = properties.find((p) => /sherman/i.test(p.name || ''));
              if (!sherman) return null;
              const monthNames = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December',
              ];
              return (
                <SectionCard
                  title="Sherman St — monthly P&L inputs (6-plex)"
                  action={
                    <select
                      value={shermanPnlMonth}
                      onChange={(e) => setShermanPnlMonth(Number(e.target.value))}
                      className="w-full sm:w-auto min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                    >
                      {monthNames.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name} 2026
                        </option>
                      ))}
                    </select>
                  }
                >
                  <PropertyMonthIncomeOpexEditor
                    key={`sherman-${shermanPnlMonth}`}
                    propertyId={sherman.id}
                    year={2026}
                    month={shermanPnlMonth}
                    unitLabel="Door 1"
                    monthTitle={`${monthNames[shermanPnlMonth - 1]} 2026`}
                    overview={{
                      purchasePrice: 205000,
                      downPayment: 205000,
                      closingCost: 5257,
                      landValue: 0,
                      depreciationYears: 27.5,
                      loanAmount: 0,
                      interestRate: 0,
                      monthlyMortgagePayment: 0,
                    }}
                    showPerformanceMetrics={false}
                    showFinancingAndSummary={false}
                    hideTaxInsurance
                    useSheetDefaults
                    sheetKind="sherman"
                  />
                </SectionCard>
              );
            })()}

            {(() => {
              const seventieth = properties.find((p) => /70th/i.test(p.name || ''));
              if (!seventieth) return null;
              const monthNames = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December',
              ];
              return (
                <SectionCard
                  title="70th Street — monthly P&L inputs (4-plex)"
                  action={
                    <select
                      value={seventiethPnlMonth}
                      onChange={(e) => setSeventiethPnlMonth(Number(e.target.value))}
                      className="w-full sm:w-auto min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                    >
                      {monthNames.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name} 2026
                        </option>
                      ))}
                    </select>
                  }
                >
                  <PropertyMonthIncomeOpexEditor
                    key={`seventieth-${seventiethPnlMonth}`}
                    propertyId={seventieth.id}
                    year={2026}
                    month={seventiethPnlMonth}
                    unitLabel="Door 1"
                    monthTitle={`${monthNames[seventiethPnlMonth - 1]} 2026`}
                    overview={{
                      purchasePrice: 274000,
                      downPayment: 30000,
                      closingCost: 0,
                      landValue: 0,
                      depreciationYears: 27.5,
                      loanAmount: 274000,
                      interestRate: 0.09,
                      monthlyMortgagePayment: 3192,
                    }}
                    showPerformanceMetrics={false}
                    showFinancingAndSummary={false}
                    hideTaxInsurance
                    useSheetDefaults
                    sheetKind="seventieth"
                  />
                </SectionCard>
              );
            })()}

            {(() => {
              const avenueH = properties.find((p) => /\bavenue\s*h\b|\bave\.?\s*h\b/i.test(p.name || ''));
              if (!avenueH) return null;
              const monthNames = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December',
              ];
              return (
                <SectionCard
                  title="Avenue H — monthly P&L inputs (4-plex)"
                  action={
                    <select
                      value={avenueHPnlMonth}
                      onChange={(e) => setAvenueHPnlMonth(Number(e.target.value))}
                      className="w-full sm:w-auto min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                    >
                      {monthNames.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name} 2026
                        </option>
                      ))}
                    </select>
                  }
                >
                  <PropertyMonthIncomeOpexEditor
                    key={`avenueh-${avenueHPnlMonth}`}
                    propertyId={avenueH.id}
                    year={2026}
                    month={avenueHPnlMonth}
                    unitLabel="Door 1"
                    monthTitle={`${monthNames[avenueHPnlMonth - 1]} 2026`}
                    overview={{
                      purchasePrice: 300000,
                      downPayment: 41513.32,
                      closingCost: 0,
                      landValue: 0,
                      depreciationYears: 27.5,
                      loanAmount: 275580.06,
                      interestRate: 0.09,
                      monthlyMortgagePayment: 2025,
                    }}
                    showPerformanceMetrics={false}
                    showFinancingAndSummary={false}
                    hideTaxInsurance
                    useSheetDefaults
                    sheetKind="avenueh"
                  />
                </SectionCard>
              );
            })()}

            {(() => {
              const wooding = properties.find((p) => /wooding|wooden/i.test(p.name || ''));
              if (!wooding) return null;
              const monthNames = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December',
              ];
              return (
                <SectionCard
                  title="Wooding St — monthly P&L inputs (3-plex)"
                  action={
                    <select
                      value={woodingPnlMonth}
                      onChange={(e) => setWoodingPnlMonth(Number(e.target.value))}
                      className="w-full sm:w-auto min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                    >
                      {monthNames.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name} 2026
                        </option>
                      ))}
                    </select>
                  }
                >
                  <PropertyMonthIncomeOpexEditor
                    key={`wooding-${woodingPnlMonth}`}
                    propertyId={wooding.id}
                    year={2026}
                    month={woodingPnlMonth}
                    unitLabel="Door 1"
                    monthTitle={`${monthNames[woodingPnlMonth - 1]} 2026`}
                    overview={{
                      purchasePrice: 216507,
                      downPayment: 16507,
                      closingCost: 0,
                      landValue: 0,
                      depreciationYears: 27.5,
                      loanAmount: 200000,
                      interestRate: 0.09,
                      monthlyMortgagePayment: 4127,
                    }}
                    showPerformanceMetrics={false}
                    showFinancingAndSummary={false}
                    hideTaxInsurance
                    useSheetDefaults
                    sheetKind="wooding"
                  />
                </SectionCard>
              );
            })()}

            {(() => {
              const avenueF = properties.find((p) => /\bavenue\s*f\b|\bave\.?\s*f\b/i.test(p.name || ''));
              if (!avenueF) return null;
              const monthNames = [
                'January', 'February', 'March', 'April', 'May', 'June',
                'July', 'August', 'September', 'October', 'November', 'December',
              ];
              return (
                <SectionCard
                  title="Avenue F — monthly P&L inputs (4-plex)"
                  action={
                    <select
                      value={avenueFPnlMonth}
                      onChange={(e) => setAvenueFPnlMonth(Number(e.target.value))}
                      className="w-full sm:w-auto min-h-[40px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm font-semibold text-slate-800"
                    >
                      {monthNames.map((name, i) => (
                        <option key={name} value={i + 1}>
                          {name} 2026
                        </option>
                      ))}
                    </select>
                  }
                >
                  <PropertyMonthIncomeOpexEditor
                    key={`avenuef-${avenueFPnlMonth}`}
                    propertyId={avenueF.id}
                    year={2026}
                    month={avenueFPnlMonth}
                    unitLabel="Door 1"
                    monthTitle={`${monthNames[avenueFPnlMonth - 1]} 2026`}
                    overview={{
                      purchasePrice: 180000,
                      downPayment: 18000,
                      closingCost: 0,
                      landValue: 0,
                      depreciationYears: 27.5,
                      loanAmount: 162000,
                      interestRate: 0.08,
                      monthlyMortgagePayment: 1189,
                    }}
                    showPerformanceMetrics={false}
                    showFinancingAndSummary={false}
                    hideTaxInsurance
                    useSheetDefaults
                    sheetKind="avenuef"
                  />
                </SectionCard>
              );
            })()}

            <SectionCard title="Recent expenses" subtitle="Your latest operating cost entries">
              {managerRecordedExpenses.length === 0 ? (
                <EmptyState icon={Receipt} message="No expenses recorded yet. Tap Add expense to log your first one." />
              ) : (
                <div className="space-y-2 -m-1">
                  {managerRecordedExpenses.slice(0, 15).map((e) => (
                    <div
                      key={e.id}
                      className="flex items-start sm:items-center justify-between gap-2 sm:gap-3 rounded-2xl border border-slate-100 bg-gradient-to-r from-white to-violet-50/20 p-3 sm:p-4 hover:border-violet-200/60 hover:shadow-sm transition-all min-w-0"
                    >
                      <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
                        <div className="p-2 rounded-xl bg-violet-100 text-violet-700 flex-shrink-0">
                          <Tag className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-sm text-slate-800 truncate">
                            {e.propertyName || 'Property'}
                            {e.unitLabel ? ` · ${e.unitLabel}` : ''}
                          </p>
                          <p className="text-xs text-slate-500 line-clamp-2 break-words">
                            {CATEGORY_LABELS[e.category] || e.category}
                            {e.notes ? ` · ${e.notes}` : ''}
                          </p>
                          <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                            <Calendar className="w-3 h-3 flex-shrink-0" />
                            {formatDateMMDDYYYY(e.date)}
                          </p>
                          {e.approvalStatus === 'pending' && (
                            <span className="mt-1 inline-flex text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              Pending admin approval
                            </span>
                          )}
                          {e.approvalStatus === 'rejected' && (
                            <span className="mt-1 inline-flex text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                              Rejected
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="font-bold text-sm sm:text-base text-rose-700 flex-shrink-0 tabular-nums pt-0.5">{formatMoney(e.amount)}</p>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        );
      case 'operations':
        return (
          <div className="space-y-6 sm:space-y-8 animate-fade-in">
            <PageHeader
              icon={ClipboardList}
              title="Operations"
              subtitle="Calendar, tasks, vendors, deposits, budgets, and inspections for your portfolio"
              accent="from-slate-700 via-emerald-700 to-teal-700"
            />
            <div className="rounded-2xl sm:rounded-3xl bg-white/90 backdrop-blur-sm border border-slate-200/70 shadow-sm overflow-hidden p-4 sm:p-6">
              <OperationsView properties={properties} tenants={myTenants} />
            </div>
          </div>
        );
      case 'short-stays':
        return <ShortStaysView />;
      case 'inquiries':
        return <InquiriesView onUnreadCountChange={setInquiryUnreadCount} />;
      case 'legal':
        return <LegalComplianceView tenants={tenants} />;
      case 'settings':
        return <SettingsView mode="manager" />;
      default: {
        const overviewGroups = propertyGroups.slice(0, 4);
        const recentApplicants = applicants.slice(0, 3);
        const openTickets = myMaintenance.filter((m) => m.status !== 'Resolved').slice(0, 3);
        const recentPayments = myPayments.slice(0, 5);

        return (
          <div className="space-y-5 sm:space-y-6 lg:space-y-8 animate-fade-in">
            <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3 sm:gap-4 pb-4 sm:pb-5 border-b-2 border-slate-100">
              <div className="min-w-0 w-full lg:w-auto">
                <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold bg-gradient-to-r from-slate-900 via-indigo-900 to-purple-900 bg-clip-text text-transparent tracking-tight mb-1">
                  Overview
                </h1>
                <p className="text-slate-600 text-sm sm:text-base font-medium break-words">
                  Welcome back, {managerName}. Here&apos;s what needs attention across your {properties.length} propert{properties.length === 1 ? 'y' : 'ies'}.
                </p>
              </div>
              <div className="flex flex-col min-[400px]:flex-row items-stretch min-[400px]:items-center gap-2 sm:gap-3 w-full lg:w-auto">
                <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-full border border-slate-200 font-semibold whitespace-nowrap">
                  <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
                  <span>{residents.length} active resident{residents.length === 1 ? '' : 's'}</span>
                </div>
                {applicants.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('applications')}
                    className="w-full lg:w-auto px-4 py-2.5 rounded-xl font-bold text-sm bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-lg shadow-indigo-500/20 hover:shadow-xl transition-all touch-manipulation min-h-[2.75rem]"
                  >
                    Review {applicants.length} application{applicants.length === 1 ? '' : 's'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 min-[380px]:grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-2 sm:gap-3 lg:gap-4">
              <ManagerStatCard
                label="Properties"
                value={properties.length}
                icon={Building2}
                variant="occupancy"
                badge="Portfolio"
                footer={<span className="flex items-center gap-1.5">View portfolio <ChevronRight className="w-3.5 h-3.5" /></span>}
                onClick={() => setActiveTab('properties')}
              />
              <ManagerStatCard
                label="Applications"
                value={applicants.length}
                icon={FileText}
                variant="pnl"
                badge={applicants.length > 0 ? 'Pending' : 'Clear'}
                onClick={() => setActiveTab('applications')}
              />
              <ManagerStatCard
                label="Active Residents"
                value={residents.length}
                icon={Users}
                variant="occupancy"
                onClick={() => setActiveTab('applications')}
              />
              <ManagerStatCard
                label="Open Tickets"
                value={openMaintenanceCount}
                icon={Wrench}
                variant="tickets"
                badge={openMaintenanceCount > 0 ? 'Needs work' : 'All clear'}
                footer={openMaintenanceCount > 0 ? <span className="flex items-center gap-1.5 text-amber-700"><Zap className="w-3.5 h-3.5" />View maintenance</span> : undefined}
                onClick={() => setActiveTab('maintenance')}
              />
              <ManagerStatCard
                label="Expenses (month)"
                value={formatMoney(monthExpenseTotal)}
                icon={Receipt}
                variant="pnl"
                onClick={() => setActiveTab('expenses')}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <div className="dash-pnl-banner sm:col-span-2 min-w-0">
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-start sm:items-center justify-between gap-3 w-full">
                  <div className="flex items-center gap-3 min-w-0 w-full sm:w-auto">
                    <div className="dash-stat-icon dash-stat-icon--emerald flex-shrink-0">
                      <DollarSign className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">This month</p>
                      <p className="text-base sm:text-xl font-bold text-slate-900 break-words">{formatMoney(monthRevenueTotal)} collected</p>
                      <p className="text-xs text-slate-500 mt-0.5 break-words">
                        {formatMoney(monthExpenseTotal)} expenses · {formatMoney(overdueBalance)} outstanding
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('payments')}
                    className="text-sm font-semibold text-indigo-600 flex items-center gap-1 hover:text-indigo-700 touch-manipulation min-h-[2.75rem] lg:min-h-0"
                  >
                    Rent & payments <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddExpense(true)}
                className="dash-action text-left group touch-manipulation min-h-[3.25rem]"
              >
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-violet-500 text-white shadow-md group-hover:scale-105 transition-transform flex-shrink-0">
                    <Plus className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 text-sm">Record expense</p>
                    <p className="text-xs text-slate-500 mt-0.5">Log a receipt or cost</p>
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-slate-400 ml-auto group-hover:text-indigo-600 transition-colors flex-shrink-0" />
                </div>
              </button>
            </div>

            <SectionCard
              title="Your Properties"
              subtitle="Assigned buildings and units"
              action={
                properties.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setActiveTab('properties')}
                    className="text-xs sm:text-sm font-semibold text-emerald-700 hover:text-emerald-800 flex items-center gap-1 shrink-0 min-h-10 lg:min-h-0"
                  >
                    View all <ChevronRight className="w-4 h-4" />
                  </button>
                ) : undefined
              }
            >
              {overviewGroups.length === 0 ? (
                <p className="text-slate-500 text-center py-8">No properties assigned yet.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4 -m-1">
                  {overviewGroups.map((group) => (
                    <div
                      key={group.groupKey}
                      className="group flex flex-col min-[420px]:flex-row gap-0 rounded-2xl border border-slate-100 overflow-hidden bg-slate-50/50 hover:shadow-lg hover:border-emerald-200/60 transition-all duration-300 min-w-0"
                    >
                      <div className="w-full min-[420px]:w-[38%] sm:w-[34%] flex-shrink-0 overflow-hidden bg-slate-200 h-28 min-[420px]:h-auto">
                        <img
                          src={group.image || FALLBACK_PROPERTY_IMAGE}
                          alt={group.label}
                          className="w-full h-full min-h-[6.5rem] object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                      </div>
                      <div className="py-3 px-3.5 sm:px-4 min-w-0 flex-1 flex flex-col justify-center">
                        <p className="font-bold text-slate-900 truncate text-sm sm:text-base">{group.label}</p>
                        {group.address && (
                          <p className="text-[11px] sm:text-xs text-slate-500 flex items-center gap-1 mt-1 truncate">
                            <MapPin className="w-3 h-3 flex-shrink-0 text-emerald-600" />
                            <span className="truncate">{group.address}</span>
                          </p>
                        )}
                        <p className="text-[11px] sm:text-xs text-emerald-700 font-semibold mt-2">
                          {group.units.length > 1
                            ? `${group.units.length} units`
                            : (properties.find((p) => p.id === group.propertyId)?.status || 'Active')}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6">
              <SectionCard
                title="Pending Applications"
                action={
                  <button type="button" onClick={() => setActiveTab('applications')} className="min-h-10 px-2 -mx-2 lg:min-h-0 text-xs font-semibold text-emerald-700 hover:text-emerald-800">
                    View all
                  </button>
                }
              >
                {recentApplicants.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-6">No pending applications.</p>
                ) : (
                  <div className="space-y-2.5 -m-1">
                    {recentApplicants.map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-white p-3.5 hover:border-amber-200/80 transition-colors">
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-slate-800 truncate">{t.name}</p>
                          <p className="text-xs text-slate-500 truncate">{formatTenantPropertyLabel(t)}</p>
                        </div>
                        <span className="text-[10px] font-bold uppercase px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 flex-shrink-0">
                          Applicant
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>

              <SectionCard
                title="Maintenance"
                action={
                  <button type="button" onClick={() => setActiveTab('maintenance')} className="min-h-10 px-2 -mx-2 lg:min-h-0 text-xs font-semibold text-emerald-700 hover:text-emerald-800">
                    View all
                  </button>
                }
              >
                {openTickets.length === 0 ? (
                  <p className="text-sm text-slate-500 text-center py-6">No open maintenance requests.</p>
                ) : (
                  <div className="space-y-2.5 -m-1">
                    {openTickets.map((m) => (
                      <div key={m.id} className="flex items-start gap-3 rounded-xl border border-slate-100 bg-white p-3.5 hover:border-rose-200/80 transition-colors">
                        <div className="p-1.5 rounded-lg bg-amber-50 text-amber-600 flex-shrink-0">
                          <AlertCircle className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-sm text-slate-800 truncate">{m.title}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{m.status} · {m.priority}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </SectionCard>
            </div>

            <SectionCard
              title="Recent Payments"
              action={
                <button type="button" onClick={() => setActiveTab('payments')} className="min-h-10 px-2 -mx-2 lg:min-h-0 text-xs font-semibold text-emerald-700 hover:text-emerald-800">
                  View all
                </button>
              }
            >
              {recentPayments.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">No payments recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 -mx-1 rounded-xl overflow-hidden border border-slate-100">
                  {recentPayments.map((p) => {
                    const tenant = myTenants.find((t) => t.id === p.tenantId);
                    return (
                      <div key={p.id} className="flex items-center justify-between px-4 py-3.5 bg-white hover:bg-emerald-50/30 transition-colors text-sm">
                        <div className="min-w-0 flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-emerald-100 to-teal-100 flex items-center justify-center flex-shrink-0">
                            <TrendingUp className="w-4 h-4 text-emerald-700" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-800 truncate">{tenant?.name || 'Tenant'}</p>
                            <p className="text-xs text-slate-500">{formatDateMMDDYYYY(p.date)}</p>
                          </div>
                        </div>
                        <div className="text-right flex-shrink-0 ml-3">
                          <p className="font-bold text-emerald-700">{formatMoney(p.amount)}</p>
                          <p className="text-[10px] uppercase font-semibold text-slate-400">{p.status}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="Recent Expenses"
              action={
                <button type="button" onClick={() => setActiveTab('expenses')} className="min-h-10 px-2 -mx-2 lg:min-h-0 text-xs font-semibold text-emerald-700 hover:text-emerald-800">
                  View all
                </button>
              }
            >
              {managerRecordedExpenses.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">No expenses recorded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 -mx-1 rounded-xl overflow-hidden border border-slate-100">
                  {managerRecordedExpenses.slice(0, 5).map((e) => (
                    <div key={e.id} className="flex items-center justify-between px-4 py-3.5 bg-white hover:bg-violet-50/30 transition-colors text-sm">
                      <div className="min-w-0 flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-violet-100 to-indigo-100 flex items-center justify-center flex-shrink-0">
                          <Receipt className="w-4 h-4 text-violet-700" />
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-800 truncate">
                            {e.propertyName || 'Property'}
                            {e.unitLabel ? ` · ${e.unitLabel}` : ''}
                          </p>
                          <p className="text-xs text-slate-500">{CATEGORY_LABELS[e.category] || e.category} · {formatDateMMDDYYYY(e.date)}</p>
                        </div>
                      </div>
                      <p className="font-bold text-rose-700 flex-shrink-0 ml-3">{formatMoney(e.amount)}</p>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        );
      }
    }
  };

  const activeNavLabel = navItems.find((n) => n.id === activeTab)?.label ?? 'Overview';
  // Phones & tablets: main sections one tap away in a bottom bar; the rest live in the drawer ("More").
  const bottomNavIds: Tab[] = ['overview', 'properties', 'applications', 'payments'];
  const bottomNavShort: Partial<Record<Tab, string>> = {
    overview: 'Overview',
    properties: 'Properties',
    applications: 'Tenants',
    payments: 'Payments',
  };
  const moreIsActive = !bottomNavIds.includes(activeTab);
  const goToTab = (id: Tab) => {
    setActiveTab(id);
    setMobileOpen(false);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="min-h-screen flex bg-slate-50 overflow-x-hidden">
      {mobileOpen && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-40 lg:hidden touch-manipulation"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[min(88vw,18rem)] flex flex-col bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 text-white shadow-2xl shadow-black/30 border-r border-slate-800/50 transform transition-transform duration-300 ease-out lg:translate-x-0 lg:static lg:inset-auto lg:w-72 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{ paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="manager-sidebar-logo flex flex-col items-center justify-center min-h-[4.75rem] px-4 py-5 border-b border-white/5">
          <NeelaLogo variant="full" size="sm" showGlow className="shrink-0" />
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/90 mt-3">
            Property Manager
          </p>
        </div>

        <nav className="flex-1 p-3 sm:p-4 space-y-1 overflow-y-auto overscroll-contain">
          {navItems.map(({ id, label, icon: Icon }) => {
            const isActive = activeTab === id;
            const badge = id === 'inquiries' ? inquiryUnreadCount : 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => goToTab(id)}
                className={`w-full flex items-center gap-3 px-4 py-3.5 sm:py-3 rounded-xl text-sm font-semibold transition-all duration-200 touch-manipulation min-h-[2.75rem] ${
                  isActive
                    ? 'bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 text-white shadow-lg shadow-emerald-500/25'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                <Icon className={`w-5 h-5 flex-shrink-0 ${isActive ? 'text-white' : 'text-slate-400'}`} />
                <span className="truncate flex-1 text-left">{label}</span>
                {badge > 0 && (
                  <span className={`inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 rounded-full text-[10px] font-bold ${
                    isActive ? 'bg-white/20 text-white' : 'bg-amber-400 text-slate-900'
                  }`}>
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 sm:p-4 border-t border-slate-800/60 bg-slate-950/40">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-4 py-3.5 sm:py-3 text-slate-300 hover:text-white rounded-xl hover:bg-slate-800/70 text-sm font-semibold transition-colors touch-manipulation min-h-[2.75rem]"
          >
            <LogOut className="w-5 h-5" /> Sign Out
          </button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col manager-content-wrap">
        <header className="manager-mobile-header lg:hidden sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200/70 px-2 py-2 sm:px-4 sm:py-2.5 shadow-sm shadow-slate-200/40 safe-area-top">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="p-2.5 -ml-1 rounded-xl hover:bg-slate-100 text-slate-700 flex-shrink-0 touch-manipulation min-h-[2.75rem] min-w-[2.75rem] inline-flex items-center justify-center"
              aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            {/* Where am I: current section name first, so phones never show just a logo */}
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-base sm:text-lg font-bold text-slate-900 tracking-tight leading-tight">
                {activeNavLabel}
              </h1>
              <p className="hidden min-[360px]:block text-[10px] font-bold uppercase tracking-wider text-emerald-700 truncate">
                Property Manager
              </p>
            </div>
            <NeelaLogo variant="mark" size="xs" className="shrink-0 hidden min-[360px]:inline-flex" />
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-6 lg:p-8 pb-[calc(5rem+env(safe-area-inset-bottom))] sm:pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-[max(2rem,env(safe-area-inset-bottom))] max-w-7xl w-full mx-auto min-w-0 overflow-x-hidden">
          {noticeFeedback && activeTab !== 'expenses' && activeTab !== 'payments' && (
            <div
              className={`mb-4 rounded-xl border px-3 sm:px-4 py-3 text-sm font-medium flex items-start sm:items-center gap-2 break-words ${
                noticeFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {noticeFeedback.type === 'success' ? (
                <TrendingUp className="w-4 h-4 flex-shrink-0 mt-0.5 sm:mt-0" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 sm:mt-0" />
              )}
              <span className="min-w-0">{noticeFeedback.text}</span>
            </div>
          )}
          {renderContent()}
        </main>
      </div>

      <nav
        className="lg:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/70 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        aria-label="Main sections"
      >
        <div className="mx-auto max-w-2xl grid grid-cols-5">
          {bottomNavIds.map((id) => {
            const item = navItems.find((n) => n.id === id);
            if (!item) return null;
            const Icon = item.icon;
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => goToTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[3.5rem] min-w-0 px-1 text-[10px] min-[380px]:text-[11px] font-semibold touch-manipulation ${
                  active ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-800'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <span className={`flex items-center justify-center h-7 w-12 max-w-full rounded-full ${active ? 'bg-indigo-50' : ''}`}>
                  <Icon className="w-5 h-5" />
                </span>
                <span className="truncate max-w-full">{bottomNavShort[id] || item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[3.5rem] min-w-0 px-1 text-[10px] min-[380px]:text-[11px] font-semibold touch-manipulation ${
              moreIsActive ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-800'
            }`}
            aria-label={moreIsActive ? `More sections (current: ${activeNavLabel})` : 'More sections'}
            aria-expanded={mobileOpen}
          >
            <span className={`flex items-center justify-center h-7 w-12 max-w-full rounded-full ${moreIsActive ? 'bg-indigo-50' : ''}`}>
              <MoreHorizontal className="w-5 h-5" />
            </span>
            <span className="truncate max-w-full">More</span>
            {inquiryUnreadCount > 0 && (
              <span className="absolute top-1.5 left-1/2 ml-2 min-w-[1.1rem] h-[1.1rem] px-1 rounded-full bg-amber-400 text-slate-900 text-[10px] font-bold flex items-center justify-center">
                {inquiryUnreadCount > 99 ? '99+' : inquiryUnreadCount}
              </span>
            )}
          </button>
        </div>
      </nav>

        {messageTenant && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/50 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white shadow-xl border border-slate-200 p-4 sm:p-5 max-h-[min(92dvh,90vh)] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <h3 className="font-bold text-slate-900">Message {messageTenant.name}</h3>
            <p className="text-xs text-slate-500 mt-1">Sent by email to {messageTenant.email}</p>
            <textarea
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              rows={5}
              placeholder="Move-in instructions, parking, keys, rent follow-up..."
              className="mt-4 w-full rounded-xl border border-slate-200 p-3 text-sm text-slate-900"
            />
            <div className="flex flex-wrap gap-2 mt-4 justify-end">
              <button type="button" onClick={() => setMessageTenant(null)} className="min-h-11 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl">
                Cancel
              </button>
              <button
                type="button"
                disabled={!messageText.trim() || !!actionLoading}
                onClick={handleSendTenantMessage}
                className="min-h-11 px-4 py-2 text-sm font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 disabled:opacity-50"
              >
                {actionLoading === `msg-${messageTenant.id}` ? 'Sending…' : 'Send message'}
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {markPaidTarget && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center sm:p-4 bg-slate-900/50 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white shadow-xl border border-slate-200 p-4 sm:p-5 max-h-[min(92dvh,90vh)] overflow-y-auto pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <h3 className="font-bold text-slate-900">Mark rent received</h3>
            <p className="text-sm text-slate-500 mt-1">{markPaidTarget.tenant.name}</p>
            <label className="block mt-4 text-xs font-semibold text-slate-600">Payment method</label>
            <select
              value={markPaidMethod}
              onChange={(e) => setMarkPaidMethod(e.target.value as typeof markPaidMethod)}
              className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm"
            >
              <option value="Cash">Cash</option>
              <option value="Zelle">Zelle</option>
              <option value="Check">Check</option>
              <option value="Money Order">Money Order</option>
            </select>
            <label className="block mt-3 text-xs font-semibold text-slate-600">Reference (optional)</label>
            <input
              value={markPaidReference}
              onChange={(e) => setMarkPaidReference(e.target.value)}
              placeholder="Check #, Zelle memo..."
              className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-sm"
            />
            <div className="flex flex-wrap gap-2 mt-4 justify-end">
              <button type="button" onClick={() => setMarkPaidTarget(null)} className="min-h-11 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100 rounded-xl">
                Cancel
              </button>
              <button
                type="button"
                disabled={!!actionLoading}
                onClick={handleMarkPaid}
                className="min-h-11 px-4 py-2 text-sm font-semibold bg-emerald-600 text-white rounded-xl hover:bg-emerald-700 disabled:opacity-50"
              >
                Confirm paid
              </button>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {expenseSuccessPopup && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-2xl border border-emerald-100 p-6 text-center animate-fade-in max-h-[min(92dvh,90vh)] overflow-y-auto">
            <div className="w-14 h-14 mx-auto mb-4 rounded-full bg-emerald-100 flex items-center justify-center">
              <TrendingUp className="w-7 h-7 text-emerald-600" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Expense recorded</h3>
            <p className="text-2xl font-bold text-rose-700 mt-2">{formatMoney(expenseSuccessPopup.amount)}</p>
            <p className="text-sm text-slate-600 mt-2">
              {expenseSuccessPopup.propertyName || 'Property'}
              {expenseSuccessPopup.unitLabel ? ` · ${expenseSuccessPopup.unitLabel}` : ''}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {CATEGORY_LABELS[expenseSuccessPopup.category] || expenseSuccessPopup.category} · {formatDateMMDDYYYY(expenseSuccessPopup.date)}
            </p>
            <button
              type="button"
              onClick={() => setExpenseSuccessPopup(null)}
              className="mt-5 w-full py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-semibold rounded-xl hover:from-emerald-700 hover:to-teal-700"
            >
              Done
            </button>
          </div>
        </div>
        </ViewportPortal>
      )}

      <AddExpenseModal
        open={showAddExpense}
        onClose={() => {
          setShowAddExpense(false);
          refreshExpenses();
        }}
        properties={properties}
        role="manager"
        onCreated={(created) => {
          setExpenses((prev) => [created, ...prev.filter((e) => e.id !== created.id)]);
          setExpenseSuccessPopup(created);
          showActionFeedback(
            'success',
            `Expense recorded — ${formatMoney(created.amount)} for ${created.propertyName || 'property'}${created.unitLabel ? ` · ${created.unitLabel}` : ''}.`,
          );
        }}
      />
    </div>
  );
};

export default PropertyManagerView;

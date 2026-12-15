import React, { useState, useEffect, useCallback, useRef, Suspense, lazy } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import PasswordReset from './components/PasswordReset';
import { Menu, Loader2, MoreHorizontal } from 'lucide-react';
import { ADMIN_MENU_ITEMS } from './components/Sidebar';
import NeelaLogo from './components/NeelaLogo';
import { api } from './services/api';
import { isAuthenticated, getCurrentUser, logout } from './services/auth';
import { adminTabMeta, SEO_PAGES, usePageMeta } from './utils/seo';
import { Tenant, Payment, MaintenanceRequest, Property } from './types';
import { useLiveChanges } from './utils/useLiveChanges';
import { stripBase } from './utils/basePath';
import LoadingProgressPanel from './components/LoadingProgressPanel';

const lazyRetry = <T extends { default: React.ComponentType<any> }>(
  factory: () => Promise<T>,
): Promise<T> =>
  factory().catch((err) => {
    const key = 'neela_lazy_retry';
    try {
      const retried = sessionStorage.getItem(key);
      if (!retried) {
        sessionStorage.setItem(key, '1');
        window.location.reload();
        return new Promise(() => undefined) as Promise<T>;
      }
      sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    throw err;
  });

const PublicPortal = lazy(() => lazyRetry(() => import('./components/PublicPortal')));
const Sidebar = lazy(() => lazyRetry(() => import('./components/Sidebar')));
const DashboardView = lazy(() => lazyRetry(() => import('./components/DashboardView')));
const TenantsView = lazy(() => lazyRetry(() => import('./components/TenantsView')));
const MaintenanceView = lazy(() => lazyRetry(() => import('./components/MaintenanceView')));
const LegalComplianceView = lazy(() => lazyRetry(() => import('./components/LegalComplianceView')));
const SettingsView = lazy(() => lazyRetry(() => import('./components/SettingsView')));
const LeaseTemplateDesigner = lazy(() => lazyRetry(() => import('./components/LeaseTemplateDesigner')));
const PaymentsView = lazy(() => lazyRetry(() => import('./components/PaymentsView')));
const ShortStaysView = lazy(() => lazyRetry(() => import('./components/ShortStaysView')));
const IncomeStatementView = lazy(() => lazyRetry(() => import('./components/IncomeStatementView')));
const InquiriesView = lazy(() => lazyRetry(() => import('./components/InquiriesView')));
const OperationsView = lazy(() => lazyRetry(() => import('./components/OperationsView')));

const PROPERTIES_CACHE_KEY = 'neela_portal_properties_v1';
const PROPERTIES_CACHE_TTL_MS = 5 * 60 * 1000;
const ADMIN_BOOTSTRAP_CACHE_KEY = 'neela_admin_bootstrap_v1';
const ADMIN_BOOTSTRAP_TTL_MS = 10 * 60 * 1000;

type AdminBootstrapCache = {
  ts: number;
  tenants: Tenant[];
  properties: Property[];
  payments: Payment[];
  maintenance: MaintenanceRequest[];
};

function readAdminBootstrapCache(): AdminBootstrapCache | null {
  try {
    const raw = sessionStorage.getItem(ADMIN_BOOTSTRAP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AdminBootstrapCache;
    if (!parsed?.ts || Date.now() - parsed.ts > ADMIN_BOOTSTRAP_TTL_MS) return null;
    if (!Array.isArray(parsed.tenants) || !Array.isArray(parsed.properties)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeAdminBootstrapCache(payload: Omit<AdminBootstrapCache, 'ts'>) {
  try {
    sessionStorage.setItem(
      ADMIN_BOOTSTRAP_CACHE_KEY,
      JSON.stringify({ ...payload, ts: Date.now() }),
    );
  } catch {
    /* ignore quota / private mode */
  }
}

async function loadPortalProperties(): Promise<Property[]> {
  try {
    const raw = sessionStorage.getItem(PROPERTIES_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { data: Property[]; ts: number };
      if (Date.now() - parsed.ts < PROPERTIES_CACHE_TTL_MS && Array.isArray(parsed.data)) {
        return parsed.data;
      }
    }
  } catch {
    /* ignore cache read errors */
  }

  const propertiesData = await api.getProperties();
  try {
    sessionStorage.setItem(
      PROPERTIES_CACHE_KEY,
      JSON.stringify({ data: propertiesData, ts: Date.now() }),
    );
  } catch {
    /* ignore cache write errors */
  }
  return propertiesData;
}

/** Sections in the phone/tablet bottom bar (the rest live under More). */
const BOTTOM_NAV_IDS = ['dashboard', 'tenants', 'payments', 'inquiries'];
const BOTTOM_NAV_SHORT: Record<string, string> = {
  dashboard: 'Overview',
  tenants: 'Tenants',
  payments: 'Payments',
  inquiries: 'Inquiries',
};

const AdminLoadingFallback = () => (
  <div className="flex items-center justify-center min-h-[40vh]">
    <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" aria-label="Loading" />
  </div>
);

interface AppProps {
  /** `admin` = staff dashboard at /admin; `portal` = public tenant portal at /portal */
  variant?: 'admin' | 'portal';
}

const App: React.FC<AppProps> = ({ variant = 'portal' }) => {
  const adminPagePadding = 'px-3 pt-6 sm:px-4 sm:pt-7 md:px-4 lg:px-6 lg:pt-8 xl:px-8 xl:pt-8 pb-[max(1.25rem,env(safe-area-inset-bottom))]';
  const location = useLocation();
  const navigate = useNavigate();
  // Check if we're on a password reset page - Vercel deployment trigger
  const pathname = stripBase(window.location.pathname);
  const resetPasswordMatch = pathname.match(/^\/reset-password\/([^/]+)\/([^/]+)\/?$/);
  
  const [activeTab, setActiveTab] = useState(variant === 'admin' ? 'dashboard' : 'public-portal');
  const [isAuthChecking, setIsAuthChecking] = useState(true);
  const [isInitialLoad, setIsInitialLoad] = useState(true);
  const [tenantsInitialTab, setTenantsInitialTab] = useState<'residents' | 'applicants'>('residents');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [inquiryUnreadCount, setInquiryUnreadCount] = useState(0);
  const appScrollRef = useRef<HTMLDivElement>(null);

  // State for data
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceRequest[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(12);
  const [loadLabel, setLoadLabel] = useState('Loading dashboard…');
  const [loadDetail, setLoadDetail] = useState('Fetching tenants and properties');

  const loadAdminData = useCallback(async (options?: { blockUI?: boolean }) => {
    const blockUI = options?.blockUI !== false;
    if (blockUI) {
      setLoading(true);
      setLoadProgress(15);
      setLoadLabel('Loading dashboard…');
      setLoadDetail('Fetching tenants and properties');
    }

    const tenantsP = api.getTenants();
    const paymentsP = api.getPayments();
    const maintenanceP = api.getMaintenanceRequests();
    const propertiesP = api.getProperties();

    let nextTenants: Tenant[] = [];
    let nextProperties: Property[] = [];

    // Show dashboard as soon as tenants + properties load; payments/maintenance stream in after.
    try {
      if (blockUI) setLoadProgress(35);
      const [tenantsResult, propertiesResult] = await Promise.allSettled([tenantsP, propertiesP]);
      nextTenants = tenantsResult.status === 'fulfilled' ? tenantsResult.value : [];
      nextProperties = propertiesResult.status === 'fulfilled' ? propertiesResult.value : [];
      setTenants(nextTenants);
      setProperties(nextProperties);
      if (tenantsResult.status === 'rejected') console.error('Error fetching tenants:', tenantsResult.reason);
      if (propertiesResult.status === 'rejected') console.error('Error fetching properties:', propertiesResult.reason);
      if (blockUI) {
        setLoadProgress(70);
        setLoadDetail('Loading payments and maintenance');
      }
    } finally {
      if (blockUI) setLoading(false);
    }

    const [paymentsResult, maintenanceResult] = await Promise.allSettled([paymentsP, maintenanceP]);
    const nextPayments = paymentsResult.status === 'fulfilled' ? paymentsResult.value : [];
    const nextMaintenance = maintenanceResult.status === 'fulfilled' ? maintenanceResult.value : [];
    setPayments(nextPayments);
    setMaintenance(nextMaintenance);
    if (paymentsResult.status === 'rejected') console.error('Error fetching payments:', paymentsResult.reason);
    if (maintenanceResult.status === 'rejected') console.error('Error fetching maintenance:', maintenanceResult.reason);

    writeAdminBootstrapCache({
      tenants: nextTenants,
      properties: nextProperties,
      payments: nextPayments,
      maintenance: nextMaintenance,
    });
    if (blockUI) setLoadProgress(100);
  }, []);

  const isStaffAdmin = useCallback((): boolean => {
    const user = getCurrentUser('admin');
    return !!(user?.is_staff || user?.is_superuser);
  }, []);

  // Safety net: admin tab open but tenants never loaded (login via /admin or refresh race)
  useEffect(() => {
    if (isAuthChecking || loading || activeTab === 'public-portal' || !isAuthenticated('admin')) return;
    if (tenants.length > 0) return;
    if (!isStaffAdmin()) return;
    loadAdminData({ blockUI: false }).catch((error) => {
      console.error('Error backfilling admin data:', error);
    });
  }, [activeTab, isAuthChecking, loading, tenants.length, loadAdminData, isStaffAdmin]);

  // Quietly refetch only the lists that changed on the server (no page reload).
  const liveEnabled =
    variant === 'admin' && !isAuthChecking && !loading && activeTab !== 'public-portal'
    && isAuthenticated('admin') && isStaffAdmin();
  useLiveChanges(liveEnabled, (areas) => {
    if (areas.includes('tenants')) api.getTenants().then(setTenants).catch(() => {});
    if (areas.includes('payments')) api.getPayments().then(setPayments).catch(() => {});
    if (areas.includes('maintenance')) api.getMaintenanceRequests().then(setMaintenance).catch(() => {});
    if (areas.includes('properties')) api.getProperties().then(setProperties).catch(() => {});
    if (areas.includes('inquiries')) {
      api.getInquiryUnreadCount().then(setInquiryUnreadCount).catch(() => {});
    }
  });

  useEffect(() => {
    if (!liveEnabled) {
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
  }, [liveEnabled, activeTab]);

  // When returning from /admin login, switch to admin dashboard and load data
  useEffect(() => {
    const state = location.state as { adminLogin?: boolean } | null;
    if (!state?.adminLogin) return;
    setActiveTab('dashboard');
    setIsInitialLoad(false);
    navigate('/admin', { replace: true, state: {} });
    loadAdminData({ blockUI: true }).catch((error) => {
      console.error('Error loading admin data after login:', error);
      setLoading(false);
    });
  }, [location.state, navigate, loadAdminData]);

  // Fetch properties when switching to public portal only (admin data loads once on login)
  useEffect(() => {
    if (isInitialLoad || activeTab !== 'public-portal') return;
    if (properties.length > 0) return;

    let cancelled = false;
    loadPortalProperties()
      .then((propertiesData) => {
        if (!cancelled) setProperties(propertiesData);
      })
      .catch((error) => {
        console.error('Error fetching properties:', error);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, isInitialLoad, properties.length]);

  // Initial mount — restore admin session fast; never hold the splash on API waits
  useEffect(() => {
    let cancelled = false;

    const initializeApp = async () => {
      setIsAuthChecking(true);
      try {
        const isAuth = isAuthenticated('admin');
        const staffAdmin = isAuth && isStaffAdmin();

        // Only auto-open the staff dashboard on /admin — keep /portal public
        if (variant === 'admin' && staffAdmin) {
          setActiveTab('dashboard');

          // Paint from session cache immediately when available (feels instant on revisit).
          const cached = readAdminBootstrapCache();
          if (cached && !cancelled) {
            setTenants(cached.tenants);
            setProperties(cached.properties);
            setPayments(cached.payments || []);
            setMaintenance(cached.maintenance || []);
            setLoading(false);
          }

          // Leave branded splash immediately — auth is sync; data loads in the shell.
          if (!cancelled) {
            setIsAuthChecking(false);
            setIsInitialLoad(false);
          }

          loadAdminData({ blockUI: !cached }).catch((error) => {
            console.error('Error loading admin data:', error);
            if (!cancelled) setLoading(false);
          });
          return;
        }

        if (variant === 'portal') {
          setActiveTab('public-portal');
          setLoading(false);
          setIsAuthChecking(false);
          setIsInitialLoad(false);

          // Warm cache from sessionStorage immediately, then refresh in background.
          try {
            const raw = sessionStorage.getItem(PROPERTIES_CACHE_KEY);
            if (raw) {
              const parsed = JSON.parse(raw) as { data: Property[]; ts: number };
              if (Array.isArray(parsed.data) && parsed.data.length > 0) {
                setProperties(parsed.data);
              }
            }
          } catch {
            /* ignore */
          }

          loadPortalProperties()
            .then((propertiesData) => {
              if (!cancelled) setProperties(propertiesData);
            })
            .catch((error) => {
              console.error('Error fetching properties:', error);
            });
          return;
        }

        setLoading(false);
      } catch (error) {
        console.error('Error initializing app:', error);
        if (!cancelled) setLoading(false);
      } finally {
        if (!cancelled && variant !== 'portal') {
          setIsAuthChecking(false);
          setIsInitialLoad(false);
        }
      }
    };

    initializeApp();
    return () => { cancelled = true; };
  }, [loadAdminData, isStaffAdmin, variant]);

  const handleReviewApplications = () => {
    setTenantsInitialTab('applicants');
    setActiveTab('tenants');
  };

  const handleSidebarNavigation = (tab: string) => {
    // Prevent unnecessary reload if clicking same tab
    if (tab === activeTab) {
      setIsMobileMenuOpen(false);
      return;
    }
    // Applicant portal lives at /portal — leave the /admin URL
    if (tab === 'public-portal' && variant === 'admin') {
      setIsMobileMenuOpen(false);
      navigate('/portal');
      return;
    }
    setActiveTab(tab);
    // Reset default tab for tenants view when navigating via sidebar
    if (tab === 'tenants') {
      setTenantsInitialTab('residents');
    }
    setIsMobileMenuOpen(false);
  };

  const handleAdminLogin = async () => {
    setIsInitialLoad(false);
    setActiveTab('dashboard');
    try {
      await loadAdminData({ blockUI: true });
    } catch (error) {
      console.error('Error fetching data after admin login:', error);
      setLoading(false);
    }
  };

  const handleLogout = () => {
    logout('admin');
    setActiveTab('public-portal');
    setIsMobileMenuOpen(false);
    navigate('/admin', { replace: true });
  };

  useEffect(() => {
    appScrollRef.current?.scrollTo({ top: 0 });
  }, [activeTab]);

  const refreshTenants = async () => {
    try {
      console.log('refreshTenants: Fetching tenant data...');
      const tenantsData = await api.getTenants();
      console.log('refreshTenants: Received', tenantsData.length, 'tenants');
      console.log('refreshTenants: Tenant balances:', tenantsData.map(t => ({ name: t.name, balance: t.balance })));
      setTenants(tenantsData);
      console.log('refreshTenants: State updated');
    } catch (error) {
      console.error("Error refreshing tenants:", error);
    }
  };

  const refreshMaintenance = async () => {
    try {
      const maintenanceData = await api.getMaintenanceRequests();
      setMaintenance(maintenanceData);
    } catch (error) {
      console.error("Error refreshing maintenance:", error);
    }
  };

  const refreshPaymentsAndTenants = async () => {
    try {
      console.log('Refreshing payments and tenants...');
      const [tenantsData, paymentsData] = await Promise.all([
        api.getTenants(),
        api.getPayments()
      ]);
      console.log('Fetched tenants:', tenantsData.length, 'tenants');
      console.log('Tenant balances:', tenantsData.map(t => ({ name: t.name, balance: t.balance })));
      setTenants(tenantsData);
      setPayments(paymentsData);
      console.log('State updated successfully');
    } catch (error) {
      console.error("Error refreshing payments and tenants:", error);
    }
  };

  const renderAdminContent = () => {
    // Check authentication for admin views
    if (activeTab !== 'public-portal' && !isAuthenticated('admin')) {
      return (
        <div className="flex items-center justify-center h-full min-h-[60vh] sm:min-h-[520px] px-4">
          <div className="text-center bg-white/90 backdrop-blur-md rounded-3xl p-10 max-w-md w-full shadow-2xl shadow-indigo-500/10 border border-slate-200/60">
            <div className="w-20 h-20 mx-auto mb-8 rounded-2xl bg-gradient-to-br from-blue-50 via-purple-50 to-blue-50 flex items-center justify-center shadow-lg shadow-blue-500/10">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 via-purple-500 to-blue-600 shadow-md"></div>
            </div>
            <h3 className="text-3xl font-bold mb-4 text-slate-900 tracking-tight">Authentication Required</h3>
            <p className="text-slate-600 mb-8 text-lg leading-relaxed">Please log in to access the admin portal.</p>
            <button
              onClick={() => setActiveTab('public-portal')}
              className="px-8 py-4 bg-gradient-to-r from-blue-600 via-purple-600 to-blue-700 text-white rounded-xl hover:from-blue-700 hover:via-purple-700 hover:to-blue-800 transform hover:-translate-y-1 hover:scale-[1.02] shadow-lg hover:shadow-xl shadow-blue-500/25 transition-all duration-300 font-semibold text-base focus:outline-none focus:ring-4 focus:ring-blue-500/30"
              aria-label="Navigate to login page"
            >
              Go to Login
            </button>
          </div>
        </div>
      );
    }

    if (loading) {
      return (
        <LoadingProgressPanel
          className="!bg-transparent min-h-[50vh] sm:min-h-[520px]"
          label={loadLabel}
          detail={loadDetail}
          progress={loadProgress}
        />
      );
    }

    switch (activeTab) {
      case 'dashboard':
        return (
          <DashboardView
            tenants={tenants}
            payments={payments}
            maintenance={maintenance}
            properties={properties}
            onReviewApplications={handleReviewApplications}
            onNavigateToSettings={() => setActiveTab('settings')}
            onNavigateToTenants={() => setActiveTab('tenants')}
            onNavigateToPayments={() => setActiveTab('payments')}
            onNavigateToMaintenance={() => setActiveTab('maintenance')}
            onNavigateToIncomeStatement={() => setActiveTab('income-statement')}
          />
        );
      case 'tenants':
        return (
          <TenantsView 
            tenants={tenants} 
            initialTab={tenantsInitialTab} 
            onTenantsChange={refreshTenants} 
          />
        );
      case 'short-stays':
        return <ShortStaysView />;
      case 'income-statement':
        return <IncomeStatementView properties={properties} />;
      case 'maintenance':
        return <MaintenanceView requests={maintenance} tenants={tenants} onMaintenanceChange={refreshMaintenance} />;
      case 'inquiries':
        return <InquiriesView onUnreadCountChange={setInquiryUnreadCount} />;
      case 'operations':
        return <OperationsView properties={properties} tenants={tenants} />;
      case 'legal':
        return <LegalComplianceView tenants={tenants} />;
      case 'settings':
        return <SettingsView />;
      case 'payments':
        return (
          <PaymentsView 
            tenants={tenants} 
            payments={payments} 
            invoices={[]} 
            onDataChange={refreshPaymentsAndTenants} 
          />
        );
      case 'documents':
        return <LeaseTemplateDesigner />;
      default:
        return (
          <DashboardView
            tenants={tenants}
            payments={payments}
            maintenance={maintenance}
            properties={properties}
            onReviewApplications={handleReviewApplications}
            onNavigateToSettings={() => setActiveTab('settings')}
            onNavigateToTenants={() => setActiveTab('tenants')}
            onNavigateToPayments={() => setActiveTab('payments')}
            onNavigateToMaintenance={() => setActiveTab('maintenance')}
            onNavigateToIncomeStatement={() => setActiveTab('income-statement')}
          />
        );
    }
  };

  // Hooks must run unconditionally — never after the password-reset early return
  // (that caused React #310 when navigating to /portal after set-password).
  const isPublic = activeTab === 'public-portal';
  const currentSectionLabel =
    ADMIN_MENU_ITEMS.find((m) => m.id === activeTab)?.label
    || (activeTab === 'documents' ? 'Lease Templates' : 'Admin');
  const moreIsActive = !isPublic && !BOTTOM_NAV_IDS.includes(activeTab);
  const closeMobileMenu = useCallback(() => setIsMobileMenuOpen(false), []);
  usePageMeta(
    resetPasswordMatch
      ? { title: 'Set Password', description: 'Set your Neela Capital portal password.', robots: 'noindex, nofollow' }
      : isPublic
        ? SEO_PAGES.home
        : adminTabMeta(activeTab),
  );

  // If we're on password reset page, render that component
  if (resetPasswordMatch) {
    const [, uidb64Raw, tokenRaw] = resetPasswordMatch;
    // URL decode the parameters in case they were encoded
    const uidb64 = decodeURIComponent(uidb64Raw);
    const token = decodeURIComponent(tokenRaw);
    return (
      <PasswordReset 
        uidb64={uidb64} 
        token={token}
        onSuccess={() => {
          navigate('/portal', { replace: true });
        }}
      />
    );
  }

  if (isAuthChecking && variant !== 'portal') {
    return (
      <div className="min-h-[100dvh] min-h-screen flex items-center justify-center bg-gradient-to-br from-blue-50 via-purple-50/30 to-blue-50/30 px-4">
        <div className="w-full max-w-sm text-center">
          <div className="flex justify-center mb-6">
            <NeelaLogo variant="full" size="lg" showGlow />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight mb-1">
            Neela Capital Investments
          </h1>
          <p className="text-slate-600 text-sm sm:text-base mb-6">Premium Property Management</p>
          <LoadingProgressPanel
            compact
            className="!bg-transparent !min-h-0 py-0"
            label="Opening admin…"
            detail="Checking your session"
            progress={null}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] flex bg-gradient-to-br from-blue-50 via-purple-50/20 to-blue-50/20 overflow-hidden">
      {/* Overlay for mobile menu */}
      {isMobileMenuOpen && !isPublic && (
        <div
          className="fixed inset-0 bg-black/50 backdrop-blur-sm z-40 lg:hidden animate-in fade-in duration-300"
          onClick={() => setIsMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {!isPublic && (
        <Suspense fallback={null}>
          <Sidebar
            activeTab={activeTab}
            setActiveTab={handleSidebarNavigation}
            isMobileMenuOpen={isMobileMenuOpen}
            onClose={closeMobileMenu}
            onLogout={handleLogout}
            inquiryUnreadCount={inquiryUnreadCount}
          />
        </Suspense>
      )}

      <main className="flex-1 flex flex-col min-w-0 w-full min-h-0 h-[100dvh] overflow-hidden">
        {/* Top Bar — tablets & small laptops use drawer; sidebar fixed from lg up */}
        {!isPublic && (
          <div className="admin-mobile-header lg:hidden bg-white/95 backdrop-blur-md border-b border-slate-200/60 px-2 py-2 sm:px-4 sm:py-2.5 flex items-center gap-2 sticky top-0 z-30 shadow-sm shadow-slate-500/5 safe-area-top">
            <button 
              onClick={() => setIsMobileMenuOpen(true)} 
              className="p-2.5 -ml-0.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 shrink-0"
              aria-label="Open menu"
              aria-expanded={isMobileMenuOpen}
            >
              <Menu className="w-6 h-6" />
            </button>
            {/* Where am I: current section name, so phones never show just a logo */}
            <h1 className="flex-1 min-w-0 truncate text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              {currentSectionLabel}
            </h1>
            <NeelaLogo variant="mark" size="xs" className="shrink-0 hidden min-[360px]:inline-flex" />
          </div>
        )}

        <div
          ref={appScrollRef}
          data-app-scroll
          className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden ${!isPublic ? 'admin-bottom-nav-space' : ''}`}
        >
          {isPublic ? (
            <Suspense fallback={<AdminLoadingFallback />}>
              <PublicPortal 
                onAdminLogin={handleAdminLogin} 
                tenantId={tenants.length > 0 ? tenants[0].id : undefined}
                onMaintenanceCreated={refreshMaintenance}
              />
            </Suspense>
          ) : (
            <div className={adminPagePadding + ' admin-content-wrap'}>
              <div className="max-w-7xl mx-auto w-full min-w-0">
                <Suspense fallback={<AdminLoadingFallback />}>
                  {renderAdminContent()}
                </Suspense>
              </div>
            </div>
          )}
        </div>

        {/* Phones & tablets: the main sections one tap away; everything else under More. */}
        {!isPublic && (
          <nav
            className="admin-bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/70 shadow-[0_-4px_16px_rgba(15,23,42,0.06)]"
            aria-label="Main sections"
          >
            <div className="mx-auto max-w-2xl grid grid-cols-5">
              {BOTTOM_NAV_IDS.map((id) => {
                const item = ADMIN_MENU_ITEMS.find((m) => m.id === id)!;
                const Icon = item.icon;
                const active = activeTab === id;
                const badge = id === 'inquiries' ? inquiryUnreadCount : 0;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSidebarNavigation(id)}
                    className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[3.5rem] px-1 text-[10px] min-[380px]:text-[11px] font-semibold ${
                      active ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-800'
                    }`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span className={`flex items-center justify-center h-7 w-12 rounded-full ${active ? 'bg-indigo-50' : ''}`}>
                      <Icon className="w-5 h-5" />
                    </span>
                    <span className="truncate max-w-full">{BOTTOM_NAV_SHORT[id] || item.label}</span>
                    {badge > 0 && (
                      <span className="absolute top-1.5 left-1/2 ml-2 min-w-[1.1rem] h-[1.1rem] px-1 rounded-full bg-amber-400 text-slate-900 text-[10px] font-bold flex items-center justify-center">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[3.5rem] px-1 text-[10px] min-[380px]:text-[11px] font-semibold ${
                  moreIsActive ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-800'
                }`}
                aria-label={moreIsActive ? `More sections (current: ${currentSectionLabel})` : 'More sections'}
              >
                <span className={`flex items-center justify-center h-7 w-12 rounded-full ${moreIsActive ? 'bg-indigo-50' : ''}`}>
                  <MoreHorizontal className="w-5 h-5" />
                </span>
                <span>More</span>
              </button>
            </div>
          </nav>
        )}
      </main>
    </div>
  );
};

export default App;
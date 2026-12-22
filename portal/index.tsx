import React, { Suspense, lazy, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Routes, Route, useLocation, useParams } from 'react-router-dom';
import './index.css';
import App from './App';
import { isAuthenticated, getCurrentUser } from './services/auth';

// Route pages load only when visited, so the public site and portal do not download the
// manager dashboard, lease signing (pdf.js) and so on up front. Matters most on phones.
const TenantLoginPage = lazy(() => import('./components/TenantLoginPage'));
const ForgotPasswordPage = lazy(() => import('./components/ForgotPasswordPage'));
const AdminLoginPage = lazy(() => import('./components/AdminLoginPage'));
const PropertyManagerLoginPage = lazy(() => import('./components/PropertyManagerLoginPage'));
const PropertyManagerSignupPage = lazy(() => import('./components/PropertyManagerSignupPage'));
const PropertyManagerView = lazy(() => import('./components/PropertyManagerView'));
const LeaseSigningPage = lazy(() => import('./components/LeaseSigningPage'));
const ShortStaysPublicPage = lazy(() => import('./components/ShortStaysPublicPage'));
const CompleteProfilePage = lazy(() => import('./components/CompleteProfilePage'));

function RouteFallback() {
  return (
    <div className="min-h-[100dvh] flex items-center justify-center bg-slate-50" role="status" aria-label="Loading">
      <div className="h-8 w-8 rounded-full border-2 border-indigo-200 border-t-indigo-600 animate-spin" />
    </div>
  );
}

// Baked into the main chunk so each CI deploy gets a fresh hashed filename.
// Needed when Hostinger CDN has cached a bad HTML body under a prior .js URL.
void import.meta.env.VITE_DEPLOY_ID;

// After Hostinger cleans old hashed chunks during deploy, a tab with a stale
// shell can white-screen on lazy routes (Income Statement, etc.). Reload once.
const CHUNK_RELOAD_KEY = 'neela_vite_chunk_reload';
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    if (!sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
      window.location.reload();
    }
  } catch {
    window.location.reload();
  }
});
window.addEventListener('load', () => {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    /* ignore */
  }
});

function LegacySignLeaseRedirect() {
  const location = useLocation();
  const { token: pathToken } = useParams<{ token?: string }>();
  if (pathToken) {
    return <Navigate to={`/portal/sign-lease/${encodeURIComponent(pathToken)}`} replace />;
  }
  return <Navigate to={`/portal/sign-lease${location.search}`} replace />;
}

function AdminEntry() {
  const [, setAuthTick] = useState(0);
  const user = getCurrentUser('admin');
  const isStaff = !!(user?.is_staff || user?.is_superuser);
  if (isAuthenticated('admin') && isStaff) {
    return <App variant="admin" />;
  }
  return <AdminLoginPage onSuccess={() => setAuthTick((n) => n + 1)} />;
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Could not find root element to mount to');
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <BrowserRouter>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        {/* Site-root staff URLs (not under /portal) */}
        <Route path="/admin" element={<AdminEntry />} />
        <Route path="/manager/login" element={<PropertyManagerLoginPage />} />
        <Route path="/manager/signup" element={<PropertyManagerSignupPage />} />
        <Route path="/manager" element={<PropertyManagerView />} />

        {/* Also serve under /portal/* so Hostinger still works if root /admin|/manager miss */}
        <Route path="/portal/admin" element={<AdminEntry />} />
        <Route path="/portal/manager/login" element={<PropertyManagerLoginPage />} />
        <Route path="/portal/manager/signup" element={<PropertyManagerSignupPage />} />
        <Route path="/portal/manager" element={<PropertyManagerView />} />

        {/* Tenant / public portal under /portal */}
        <Route path="/portal/short-stays/:propertyId" element={<ShortStaysPublicPage />} />
        <Route path="/portal/short-stays" element={<ShortStaysPublicPage />} />
        <Route path="/portal/tenant" element={<TenantLoginPage />} />
        <Route path="/portal/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/portal/sign-lease/:token" element={<LeaseSigningPage />} />
        <Route path="/portal/sign-lease" element={<LeaseSigningPage />} />
        <Route path="/portal/complete-profile" element={<CompleteProfilePage />} />
        <Route path="/sign-lease/:token" element={<LegacySignLeaseRedirect />} />
        <Route path="/sign-lease" element={<LegacySignLeaseRedirect />} />
        <Route path="/portal/*" element={<App variant="portal" />} />
        <Route path="/portal" element={<App variant="portal" />} />

        {/* Default: send bare app hits to portal */}
        <Route path="*" element={<Navigate to="/portal" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  </React.StrictMode>
);

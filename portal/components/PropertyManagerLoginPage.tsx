import React, { useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { login, isAuthenticated, getCurrentUser, logout } from '../services/auth';
import { api } from '../services/api';
import NeelaLogo from './NeelaLogo';
import { Mail, Lock, Loader2, AlertCircle, Eye, EyeOff, ArrowLeft } from 'lucide-react';
import { SEO_PAGES, usePageMeta } from '../utils/seo';
import { isNetworkFailure } from '../utils/userFacingError';
import { wakeApi } from '../utils/wakeApi';

const PropertyManagerLoginPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState<0 | 1>(0);
  const navigate = useNavigate();

  usePageMeta(SEO_PAGES.managerLogin);

  useEffect(() => {
    void wakeApi();
    if (!isAuthenticated('manager')) return;
    const user = getCurrentUser('manager');
    if (user?.role === 'property_manager' && !user.is_staff && !user.is_superuser) {
      navigate('/manager', { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    if (!isLoading) {
      setLoadingPhase(0);
      return;
    }
    const t = window.setTimeout(() => setLoadingPhase(1), 10_000);
    return () => window.clearTimeout(t);
  }, [isLoading]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    void wakeApi();
    try {
      const response = await login(email, password, 'manager');
      if (
        response.user?.is_staff ||
        response.user?.is_superuser ||
        response.user?.role !== 'property_manager'
      ) {
        logout('manager');
        setError('Invalid email or password.');
        return;
      }
      // Warm manager profile before paint so dashboard doesn't flash empty → loaded.
      try {
        await api.getManagerMe();
      } catch {
        // Dashboard will retry; don't block sign-in.
      }
      navigate('/manager', { replace: true });
    } catch (err) {
      setError(
        isNetworkFailure(err)
          ? 'Please try again in a moment.'
          : err instanceof Error
            ? err.message
            : 'Something went wrong. Try again.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-teal-900 via-emerald-900 to-cyan-900 text-white relative overflow-hidden flex flex-col items-center justify-center px-3 py-[max(1rem,env(safe-area-inset-top))] sm:p-4">
      <div className="absolute inset-0 bg-[url('https://images.unsplash.com/photo-1560448204-e02f11c3d0e2?auto=format&fit=crop&w=2000&q=80')] opacity-20 bg-cover bg-center" aria-hidden />
      <div className="relative z-10 w-full max-w-md">
        <Link to="/portal" className="inline-flex items-center gap-2 min-h-[44px] text-white/90 hover:text-white font-medium mb-3 sm:mb-8 transition-colors">
          <ArrowLeft className="w-4 h-4" />
          Back to Home
        </Link>
        <div className="bg-white rounded-2xl sm:rounded-3xl shadow-xl shadow-slate-500/10 border border-slate-200/60 overflow-hidden">
          <div className="p-5 sm:p-8 border-b border-slate-100 bg-gradient-to-b from-emerald-50/90 to-white">
            <div className="flex flex-col items-center text-center gap-3 sm:gap-4 max-w-sm mx-auto">
              <NeelaLogo variant="full" size="lg" showGlow={false} />
              <div className="space-y-1 w-full">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  Property Manager Portal
                </h1>
                <p className="text-sm text-slate-500 font-medium">
                  Manage your assigned properties
                </p>
              </div>
            </div>
          </div>
          <form onSubmit={handleSubmit} className="p-6 sm:p-8 space-y-5">
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm flex gap-2">
                <AlertCircle className="w-5 h-5 flex-shrink-0" />
                {error}
              </div>
            )}
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">Email</label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="w-full pl-10 pr-4 py-3 border border-slate-200 rounded-xl bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 outline-none" placeholder="you@company.com" autoComplete="email" />
              </div>
            </div>
            <div>
              <label className="block text-sm font-semibold text-slate-700 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                <input type={showPassword ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} className="w-full pl-10 pr-12 py-3 border border-slate-200 rounded-xl bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 outline-none" placeholder="••••••••" autoComplete="current-password" />
                <button type="button" onClick={() => setShowPassword(!showPassword)} className="absolute right-0.5 top-1/2 -translate-y-1/2 w-10 h-10 inline-flex items-center justify-center text-slate-400 hover:text-slate-600">
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
              <div className="text-right">
                <Link to="/portal/forgot-password?from=manager" className="inline-flex min-h-[44px] items-center text-sm font-semibold text-indigo-600 hover:underline">
                  Forgot password?
                </Link>
              </div>
            </div>
            <button type="submit" disabled={isLoading} className="w-full py-3.5 bg-gradient-to-r from-emerald-600 to-teal-600 text-white font-bold rounded-xl shadow-lg hover:from-emerald-700 hover:to-teal-700 disabled:opacity-60 flex items-center justify-center gap-2">
              {isLoading ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  {loadingPhase === 0 ? 'Signing you in…' : 'Almost there…'}
                </>
              ) : (
                'Sign In'
              )}
            </button>
            <p className="text-center text-sm text-slate-500 pt-1">
              Need an account?{' '}
              <Link to="/manager/signup" className="font-semibold text-emerald-700 hover:text-emerald-800">
                Create account
              </Link>
            </p>
          </form>
        </div>
      </div>
    </div>
  );
};

export default PropertyManagerLoginPage;

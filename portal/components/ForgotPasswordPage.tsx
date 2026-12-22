import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Loader2, Mail, MailCheck } from 'lucide-react';
import NeelaLogo from './NeelaLogo';
import { requestPasswordReset } from '../services/auth';
import { usePageMeta } from '../utils/seo';
import { isNetworkFailure } from '../utils/userFacingError';

const LOGIN_PAGES: Record<string, string> = {
  admin: '/admin',
  manager: '/manager/login',
  tenant: '/portal/tenant',
};

const ForgotPasswordPage: React.FC = () => {
  const [params] = useSearchParams();
  const loginPage = LOGIN_PAGES[params.get('from') || ''] || LOGIN_PAGES.tenant;
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  usePageMeta({
    title: 'Forgot Password',
    description: 'Reset your Neela Capital portal password.',
    robots: 'noindex, nofollow',
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestPasswordReset(email.trim());
      setSent(true);
    } catch (err) {
      setError(
        isNetworkFailure(err)
          ? "We couldn't reach the server. Please try again in a moment."
          : err instanceof Error ? err.message : 'Something went wrong. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-gradient-to-br from-indigo-900 via-blue-900 to-indigo-900 flex flex-col items-center justify-center px-3 py-[max(1rem,env(safe-area-inset-top))] sm:p-4">
      <div className="w-full max-w-md">
        <Link to={loginPage} className="inline-flex items-center gap-2 min-h-[44px] text-white/90 hover:text-white font-medium mb-3 sm:mb-6">
          <ArrowLeft className="w-4 h-4" />
          Back to sign in
        </Link>
        <div className="bg-white rounded-2xl shadow-xl p-5 sm:p-8 text-slate-900">
          <div className="flex justify-center mb-5"><NeelaLogo variant="full" size="md" /></div>
          {sent ? (
            <div className="text-center" role="status">
              <MailCheck className="w-14 h-14 text-emerald-500 mx-auto mb-4" />
              <h1 className="text-xl font-bold mb-2">Check your email</h1>
              <p className="text-slate-600 text-sm break-words">
                If <strong>{email.trim()}</strong> has an account, a link to set a new password is on its way.
                It can take a few minutes. Look in your spam folder too.
              </p>
              <button type="button" onClick={() => setSent(false)} className="mt-5 min-h-[44px] text-sm font-semibold text-indigo-600 hover:underline">
                Use a different email
              </button>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-5">
              <div className="text-center">
                <h1 className="text-xl font-bold mb-1">Forgot your password?</h1>
                <p className="text-slate-600 text-sm">Enter your account email and we'll send you a link to set a new one.</p>
              </div>
              {error && <p role="alert" className="bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-xl text-sm">{error}</p>}
              <div>
                <label htmlFor="forgot-email" className="block text-sm font-bold text-slate-700 mb-2">Email address</label>
                <div className="relative">
                  <Mail className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-400" />
                  <input
                    id="forgot-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full pl-12 pr-4 py-3 border-2 border-slate-200 rounded-xl outline-none focus:ring-4 focus:ring-indigo-500/20 focus:border-indigo-500"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[48px] bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {busy && <Loader2 className="w-5 h-5 animate-spin" />}
                {busy ? 'Sending…' : 'Email me a link'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

export default ForgotPasswordPage;

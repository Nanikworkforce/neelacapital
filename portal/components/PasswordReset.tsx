import React, { useState, useEffect } from 'react';
import { Lock, CheckCircle, AlertCircle, Loader2, ArrowLeft } from 'lucide-react';
import { withBase } from '../utils/basePath';
import { getApiOrigin } from '../utils/apiOrigin';

interface PasswordResetProps {
  uidb64: string;
  token: string;
  /** Told which portal the person belongs to, so staff do not land on the tenant pages. */
  onSuccess?: (portal: 'admin' | 'manager' | 'tenant') => void;
}

const PasswordReset: React.FC<PasswordResetProps> = ({ uidb64, token, onSuccess }) => {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isVerifying, setIsVerifying] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isValid, setIsValid] = useState(false);
  const [userEmail, setUserEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    // Verify token on mount
    const verifyToken = async () => {
      try {
        const BASE_URL = getApiOrigin();
        const response = await fetch(`${BASE_URL}/accounts/verify-reset-token/`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ uidb64, token }),
        });

        if (response.ok) {
          const data = await response.json();
          setIsValid(true);
          setUserEmail(data.email || '');
        } else {
          const errorData = await response.json().catch(() => ({ error: 'Invalid or expired token' }));
          console.error('Token verification error:', errorData);
          setError(errorData.error || errorData.detail || 'Invalid or expired token');
          setIsValid(false);
        }
      } catch (error) {
        console.error('Token verification exception:', error);
        setError('Failed to verify token. Please try again.');
        setIsValid(false);
      } finally {
        setIsVerifying(false);
      }
    };

    verifyToken();
  }, [uidb64, token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // Validation
    if (password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setIsSubmitting(true);

    try {
      const BASE_URL = getApiOrigin();
      const response = await fetch(`${BASE_URL}/accounts/reset-password/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          uidb64,
          token,
          new_password: password,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        
        // If tokens are returned, store them for automatic login
        const portal: 'admin' | 'manager' | 'tenant' =
            data.user?.is_staff || data.user?.is_superuser
              ? 'admin'
              : data.user?.role === 'property_manager'
                ? 'manager'
                : 'tenant';
        if (data.access && data.refresh && data.user) {
          localStorage.setItem(`neela_${portal}_access_token`, data.access);
          localStorage.setItem(`neela_${portal}_refresh_token`, data.refresh);
          localStorage.setItem(`neela_${portal}_user_data`, JSON.stringify(data.user));
          localStorage.removeItem('access_token');
          localStorage.removeItem('refresh_token');
          localStorage.removeItem('user_data');
        }
        
        setSuccess(true);
        if (onSuccess) {
          onSuccess(portal);
        } else {
          window.location.href = withBase('/');
        }
      } else {
        const errorData = await response.json().catch(() => ({ error: 'Failed to reset password' }));
        console.error('Password reset error:', errorData);
        const errorMessage = errorData.error || errorData.detail || errorData.details?.[0] || 'Failed to reset password';
        setError(Array.isArray(errorMessage) ? errorMessage.join(', ') : errorMessage);
      }
    } catch (error) {
      setError('An error occurred. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isVerifying) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-3 sm:p-4">
        <div className="bg-white rounded-xl shadow-lg p-5 min-[360px]:p-6 sm:p-8 max-w-md w-full text-center">
          <Loader2 className="w-12 h-12 text-indigo-600 animate-spin mx-auto mb-4" />
          <p className="text-slate-600">Verifying reset token...</p>
        </div>
      </div>
    );
  }

  if (!isValid) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-3 sm:p-4">
        <div className="bg-white rounded-xl shadow-lg p-5 min-[360px]:p-6 sm:p-8 max-w-md w-full">
          <div className="text-center mb-6">
            <AlertCircle className="w-16 h-16 text-rose-500 mx-auto mb-4" />
            <h1 className="text-xl sm:text-2xl font-bold text-slate-800 mb-2">Invalid or Expired Link</h1>
            <p className="text-slate-600">{error || 'This password reset link is invalid or has expired.'}</p>
          </div>
          <a
            href={withBase('/forgot-password')}
            className="block w-full py-3 mb-3 bg-indigo-600 text-white font-bold rounded-lg hover:bg-indigo-700 text-center"
          >
            Send me a new link
          </a>
          <a
            href={withBase('/')}
            className="block w-full py-3 bg-black text-white font-bold rounded-lg hover:bg-neutral-900 text-center"
          >
            Return to Home
          </a>
        </div>
      </div>
    );
  }

  if (success) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-3 sm:p-4">
        <div className="bg-white rounded-xl shadow-lg p-5 min-[360px]:p-6 sm:p-8 max-w-md w-full text-center">
          <CheckCircle className="w-16 h-16 text-emerald-500 mx-auto mb-4" />
          <h1 className="text-xl sm:text-2xl font-bold text-slate-800 mb-2">Password Set Successfully!</h1>
          <p className="text-slate-600 mb-6">Taking you to your dashboard…</p>
          <Loader2 className="w-8 h-8 text-indigo-600 animate-spin mx-auto" aria-label="Loading" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-3 sm:p-4">
      <div className="bg-white rounded-xl shadow-lg p-5 min-[360px]:p-6 sm:p-8 max-w-md w-full">
        <div className="text-center mb-6">
          <div className="w-16 h-16 bg-indigo-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <Lock className="w-8 h-8 text-indigo-600" />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-800 mb-2">Set Your Password</h1>
          <p className="text-slate-600 break-words">Enter a new password for {userEmail}</p>
        </div>

        {error && (
          <div className="mb-4 bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-lg text-sm">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">New Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full p-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
              placeholder="Enter new password"
              required
              minLength={8}
            />
            <p className="text-xs text-slate-500 mt-1">Must be at least 8 characters</p>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Confirm Password</label>
            <input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full p-3 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
              placeholder="Confirm new password"
              required
              minLength={8}
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full py-3 bg-black text-white font-bold rounded-lg hover:bg-neutral-900 disabled:bg-neutral-500 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Resetting Password...
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                Reset Password
              </>
            )}
          </button>
        </form>

        <div className="mt-6 text-center">
          <a href={withBase('/')} className="text-sm text-slate-600 hover:text-slate-800 flex items-center justify-center gap-2">
            <ArrowLeft className="w-4 h-4" />
            Return to Home
          </a>
        </div>
      </div>
    </div>
  );
};

export default PasswordReset;


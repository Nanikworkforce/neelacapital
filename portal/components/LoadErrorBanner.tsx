import React, { useState } from 'react';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';

interface LoadErrorBannerProps {
  /** Plain names of what did not load, e.g. ["payments", "tenants"]. */
  failed: string[];
  onRetry: () => Promise<unknown> | void;
}

const joinNames = (names: string[]) =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** Says plainly that figures may be missing, instead of letting zeros pass for real numbers. */
const LoadErrorBanner: React.FC<LoadErrorBannerProps> = ({ failed, onRetry }) => {
  const [busy, setBusy] = useState(false);
  if (failed.length === 0) return null;
  return (
    <div
      role="alert"
      className="mb-4 flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900"
    >
      <AlertCircle className="w-5 h-5 shrink-0 text-amber-600" />
      <p className="flex-1 min-w-0">
        <strong>We couldn't load your {joinNames(failed)}.</strong>{' '}
        Numbers on this page may be missing or out of date.
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onRetry();
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
      >
        {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
        Try again
      </button>
    </div>
  );
};

export default LoadErrorBanner;

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, Loader2, RotateCcw } from 'lucide-react';
import { api } from '../services/api';
import { Tenant } from '../types';
import { formatDateMMDDYYYY } from '../utils/date';
import { formatTenantPropertyLabel } from '../utils/propertyLabel';
import LoadErrorBanner from './LoadErrorBanner';

interface ArchivedTenantsProps {
  onRestored?: () => Promise<void> | void;
}

/** People taken off the lists. Their payments, leases and requests are all still on file. */
const ArchivedTenants: React.FC<ArchivedTenantsProps> = ({ onRestored }) => {
  const [rows, setRows] = useState<Tenant[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await api.getTenants({ archived: true }));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async (tenant: Tenant) => {
    setBusyId(tenant.id);
    setError(null);
    try {
      await api.restoreTenant(tenant.id);
      await load();
      await onRestored?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not restore this tenant.');
    } finally {
      setBusyId(null);
    }
  };

  if (failed) return <LoadErrorBanner failed={['archived tenants']} onRetry={load} />;

  return (
    <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
      <p className="px-4 py-3 text-sm text-slate-600 bg-slate-50 border-b border-slate-200">
        Archived people are hidden from your lists and are not billed. Their payment history and documents are kept.
      </p>
      {error && <p role="alert" className="px-4 py-3 text-sm text-rose-700 bg-rose-50">{error}</p>}
      {rows === null ? (
        <div className="p-10 text-center"><Loader2 className="w-6 h-6 mx-auto animate-spin text-indigo-600" aria-label="Loading" /></div>
      ) : rows.length === 0 ? (
        <div className="p-10 text-center text-slate-500 text-sm">
          <Archive className="w-10 h-10 mx-auto mb-3 text-slate-300" />
          Nobody is archived.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((t) => (
            <li key={t.id} className="flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900 break-words">{t.name}</p>
                <p className="text-xs text-slate-500 break-words">
                  {[formatTenantPropertyLabel(t), t.status, t.archivedAt && `archived ${formatDateMMDDYYYY(t.archivedAt)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                disabled={busyId !== null}
                onClick={() => void restore(t)}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-200 px-4 text-sm font-semibold text-indigo-600 hover:bg-indigo-50 disabled:opacity-60"
              >
                {busyId === t.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <RotateCcw className="w-4 h-4" />}
                Restore
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default ArchivedTenants;

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle, CreditCard, Loader2, RefreshCw } from 'lucide-react';
import { api, OnlinePaymentSummary } from '../services/api';
import { formatDateMMDDYYYY } from '../utils/date';

const money = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const RETURN_MESSAGES: Record<string, string> = {
  done: 'Thank you. Card payments show up within a minute. Bank payments take about 4 business days to clear.',
  autopay: 'Your payment method was saved. Autopay turns on within a minute.',
  cancelled: 'Nothing was charged.',
};

/** Card and bank payments on Stripe's page. Renders nothing until the office switches them on. */
const PayOnlinePanel: React.FC = () => {
  const [data, setData] = useState<OnlinePaymentSummary | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [autopay, setAutopay] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returned] = useState(() => new URLSearchParams(window.location.search).get('online_payment') || '');

  const load = useCallback(async () => {
    try {
      const next = await api.getOnlinePayments();
      setData(next);
      if (next.enabled) {
        const ids = next.charges.map((c) => String(c.id));
        if (Number(next.moveInAmount) > 0) ids.push('move-in');
        setPicked(new Set(ids));
      }
      setError(null);
    } catch {
      setError("We couldn't load online payments. Please try again.");
    }
  }, []);

  useEffect(() => {
    void load();
    if (!returned) return;
    // Otherwise a refresh next week would thank them again.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    // The confirmation reaches the server a moment after Stripe sends the person back here.
    const again = window.setTimeout(() => void load(), 6000);
    return () => window.clearTimeout(again);
  }, [load, returned]);

  if (!data) {
    return error ? (
      <div role="alert" className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 flex items-center justify-between gap-3">
        {error}
        <button type="button" onClick={() => void load()} className="min-h-[44px] px-3 font-semibold inline-flex items-center gap-2"><RefreshCw className="w-4 h-4" />Try again</button>
      </div>
    ) : null;
  }
  if (!data.enabled) return null;

  const rows = [
    ...data.charges.map((c) => ({ key: String(c.id), label: c.label, amount: Number(c.amount), due: c.due })),
    ...(Number(data.moveInAmount) > 0
      ? [{ key: 'move-in', label: 'Move-in balance', amount: Number(data.moveInAmount), due: '' }]
      : []),
  ];
  const total = rows.filter((r) => picked.has(r.key)).reduce((sum, r) => sum + r.amount, 0);

  const run = async (action: () => Promise<string | null | void>) => {
    setBusy(true);
    setError(null);
    try {
      const url = await action();
      if (url) {
        window.location.assign(url);
        return;
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Nothing was charged.');
    }
    setBusy(false);
  };

  return (
    <section aria-label="Pay online" className="mb-6 bg-white rounded-xl sm:rounded-2xl shadow-lg border border-indigo-200 p-4 sm:p-6">
      <h3 className="font-bold text-gray-900 text-lg flex items-center gap-2">
        <CreditCard className="w-5 h-5 text-indigo-600" />
        Pay online
      </h3>
      <p className="text-sm text-gray-600 mt-1">Pay by card or bank account on Stripe's secure page.</p>

      {RETURN_MESSAGES[returned] && (
        <p role="status" className="mt-3 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-900">{RETURN_MESSAGES[returned]}</p>
      )}
      {data.processing.map((p) => (
        <p key={p.started} className="mt-3 rounded-lg bg-blue-50 border border-blue-200 px-3 py-2 text-sm text-blue-900">
          Your bank payment of {money(Number(p.amount))} is on its way. Banks take about 4 business days.
        </p>
      ))}
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-800">{error}</p>}

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-gray-600 flex items-center gap-2"><CheckCircle className="w-4 h-4 text-emerald-600" />You have nothing to pay right now.</p>
      ) : (
        <>
          <ul className="mt-4 divide-y divide-gray-100 border border-gray-200 rounded-xl">
            {rows.map((r) => (
              <li key={r.key}>
                <label className="flex items-center gap-3 px-3 py-3 min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={picked.has(r.key)}
                    onChange={() => setPicked((prev) => {
                      const next = new Set(prev);
                      if (!next.delete(r.key)) next.add(r.key);
                      return next;
                    })}
                    className="w-5 h-5 accent-indigo-600"
                  />
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold text-gray-900 text-sm break-words">{r.label}</span>
                    {r.due && <span className="block text-xs text-gray-500">Due {formatDateMMDDYYYY(r.due)}</span>}
                  </span>
                  <span className="font-bold text-gray-900 text-sm">{money(r.amount)}</span>
                </label>
              </li>
            ))}
          </ul>
          {!data.autopay.enabled && (
            <label className="mt-3 flex items-start gap-3 text-sm text-gray-700 cursor-pointer min-h-[44px]">
              <input type="checkbox" checked={autopay} onChange={(e) => setAutopay(e.target.checked)} className="mt-0.5 w-5 h-5 accent-indigo-600 shrink-0" />
              Save this payment method and pay my monthly rent automatically on its due date. I can turn this off at any time.
            </label>
          )}
          <button
            type="button"
            disabled={busy || total <= 0}
            onClick={() => void run(() => api.startOnlinePayment({
              chargeIds: [...picked].filter((k) => k !== 'move-in').map(Number),
              includeMoveIn: picked.has('move-in'),
              useForAutopay: autopay && !data.autopay.enabled,
            }))}
            className="mt-4 w-full min-h-[48px] rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            {total > 0 ? `Pay ${money(total)}` : 'Choose what to pay'}
          </button>
        </>
      )}

      <div className="mt-5 pt-4 border-t border-gray-100">
        <p className="font-semibold text-gray-900 text-sm">
          Autopay is {data.autopay.enabled ? 'on' : 'off'}
          {data.autopay.enabled && data.autopay.method ? ` · ${data.autopay.method}` : ''}
        </p>
        {data.autopay.problem && <p className="mt-1 text-sm text-rose-700">{data.autopay.problem}</p>}
        {data.autopay.enabled ? (
          <>
            <p className="mt-1 text-xs text-gray-500">Your monthly rent is charged on its due date. Late fees and other charges are never charged automatically.</p>
            {confirmStop ? (
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" disabled={busy} onClick={() => { setConfirmStop(false); void run(() => api.stopAutopay()); }} className="min-h-[44px] px-4 rounded-lg bg-rose-600 text-white text-sm font-semibold">Yes, turn off</button>
                <button type="button" onClick={() => setConfirmStop(false)} className="min-h-[44px] px-4 rounded-lg border border-gray-300 text-sm font-semibold text-gray-700">Keep it on</button>
              </div>
            ) : (
              <button type="button" disabled={busy} onClick={() => setConfirmStop(true)} className="min-h-[44px] text-sm font-semibold text-rose-700 hover:underline">Turn off autopay</button>
            )}
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => void run(() => api.startAutopay())} className="min-h-[44px] text-sm font-semibold text-indigo-600 hover:underline">
            Set up autopay for monthly rent
          </button>
        )}
      </div>
    </section>
  );
};

export default PayOnlinePanel;

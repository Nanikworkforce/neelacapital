import React, { useEffect, useState } from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import { api, ScreeningState } from '../services/api';
import { formatDateMMDDYYYY } from '../utils/date';

/** Credit and background check, run by an outside screening company. */
const ScreeningPanel: React.FC<{ tenantId: string }> = ({ tenantId }) => {
  const [data, setData] = useState<ScreeningState | null>(null);
  const [score, setScore] = useState('');
  const [result, setResult] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setData(null);
    setError(null);
    setScore('');
    setResult('');
    setNotes('');
    api.getScreening(tenantId)
      .then((d) => { if (current) setData(d); })
      .catch(() => { if (current) setError('Screening details did not load.'); });
    return () => { current = false; };
  }, [tenantId]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setData(await api.getScreening(tenantId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const waiting = data?.requests.find((r) => r.status === 'sent');

  return (
    <section aria-label="Credit and background check">
      <h4 className="font-bold text-slate-800 mb-3 flex items-center gap-2"><ShieldCheck className="w-4 h-4" /> Credit and background check</h4>
      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3 text-sm">
        {error && <p role="alert" className="text-rose-700">{error}</p>}
        {!data ? (!error && <Loader2 className="w-4 h-4 animate-spin text-slate-400" />) : (
          <>
            {!data.enabled && data.requests.length === 0 && (
              <p className="text-slate-500">Not set up yet. It needs an account with a screening company.</p>
            )}
            {data.requests.map((r) => (
              <div key={r.id} className="border-b border-slate-100 pb-2 last:border-0">
                <p className="font-medium text-slate-800">
                  {r.provider} · {r.status === 'sent' ? 'Waiting for the applicant' : r.status === 'completed' ? 'Completed' : 'Cancelled'}
                </p>
                <p className="text-xs text-slate-500">Sent {formatDateMMDDYYYY(r.requestedAt)}</p>
                {r.status === 'completed' && (
                  <p className="text-slate-700 mt-1">
                    Credit score: <strong>{r.creditScore ?? 'Not given'}</strong> · Background: <strong>{r.backgroundResult}</strong>
                    {r.notes && <span className="block text-slate-500 whitespace-pre-wrap break-words">{r.notes}</span>}
                  </p>
                )}
              </div>
            ))}
            {waiting ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => api.saveScreeningResult(waiting.id, { creditScore: score, backgroundResult: result, notes }));
                }}
                className="space-y-2"
              >
                <p className="font-semibold text-slate-700">Record the result</p>
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                  <label className="text-xs text-slate-500">Credit score (optional)
                    <input type="number" min={300} max={850} value={score} onChange={(e) => setScore(e.target.value)} className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
                  </label>
                  <label className="text-xs text-slate-500">Background check
                    <select required value={result} onChange={(e) => setResult(e.target.value)} className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800">
                      <option value="">Choose</option>
                      <option value="Clear">Clear</option>
                      <option value="Flagged">Flagged</option>
                    </select>
                  </label>
                </div>
                <label className="block text-xs text-slate-500">Notes (optional)
                  <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={busy} className="min-h-[44px] px-4 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50">Save result</button>
                  <button type="button" disabled={busy} onClick={() => void run(() => api.cancelScreening(waiting.id))} className="min-h-[44px] px-4 rounded-lg border border-slate-300 font-semibold text-slate-700">Cancel request</button>
                </div>
              </form>
            ) : data.enabled && (
              <button type="button" disabled={busy} onClick={() => void run(() => api.requestScreening(tenantId))} className="min-h-[44px] px-4 rounded-lg bg-indigo-600 text-white font-semibold disabled:opacity-50">
                {busy ? 'Sending…' : `Email the ${data.provider} link`}
              </button>
            )}
            {(data.enabled || data.requests.length > 0) && (
              <p className="text-xs text-slate-500">If a report leads you to decline someone, the law requires you to send them an adverse action notice. Your screening company can provide one.</p>
            )}
          </>
        )}
      </div>
    </section>
  );
};

export default ScreeningPanel;

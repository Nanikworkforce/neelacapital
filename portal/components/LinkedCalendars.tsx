import React, { useEffect, useState } from 'react';
import { Copy, Link2, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { api, PropertyCalendars } from '../services/api';
import { formatDateTime } from '../utils/date';

/** Links a short-stay property to Airbnb (or Vrbo and others) in both directions. */
const LinkedCalendars: React.FC<{ propertyId: string; onSynced: () => void }> = ({ propertyId, onSynced }) => {
  const [data, setData] = useState<PropertyCalendars | null>(null);
  const [name, setName] = useState('Airbnb');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    setData(null);
    setError(null);
    setRemoving(null);
    if (propertyId) {
      api.getPropertyCalendars(propertyId)
        .then((d) => { if (current) setData(d); })
        .catch(() => { if (current) setError('Linked calendars did not load. Please refresh the page.'); });
    }
    return () => { current = false; };
  }, [propertyId]);

  const run = async (action: () => Promise<PropertyCalendars>) => {
    setBusy(true);
    setError(null);
    try {
      setData(await action());
      onSynced();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Please try again.');
      return false;
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  const copy = async () => {
    if (!data) return;
    try {
      await navigator.clipboard.writeText(data.exportUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Copying is blocked in this browser. Select the address and copy it by hand.');
    }
  };

  return (
    <section aria-label="Airbnb and other calendars" className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 min-w-0">
      <h3 className="font-bold text-slate-800 mb-1 flex items-center gap-2"><Link2 className="w-4 h-4" /> Airbnb and other calendars</h3>
      <p className="text-sm text-slate-500 mb-4">Do both steps for each site, so a booking in one place blocks the other.</p>
      {error && <p role="alert" className="mb-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-800">{error}</p>}
      {!data ? (!error && <Loader2 className="w-5 h-5 animate-spin text-slate-400" />) : (
        <>
          <p className="text-sm font-semibold text-slate-700 mb-2">1. Bring their bookings here</p>
          {data.calendars.length > 0 && (
            <ul className="space-y-2 mb-3">
              {data.calendars.map((c) => (
                <li key={c.id} className="p-3 bg-slate-50 rounded-lg text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 break-words">{c.name}</p>
                      <p className="text-xs text-slate-500">{c.lastSyncedAt ? `Updated ${formatDateTime(c.lastSyncedAt)}` : 'Not updated yet'}</p>
                    </div>
                    <div className="flex shrink-0">
                      <button type="button" disabled={busy} aria-label={`Update ${c.name} now`} title="Update now" onClick={() => void run(() => api.syncPropertyCalendar(propertyId, c.id))} className="w-11 h-11 flex items-center justify-center rounded-lg text-indigo-600 hover:bg-indigo-50 disabled:opacity-50"><RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /></button>
                      <button type="button" disabled={busy} aria-label={`Unlink ${c.name}`} title="Unlink" onClick={() => setRemoving(c.id)} className="w-11 h-11 flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-50"><Trash2 className="w-4 h-4" /></button>
                    </div>
                  </div>
                  {c.error && <p className="mt-1 text-xs text-rose-700">Last update failed: {c.error} The dates from before are still blocked.</p>}
                  {removing === c.id && (
                    <div className="mt-2">
                      <p className="text-xs text-slate-700">Unlink {c.name}? Dates it blocked will open up again here.</p>
                      <div className="flex gap-2 mt-2">
                        <button type="button" disabled={busy} onClick={() => void run(() => api.unlinkPropertyCalendar(propertyId, c.id))} className="min-h-[44px] px-3 rounded-lg bg-rose-600 text-white text-sm font-semibold">Unlink</button>
                        <button type="button" onClick={() => setRemoving(null)} className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-semibold">Keep</button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => api.linkPropertyCalendar(propertyId, name.trim(), url.trim()))) setUrl('');
            }}
            className="space-y-2"
          >
            <label className="block text-xs text-slate-500">
              Site
              <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
            </label>
            <label className="block text-xs text-slate-500">
              Its calendar export link
              <input required type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.airbnb.com/calendar/ical/..." className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800" />
            </label>
            <button type="submit" disabled={busy} className="w-full min-h-[44px] bg-slate-800 text-white text-sm font-bold rounded-lg hover:bg-slate-900 disabled:opacity-50">Link calendar</button>
          </form>

          <p className="text-sm font-semibold text-slate-700 mt-5 mb-1">2. Send our bookings there</p>
          <p className="text-xs text-slate-500 mb-2">Paste this address into the site's "Import calendar" box. It shows dates only, never guest names. Keep it private.</p>
          <div className="flex gap-2">
            <input readOnly aria-label="Our calendar address" value={data.exportUrl} onFocus={(e) => e.target.select()} className="flex-1 min-w-0 border border-slate-300 bg-slate-50 rounded-lg px-3 py-2 text-xs font-mono" />
            <button type="button" onClick={() => void copy()} className="min-h-[44px] px-3 rounded-lg border border-slate-300 text-sm font-semibold inline-flex items-center gap-1"><Copy className="w-4 h-4" />{copied ? 'Copied' : 'Copy'}</button>
          </div>
          <p className="text-xs text-slate-500 mt-3">We check their calendar about every 20 minutes and again right before accepting a booking. Airbnb reads ours on its own schedule, often every few hours, so a short gap remains.</p>
        </>
      )}
    </section>
  );
};

export default LinkedCalendars;

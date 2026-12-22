import React, { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { api, TextReminders } from '../services/api';

/** The resident's own yes or no to texts. Hidden until the office switches texts on. */
const TextRemindersCard: React.FC = () => {
  const [state, setState] = useState<TextReminders | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getTextReminders().then(setState).catch(() => setState(null));
  }, []);

  if (!state?.enabled) return null;

  const change = async (optedIn: boolean) => {
    setBusy(true);
    setError(null);
    try {
      setState(await api.setTextReminders(optedIn));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Text reminders" className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 sm:p-5">
      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={state.optedIn}
          disabled={busy}
          onChange={(e) => void change(e.target.checked)}
          className="mt-1 w-5 h-5 accent-indigo-600 shrink-0"
        />
        <span className="min-w-0">
          <span className="font-bold text-gray-900 flex items-center gap-2"><MessageSquare className="w-4 h-4 text-indigo-600" />Text me reminders</span>
          <span className="block text-sm text-gray-600 mt-1">
            Get texts from Neela Capital about rent due dates and maintenance visits
            {state.phone ? <> at <strong className="whitespace-nowrap">{state.phone}</strong></> : null}. Usually 1 to 4 a month.
            Message and data rates may apply. Reply STOP at any time. You don't need to agree to this to rent from us.
          </span>
        </span>
      </label>
      {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
    </section>
  );
};

export default TextRemindersCard;

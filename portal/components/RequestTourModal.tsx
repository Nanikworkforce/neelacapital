import React, { useEffect, useMemo, useState } from 'react';
import { Listing } from '../types';
import { api } from '../services/api';
import { CalendarDays, Loader2, X } from 'lucide-react';
import ViewportPortal from './ViewportPortal';

type Slot = { date: string; time: string };
type TourType = 'in_person' | 'virtual';

const emptySlot = (): Slot => ({ date: '', time: '' });

function slotToIso(slot: Slot): string | null {
  if (!slot.date || !slot.time) return null;
  const d = new Date(`${slot.date}T${slot.time}:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function formatSlotLabel(slot: Slot): string {
  if (!slot.date || !slot.time) return '';
  const d = new Date(`${slot.date}T${slot.time}:00`);
  if (Number.isNaN(d.getTime())) return `${slot.date} ${slot.time}`;
  return d.toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface RequestTourModalProps {
  listing: Listing;
  onClose: () => void;
}

export const RequestTourModal: React.FC<RequestTourModalProps> = ({ listing, onClose }) => {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const [tourType, setTourType] = useState<TourType>('in_person');
  const [slots, setSlots] = useState<Slot[]>([emptySlot(), emptySlot(), emptySlot()]);
  const [textsEnabled, setTextsEnabled] = useState(false);
  const [smsOptIn, setSmsOptIn] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    api.getTextsEnabled().then(setTextsEnabled).catch(() => {});
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const filledSlots = useMemo(
    () => slots.filter((s) => s.date && s.time),
    [slots],
  );

  const updateSlot = (index: number, patch: Partial<Slot>) => {
    setSlots((prev) => prev.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!firstName.trim() || !lastName.trim()) {
      setError('Please enter your first and last name.');
      return;
    }
    if (!email.trim()) {
      setError('Email is required.');
      return;
    }
    if (filledSlots.length === 0) {
      setError('Add at least one preferred date and time.');
      return;
    }

    const preferredLabels = filledSlots.map(formatSlotLabel);
    const typeLabel = tourType === 'virtual' ? 'Virtual tour' : 'In-person tour';
    const messageParts = [
      `Tour request for: ${listing.address || listing.title}`,
      `Property ID: ${listing.id}`,
      `Tour type: ${typeLabel}`,
      '',
      'Preferred times:',
      ...preferredLabels.map((label, i) => `${i + 1}. ${label}`),
    ];
    if (note.trim()) {
      messageParts.push('', `Note: ${note.trim()}`);
    }

    const followUps = filledSlots
      .map(slotToIso)
      .filter((v): v is string => Boolean(v))
      .sort();

    setSubmitting(true);
    try {
      await api.createInquiry({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
        message: messageParts.join('\n'),
        source: 'portal',
        propertyAddress: listing.address || listing.title,
        propertyId: listing.id,
        leadCategory: 'tour',
        tourType,
        preferredTimes: preferredLabels,
        followUpAt: followUps[0],
        nextAction: 'Confirm tour time',
        smsOptIn: smsOptIn && Boolean(phone.trim()),
      });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send tour request. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ViewportPortal>
      <div
        className="fixed inset-0 z-[210] flex items-stretch sm:items-center justify-center bg-black/50 p-0 sm:p-4"
        style={{ position: 'fixed', inset: 0 }}
        onClick={onClose}
      >
        <div
          className="bg-white w-full sm:max-w-lg rounded-none sm:rounded-2xl shadow-2xl h-[100dvh] sm:h-auto sm:max-h-[92dvh] overflow-y-auto overscroll-contain"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="request-tour-title"
        >
          <div className="sticky top-0 z-10 bg-white px-4 sm:p-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))] border-b border-slate-100 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-indigo-600 mb-1">
                <CalendarDays className="w-3.5 h-3.5" />
                Request a tour
              </div>
              <h3 id="request-tour-title" className="text-lg font-bold text-slate-900 break-words">
                {listing.title}
              </h3>
              <p className="text-sm text-slate-600 mt-0.5 break-words">{listing.address}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-11 h-11 -mr-2 -mt-1 shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-50"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {done ? (
            <div className="p-4 sm:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4">
              <p className="text-slate-800 font-semibold text-base">Tour request received</p>
              <p className="text-sm text-slate-600 leading-relaxed">
                Your tour request has been received. We&apos;ll contact you to confirm your appointment.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[48px] py-3 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700"
              >
                Done
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="px-4 pt-4 sm:px-5 sm:pt-5 space-y-4">
              <fieldset>
                <legend className="text-xs font-semibold text-slate-600 mb-2">Tour type</legend>
                <div className="grid grid-cols-2 gap-2">
                  <label className={`flex items-center justify-center gap-2 rounded-xl border-2 px-3 py-2.5 min-h-[44px] text-sm font-semibold cursor-pointer ${
                    tourType === 'in_person' ? 'border-indigo-500 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-600'
                  }`}>
                    <input
                      type="radio"
                      name="tourType"
                      className="sr-only"
                      checked={tourType === 'in_person'}
                      onChange={() => setTourType('in_person')}
                    />
                    In-person
                  </label>
                  <label className={`flex items-center justify-center gap-2 rounded-xl border-2 px-3 py-2.5 min-h-[44px] text-sm font-semibold cursor-pointer ${
                    tourType === 'virtual' ? 'border-indigo-500 bg-indigo-50 text-indigo-800' : 'border-slate-200 text-slate-600'
                  }`}>
                    <input
                      type="radio"
                      name="tourType"
                      className="sr-only"
                      checked={tourType === 'virtual'}
                      onChange={() => setTourType('virtual')}
                    />
                    Virtual
                  </label>
                </div>
              </fieldset>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-600">
                  First name
                  <input
                    required
                    autoComplete="given-name"
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                  />
                </label>
                <label className="text-xs font-semibold text-slate-600">
                  Last name
                  <input
                    required
                    autoComplete="family-name"
                    className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                  />
                </label>
              </div>
              <label className="block text-xs font-semibold text-slate-600">
                Email
                <input
                  required
                  type="email"
                  autoComplete="email"
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-600">
                Phone <span className="font-normal text-slate-400">(optional)</span>
                <input
                  type="tel"
                  autoComplete="tel"
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>
              {textsEnabled && phone.trim() && (
                <label className="flex items-start gap-3 text-xs text-slate-600 cursor-pointer min-h-[44px]">
                  <input type="checkbox" checked={smsOptIn} onChange={(e) => setSmsOptIn(e.target.checked)} className="mt-0.5 w-5 h-5 accent-indigo-600 shrink-0" />
                  Text me a reminder about this tour. Message and data rates may apply. Reply STOP to opt out.
                </label>
              )}

              <div>
                <p className="text-xs font-semibold text-slate-600 mb-2">
                  Preferred times <span className="font-normal text-slate-400">(up to 3)</span>
                </p>
                <div className="space-y-2">
                  {slots.map((slot, index) => (
                    <div key={index} className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-2">
                      <input
                        type="date"
                        aria-label={`Preferred date ${index + 1}`}
                        className="w-full min-w-0 border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                        value={slot.date}
                        onChange={(e) => updateSlot(index, { date: e.target.value })}
                      />
                      <input
                        type="time"
                        aria-label={`Preferred time ${index + 1}`}
                        className="w-full min-w-0 border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                        value={slot.time}
                        onChange={(e) => updateSlot(index, { time: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <label className="block text-xs font-semibold text-slate-600">
                Note <span className="font-normal text-slate-400">(optional)</span>
                <textarea
                  rows={3}
                  className="mt-1 w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 resize-y"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Anything we should know before the visit"
                />
              </label>

              {error && (
                <div className="rounded-lg bg-red-50 text-red-700 text-sm px-3 py-2.5">{error}</div>
              )}

              <div className="sticky bottom-0 -mx-4 sm:-mx-5 px-4 sm:px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-5 bg-white border-t border-slate-100">
              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[48px] py-3.5 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-700 disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Sending…
                  </>
                ) : (
                  'Send tour request'
                )}
              </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </ViewportPortal>
  );
};

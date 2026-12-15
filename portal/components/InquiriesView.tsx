import React, { useEffect, useState } from 'react';
import { Inquiry, PropertyManagerProfile } from '../types';
import { api } from '../services/api';
import { MessageSquare, Search, Mail, Loader2, Archive, Eye, Inbox, CalendarCheck, X } from 'lucide-react';
import { formatDateMMDDYYYY, formatDateTime } from '../utils/date';
import { useOnLiveChange } from '../utils/useLiveChanges';

const statusStyles: Record<string, string> = {
  new: 'bg-amber-100 text-amber-800',
  read: 'bg-sky-100 text-sky-800',
  archived: 'bg-slate-100 text-slate-600',
};

const tourStatusStyles: Record<string, string> = {
  new: 'bg-amber-100 text-amber-800',
  reviewing: 'bg-sky-100 text-sky-800',
  awaiting_response: 'bg-violet-100 text-violet-800',
  confirmed: 'bg-emerald-100 text-emerald-800',
  rescheduled: 'bg-orange-100 text-orange-800',
  completed: 'bg-slate-200 text-slate-700',
  cancelled: 'bg-rose-100 text-rose-800',
};

const tourStatusLabels: Record<string, string> = {
  new: 'New',
  reviewing: 'Reviewing',
  awaiting_response: 'Awaiting response',
  confirmed: 'Confirmed',
  rescheduled: 'Rescheduled',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const sourceLabels: Record<string, string> = {
  website: 'Main Website',
  portal: 'Portal',
  lease_signing: 'Lease question',
  zillow: 'Zillow',
  referral: 'Referral',
  other: 'Other',
};

type InquiryBucket = 'lease_questions' | 'leads';

const isLeaseQuestion = (item: Inquiry) =>
  item.source === 'lease_signing' || item.leadCategory === 'lease_question';

const isTourRequest = (item: Inquiry) => item.leadCategory === 'tour';

const toLocalInputValue = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const addOneHourLocal = (localValue: string) => {
  if (!localValue) return '';
  const d = new Date(localValue);
  if (Number.isNaN(d.getTime())) return '';
  d.setHours(d.getHours() + 1);
  return toLocalInputValue(d.toISOString());
};

const InquiriesView: React.FC<{ onUnreadCountChange?: (count: number) => void }> = ({
  onUnreadCountChange,
}) => {
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [sourceFilter, setSourceFilter] = useState<string>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [bucket, setBucket] = useState<InquiryBucket>('lease_questions');
  const [selected, setSelected] = useState<Inquiry | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmStart, setConfirmStart] = useState('');
  const [confirmEnd, setConfirmEnd] = useState('');
  const [confirmTourType, setConfirmTourType] = useState<'in_person' | 'virtual'>('in_person');
  const [confirmAssignee, setConfirmAssignee] = useState('');
  const [confirmNotes, setConfirmNotes] = useState('');
  const [confirmMessage, setConfirmMessage] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [managers, setManagers] = useState<PropertyManagerProfile[]>([]);

  const reportUnread = (rows: Inquiry[]) => {
    const count = rows.filter((i) => i.status === 'new').length;
    onUnreadCountChange?.(count);
  };

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getInquiries();
      setInquiries(data);
      reportUnread(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load inquiries');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    api.getPropertyManagers().then(setManagers).catch(() => setManagers([]));
  }, []);

  useOnLiveChange(['inquiries'], () => {
    api.getInquiries().then((data) => {
      setInquiries(data);
      reportUnread(data);
    }).catch(() => {});
  });

  const applyInquiryUpdate = (updated: Inquiry) => {
    setInquiries((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
    setSelected(updated);
  };

  const openConfirmModal = (item: Inquiry) => {
    const start = toLocalInputValue(item.confirmedStartsAt || item.followUpAt);
    setConfirmStart(start);
    setConfirmEnd(toLocalInputValue(item.confirmedEndsAt) || addOneHourLocal(start));
    setConfirmTourType(item.tourType === 'virtual' ? 'virtual' : 'in_person');
    setConfirmAssignee(item.assignedToId || '');
    setConfirmNotes(item.tourInternalNotes || '');
    setConfirmMessage(null);
    setConfirmOpen(true);
  };

  const leaseQuestions = inquiries.filter(isLeaseQuestion);
  const leadInquiries = inquiries.filter((item) => !isLeaseQuestion(item));
  const bucketRows = bucket === 'lease_questions' ? leaseQuestions : leadInquiries;
  const leaseNewCount = leaseQuestions.filter((i) => i.status === 'new').length;
  const leadNewCount = leadInquiries.filter((i) => i.status === 'new').length;

  const filtered = bucketRows.filter((item) => {
    const haystack = `${item.firstName} ${item.lastName} ${item.email} ${item.message} ${item.propertyAddress}`.toLowerCase();
    const matchesSearch = haystack.includes(searchTerm.toLowerCase());
    const matchesStatus = statusFilter === 'All' || item.status === statusFilter;
    const matchesSource =
      bucket === 'lease_questions'
        ? true
        : sourceFilter === 'All' || item.source === sourceFilter;
    const matchesCategory =
      bucket === 'lease_questions' || categoryFilter === 'All'
        ? true
        : categoryFilter === 'tour'
          ? isTourRequest(item)
          : item.leadCategory === categoryFilter;
    return matchesSearch && matchesStatus && matchesSource && matchesCategory;
  });

  const updateStatus = async (id: string, status: Inquiry['status']) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.updateInquiry(id, { status });
      setInquiries((prev) => {
        const next = prev.map((i) => (i.id === id ? updated : i));
        reportUnread(next);
        return next;
      });
      if (selected?.id === id) setSelected(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update inquiry');
    } finally {
      setSaving(false);
    }
  };

  const openInquiry = async (item: Inquiry) => {
    setSelected(item);
    setConfirmMessage(null);
    setCancelReason('');
    setConfirmOpen(false);
    if (item.status === 'new') {
      await updateStatus(item.id, 'read');
    }
  };

  const confirmShowing = async (force = false) => {
    if (!selected) return;
    if (!confirmStart) {
      setError('Pick a confirmed start date and time.');
      return;
    }
    const starts = new Date(confirmStart);
    if (Number.isNaN(starts.getTime())) {
      setError('Invalid start date/time.');
      return;
    }
    const ends = confirmEnd ? new Date(confirmEnd) : new Date(starts.getTime() + 60 * 60 * 1000);
    if (Number.isNaN(ends.getTime()) || ends <= starts) {
      setError('End time must be after start time.');
      return;
    }
    setSaving(true);
    setError(null);
    setConfirmMessage(null);
    try {
      const updated = await api.confirmTour(selected.id, {
        startsAt: starts.toISOString(),
        endsAt: ends.toISOString(),
        tourType: confirmTourType,
        assignedTo: confirmAssignee || null,
        notes: confirmNotes.trim() || undefined,
        force,
      });
      applyInquiryUpdate(updated);
      setConfirmOpen(false);
      setConfirmMessage(
        updated.tourStatus === 'rescheduled'
          ? 'Tour rescheduled. Visitor and staff were emailed.'
          : 'Tour confirmed. Visitor and staff were emailed.',
      );
    } catch (e: any) {
      if (e?.conflict) {
        const ok = window.confirm(
          `${e.message || 'Scheduling conflict.'}\n\nConfirm anyway?`,
        );
        if (ok) {
          setSaving(false);
          await confirmShowing(true);
          return;
        }
      }
      setError(e instanceof Error ? e.message : 'Failed to confirm showing');
    } finally {
      setSaving(false);
    }
  };

  const cancelTour = async () => {
    if (!selected) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await api.cancelTour(selected.id, cancelReason.trim());
      applyInquiryUpdate(updated);
      setConfirmMessage('Tour cancelled. Visitor and staff were emailed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to cancel tour');
    } finally {
      setSaving(false);
    }
  };

  const markAllRead = async () => {
    setSaving(true);
    setError(null);
    try {
      await api.markAllInquiriesRead();
      setInquiries((prev) => {
        const next = prev.map((i) => (i.status === 'new' ? { ...i, status: 'read' as const } : i));
        reportUnread(next);
        return next;
      });
      if (selected?.status === 'new') {
        setSelected({ ...selected, status: 'read' });
      }
      onUnreadCountChange?.(0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to mark all as read');
    } finally {
      setSaving(false);
    }
  };

  const newCount = inquiries.filter((i) => i.status === 'new').length;

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Inquiries</h2>
          {newCount > 0 && (
            <p className="text-slate-500 mt-1 text-sm">
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                {newCount} new
              </span>
            </p>
          )}
        </div>
        {newCount > 0 && (
          <button
            type="button"
            disabled={saving}
            onClick={markAllRead}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 min-h-[44px] sm:min-h-[40px]"
          >
            <Eye className="w-4 h-4" />
            Mark all as read
          </button>
        )}
      </div>

      <div className="flex gap-2 overflow-x-auto -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button
          type="button"
          onClick={() => { setBucket('lease_questions'); setSourceFilter('All'); }}
          className={`inline-flex flex-shrink-0 whitespace-nowrap items-center gap-2 rounded-xl px-3 sm:px-4 py-2.5 min-h-[44px] text-sm font-semibold border transition-colors ${
            bucket === 'lease_questions'
              ? 'bg-violet-700 text-white border-violet-700 shadow-sm'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          Lease questions
          {leaseNewCount > 0 && (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
              bucket === 'lease_questions' ? 'bg-white/20 text-white' : 'bg-violet-100 text-violet-800'
            }`}>
              {leaseNewCount} new
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setBucket('leads')}
          className={`inline-flex flex-shrink-0 whitespace-nowrap items-center gap-2 rounded-xl px-3 sm:px-4 py-2.5 min-h-[44px] text-sm font-semibold border transition-colors ${
            bucket === 'leads'
              ? 'bg-slate-800 text-white border-slate-800 shadow-sm'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
          }`}
        >
          Leads & contact
          {leadNewCount > 0 && (
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
              bucket === 'leads' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
            }`}>
              {leadNewCount} new
            </span>
          )}
        </button>
      </div>

      <div className={`bg-white rounded-xl border shadow-sm overflow-hidden ${
        bucket === 'lease_questions' ? 'border-violet-200' : 'border-slate-200'
      }`}>
        <div className="p-3 sm:p-4 border-b border-slate-100 flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:gap-3">
          <div className="relative w-full sm:flex-1 sm:min-w-[14rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name, email, or message..."
              className="w-full pl-10 pr-3 py-2.5 min-h-[44px] rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto min-w-0 min-h-[44px] rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="All">All statuses</option>
            <option value="new">New</option>
            <option value="read">Read</option>
            <option value="archived">Archived</option>
          </select>
          {bucket === 'leads' && (
            <>
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="w-full sm:w-auto min-w-0 min-h-[44px] rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="All">All sources</option>
                <option value="website">Main Website</option>
                <option value="portal">Portal</option>
                <option value="zillow">Zillow</option>
              </select>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="w-full sm:w-auto min-w-0 min-h-[44px] rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              >
                <option value="All">All categories</option>
                <option value="tour">Tour requests</option>
                <option value="rental">Rental</option>
                <option value="application">Application</option>
                <option value="management">Management</option>
                <option value="short_stay">Short-stay</option>
                <option value="general">General</option>
              </select>
            </>
          )}
        </div>

        {error && (
          <div className="mx-4 mt-4 rounded-lg bg-red-50 text-red-700 text-sm px-4 py-3">{error}</div>
        )}

        {loading ? (
          <div className="flex items-center justify-center py-20 text-slate-500 gap-2">
            <Loader2 className="w-5 h-5 animate-spin" />
            Loading inquiries...
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-20 text-center text-slate-400">
            <Inbox className="w-10 h-10 mx-auto mb-3 opacity-50" />
            <p className="font-medium">
              {bucket === 'lease_questions' ? 'No lease questions yet' : 'No leads yet'}
            </p>
            <p className="text-sm mt-1">
              {bucket === 'lease_questions'
                ? 'When someone messages from a signing link before signing, it will appear here.'
                : 'Tour requests, contact-form messages, and Zillow leads show up here.'}
            </p>
          </div>
        ) : (
          <>
          {/* Phones: compact cards */}
          <ul className="md:hidden divide-y divide-slate-100">
            {filtered.map((item) => {
              const name = `${item.firstName} ${item.lastName}`.trim() || '—';
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => openInquiry(item)}
                    className={`w-full text-left px-3 sm:px-4 py-3 min-w-0 hover:bg-slate-50/80 transition-colors ${
                      item.status === 'new' ? 'bg-amber-50/40' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{name}</div>
                        {item.source !== 'zillow' && (
                          <div className="text-slate-500 text-xs flex items-center gap-1 mt-0.5 min-w-0">
                            <Mail className="w-3 h-3 flex-shrink-0" />
                            <span className="truncate">{item.email}</span>
                          </div>
                        )}
                      </div>
                      <span
                        className={`inline-flex flex-shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                          statusStyles[item.status] || statusStyles.read
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 mt-1.5 line-clamp-2 break-words">
                      {isTourRequest(item)
                        ? `${item.tourType === 'virtual' ? 'Virtual' : 'In-person'} tour`
                        : item.message}
                    </p>
                    {isTourRequest(item) && (item.preferredTimes?.[0] || item.followUpAt) && (
                      <div className="text-xs text-slate-400 mt-0.5 truncate">
                        {item.preferredTimes?.[0] || `Prefers ${formatDateTime(item.followUpAt)}`}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-1 mt-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        isLeaseQuestion(item)
                          ? 'bg-violet-100 text-violet-800'
                          : item.source === 'zillow'
                            ? 'bg-sky-100 text-sky-800'
                            : 'bg-slate-100 text-slate-700'
                      }`}>
                        {sourceLabels[item.source] || item.source}
                      </span>
                      {isTourRequest(item) && (
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          tourStatusStyles[item.tourStatus || 'new'] || tourStatusStyles.new
                        }`}>
                          Tour · {tourStatusLabels[item.tourStatus || 'new'] || item.tourStatus || 'New'}
                        </span>
                      )}
                      <span className="ml-auto text-[11px] text-slate-500 whitespace-nowrap">
                        {formatDateMMDDYYYY(item.createdAt)}
                      </span>
                    </div>
                    {item.propertyAddress && (
                      <div className="text-xs text-slate-400 mt-1 truncate">{item.propertyAddress}</div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-slate-500 uppercase text-xs tracking-wide">
                <tr>
                  <th className="px-4 py-3 font-semibold">From</th>
                  <th className="px-4 py-3 font-semibold hidden md:table-cell">Source</th>
                  <th className="px-4 py-3 font-semibold">Message</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 font-semibold hidden sm:table-cell">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((item) => {
                  const name = `${item.firstName} ${item.lastName}`.trim() || '—';
                  return (
                    <tr
                      key={item.id}
                      onClick={() => openInquiry(item)}
                      className={`cursor-pointer hover:bg-slate-50/80 transition-colors ${
                        item.status === 'new' ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-slate-900">{name}</div>
                        {item.source !== 'zillow' && (
                          <div className="text-slate-500 text-xs flex items-center gap-1 mt-0.5">
                            <Mail className="w-3 h-3" />
                            {item.email}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 hidden md:table-cell text-slate-600">
                        <div className="flex flex-wrap gap-1">
                          <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            isLeaseQuestion(item)
                              ? 'bg-violet-100 text-violet-800'
                              : item.source === 'zillow'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}>
                            {sourceLabels[item.source] || item.source}
                          </span>
                          {isTourRequest(item) && (
                            <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              tourStatusStyles[item.tourStatus || 'new'] || tourStatusStyles.new
                            }`}>
                              Tour · {tourStatusLabels[item.tourStatus || 'new'] || item.tourStatus || 'New'}
                            </span>
                          )}
                        </div>
                        {item.propertyAddress && (
                          <div className="text-xs text-slate-400 mt-0.5 max-w-[180px] truncate">{item.propertyAddress}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 max-w-xs truncate">
                        {isTourRequest(item)
                          ? `${item.tourType === 'virtual' ? 'Virtual' : 'In-person'} tour`
                          : item.message}
                        {isTourRequest(item) && (item.preferredTimes?.[0] || item.followUpAt) && (
                          <div className="text-xs text-slate-400 mt-0.5 truncate">
                            {item.preferredTimes?.[0] || `Prefers ${formatDateTime(item.followUpAt)}`}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                            statusStyles[item.status] || statusStyles.read
                          }`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="px-4 py-3.5 hidden sm:table-cell text-slate-500 whitespace-nowrap">
                        {formatDateMMDDYYYY(item.createdAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center bg-black/40 p-0 sm:p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="bg-white w-full sm:max-w-lg rounded-none sm:rounded-2xl shadow-2xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-2 sm:gap-3 flex-shrink-0">
              <div className="min-w-0">
                <div className={`flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide mb-1 ${
                  isLeaseQuestion(selected) ? 'text-violet-700' : isTourRequest(selected) ? 'text-emerald-700' : 'text-slate-500'
                }`}>
                  <span className="inline-flex items-center gap-1.5">
                    <MessageSquare className="w-3.5 h-3.5" />
                    {sourceLabels[selected.source] || selected.source}
                  </span>
                  {isTourRequest(selected) && (
                    <span className="inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-800 normal-case tracking-normal">
                      Tour request
                    </span>
                  )}
                </div>
                <h3 className="text-lg font-bold text-slate-900 break-words">
                  {`${selected.firstName} ${selected.lastName}`.trim() || 'Inquiry'}
                </h3>
                {selected.source !== 'zillow' && (
                  <a href={`mailto:${selected.email}`} className="text-sm text-blue-600 hover:underline break-all">
                    {selected.email}
                  </a>
                )}
                {selected.phone && (
                  <p className="text-sm text-slate-500 mt-0.5">{selected.phone}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="text-slate-400 hover:text-slate-700 text-sm font-medium min-h-[44px] px-3 -mr-2 -mt-1 flex-shrink-0"
              >
                Close
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5">
              {selected.propertyAddress && (
                <>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-1">Property</p>
                  <p className="text-sm text-slate-700 mb-4 break-words">{selected.propertyAddress}</p>
                </>
              )}
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-2">Message</p>
              <p className="text-slate-700 whitespace-pre-wrap break-words leading-relaxed">{selected.message}</p>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-500">
                  Lead stage
                  <select
                    className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                    value={selected.stage || 'new'}
                    disabled={saving}
                    onChange={async (e) => {
                      setSaving(true);
                      try {
                        const updated = await api.updateInquiry(selected.id, { stage: e.target.value });
                        setInquiries((prev) => prev.map((i) => (i.id === selected.id ? updated : i)));
                        setSelected(updated);
                      } finally {
                        setSaving(false);
                      }
                    }}
                  >
                    {['new', 'assigned', 'contacted', 'qualified', 'follow_up', 'proposal', 'converted', 'lost'].map((s) => (
                      <option key={s} value={s}>{s.replace('_', ' ')}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-500">
                  Category
                  <select
                    className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                    value={selected.leadCategory || 'rental'}
                    disabled={saving}
                    onChange={async (e) => {
                      setSaving(true);
                      try {
                        const updated = await api.updateInquiry(selected.id, { leadCategory: e.target.value });
                        setInquiries((prev) => prev.map((i) => (i.id === selected.id ? updated : i)));
                        setSelected(updated);
                      } finally {
                        setSaving(false);
                      }
                    }}
                  >
                    {['lease_question', 'tour', 'rental', 'application', 'management', 'owner', 'investor', 'short_stay', 'general'].map((s) => (
                      <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-500 sm:col-span-2">
                  Next action
                  <input
                    className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                    defaultValue={selected.nextAction || ''}
                    key={`next-${selected.id}-${selected.nextAction || ''}`}
                    onBlur={async (e) => {
                      const val = e.target.value;
                      if (val === (selected.nextAction || '')) return;
                      setSaving(true);
                      try {
                        const updated = await api.updateInquiry(selected.id, { nextAction: val });
                        setInquiries((prev) => prev.map((i) => (i.id === selected.id ? updated : i)));
                        setSelected(updated);
                      } finally {
                        setSaving(false);
                      }
                    }}
                  />
                </label>
                <label className="text-xs font-semibold text-slate-500 sm:col-span-2">
                  Follow-up date
                  <input
                    type="datetime-local"
                    className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                    defaultValue={toLocalInputValue(selected.followUpAt)}
                    key={`follow-${selected.id}-${selected.followUpAt || ''}`}
                    onBlur={async (e) => {
                      const val = e.target.value ? new Date(e.target.value).toISOString() : '';
                      setSaving(true);
                      try {
                        const updated = await api.updateInquiry(selected.id, { followUpAt: val });
                        setInquiries((prev) => prev.map((i) => (i.id === selected.id ? updated : i)));
                        setSelected(updated);
                      } finally {
                        setSaving(false);
                      }
                    }}
                  />
                </label>
              </div>

              {isTourRequest(selected) && (
                <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-emerald-900">Tour booking</p>
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      tourStatusStyles[selected.tourStatus || 'new'] || tourStatusStyles.new
                    }`}>
                      {tourStatusLabels[selected.tourStatus || 'new'] || selected.tourStatus || 'New'}
                    </span>
                  </div>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-emerald-950">
                    <div>
                      <dt className="font-semibold text-emerald-800/70">Tour type</dt>
                      <dd>{selected.tourType === 'virtual' ? 'Virtual' : 'In-person'}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold text-emerald-800/70">Submitted</dt>
                      <dd>{formatDateTime(selected.createdAt)}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="font-semibold text-emerald-800/70">Preferred times</dt>
                      <dd className="mt-0.5 space-y-0.5">
                        {(selected.preferredTimes || []).length > 0
                          ? selected.preferredTimes!.map((t, i) => <div key={i}>{t}</div>)
                          : '—'}
                      </dd>
                    </div>
                    {selected.confirmedStartsAt && (
                      <div className="sm:col-span-2">
                        <dt className="font-semibold text-emerald-800/70">Confirmed</dt>
                        <dd>
                          {formatDateTime(selected.confirmedStartsAt)}
                          {selected.confirmedEndsAt ? ` – ${formatDateTime(selected.confirmedEndsAt)}` : ''}
                        </dd>
                      </div>
                    )}
                    <div className="sm:col-span-2">
                      <dt className="font-semibold text-emerald-800/70">Assigned PM</dt>
                      <dd>
                        {managers.find((m) => String(m.user) === String(selected.assignedToId))?.userName
                          || managers.find((m) => String(m.user) === String(selected.assignedToId))?.userEmail
                          || '—'}
                      </dd>
                    </div>
                  </dl>

                  <label className="block text-xs font-semibold text-emerald-900">
                    Tour status
                    <select
                      className="mt-1 w-full min-w-0 min-h-[40px] border border-emerald-200 rounded-lg px-2 py-1.5 text-sm bg-white"
                      value={selected.tourStatus || 'new'}
                      disabled={saving}
                      onChange={async (e) => {
                        setSaving(true);
                        try {
                          const updated = await api.updateTourStatus(selected.id, e.target.value);
                          applyInquiryUpdate(updated);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Failed to update tour status');
                        } finally {
                          setSaving(false);
                        }
                      }}
                    >
                      {Object.keys(tourStatusLabels).map((s) => (
                        <option key={s} value={s}>{tourStatusLabels[s]}</option>
                      ))}
                    </select>
                  </label>

                  {confirmMessage && (
                    <p className="text-xs font-medium text-emerald-800">{confirmMessage}</p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    {selected.tourStatus !== 'cancelled' && selected.tourStatus !== 'completed' && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => openConfirmModal(selected)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50"
                      >
                        <CalendarCheck className="w-4 h-4" />
                        {selected.tourStatus === 'confirmed' || selected.tourStatus === 'rescheduled'
                          ? 'Reschedule showing'
                          : 'Confirm showing'}
                      </button>
                    )}
                  </div>

                  {selected.tourStatus !== 'cancelled' && selected.tourStatus !== 'completed' && (
                    <div className="pt-2 border-t border-emerald-200/80 space-y-2">
                      <label className="block text-xs font-semibold text-emerald-900">
                        Cancel reason
                        <input
                          className="mt-1 w-full min-w-0 min-h-[40px] border border-emerald-200 rounded-lg px-2 py-1.5 text-sm bg-white"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Optional"
                        />
                      </label>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={cancelTour}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg bg-white border border-rose-200 text-rose-700 text-sm font-semibold hover:bg-rose-50 disabled:opacity-50"
                      >
                        Cancel tour
                      </button>
                    </div>
                  )}

                  {(selected.tourHistory || []).length > 0 && (
                    <div className="pt-2 border-t border-emerald-200/80">
                      <p className="text-xs font-semibold text-emerald-900 mb-2">Tour history</p>
                      <ul className="space-y-1.5 max-h-40 overflow-y-auto">
                        {[...(selected.tourHistory || [])].reverse().map((h, i) => (
                          <li key={`${h.at}-${i}`} className="text-xs text-emerald-950/90">
                            <span className="font-semibold capitalize">{h.action}</span>
                            {h.detail ? ` — ${h.detail}` : ''}
                            <div className="text-emerald-800/60">
                              {h.at ? formatDateTime(h.at) : ''}
                              {h.by ? ` · ${h.by}` : ''}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <p className="text-xs text-slate-400 mt-4">
                Received {formatDateTime(selected.createdAt)}
              </p>
            </div>
            <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-5 border-t border-slate-100 flex flex-wrap gap-2 flex-shrink-0 bg-white [&>*]:flex-1 sm:[&>*]:flex-none">
              {selected.status !== 'read' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateStatus(selected.id, 'read')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50"
                >
                  <Eye className="w-4 h-4" />
                  Mark read
                </button>
              )}
              {selected.status !== 'archived' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateStatus(selected.id, 'archived')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg bg-slate-100 text-slate-700 text-sm font-semibold hover:bg-slate-200 disabled:opacity-50"
                >
                  <Archive className="w-4 h-4" />
                  Archive
                </button>
              )}
              <a
                href={`mailto:${selected.email}?subject=${encodeURIComponent(
                  isLeaseQuestion(selected)
                    ? 'Re: Your lease question — Neela Capital'
                    : isTourRequest(selected)
                      ? 'Re: Your tour request — Neela Capital'
                      : 'Re: Your inquiry to Neela Capital',
                )}`}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50"
              >
                <Mail className="w-4 h-4" />
                Reply by email
              </a>
            </div>
          </div>
        </div>
      )}

      {confirmOpen && selected && (
        <div
          className="fixed inset-0 z-[210] flex items-stretch sm:items-center justify-center bg-black/50 p-0 sm:p-4"
          onClick={() => setConfirmOpen(false)}
        >
          <div
            className="bg-white w-full sm:max-w-md rounded-none sm:rounded-2xl shadow-2xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-2 sm:gap-3 flex-shrink-0">
              <div className="min-w-0">
                <h3 className="text-lg font-bold text-slate-900">
                  {selected.tourStatus === 'confirmed' || selected.tourStatus === 'rescheduled'
                    ? 'Reschedule showing'
                    : 'Confirm showing'}
                </h3>
                <p className="text-sm text-slate-500 mt-0.5 break-words">{selected.propertyAddress || 'Property'}</p>
              </div>
              <button type="button" onClick={() => setConfirmOpen(false)} className="text-slate-400 hover:text-slate-700 p-1 inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 -mt-1 flex-shrink-0" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-5 space-y-3">
              <p className="text-sm text-slate-700">
                <span className="font-semibold">
                  {`${selected.firstName} ${selected.lastName}`.trim() || selected.email}
                </span>
                <span className="text-slate-500"> · {selected.email}</span>
                {selected.phone ? <span className="text-slate-500"> · {selected.phone}</span> : null}
              </p>
              <label className="block text-xs font-semibold text-slate-600">
                Tour type
                <select
                  className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                  value={confirmTourType}
                  onChange={(e) => setConfirmTourType(e.target.value as 'in_person' | 'virtual')}
                >
                  <option value="in_person">In-person</option>
                  <option value="virtual">Virtual</option>
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-600">
                Start
                <input
                  type="datetime-local"
                  className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                  value={confirmStart}
                  onChange={(e) => {
                    setConfirmStart(e.target.value);
                    if (!confirmEnd) setConfirmEnd(addOneHourLocal(e.target.value));
                  }}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-600">
                End
                <input
                  type="datetime-local"
                  className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                  value={confirmEnd}
                  onChange={(e) => setConfirmEnd(e.target.value)}
                />
              </label>
              <label className="block text-xs font-semibold text-slate-600">
                Assigned property manager
                <select
                  className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm"
                  value={confirmAssignee}
                  onChange={(e) => setConfirmAssignee(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {managers
                    .filter((m) => m.status === 'approved')
                    .map((m) => (
                      <option key={m.id} value={String(m.user)}>
                        {m.userName || m.userEmail}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-600">
                Internal notes
                <textarea
                  rows={3}
                  className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm resize-y"
                  value={confirmNotes}
                  onChange={(e) => setConfirmNotes(e.target.value)}
                />
              </label>
              <p className="text-xs text-slate-500">
                Confirms the tour, updates the calendar, and emails the visitor and staff.
              </p>
              <button
                type="button"
                disabled={saving || !confirmStart}
                onClick={() => confirmShowing(false)}
                className="w-full py-3 rounded-xl bg-emerald-700 text-white font-bold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CalendarCheck className="w-4 h-4" />}
                {selected.tourStatus === 'confirmed' || selected.tourStatus === 'rescheduled'
                  ? 'Save reschedule'
                  : 'Confirm & notify'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default InquiriesView;

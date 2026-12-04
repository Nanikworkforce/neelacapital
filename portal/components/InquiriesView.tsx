import React, { useEffect, useState } from 'react';
import { Inquiry } from '../types';
import { api } from '../services/api';
import { MessageSquare, Search, Mail, Loader2, Archive, Eye, Inbox } from 'lucide-react';
import { formatDateMMDDYYYY, formatDateTime } from '../utils/date';
import { useOnLiveChange } from '../utils/useLiveChanges';

const statusStyles: Record<string, string> = {
  new: 'bg-amber-100 text-amber-800',
  read: 'bg-sky-100 text-sky-800',
  archived: 'bg-slate-100 text-slate-600',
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

const InquiriesView: React.FC<{ onUnreadCountChange?: (count: number) => void }> = ({
  onUnreadCountChange,
}) => {
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [sourceFilter, setSourceFilter] = useState<string>('All');
  const [bucket, setBucket] = useState<InquiryBucket>('lease_questions');
  const [selected, setSelected] = useState<Inquiry | null>(null);
  const [saving, setSaving] = useState(false);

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
  }, []);

  useOnLiveChange(['inquiries'], () => {
    api.getInquiries().then((data) => {
      setInquiries(data);
      reportUnread(data);
    }).catch(() => {});
  });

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
    return matchesSearch && matchesStatus && matchesSource;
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
    if (item.status === 'new') {
      await updateStatus(item.id, 'read');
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
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 tracking-tight">Inquiries</h2>
          <p className="text-slate-500 mt-1 text-sm">
            Lease signing questions stay separate from website / Zillow leads
            {newCount > 0 && (
              <span className="ml-2 inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                {newCount} new
              </span>
            )}
          </p>
        </div>
        {newCount > 0 && (
          <button
            type="button"
            disabled={saving}
            onClick={markAllRead}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 min-h-[40px]"
          >
            <Eye className="w-4 h-4" />
            Mark all as read
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => { setBucket('lease_questions'); setSourceFilter('All'); }}
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold border transition-colors ${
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
          className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold border transition-colors ${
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
        <div className={`px-4 py-3 border-b text-sm ${
          bucket === 'lease_questions'
            ? 'bg-violet-50 border-violet-100 text-violet-900'
            : 'bg-slate-50 border-slate-100 text-slate-700'
        }`}>
          {bucket === 'lease_questions'
            ? 'Questions from people reviewing a lease before they sign — not Zillow or website leads.'
            : 'Website, portal, Zillow, and other contact leads.'}
        </div>
        <div className="p-4 border-b border-slate-100 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search name, email, or message..."
              className="w-full pl-10 pr-3 py-2.5 rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          >
            <option value="All">All statuses</option>
            <option value="new">New</option>
            <option value="read">Read</option>
            <option value="archived">Archived</option>
          </select>
          {bucket === 'leads' && (
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <option value="All">All sources</option>
              <option value="website">Main Website</option>
              <option value="portal">Portal</option>
              <option value="zillow">Zillow</option>
            </select>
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
                : 'Messages from the contact form and Zillow will show up here.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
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
                        <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          isLeaseQuestion(item)
                            ? 'bg-violet-100 text-violet-800'
                            : item.source === 'zillow'
                              ? 'bg-sky-100 text-sky-800'
                              : 'bg-slate-100 text-slate-700'
                        }`}>
                          {sourceLabels[item.source] || item.source}
                        </span>
                        {item.propertyAddress && (
                          <div className="text-xs text-slate-400 mt-0.5 max-w-[180px] truncate">{item.propertyAddress}</div>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-slate-600 max-w-xs truncate">
                        {item.message}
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
        )}
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
          onClick={() => setSelected(null)}
        >
          <div
            className="bg-white w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl shadow-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-slate-100 flex items-start justify-between gap-3">
              <div>
                <div className={`flex items-center gap-2 text-xs font-semibold uppercase tracking-wide mb-1 ${
                  isLeaseQuestion(selected) ? 'text-violet-700' : 'text-slate-500'
                }`}>
                  <MessageSquare className="w-3.5 h-3.5" />
                  {sourceLabels[selected.source] || selected.source}
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  {`${selected.firstName} ${selected.lastName}`.trim() || 'Inquiry'}
                </h3>
                {selected.source !== 'zillow' && (
                  <a href={`mailto:${selected.email}`} className="text-sm text-blue-600 hover:underline">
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
                className="text-slate-400 hover:text-slate-700 text-sm font-medium"
              >
                Close
              </button>
            </div>
            <div className="p-5">
              {selected.propertyAddress && (
                <>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-1">Property</p>
                  <p className="text-sm text-slate-700 mb-4">{selected.propertyAddress}</p>
                </>
              )}
              <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-2">Message</p>
              <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{selected.message}</p>
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-500">
                  Lead stage
                  <select
                    className="mt-1 w-full border rounded-lg px-2 py-1.5 text-sm"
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
                    className="mt-1 w-full border rounded-lg px-2 py-1.5 text-sm"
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
                    {['lease_question', 'rental', 'application', 'management', 'owner', 'investor', 'short_stay', 'general'].map((s) => (
                      <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-500 sm:col-span-2">
                  Next action
                  <input
                    className="mt-1 w-full border rounded-lg px-2 py-1.5 text-sm"
                    defaultValue={selected.nextAction || ''}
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
                    className="mt-1 w-full border rounded-lg px-2 py-1.5 text-sm"
                    defaultValue={selected.followUpAt ? selected.followUpAt.slice(0, 16) : ''}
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
              <p className="text-xs text-slate-400 mt-4">
                Received {formatDateTime(selected.createdAt)}
              </p>
            </div>
            <div className="p-5 border-t border-slate-100 flex flex-wrap gap-2">
              {selected.status !== 'read' && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => updateStatus(selected.id, 'read')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-50"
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
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 text-slate-700 text-sm font-semibold hover:bg-slate-200 disabled:opacity-50"
                >
                  <Archive className="w-4 h-4" />
                  Archive
                </button>
              )}
              <a
                href={`mailto:${selected.email}?subject=${encodeURIComponent(
                  isLeaseQuestion(selected)
                    ? 'Re: Your lease question — Neela Capital'
                    : 'Re: Your inquiry to Neela Capital',
                )}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-slate-700 text-sm font-semibold hover:bg-slate-50"
              >
                <Mail className="w-4 h-4" />
                Reply by email
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default InquiriesView;

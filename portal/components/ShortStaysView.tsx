import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { keepOnScreen } from '../utils/keepOnScreen';
import {
  Property, ShortStayBooking, ShortStayBookingStatus, ShortStayCleaningTask,
  ShortStayGuest, ShortStayGuestFeedback, ShortStayGuestMessage, ShortStayPricingRecommendation,
} from '../types';
import { api } from '../services/api';
import {
  Loader2, Calendar, Users, CheckCircle, XCircle, Clock, Bell, AlertTriangle,
  DollarSign, ToggleLeft, ToggleRight, ChevronLeft, ChevronRight, Eye, Download,
  Ban, RefreshCw, X, Filter, Home, Trash2, KeyRound, Sparkles, MessageSquare, Star
} from 'lucide-react';
import LinkedCalendars from './LinkedCalendars';
import { useOnLiveChange } from '../utils/useLiveChanges';
import {
  getPropertyGroupKeyFromProperty,
  propertiesForPortfolioDisplay,
  sortPropertiesForPortfolioDisplay,
} from '../utils/propertyGrouping';

type TabId = 'requests' | 'calendar' | 'pricing' | 'turnover' | 'guests' | 'feedback';

const STATUS_LABEL: Record<ShortStayBookingStatus, string> = {
  pending_payment: 'Pending',
  proof_submitted: 'Paid',
  confirmed: 'Approved',
  checked_in: 'Checked in',
  checked_out: 'Checked out',
  cancelled: 'Cancelled',
};

const STATUS_COLOR: Record<ShortStayBookingStatus, string> = {
  pending_payment: 'bg-amber-100 text-amber-800',
  proof_submitted: 'bg-blue-100 text-blue-800',
  confirmed: 'bg-emerald-100 text-emerald-800',
  checked_in: 'bg-teal-100 text-teal-800',
  checked_out: 'bg-violet-100 text-violet-800',
  cancelled: 'bg-slate-100 text-slate-600',
};

const STATUS_FILTERS: { id: 'all' | ShortStayBookingStatus; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'pending_payment', label: 'Pending' },
  { id: 'proof_submitted', label: 'Paid' },
  { id: 'confirmed', label: 'Approved' },
  { id: 'checked_in', label: 'Checked in' },
  { id: 'checked_out', label: 'Checked out' },
  { id: 'cancelled', label: 'Cancelled' },
];

function isDateInRange(dateStr: string, start: string, end: string) {
  const d = new Date(`${dateStr}T12:00:00`);
  const s = new Date(`${start}T12:00:00`);
  const e = new Date(`${end}T12:00:00`);
  return d >= s && d < e;
}

function formatDate(d: string) {
  return new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

const AdminCalendar: React.FC<{
  month: Date;
  onMonthChange: (d: Date) => void;
  bookings: { checkIn: string; checkOut: string; status: string; guestName?: string }[];
  blocked: { startDate: string; endDate: string; reason?: string; blockType?: string }[];
}> = ({ month, onMonthChange, bookings, blocked }) => {
  const year = month.getFullYear();
  const m = month.getMonth();
  const firstDay = new Date(year, m, 1);
  const startPad = firstDay.getDay();
  const daysInMonth = new Date(year, m + 1, 0).getDate();

  const getDayState = (dateStr: string) => {
    const block = blocked.find((b) => isDateInRange(dateStr, b.startDate, b.endDate));
    if (block) {
      const t = block.blockType || 'blocked';
      if (t === 'cleaning') return { type: 'cleaning' as const, label: block.reason || 'Cleaning' };
      if (t === 'maintenance') return { type: 'maintenance' as const, label: block.reason || 'Maintenance' };
      return { type: 'blocked' as const, label: block.reason || 'Blocked' };
    }
    const booking = bookings.find((b) => isDateInRange(dateStr, b.checkIn, b.checkOut));
    if (booking) {
      if (booking.status === 'pending_payment' || booking.status === 'proof_submitted') {
        return { type: 'pending' as const, label: booking.guestName || booking.status };
      }
      return { type: 'booked' as const, label: booking.guestName || booking.status };
    }
    return { type: 'free' as const, label: '' };
  };

  const cells: React.ReactNode[] = [];
  for (let i = 0; i < startPad; i++) cells.push(<div key={`pad-${i}`} />);
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(m + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const state = getDayState(dateStr);
    cells.push(
      <div
        key={dateStr}
        title={state.label}
        className={`aspect-square flex flex-col items-center justify-center rounded-lg text-xs font-medium border ${
          state.type === 'blocked' ? 'bg-slate-200 border-slate-400 text-slate-700' :
          state.type === 'cleaning' ? 'bg-amber-100 border-amber-300 text-amber-900' :
          state.type === 'maintenance' ? 'bg-orange-100 border-orange-300 text-orange-900' :
          state.type === 'pending' ? 'bg-blue-100 border-blue-300 text-blue-800' :
          state.type === 'booked' ? 'bg-rose-100 border-rose-300 text-rose-800' :
          'bg-emerald-50 border-emerald-200 text-emerald-800'
        }`}
      >
        <span>{day}</span>
      </div>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <button type="button" onClick={() => onMonthChange(new Date(year, m - 1, 1))} className="p-2 min-h-10 min-w-10 inline-flex items-center justify-center rounded-lg hover:bg-slate-100">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <h4 className="font-bold text-slate-800">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h4>
        <button type="button" onClick={() => onMonthChange(new Date(year, m + 1, 1))} className="p-2 min-h-10 min-w-10 inline-flex items-center justify-center rounded-lg hover:bg-slate-100">
          <ChevronRight className="w-5 h-5" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-slate-500 mb-2">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="truncate"><span className="min-[360px]:hidden">{d.charAt(0)}</span><span className="hidden min-[360px]:inline">{d}</span></div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">{cells}</div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 mt-4 text-xs text-slate-600">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-emerald-50 border border-emerald-200" /> Available</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-blue-100 border border-blue-300" /> Pending</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-rose-100 border border-rose-300" /> Confirmed</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-amber-100 border border-amber-300" /> Cleaning</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded bg-slate-200 border border-slate-400" /> Blocked</span>
      </div>
    </div>
  );
};

const ShortStaysView: React.FC = () => {
  const [tab, setTab] = useState<TabId>('requests');
  const [bookings, setBookings] = useState<ShortStayBooking[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | ShortStayBookingStatus>('all');
  const [selectedBooking, setSelectedBooking] = useState<ShortStayBooking | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);

  const [calendarPropertyId, setCalendarPropertyId] = useState('');
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [calendarBookings, setCalendarBookings] = useState<{ checkIn: string; checkOut: string; status: string; guestName?: string }[]>([]);
  const [calendarBlocked, setCalendarBlocked] = useState<{ id: number; startDate: string; endDate: string; reason: string; blockType?: string; imported?: boolean }[]>([]);
  const [blockStart, setBlockStart] = useState('');
  const [blockEnd, setBlockEnd] = useState('');
  const [blockReason, setBlockReason] = useState('');
  const [blockType, setBlockType] = useState<'blocked' | 'cleaning' | 'maintenance'>('blocked');
  const [blocking, setBlocking] = useState(false);

  const [pricingEdits, setPricingEdits] = useState<Record<string, Partial<Property>>>({});
  const [savingPropertyId, setSavingPropertyId] = useState<string | null>(null);
  const [cleaningTasks, setCleaningTasks] = useState<ShortStayCleaningTask[]>([]);
  const [guests, setGuests] = useState<ShortStayGuest[]>([]);
  const [guestQuery, setGuestQuery] = useState('');
  const [feedbackList, setFeedbackList] = useState<ShortStayGuestFeedback[]>([]);
  const [messages, setMessages] = useState<ShortStayGuestMessage[]>([]);
  const [messageDraft, setMessageDraft] = useState('');
  const [pricingTip, setPricingTip] = useState<ShortStayPricingRecommendation | null>(null);
  const [tipPropertyId, setTipPropertyId] = useState('');
  const [tipCheckIn, setTipCheckIn] = useState('');
  const [tipCheckOut, setTipCheckOut] = useState('');

  const displayProperties = useMemo(
    () => sortPropertiesForPortfolioDisplay(propertiesForPortfolioDisplay(properties)),
    [properties]
  );

  const load = useCallback(async () => {
    try {
      setLoading(true);
      const [bookingData, propertyData] = await Promise.all([
        api.getShortStayBookings(),
        api.getProperties(),
      ]);
      setBookings(bookingData);
      setProperties(propertyData);
      if (!calendarPropertyId && propertyData.length > 0) {
        const first = propertiesForPortfolioDisplay(propertyData)[0];
        setCalendarPropertyId((first || propertyData[0]).id);
      }
    } catch (e) {
      console.error(e);
      setBookings([]);
    } finally {
      setLoading(false);
    }
  }, [calendarPropertyId]);

  useEffect(() => { load(); }, [load]);

  const silentRefresh = useCallback(async () => {
    const [bookingData, propertyData] = await Promise.all([
      api.getShortStayBookings(),
      api.getProperties(),
    ]);
    setBookings(bookingData);
    setProperties(propertyData);
  }, []);

  const loadOpsPanels = useCallback(async () => {
    try {
      const [tasks, guestRows, feedback] = await Promise.all([
        api.getShortStayCleaningTasks(),
        api.getShortStayGuests(guestQuery || undefined),
        api.getShortStayFeedback(),
      ]);
      setCleaningTasks(tasks);
      setGuests(guestRows);
      setFeedbackList(feedback);
    } catch {
      /* panels optional until staff opens them */
    }
  }, [guestQuery]);

  useEffect(() => {
    if (tab === 'turnover' || tab === 'guests' || tab === 'feedback') {
      loadOpsPanels().catch(() => {});
    }
  }, [tab, loadOpsPanels]);

  useEffect(() => {
    if (!selectedBooking) {
      setMessages([]);
      return;
    }
    api.getShortStayMessages(selectedBooking.id).then(setMessages).catch(() => setMessages([]));
  }, [selectedBooking?.id]);

  useOnLiveChange(['short_stays', 'properties'], () => {
    if (!loading) {
      silentRefresh().catch(() => {});
      if (tab === 'turnover' || tab === 'guests' || tab === 'feedback') loadOpsPanels().catch(() => {});
    }
  });

  const loadCalendar = useCallback(async () => {
    if (!calendarPropertyId) return;
    try {
      const data = await api.getShortStayBookedDates(calendarPropertyId, true);
      setCalendarBookings(data.bookings);
      setCalendarBlocked(data.blocked);
    } catch {
      setCalendarBookings([]);
      setCalendarBlocked([]);
    }
  }, [calendarPropertyId]);

  useEffect(() => {
    if (tab === 'calendar') loadCalendar();
  }, [tab, loadCalendar]);

  const filteredBookings = useMemo(() => {
    if (statusFilter === 'all') return bookings;
    return bookings.filter((b) => b.status === statusFilter);
  }, [bookings, statusFilter]);

  const notifications = useMemo(() => {
    const items: { id: string; type: 'new' | 'paid' | 'conflict'; title: string; subtitle: string; bookingId?: string }[] = [];
    bookings.filter((b) => b.status === 'proof_submitted').forEach((b) => {
      items.push({ id: `paid-${b.id}`, type: 'paid', title: 'Payment proof uploaded', subtitle: `${b.guestName} — ${b.propertyName}`, bookingId: b.id });
    });
    bookings.filter((b) => b.status === 'pending_payment').forEach((b) => {
      items.push({ id: `pending-${b.id}`, type: 'new', title: 'New booking request', subtitle: `${b.guestName} — ${formatDate(b.checkIn)}`, bookingId: b.id });
    });
    const active = bookings.filter((b) => ['pending_payment', 'proof_submitted', 'confirmed', 'checked_in'].includes(b.status));
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const a = active[i];
        const b = active[j];
        if (a.property !== b.property) continue;
        if (a.checkIn < b.checkOut && a.checkOut > b.checkIn) {
          items.push({
            id: `conflict-${a.id}-${b.id}`,
            type: 'conflict',
            title: 'Date conflict detected',
            subtitle: `${a.propertyName}: ${a.guestName} overlaps ${b.guestName}`,
          });
        }
      }
    }
    return items;
  }, [bookings]);

  const stats = useMemo(() => ({
    pending: bookings.filter((b) => b.status === 'pending_payment').length,
    paid: bookings.filter((b) => b.status === 'proof_submitted').length,
    approved: bookings.filter((b) => b.status === 'confirmed').length,
    cancelled: bookings.filter((b) => b.status === 'cancelled').length,
  }), [bookings]);

  const applyBooking = (patch: ShortStayBooking) => {
    setBookings((prev) => prev.map((b) => (b.id === patch.id ? { ...b, ...patch } : b)));
    if (selectedBooking?.id === patch.id) setSelectedBooking((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const mergeBookingUpdate = (prev: ShortStayBooking, patch: Partial<ShortStayBooking> & { id: string }): ShortStayBooking => ({
    ...prev,
    ...patch,
    status: patch.status ?? prev.status,
    accessPin: patch.accessPin !== undefined ? patch.accessPin : prev.accessPin,
    notes: patch.notes !== undefined ? patch.notes : prev.notes,
  });

  const updateStatus = async (id: string, status: ShortStayBookingStatus, notes?: string) => {
    setUpdatingId(id);
    setActionError(null);
    try {
      const patch = await api.updateShortStayBooking(id, { status, ...(notes ? { notes } : {}) });
      setBookings((prev) =>
        prev.map((b) => (b.id === id ? mergeBookingUpdate(b, patch) : b))
      );
      if (selectedBooking?.id === id) {
        setSelectedBooking((prev) => (prev ? mergeBookingUpdate(prev, patch) : prev));
      }
      if (tab === 'calendar') loadCalendar();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setUpdatingId(null);
    }
  };

  const runBookingAction = async (id: string, action: 'checkin' | 'checkout' | 'revoke' | 'replace') => {
    setUpdatingId(id);
    setActionError(null);
    try {
      const patch =
        action === 'checkin' ? await api.shortStayCheckIn(id) :
        action === 'checkout' ? await api.shortStayCheckOut(id) :
        action === 'revoke' ? await api.shortStayRevokePin(id) :
        await api.shortStayReplacePin(id);
      applyBooking(patch);
      if (tab === 'calendar') loadCalendar();
      if (action === 'checkout') loadOpsPanels().catch(() => {});
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setUpdatingId(null);
    }
  };

  const sendMessage = async () => {
    if (!selectedBooking || !messageDraft.trim()) return;
    setUpdatingId(selectedBooking.id);
    try {
      const msg = await api.postShortStayMessage(selectedBooking.id, messageDraft.trim());
      setMessages((prev) => [...prev, msg]);
      setMessageDraft('');
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to save message');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleBlockDates = async () => {
    if (!calendarPropertyId || !blockStart || !blockEnd) return;
    setBlocking(true);
    setActionError(null);
    try {
      await api.createShortStayBlock({
        propertyId: calendarPropertyId,
        startDate: blockStart,
        endDate: blockEnd,
        reason: blockReason,
        blockType,
      });
      setBlockStart('');
      setBlockEnd('');
      setBlockReason('');
      setBlockType('blocked');
      await loadCalendar();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to block dates');
    } finally {
      setBlocking(false);
    }
  };

  const handleUnblock = async (id: number) => {
    try {
      await api.deleteShortStayBlock(String(id));
      await loadCalendar();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to unblock');
    }
  };

  const getPropertyEdit = (p: Property) => pricingEdits[p.id] || {};

  const savePropertyPricing = async (p: Property) => {
    const edits = getPropertyEdit(p);
    setSavingPropertyId(p.id);
    setActionError(null);
    try {
      await api.updateProperty(p.id, {
        shortStayEnabled: edits.shortStayEnabled ?? p.shortStayEnabled,
        price: edits.price ?? p.price,
        shortStayCleaningFee: edits.shortStayCleaningFee ?? p.shortStayCleaningFee ?? 75,
        shortStayMaxGuests: edits.shortStayMaxGuests ?? p.shortStayMaxGuests ?? p.effectiveMaxGuests,
        shortStayCheckInTime: edits.shortStayCheckInTime ?? p.shortStayCheckInTime,
        shortStayCheckOutTime: edits.shortStayCheckOutTime ?? p.shortStayCheckOutTime,
      });
      setPricingEdits((prev) => { const next = { ...prev }; delete next[p.id]; return next; });
      await load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to save pricing');
    } finally {
      setSavingPropertyId(null);
    }
  };

  const toggleAvailability = async (p: Property) => {
    const next = !(getPropertyEdit(p).shortStayEnabled ?? p.shortStayEnabled !== false);
    setPricingEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], shortStayEnabled: next } }));
    setSavingPropertyId(p.id);
    try {
      await api.updateProperty(p.id, { shortStayEnabled: next });
      await load();
      setPricingEdits((prev) => { const n = { ...prev }; delete n[p.id]; return n; });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Failed to update availability');
    } finally {
      setSavingPropertyId(null);
    }
  };

  const openBooking = (b: ShortStayBooking) => {
    setSelectedBooking(b);
    setActionError(null);
  };

  const tabs: { id: TabId; label: string }[] = [
    { id: 'requests', label: 'Booking Requests' },
    { id: 'calendar', label: 'Calendar Manager' },
    { id: 'turnover', label: 'Turnover' },
    { id: 'guests', label: 'Guests' },
    { id: 'feedback', label: 'Feedback' },
    { id: 'pricing', label: 'Pricing & Availability' },
  ];

  const renderBookingActions = (b: ShortStayBooking, compact = false) => (
    <div className={`flex ${compact ? 'flex-wrap' : 'justify-end'} gap-2`}>
      {(b.status === 'proof_submitted' || b.status === 'pending_payment') && (
        <button
          disabled={updatingId === b.id}
          onClick={() => updateStatus(b.id, 'confirmed')}
          className={`inline-flex items-center gap-1 ${compact ? 'flex-1 justify-center min-h-10' : ''} px-2.5 py-1.5 bg-emerald-600 text-white text-xs font-bold rounded-lg hover:bg-emerald-700 disabled:opacity-50`}
        >
          {updatingId === b.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle className="w-3 h-3" />}
          Approve
        </button>
      )}
      {b.status === 'confirmed' && (
        <button
          disabled={updatingId === b.id}
          onClick={() => runBookingAction(b.id, 'checkin')}
          className={`inline-flex items-center gap-1 ${compact ? 'flex-1 justify-center' : ''} min-h-10 px-2.5 py-1.5 bg-teal-600 text-white text-xs font-bold rounded-lg hover:bg-teal-700 disabled:opacity-50`}
        >
          Check in
        </button>
      )}
      {(b.status === 'confirmed' || b.status === 'checked_in') && (
        <button
          disabled={updatingId === b.id}
          onClick={() => runBookingAction(b.id, 'checkout')}
          className={`inline-flex items-center gap-1 ${compact ? 'flex-1 justify-center' : ''} min-h-10 px-2.5 py-1.5 bg-violet-600 text-white text-xs font-bold rounded-lg hover:bg-violet-700 disabled:opacity-50`}
        >
          Check out
        </button>
      )}
      {b.status !== 'cancelled' && !['confirmed', 'checked_in', 'checked_out'].includes(b.status) && (
        <button
          disabled={updatingId === b.id}
          onClick={() => updateStatus(b.id, 'cancelled')}
          className={`inline-flex items-center gap-1 ${compact ? 'flex-1 justify-center' : ''} min-h-10 px-2.5 py-1.5 border border-slate-300 text-slate-600 text-xs font-bold rounded-lg hover:bg-slate-50 disabled:opacity-50`}
        >
          <XCircle className="w-3 h-3" /> Reject
        </button>
      )}
    </div>
  );

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in px-1 sm:px-0 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-800">Short Stays</h2>
          <p className="text-slate-500">Manage booking requests, calendar blocks, pricing, and payment proof.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            className="min-h-10 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
            title="Revoke PINs for stays past checkout that were never checked out"
            onClick={async () => {
              try {
                const res = await api.expireStaleShortStayPins();
                await load();
                window.alert(`Expired ${res.expired} stale access code(s).`);
              } catch (e) {
                window.alert(e instanceof Error ? e.message : 'Failed to expire PINs');
              }
            }}
          >
            Expire stale PINs
          </button>
          <button type="button" onClick={() => load()} className="min-h-10 min-w-10 inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 hover:bg-slate-50" title="Refresh">
            <RefreshCw className="w-4 h-4 text-slate-600" />
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowNotifications((v) => !v)}
              className="relative min-h-10 min-w-10 inline-flex items-center justify-center p-2 rounded-lg border border-slate-200 hover:bg-slate-50"
            >
              <Bell className="w-4 h-4 text-slate-600" />
              {notifications.length > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-rose-500 text-white text-[10px] font-bold rounded-full flex items-center justify-center">
                  {notifications.length}
                </span>
              )}
            </button>
            {showNotifications && (
              <div ref={keepOnScreen} className="absolute left-0 sm:left-auto sm:right-0 mt-2 w-[min(20rem,calc(100vw-1.5rem))] max-h-[min(24rem,70dvh)] overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg z-20">
                <div className="p-3 border-b border-slate-100 font-semibold text-sm text-slate-800">Notifications</div>
                {notifications.length === 0 ? (
                  <p className="p-4 text-sm text-slate-500">No new notifications.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        if (n.bookingId) {
                          const b = bookings.find((x) => x.id === n.bookingId);
                          if (b) openBooking(b);
                        }
                        setShowNotifications(false);
                        setTab('requests');
                      }}
                      className="w-full text-left px-4 py-3 hover:bg-slate-50 border-b border-slate-50 last:border-0"
                    >
                      <div className="flex items-start gap-2">
                        {n.type === 'conflict' ? (
                          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                        ) : n.type === 'paid' ? (
                          <DollarSign className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                        ) : (
                          <Clock className="w-4 h-4 text-indigo-500 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-800 break-words">{n.title}</p>
                          <p className="text-xs text-slate-500">{n.subtitle}</p>
                        </div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        {[
          { label: 'Pending', value: stats.pending, color: 'text-amber-600 bg-amber-50' },
          { label: 'Paid', value: stats.paid, color: 'text-blue-600 bg-blue-50' },
          { label: 'Approved', value: stats.approved, color: 'text-emerald-600 bg-emerald-50' },
          { label: 'Cancelled', value: stats.cancelled, color: 'text-slate-600 bg-slate-50' },
        ].map((s) => (
          <div key={s.label} className={`rounded-xl p-3 sm:p-4 ${s.color}`}>
            <p className="text-xl sm:text-2xl font-bold">{s.value}</p>
            <p className="text-sm font-medium opacity-80">{s.label}</p>
          </div>
        ))}
      </div>

      {actionError && (
        <div className="flex items-center gap-2 px-3 sm:px-4 py-2 sm:py-3 bg-rose-50 text-rose-700 rounded-xl text-sm">
          <AlertTriangle className="w-4 h-4 shrink-0" /> <span className="min-w-0 break-words">{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="ml-auto shrink-0 min-h-10 min-w-10 inline-flex items-center justify-center"><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="flex gap-1 border-b border-slate-200 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`shrink-0 min-h-11 px-3 sm:px-4 py-2.5 text-sm font-semibold whitespace-nowrap border-b-2 transition-colors ${
              tab === t.id ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 animate-spin text-indigo-600" /></div>
      ) : tab === 'requests' ? (
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6">
          <div className="xl:col-span-2 space-y-4 order-2 xl:order-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Filter className="w-4 h-4 text-slate-400" />
              {STATUS_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setStatusFilter(f.id)}
                  className={`min-h-9 px-3 py-1.5 rounded-full text-xs font-semibold ${
                    statusFilter === f.id ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {filteredBookings.length === 0 ? (
              <div className="bg-white rounded-xl border border-slate-200 p-6 sm:p-12 text-center text-slate-500">
                No bookings match this filter.
              </div>
            ) : (
              <>
              <div className="md:hidden space-y-3">
                {filteredBookings.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => openBooking(b)}
                    className={`w-full text-left bg-white rounded-xl border p-4 space-y-3 transition-colors ${
                      selectedBooking?.id === b.id ? 'border-indigo-300 bg-indigo-50/40' : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{b.guestName}</p>
                        <p className="text-xs text-slate-500 truncate">{b.guestEmail}</p>
                      </div>
                      <span className={`shrink-0 px-2 py-1 rounded-full text-[10px] font-semibold ${STATUS_COLOR[b.status]}`}>
                        {STATUS_LABEL[b.status]}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 break-words">{b.propertyName}</p>
                    <p className="text-xs text-slate-500">
                      {formatDate(b.checkIn)} → {formatDate(b.checkOut)} · {b.nights} night(s)
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-slate-900">${b.totalAmount.toLocaleString()}</p>
                      <div className="min-w-0" onClick={(e) => e.stopPropagation()}>{renderBookingActions(b, true)}</div>
                    </div>
                  </button>
                ))}
              </div>

              <div className="hidden md:block bg-white rounded-xl border border-slate-200 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-sm text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-3 font-medium">Guest</th>
                        <th className="px-4 py-3 font-medium">Property</th>
                        <th className="px-4 py-3 font-medium">Dates</th>
                        <th className="px-4 py-3 font-medium">Total</th>
                        <th className="px-4 py-3 font-medium">Status</th>
                        <th className="px-4 py-3 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredBookings.map((b) => (
                        <tr
                          key={b.id}
                          className={`hover:bg-slate-50/50 cursor-pointer ${selectedBooking?.id === b.id ? 'bg-indigo-50/50' : ''}`}
                          onClick={() => openBooking(b)}
                        >
                          <td className="px-4 py-4">
                            <p className="font-medium text-slate-900">{b.guestName}</p>
                            <p className="text-xs text-slate-500">{b.guestEmail}</p>
                          </td>
                          <td className="px-4 py-4 text-slate-700">{b.propertyName}</td>
                          <td className="px-4 py-4 text-slate-700 whitespace-nowrap">
                            {formatDate(b.checkIn)} → {formatDate(b.checkOut)}
                            <p className="text-xs text-slate-500">{b.nights} night(s) · {b.numGuests} guests</p>
                          </td>
                          <td className="px-4 py-4 font-bold">${b.totalAmount.toLocaleString()}</td>
                          <td className="px-4 py-4">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-semibold ${STATUS_COLOR[b.status]}`}>
                              {STATUS_LABEL[b.status]}
                            </span>
                          </td>
                          <td className="px-4 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                            {renderBookingActions(b)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              </>
            )}
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 h-fit xl:sticky xl:top-4 order-1 xl:order-2 min-w-0 break-words">
            <h3 className="font-bold text-slate-800 mb-4">Guest Details</h3>
            {!selectedBooking ? (
              <p className="text-sm text-slate-500">Select a booking to view guest details and payment proof.</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <p className="text-lg font-bold text-slate-900">{selectedBooking.guestName}</p>
                  <p className="text-sm text-slate-600">{selectedBooking.guestEmail}</p>
                  <p className="text-sm text-slate-600">{selectedBooking.guestPhone}</p>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-slate-700"><Home className="w-4 h-4" /> {selectedBooking.propertyName}</div>
                  <div className="flex items-center gap-2 text-slate-700"><Calendar className="w-4 h-4" /> {formatDate(selectedBooking.checkIn)} → {formatDate(selectedBooking.checkOut)}</div>
                  <div className="flex items-center gap-2 text-slate-700"><Users className="w-4 h-4" /> {selectedBooking.numGuests} guest(s)</div>
                </div>
                <div className="border-t border-slate-100 pt-3 text-sm space-y-1">
                  <p><span className="text-slate-500">Nightly rate:</span> ${selectedBooking.nightlyRate}/night</p>
                  {selectedBooking.discountPercent > 0 && <p><span className="text-slate-500">Discount:</span> {selectedBooking.discountPercent}%</p>}
                  {selectedBooking.cleaningFee != null && <p><span className="text-slate-500">Cleaning fee:</span> ${selectedBooking.cleaningFee}</p>}
                  <p className="font-bold text-slate-900">Total: ${selectedBooking.totalAmount.toLocaleString()}</p>
                  {selectedBooking.paymentMethod && <p><span className="text-slate-500">Payment:</span> {selectedBooking.paymentMethod}</p>}
                </div>
                <span className={`inline-block px-2.5 py-1 rounded-full text-xs font-semibold ${STATUS_COLOR[selectedBooking.status]}`}>
                  {STATUS_LABEL[selectedBooking.status]}
                </span>

                {(selectedBooking.proofOfPaymentFiles?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-sm font-semibold text-slate-700 mb-2">Payment Proof</p>
                    <div className="space-y-2">
                      {selectedBooking.proofOfPaymentFiles!.map((file, i) => (
                        <div key={i} className="flex items-center gap-2 text-sm">
                          <span className="truncate flex-1 text-slate-600">{file.filename}</span>
                          <a
                            href={api.getShortStayDocumentUrl(selectedBooking.id, file.path, file.filename)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 p-2.5 rounded-lg hover:bg-slate-100 text-indigo-600"
                            title="View"
                          >
                            <Eye className="w-4 h-4" />
                          </a>
                          <a
                            href={api.getShortStayDocumentUrl(selectedBooking.id, file.path, file.filename, true)}
                            className="shrink-0 p-2.5 rounded-lg hover:bg-slate-100 text-indigo-600"
                            title="Download"
                          >
                            <Download className="w-4 h-4" />
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(selectedBooking.guestIdFiles?.length ?? 0) > 0 && (
                  <div>
                    <p className="text-sm font-semibold text-slate-700 mb-2">Guest ID</p>
                    <div className="space-y-2">
                      {selectedBooking.guestIdFiles!.map((file, i) => (
                        <div key={i} className="flex items-center gap-2 text-sm">
                          <span className="truncate flex-1 text-slate-600">{file.filename}</span>
                          <a
                            href={api.getShortStayDocumentUrl(selectedBooking.id, file.path, file.filename)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 p-2.5 rounded-lg hover:bg-slate-100 text-indigo-600"
                          >
                            <Eye className="w-4 h-4" />
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {selectedBooking.accessPin && ['confirmed', 'checked_in', 'checked_out'].includes(selectedBooking.status) && (
                  <div className={`rounded-xl border p-4 text-center ${selectedBooking.pinActive ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50'}`}>
                    <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 flex items-center justify-center gap-1">
                      <KeyRound className="w-3 h-3" /> Guest portal code
                    </p>
                    <p className="mt-1 text-2xl min-[360px]:text-3xl font-bold tracking-[0.2em] min-[360px]:tracking-[0.35em] text-emerald-800 break-all">{selectedBooking.accessPin}</p>
                    <p className="mt-2 text-xs text-slate-600">
                      Window {formatDate(selectedBooking.checkIn)} → {formatDate(selectedBooking.checkOut)}
                      {' · '}
                      {selectedBooking.pinValid ? 'Valid now' : selectedBooking.pinActive ? 'Outside stay window' : 'Revoked / inactive'}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">Replace emails a PIN-only update (Wi‑Fi password follows the new code).</p>
                    {(selectedBooking.status === 'confirmed' || selectedBooking.status === 'checked_in') && (
                      <div className="mt-3 flex flex-wrap gap-2 justify-center">
                        <button type="button" disabled={updatingId === selectedBooking.id} onClick={() => runBookingAction(selectedBooking.id, 'replace')} className="px-2.5 py-1.5 text-xs font-bold rounded-lg bg-white border border-emerald-300 text-emerald-800">Replace PIN</button>
                        <button type="button" disabled={updatingId === selectedBooking.id} onClick={() => runBookingAction(selectedBooking.id, 'revoke')} className="px-2.5 py-1.5 text-xs font-bold rounded-lg bg-white border border-rose-300 text-rose-700">Revoke</button>
                      </div>
                    )}
                  </div>
                )}

                {selectedBooking.specialRequests && (
                  <p className="text-sm text-slate-600 bg-amber-50 border border-amber-100 p-3 rounded-lg"><span className="font-semibold">Requests:</span> {selectedBooking.specialRequests}</p>
                )}

                {selectedBooking.notes && (
                  <p className="text-sm text-slate-600 bg-slate-50 p-3 rounded-lg">{selectedBooking.notes}</p>
                )}

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <p className="text-sm font-semibold text-slate-700 flex items-center gap-1"><MessageSquare className="w-4 h-4" /> Guest notes</p>
                  <div className="max-h-40 overflow-y-auto space-y-2">
                    {messages.length === 0 ? (
                      <p className="text-xs text-slate-500">No messages yet.</p>
                    ) : messages.map((m) => (
                      <div key={m.id} className="text-xs bg-slate-50 rounded-lg p-2">
                        <p className="font-semibold text-slate-700">{m.direction}{m.createdByEmail ? ` · ${m.createdByEmail}` : ''}</p>
                        <p className="text-slate-600 whitespace-pre-wrap">{m.body}</p>
                      </div>
                    ))}
                  </div>
                  <textarea value={messageDraft} onChange={(e) => setMessageDraft(e.target.value)} rows={2} placeholder="Log a staff note / message…" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                  <button type="button" disabled={!messageDraft.trim() || updatingId === selectedBooking.id} onClick={sendMessage} className="w-full py-2 text-sm font-bold rounded-lg bg-slate-800 text-white disabled:opacity-50">Save note</button>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  {(selectedBooking.status === 'proof_submitted' || selectedBooking.status === 'pending_payment') && (
                    <>
                      <button
                        disabled={updatingId === selectedBooking.id}
                        onClick={() => updateStatus(selectedBooking.id, 'confirmed')}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 bg-emerald-600 text-white text-sm font-bold rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {updatingId === selectedBooking.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle className="w-4 h-4" />}
                        Approve Stay
                      </button>
                      <button
                        disabled={updatingId === selectedBooking.id}
                        onClick={() => updateStatus(selectedBooking.id, 'cancelled')}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 border border-rose-300 text-rose-700 text-sm font-bold rounded-lg hover:bg-rose-50 disabled:opacity-50"
                      >
                        <XCircle className="w-4 h-4" /> Reject
                      </button>
                    </>
                  )}
                  {selectedBooking.status === 'confirmed' && (
                    <button disabled={updatingId === selectedBooking.id} onClick={() => runBookingAction(selectedBooking.id, 'checkin')} className="flex-1 px-3 py-2 bg-teal-600 text-white text-sm font-bold rounded-lg disabled:opacity-50">Check in</button>
                  )}
                  {(selectedBooking.status === 'confirmed' || selectedBooking.status === 'checked_in') && (
                    <button disabled={updatingId === selectedBooking.id} onClick={() => runBookingAction(selectedBooking.id, 'checkout')} className="flex-1 px-3 py-2 bg-violet-600 text-white text-sm font-bold rounded-lg disabled:opacity-50">Check out</button>
                  )}
                  {selectedBooking.status === 'checked_out' && (
                    <button
                      type="button"
                      disabled={updatingId === selectedBooking.id}
                      onClick={async () => {
                        try {
                          await api.requestShortStayFeedback(selectedBooking.id);
                          setActionError(null);
                        } catch (e) {
                          setActionError(e instanceof Error ? e.message : 'Failed');
                        }
                      }}
                      className="flex-1 px-3 py-2 border border-violet-300 text-violet-800 text-sm font-bold rounded-lg"
                    >
                      Request feedback
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : tab === 'calendar' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 min-w-0">
            <label className="block text-sm font-medium text-slate-700 mb-2">Property</label>
            <select
              value={calendarPropertyId}
              onChange={(e) => setCalendarPropertyId(e.target.value)}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 mb-6"
            >
              {displayProperties.map((p) => (
                <option key={p.id} value={p.id}>{getPropertyGroupKeyFromProperty(p)} — {p.name}</option>
              ))}
            </select>
            <AdminCalendar
              month={calendarMonth}
              onMonthChange={setCalendarMonth}
              bookings={calendarBookings}
              blocked={calendarBlocked}
            />
          </div>

          <div className="space-y-6">
            <LinkedCalendars propertyId={calendarPropertyId} onSynced={() => void loadCalendar()} />

            <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 min-w-0">
              <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2"><Ban className="w-4 h-4" /> Block Dates</h3>
              <div className="space-y-3">
                <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Start</label>
                    <input type="date" value={blockStart} onChange={(e) => setBlockStart(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">End</label>
                    <input type="date" value={blockEnd} min={blockStart} onChange={(e) => setBlockEnd(e.target.value)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm" />
                  </div>
                </div>
                <select value={blockType} onChange={(e) => setBlockType(e.target.value as typeof blockType)} className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm">
                  <option value="blocked">Blocked</option>
                  <option value="cleaning">Cleaning / turnover</option>
                  <option value="maintenance">Maintenance</option>
                </select>
                <input
                  type="text"
                  placeholder="Reason (optional)"
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  disabled={blocking || !blockStart || !blockEnd}
                  onClick={handleBlockDates}
                  className="w-full py-2.5 bg-slate-800 text-white text-sm font-bold rounded-lg hover:bg-slate-900 disabled:opacity-50 flex items-center justify-center gap-2"
                >
                  {blocking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Ban className="w-4 h-4" />}
                  Block Dates
                </button>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 min-w-0">
              <h3 className="font-bold text-slate-800 mb-3">Blocked Periods</h3>
              {calendarBlocked.length === 0 ? (
                <p className="text-sm text-slate-500">No admin blocks for this property.</p>
              ) : (
                <ul className="space-y-2">
                  {calendarBlocked.map((b) => (
                    <li key={b.id} className="flex items-center justify-between gap-2 text-sm p-3 bg-slate-50 rounded-lg">
                      <div>
                        <p className="font-medium text-slate-800">{formatDate(b.startDate)} → {formatDate(b.endDate)}</p>
                        <p className="text-xs text-slate-500 capitalize">{b.blockType || 'blocked'}{b.reason ? ` · ${b.reason}` : ''}</p>
                      </div>
                      {!b.imported && (
                        <button type="button" onClick={() => handleUnblock(b.id)} className="shrink-0 p-2.5 text-rose-600 hover:bg-rose-50 rounded-lg" title="Unblock">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 min-w-0">
              <h3 className="font-bold text-slate-800 mb-3">Active Bookings</h3>
              {calendarBookings.length === 0 ? (
                <p className="text-sm text-slate-500">No active bookings.</p>
              ) : (
                <ul className="space-y-2">
                  {calendarBookings.map((b, i) => (
                    <li key={i} className="text-sm p-3 bg-rose-50 rounded-lg">
                      <p className="font-medium text-slate-800">{b.guestName || 'Guest'}</p>
                      <p className="text-xs text-slate-600">{formatDate(b.checkIn)} → {formatDate(b.checkOut)} · {STATUS_LABEL[b.status as ShortStayBookingStatus] || b.status}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'turnover' ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-500 flex items-center gap-2"><Sparkles className="w-4 h-4" /> Cleaning tasks created on checkout. Mark verified when the unit is ready for the next guest.</p>
          {cleaningTasks.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 text-center text-slate-500">No turnover tasks yet.</div>
          ) : cleaningTasks.map((t) => (
            <div key={t.id} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 min-w-0 break-words flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <p className="font-bold text-slate-800">{t.propertyName || t.property}</p>
                <p className="text-sm text-slate-600">{t.guestName} · checkout {formatDate(t.checkoutDate)}</p>
                <p className="text-xs text-slate-500 mt-1">Status: {t.status}{t.assignedTo ? ` · ${t.assignedTo}` : ''}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {(['assigned', 'in_progress', 'completed', 'verified'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={async () => {
                      try {
                        const updated = await api.updateShortStayCleaningTask(t.id, { status: s });
                        setCleaningTasks((prev) => prev.map((x) => (x.id === t.id ? updated : x)));
                        if (s === 'verified') loadCalendar();
                      } catch (e) {
                        setActionError(e instanceof Error ? e.message : 'Update failed');
                      }
                    }}
                    className={`min-h-10 px-2.5 py-1.5 text-xs font-bold rounded-lg border ${t.status === s ? 'bg-slate-800 text-white border-slate-800' : 'border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                  >
                    {s.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : tab === 'guests' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <input value={guestQuery} onChange={(e) => setGuestQuery(e.target.value)} placeholder="Search guests…" className="flex-1 min-w-0 basis-40 border border-slate-300 rounded-lg px-3 py-2 text-sm" />
            <button type="button" onClick={() => loadOpsPanels()} className="px-4 py-2 bg-slate-800 text-white text-sm font-bold rounded-lg">Search</button>
          </div>
          {guests.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 text-center text-slate-500">No guest profiles yet.</div>
          ) : (
            <>
            <div className="space-y-2 sm:hidden">
              {guests.map((g) => (
                <div key={g.id} className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="font-semibold text-slate-800">{g.fullName || '—'}</p>
                  <p className="text-xs text-slate-500 break-all">{g.email}</p>
                  <p className="mt-1 text-sm text-slate-600">{g.phone || '—'} · {g.stayCount} stays</p>
                </div>
              ))}
            </div>
            <div className="hidden sm:block bg-white border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="bg-slate-50 text-slate-500 text-left">
                  <tr>
                    <th className="px-4 py-3">Guest</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Stays</th>
                  </tr>
                </thead>
                <tbody>
                  {guests.map((g) => (
                    <tr key={g.id} className="border-t border-slate-100">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-800">{g.fullName || '—'}</p>
                        <p className="text-xs text-slate-500">{g.email}</p>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{g.phone || '—'}</td>
                      <td className="px-4 py-3 font-bold">{g.stayCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      ) : tab === 'feedback' ? (
        <div className="space-y-4">
          {feedbackList.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 text-center text-slate-500">No guest feedback yet.</div>
          ) : feedbackList.map((f) => (
            <div key={f.id} className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 min-w-0 break-words">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-bold text-slate-800">{f.guestName}</p>
                  <p className="text-sm text-slate-500">{f.propertyName}</p>
                </div>
                <p className="inline-flex items-center gap-1 text-amber-600 font-bold"><Star className="w-4 h-4 fill-current" /> {f.overallRating}/5</p>
              </div>
              <p className="text-xs text-slate-500 mt-2">Clean {f.cleanlinessRating} · Condition {f.conditionRating} · Comms {f.communicationRating}</p>
              {f.comments && <p className="text-sm text-slate-700 mt-3">{f.comments}</p>}
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3 min-w-0">
            <h3 className="font-bold text-slate-800 flex items-center gap-2"><DollarSign className="w-4 h-4" /> Pricing recommendation</h3>
            <p className="text-xs text-slate-500">Suggests an uplift for weekends / peak season / demand. Staff still set the final rate.</p>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select value={tipPropertyId} onChange={(e) => setTipPropertyId(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm">
                <option value="">Property</option>
                {displayProperties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <input type="date" value={tipCheckIn} onChange={(e) => setTipCheckIn(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
              <input type="date" value={tipCheckOut} min={tipCheckIn} onChange={(e) => setTipCheckOut(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
              <button
                type="button"
                disabled={!tipPropertyId || !tipCheckIn || !tipCheckOut}
                onClick={async () => {
                  try {
                    setPricingTip(await api.getShortStayPricingRecommendation(tipPropertyId, tipCheckIn, tipCheckOut));
                  } catch (e) {
                    setActionError(e instanceof Error ? e.message : 'Tip failed');
                  }
                }}
                className="px-3 py-2 bg-indigo-600 text-white text-sm font-bold rounded-lg disabled:opacity-50"
              >
                Get tip
              </button>
            </div>
            {pricingTip && (
              <div className="rounded-lg bg-indigo-50 border border-indigo-100 p-4 text-sm text-slate-700 space-y-1">
                <p>Base ${pricingTip.baseNightlyRate}/night → suggested <span className="font-bold">${pricingTip.suggestedNightlyRate}/night</span> (+{pricingTip.upliftPercent}%)</p>
                <p>Suggested total ~ ${pricingTip.suggestedTotal.toLocaleString()} (base ${pricingTip.baseTotal.toLocaleString()})</p>
                <ul className="list-disc pl-5 text-xs text-slate-600">
                  {pricingTip.reasons.map((r) => <li key={r}>{r}</li>)}
                </ul>
              </div>
            )}
          </div>
          <p className="text-sm text-slate-500">Set monthly rates, cleaning fees, and toggle short-stay availability per property. Shorter stays are prorated from the monthly rate.</p>
          {displayProperties.map((p, idx) => {
            const groupKey = getPropertyGroupKeyFromProperty(p);
            const prevKey = idx > 0 ? getPropertyGroupKeyFromProperty(displayProperties[idx - 1]) : null;
            const edits = getPropertyEdit(p);
            const enabled = edits.shortStayEnabled ?? p.shortStayEnabled !== false;
            const monthly = edits.price ?? p.price ?? 0;
            const cleaning = edits.shortStayCleaningFee ?? p.shortStayCleaningFee ?? 75;
            const maxGuests = edits.shortStayMaxGuests ?? p.shortStayMaxGuests ?? p.effectiveMaxGuests ?? 4;
            const checkIn = edits.shortStayCheckInTime ?? p.shortStayCheckInTime ?? p.effectiveCheckInTime ?? (Math.max(1, p.bedrooms ?? 2) >= 3 ? '4:00 PM' : '3:00 PM');
            const checkOut = edits.shortStayCheckOutTime ?? p.shortStayCheckOutTime ?? p.effectiveCheckOutTime ?? (Math.max(1, p.bedrooms ?? 2) >= 3 ? '10:00 AM' : '11:00 AM');
            const hasEdits = Object.keys(edits).length > 0;

            return (
              <div key={p.id} className="space-y-2">
                {groupKey !== prevKey && (
                  <h3 className="text-sm font-bold text-slate-700 pt-2">{groupKey}</h3>
                )}
              <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 min-w-0 break-words">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                  <div>
                    <h3 className="font-bold text-slate-800">{p.name}</h3>
                    <p className="text-sm text-slate-500">{p.address}, {p.city}</p>
                  </div>
                  <button
                    type="button"
                    disabled={savingPropertyId === p.id}
                    onClick={() => toggleAvailability(p)}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold ${
                      enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {enabled ? <ToggleRight className="w-5 h-5" /> : <ToggleLeft className="w-5 h-5" />}
                    {enabled ? 'Available for short stays' : 'Unavailable'}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Monthly rate ($)</label>
                    <input
                      type="number"
                      min={1}
                      value={monthly}
                      onChange={(e) => setPricingEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], price: Number(e.target.value) } }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Cleaning fee ($)</label>
                    <input
                      type="number"
                      min={0}
                      value={cleaning}
                      onChange={(e) => setPricingEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], shortStayCleaningFee: Number(e.target.value) } }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Max guests</label>
                    <input
                      type="number"
                      min={1}
                      value={maxGuests}
                      onChange={(e) => setPricingEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], shortStayMaxGuests: Number(e.target.value) } }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Check-in time</label>
                    <input
                      type="text"
                      value={checkIn}
                      onChange={(e) => setPricingEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], shortStayCheckInTime: e.target.value } }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Check-out time</label>
                    <input
                      type="text"
                      value={checkOut}
                      onChange={(e) => setPricingEdits((prev) => ({ ...prev, [p.id]: { ...prev[p.id], shortStayCheckOutTime: e.target.value } }))}
                      className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </div>
                {hasEdits && (
                  <button
                    type="button"
                    disabled={savingPropertyId === p.id}
                    onClick={() => savePropertyPricing(p)}
                    className="mt-4 px-4 py-2 bg-indigo-600 text-white text-sm font-bold rounded-lg hover:bg-indigo-700 disabled:opacity-50 inline-flex items-center gap-2"
                  >
                    {savingPropertyId === p.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <DollarSign className="w-4 h-4" />}
                    Save Pricing
                  </button>
                )}
              </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ShortStaysView;

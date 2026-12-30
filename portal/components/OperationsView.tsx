import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import { Property, Tenant } from '../types';
import { formatDateMMDDYYYY, formatDateTime } from '../utils/date';
import {
  CalendarDays, CheckSquare, ClipboardList, Loader2, Plus, Shield,
  Wrench, Building2, DollarSign, Home,
} from 'lucide-react';

type Tab = 'calendar' | 'tasks' | 'vendors' | 'deposits' | 'budgets' | 'inspections' | 'preventive' | 'acquisition' | 'rehab';

interface OperationsViewProps {
  properties: Property[];
  tenants: Tenant[];
}

const formatEventTime = (ev: any, value: string) => (ev.all_day ? formatDateMMDDYYYY(value) : formatDateTime(value));

const OperationsView: React.FC<OperationsViewProps> = ({ properties, tenants }) => {
  const [tab, setTab] = useState<Tab>('calendar');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [calendar, setCalendar] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [deposits, setDeposits] = useState<any[]>([]);
  const [budgets, setBudgets] = useState<any[]>([]);
  const [inspections, setInspections] = useState<any[]>([]);
  const [preventive, setPreventive] = useState<any[]>([]);
  const [deals, setDeals] = useState<any[]>([]);
  const [rehabs, setRehabs] = useState<any[]>([]);
  const [dealTitle, setDealTitle] = useState('');
  const [dealAddress, setDealAddress] = useState('');
  const [rehabTitle, setRehabTitle] = useState('');
  const [rehabPropertyId, setRehabPropertyId] = useState('');
  const [rehabBudget, setRehabBudget] = useState('');

  const [taskTitle, setTaskTitle] = useState('');
  const [taskDue, setTaskDue] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [vendorTrade, setVendorTrade] = useState('');
  const [eventTitle, setEventTitle] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [selectedEvent, setSelectedEvent] = useState<any | null>(null);
  const [budgetCategory, setBudgetCategory] = useState('maintenance');
  const [budgetAmount, setBudgetAmount] = useState('');
  const [inspType, setInspType] = useState('routine');
  const [inspPropertyId, setInspPropertyId] = useState('');
  const [prevTitle, setPrevTitle] = useState('');
  const [prevPropertyId, setPrevPropertyId] = useState('');
  const [prevDue, setPrevDue] = useState('');
  const [depositTenantId, setDepositTenantId] = useState('');
  const [depositAmount, setDepositAmount] = useState('');

  const monthRange = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 2, 0);
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    return { start: fmt(start), end: fmt(end) };
  }, []);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      if (tab === 'calendar') {
        const data = await api.getUnifiedCalendar(monthRange.start, monthRange.end);
        setCalendar(data.results || []);
      } else if (tab === 'tasks') {
        setTasks(await api.getStaffTasks(false));
      } else if (tab === 'vendors') {
        setVendors(await api.getVendors());
      } else if (tab === 'deposits') {
        setDeposits(await api.getDepositRecords());
      } else if (tab === 'budgets') {
        const data = await api.getBudgetVsActual(new Date().getFullYear());
        setBudgets(data.results || []);
      } else if (tab === 'inspections') {
        setInspections(await api.getInspections());
      } else if (tab === 'preventive') {
        setPreventive(await api.getPreventiveSchedules());
      } else if (tab === 'acquisition') {
        setDeals(await api.getAcquisitionDeals());
      } else if (tab === 'rehab') {
        setRehabs(await api.getRehabProjects());
      }
    } catch (e: any) {
      setError(e.message || 'Failed to load');
    } finally {
      setBusy(false);
    }
  }, [tab, monthRange]);

  useEffect(() => {
    load();
  }, [load]);

  const tabs: { id: Tab; label: string; icon: React.ElementType }[] = [
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'vendors', label: 'Vendors', icon: Wrench },
    { id: 'deposits', label: 'Deposits', icon: Shield },
    { id: 'budgets', label: 'Budgets', icon: DollarSign },
    { id: 'inspections', label: 'Inspections', icon: ClipboardList },
    { id: 'preventive', label: 'Preventive', icon: Building2 },
    { id: 'acquisition', label: 'Acquisition', icon: Home },
    { id: 'rehab', label: 'Rehab', icon: Wrench },
  ];

  return (
    <div className="space-y-4 min-w-0">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Operations</h1>
        <p className="text-sm text-slate-600">Calendar, tasks, vendors, deposits, budgets, inspections, acquisition & rehab.</p>
      </div>

      <div className="-mx-1 px-1 flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible">
        {tabs.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`shrink-0 whitespace-nowrap min-h-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                tab === t.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-700 border-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
      {message && <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">{message}</p>}
      {busy && <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>}

      {tab === 'calendar' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <label className="text-xs font-semibold text-slate-600 w-full sm:w-auto min-w-0">New event title
              <input className="mt-1 block w-full sm:w-48 min-h-10 border rounded-lg px-2 py-1.5 text-sm" value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} />
            </label>
            <label className="text-xs font-semibold text-slate-600">Date
              <input type="date" className="mt-1 block min-h-10 max-w-full border rounded-lg px-2 py-1.5 text-sm" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
            </label>
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!eventTitle || !eventDate) return;
                try {
                  await api.createCalendarEvent({
                    title: eventTitle,
                    event_type: 'other',
                    starts_at: `${eventDate}T09:00:00`,
                    all_day: true,
                  });
                  setEventTitle('');
                  setMessage('Event added');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              <Plus className="w-3.5 h-3.5 inline mr-1" /> Add
            </button>
          </div>
          <ul className="divide-y divide-slate-100 max-h-[60vh] overflow-auto">
            {calendar.map((ev) => {
              const propName = ev.property_name || properties.find((p) => String(p.id) === String(ev.property))?.name;
              const isShowing = ev.event_type === 'showing';
              return (
                <li key={ev.id}>
                  <button
                    type="button"
                    className="w-full py-2.5 text-sm flex justify-between gap-3 text-left hover:bg-slate-50 rounded-lg px-1"
                    onClick={() => setSelectedEvent(ev)}
                  >
                    <span className="min-w-0">
                      <span className="font-medium text-slate-800 block truncate">{ev.title}</span>
                      {isShowing && (
                        <span className="text-xs text-slate-500 block truncate mt-0.5">
                          {[propName, ev.assignee_email || ev.assignee_name].filter(Boolean).join(' · ') || 'Showing'}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-slate-500 shrink-0 text-right">
                      {formatEventTime(ev, ev.starts_at)}
                      <span className="block capitalize">{ev.event_type}</span>
                    </span>
                  </button>
                </li>
              );
            })}
            {!busy && calendar.length === 0 && <li className="text-sm text-slate-500 py-4">No events in this range.</li>}
          </ul>

          {selectedEvent && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-bold text-slate-900 min-w-0 break-words">{selectedEvent.title}</h3>
                <button type="button" className="shrink-0 min-h-10 px-2 -mr-2 text-xs font-semibold text-slate-500" onClick={() => setSelectedEvent(null)}>Close</button>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-sm">
                <div className="min-w-0">
                  <dt className="text-xs font-semibold text-slate-500">Type</dt>
                  <dd className="capitalize">{selectedEvent.event_type}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-semibold text-slate-500">When</dt>
                  <dd>
                    {formatEventTime(selectedEvent, selectedEvent.starts_at)}
                    {selectedEvent.ends_at ? ` – ${formatEventTime(selectedEvent, selectedEvent.ends_at)}` : ''}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-semibold text-slate-500">Property</dt>
                  <dd>
                    {selectedEvent.property_name
                      || properties.find((p) => String(p.id) === String(selectedEvent.property))?.name
                      || selectedEvent.property
                      || '—'}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs font-semibold text-slate-500">Assigned</dt>
                  <dd>{selectedEvent.assignee_email || selectedEvent.assignee_name || selectedEvent.assignee || '—'}</dd>
                </div>
              </dl>
              {selectedEvent.notes && (
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-500 mb-1">Notes</p>
                  <p className="text-sm text-slate-700 whitespace-pre-wrap">{selectedEvent.notes}</p>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'tasks' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 w-full sm:w-64 max-w-full" placeholder="Task title" value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} />
            <input type="date" className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!taskTitle.trim()) return;
                try {
                  await api.createStaffTask({ title: taskTitle.trim(), due_date: taskDue || null, priority: 'normal' });
                  setTaskTitle('');
                  setMessage('Task created');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Add task
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {tasks.map((t) => (
              <li key={t.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-slate-800 break-words">{t.title}</p>
                  <p className="text-xs text-slate-500">{t.status}{t.due_date ? ` · due ${t.due_date}` : ''}</p>
                </div>
                {t.status !== 'done' && (
                  <button type="button" className="shrink-0 min-h-10 px-2 text-xs font-semibold text-emerald-700" onClick={async () => { await api.completeStaffTask(t.id); load(); }}>
                    Complete
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'vendors' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2">
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" placeholder="Vendor name" value={vendorName} onChange={(e) => setVendorName(e.target.value)} />
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" placeholder="Trade" value={vendorTrade} onChange={(e) => setVendorTrade(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!vendorName.trim()) return;
                try {
                  await api.createVendor({ name: vendorName.trim(), trade: vendorTrade });
                  setVendorName('');
                  setVendorTrade('');
                  setMessage('Vendor added');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Add vendor
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {vendors.map((v) => (
              <li key={v.id} className="py-2 text-sm break-words">
                <span className="font-medium">{v.name}</span>
                <span className="text-slate-500 text-xs ml-2">{v.trade} {v.phone}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'deposits' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <select className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={depositTenantId} onChange={(e) => setDepositTenantId(e.target.value)}>
              <option value="">Select tenant</option>
              {tenants.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 w-28 max-w-full" placeholder="Amount" value={depositAmount} onChange={(e) => setDepositAmount(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!depositTenantId || !depositAmount) return;
                const amt = Number(depositAmount);
                try {
                  await api.createDepositRecord({
                    tenant: Number(depositTenantId),
                    amount_received: amt,
                    amount_held: amt,
                    status: 'held',
                    received_date: new Date().toISOString().slice(0, 10),
                  });
                  setDepositAmount('');
                  setMessage('Deposit record created');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Record deposit held
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {deposits.map((d) => (
              <li key={d.id} className="py-2 text-sm flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words">{d.tenant_name || d.tenant}</p>
                  <p className="text-xs text-slate-500">Held ${d.amount_held} · status {d.status}</p>
                </div>
                {d.status === 'held' || d.status === 'partial_refund' ? (
                  <button
                    type="button"
                    className="shrink-0 min-h-10 px-2 text-xs font-semibold text-indigo-700"
                    onClick={async () => {
                      const refund = window.prompt('Refund amount', String(d.amount_held)) || '0';
                      const deduct = window.prompt('Deduction amount', '0') || '0';
                      const notes = window.prompt('Notes', '') || '';
                      try {
                        await api.reconcileDeposit(d.id, {
                          amount_refunded: refund,
                          amount_deducted: deduct,
                          deduction_notes: notes,
                        });
                        setMessage('Deposit reconciled');
                        load();
                      } catch (e: any) {
                        setError(e.message);
                      }
                    }}
                  >
                    Reconcile
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'budgets' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <select className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={budgetCategory} onChange={(e) => setBudgetCategory(e.target.value)}>
              {['maintenance', 'utilities', 'insurance', 'cleaning', 'management', 'other'].map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 w-28 max-w-full" placeholder="Budget $" value={budgetAmount} onChange={(e) => setBudgetAmount(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!budgetAmount) return;
                try {
                  await api.createBudgetLine({
                    year: new Date().getFullYear(),
                    category: budgetCategory,
                    amount: Number(budgetAmount),
                  });
                  setBudgetAmount('');
                  setMessage('Budget line added');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Add budget line
            </button>
          </div>
          <div className="space-y-2 sm:hidden">
            {budgets.map((b) => (
              <div key={b.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm">
                <p className="font-semibold text-slate-800 capitalize">{b.category}</p>
                <div className="mt-1 grid grid-cols-2 gap-1 text-xs text-slate-600">
                  <span>Budget ${Number(b.budget).toFixed(0)}</span>
                  <span>Actual ${Number(b.actual).toFixed(0)}</span>
                  <span>Left ${Number(b.remaining).toFixed(0)}</span>
                  <span>{Number(b.pct_used).toFixed(0)}% used</span>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b">
                  <th className="py-2">Category</th>
                  <th>Budget</th>
                  <th>Actual</th>
                  <th>Remaining</th>
                  <th>% used</th>
                </tr>
              </thead>
              <tbody>
                {budgets.map((b) => (
                  <tr key={b.id} className="border-b border-slate-50">
                    <td className="py-2">{b.category}</td>
                    <td>${Number(b.budget).toFixed(0)}</td>
                    <td>${Number(b.actual).toFixed(0)}</td>
                    <td>${Number(b.remaining).toFixed(0)}</td>
                    <td>{Number(b.pct_used).toFixed(0)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'inspections' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <select className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={inspType} onChange={(e) => setInspType(e.target.value)}>
              <option value="move_in">Move-in</option>
              <option value="move_out">Move-out</option>
              <option value="routine">Routine</option>
              <option value="drive_by">Drive-by</option>
            </select>
            <select className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={inspPropertyId} onChange={(e) => setInspPropertyId(e.target.value)}>
              <option value="">Property</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name || p.address}</option>)}
            </select>
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!inspPropertyId) return;
                try {
                  await api.createInspection({
                    property: Number(inspPropertyId),
                    inspection_type: inspType,
                    status: 'scheduled',
                    scheduled_for: new Date().toISOString(),
                  });
                  setMessage('Inspection scheduled');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Schedule
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {inspections.map((i) => (
              <li key={i.id} className="py-2 text-sm break-words">
                <span className="font-medium">{i.property_name}</span>
                <span className="text-xs text-slate-500 ml-2">{i.inspection_type} · {i.status}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'preventive' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" placeholder="Title e.g. HVAC service" value={prevTitle} onChange={(e) => setPrevTitle(e.target.value)} />
            <select className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={prevPropertyId} onChange={(e) => setPrevPropertyId(e.target.value)}>
              <option value="">Property</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name || p.address}</option>)}
            </select>
            <input type="date" className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={prevDue} onChange={(e) => setPrevDue(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!prevTitle || !prevPropertyId || !prevDue) return;
                try {
                  await api.createPreventiveSchedule({
                    title: prevTitle,
                    property: Number(prevPropertyId),
                    next_due: prevDue,
                    frequency_days: 90,
                  });
                  setPrevTitle('');
                  setMessage('Preventive schedule added');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Add
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {preventive.map((p) => (
              <li key={p.id} className="py-2 text-sm flex justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words">{p.title}</p>
                  <p className="text-xs text-slate-500">{p.property_name} · next {p.next_due}</p>
                </div>
                <button type="button" className="shrink-0 min-h-10 px-2 text-xs font-semibold text-emerald-700" onClick={async () => { await api.completePreventiveSchedule(p.id); load(); }}>
                  Mark done
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'acquisition' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" placeholder="Deal title" value={dealTitle} onChange={(e) => setDealTitle(e.target.value)} />
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" placeholder="Address" value={dealAddress} onChange={(e) => setDealAddress(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!dealTitle.trim()) return;
                try {
                  await api.createAcquisitionDeal({ title: dealTitle.trim(), address: dealAddress, status: 'pipeline' });
                  setDealTitle('');
                  setDealAddress('');
                  setMessage('Acquisition deal added');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Add deal
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {deals.map((d) => (
              <li key={d.id} className="py-2 text-sm flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words">{d.title}</p>
                  <p className="text-xs text-slate-500">{d.address || 'No address'} · {d.status}</p>
                </div>
                <select
                  className="border rounded-lg px-2 py-1 text-xs min-h-10 max-w-full"
                  value={d.status}
                  onChange={async (e) => {
                    try {
                      await api.updateAcquisitionDeal(d.id, { status: e.target.value });
                      load();
                    } catch (err: any) {
                      setError(err.message);
                    }
                  }}
                >
                  {['pipeline', 'under_contract', 'due_diligence', 'closed', 'passed'].map((s) => (
                    <option key={s} value={s}>{s.replace('_', ' ')}</option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'rehab' && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 min-w-0">
          <div className="flex flex-wrap gap-2 items-end">
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" placeholder="Project title" value={rehabTitle} onChange={(e) => setRehabTitle(e.target.value)} />
            <select className="border rounded-lg px-2 py-1.5 text-sm min-h-10 min-w-0 max-w-full flex-1 basis-40 sm:flex-none" value={rehabPropertyId} onChange={(e) => setRehabPropertyId(e.target.value)}>
              <option value="">Property</option>
              {properties.map((p) => <option key={p.id} value={p.id}>{p.name || p.address}</option>)}
            </select>
            <input className="border rounded-lg px-2 py-1.5 text-sm min-h-10 w-28 max-w-full" placeholder="Budget" value={rehabBudget} onChange={(e) => setRehabBudget(e.target.value)} />
            <button
              type="button"
              className="min-h-10 px-3 py-1.5 min-h-10 lg:min-h-0 bg-indigo-600 text-white text-xs font-bold rounded-lg"
              onClick={async () => {
                if (!rehabTitle.trim() || !rehabPropertyId) return;
                try {
                  await api.createRehabProject({
                    title: rehabTitle.trim(),
                    property: Number(rehabPropertyId),
                    budget: rehabBudget ? Number(rehabBudget) : null,
                    status: 'planned',
                  });
                  setRehabTitle('');
                  setRehabBudget('');
                  setMessage('Rehab project added');
                  load();
                } catch (e: any) {
                  setError(e.message);
                }
              }}
            >
              Add rehab
            </button>
          </div>
          <ul className="divide-y divide-slate-100">
            {rehabs.map((r) => (
              <li key={r.id} className="py-2 text-sm flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium break-words">{r.title}</p>
                  <p className="text-xs text-slate-500">
                    {r.property_name} · {r.status}
                    {r.budget != null ? ` · budget $${r.budget}` : ''}
                    {r.spent != null ? ` · spent $${r.spent}` : ''}
                  </p>
                </div>
                {r.status !== 'completed' && (
                  <button
                    type="button"
                    className="shrink-0 min-h-10 px-2 text-xs font-semibold text-emerald-700"
                    onClick={async () => {
                      const spent = window.prompt('Final spent amount', String(r.spent || r.budget || 0)) || undefined;
                      try {
                        await api.completeRehabProject(r.id, spent != null ? Number(spent) : undefined);
                        load();
                      } catch (e: any) {
                        setError(e.message);
                      }
                    }}
                  >
                    Mark complete
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export default OperationsView;

import React, { useState, useEffect } from 'react';
import { MaintenanceRequest, MaintenanceStatus, Tenant } from '../types';
import { analyzeMaintenanceRequest } from '../services/geminiService';
import { api } from '../services/api';
import { 
  Wrench, MessageSquare, Loader2, Filter, Download, Search, 
  User, Calendar, CheckCircle, X, Paperclip, Send, AlertTriangle,
  Clock, ArrowRight, FileText
} from 'lucide-react';
import Modal from './Modal';
import ViewportPortal from './ViewportPortal';
import TicketPhotos from './TicketPhotos';
import { formatDateMMDDYYYY, formatDateTime, toLocalInputValue } from '../utils/date';

interface MaintenanceProps {
  requests: MaintenanceRequest[];
  tenants: Tenant[];
  onMaintenanceChange?: () => void;
}

const MaintenanceView: React.FC<MaintenanceProps> = ({ requests: initialRequests, tenants, onMaintenanceChange }) => {
  // State
  const [requests, setRequests] = useState<MaintenanceRequest[]>(initialRequests);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<MaintenanceRequest | null>(null);
  // Below lg the ticket details open as a full-screen sheet (portaled so it sits above the app shell).
  const [isBelowLg, setIsBelowLg] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = () => setIsBelowLg(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const [newRequestDesc, setNewRequestDesc] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  
  // Filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [priorityFilter, setPriorityFilter] = useState<string>('All');

  // Modal State
  const [commentText, setCommentText] = useState('');
  const [assigneeName, setAssigneeName] = useState('');
  const [vendors, setVendors] = useState<{ id: number | string; name: string; trade?: string }[]>([]);
  const [alertModal, setAlertModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'success' as 'success' | 'error' | 'info' | 'warning',
  });

  const tenantsMap = tenants.reduce((acc, t) => ({ ...acc, [t.id]: t }), {} as Record<string, Tenant>);

  // Sync requests when props change
  useEffect(() => {
    setRequests(initialRequests);
  }, [initialRequests]);

  useEffect(() => {
    api.getVendors().then(setVendors).catch(() => setVendors([]));
  }, []);

  // Filtering Logic
  const filteredRequests = requests.filter(req => {
    const matchesSearch = 
      req.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
      req.category.toLowerCase().includes(searchTerm.toLowerCase()) ||
      tenantsMap[req.tenantId]?.name.toLowerCase().includes(searchTerm.toLowerCase());
    
    const matchesStatus = statusFilter === 'All' || req.status === statusFilter;
    const matchesPriority = priorityFilter === 'All' || req.priority === priorityFilter;

    return matchesSearch && matchesStatus && matchesPriority;
  });

  // Actions
  const handleAnalyze = async () => {
    if (!newRequestDesc || tenants.length === 0) return;
    setIsAnalyzing(true);
    setErrorMessage(null);
    try {
      const result = await analyzeMaintenanceRequest(newRequestDesc);
      const newTicketData: Partial<MaintenanceRequest> = {
        tenantId: tenants[0].id, // Defaulting to first tenant for quick add demo
        category: 'General',
        description: newRequestDesc,
        status: MaintenanceStatus.OPEN,
        priority: result.priority as any || 'Medium',
        updates: [{
          date: new Date().toISOString().split('T')[0],
          message: `AI Analysis: Recommended ${result.vendorType} - ${result.summary}`,
          author: 'System'
        }]
      };
      const createdTicket = await api.createMaintenanceRequest(newTicketData);
      setRequests([createdTicket, ...requests]);
      setNewRequestDesc('');
      if (onMaintenanceChange) {
        onMaintenanceChange();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to create maintenance request');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const updateTicketStatus = async (id: string, newStatus: MaintenanceStatus) => {
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const updated = await api.updateMaintenanceRequest(id, { status: newStatus });
      setRequests(requests.map(r => r.id === id ? updated : r));
      if (selectedTicket && selectedTicket.id === id) {
        setSelectedTicket(updated);
      }
      if (onMaintenanceChange) {
        onMaintenanceChange();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to update status');
    } finally {
      setIsSaving(false);
    }
  };

  const assignTicket = async (id: string) => {
    if (!assigneeName) return;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const updated = await api.updateMaintenanceRequest(id, { assignedTo: assigneeName });
      setRequests(requests.map(r => r.id === id ? updated : r));
      if (selectedTicket && selectedTicket.id === id) {
        setSelectedTicket(updated);
      }
      await addUpdate(id, `Ticket assigned to ${assigneeName}`);
      setAssigneeName('');
      if (onMaintenanceChange) {
        onMaintenanceChange();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to assign ticket');
    } finally {
      setIsSaving(false);
    }
  };

  const addUpdate = async (id: string, message: string) => {
    const ticket = requests.find(r => r.id === id);
    if (!ticket) return;
    
    const newUpdate = {
      date: new Date().toISOString().split('T')[0],
      message,
      author: 'Manager'
    };
    const updatedUpdates = [...(ticket.updates || []), newUpdate];
    
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const updated = await api.updateMaintenanceRequest(id, { updates: updatedUpdates });
      setRequests(requests.map(r => r.id === id ? updated : r));
      if (selectedTicket && selectedTicket.id === id) {
        setSelectedTicket(updated);
      }
      if (onMaintenanceChange) {
        onMaintenanceChange();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to add update');
    } finally {
      setIsSaving(false);
    }
  };

  const formatVisitLabel = (iso: string) => {
    try {
      return formatDateTime(iso);
    } catch {
      return iso;
    }
  };

  const setWorkflowStatus = async (id: string, newStatus: MaintenanceStatus, note?: string) => {
    const ticket = requests.find((r) => r.id === id) || selectedTicket;
    if (!ticket) return;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const payload: Partial<MaintenanceRequest> = { status: newStatus };
      if (note) {
        payload.updates = [
          ...(ticket.updates || []),
          { date: new Date().toISOString(), message: note, author: 'Manager' },
        ];
      }
      const updated = await api.updateMaintenanceRequest(id, payload);
      setRequests((prev) => prev.map((r) => (r.id === id ? updated : r)));
      if (selectedTicket?.id === id) setSelectedTicket(updated);
      onMaintenanceChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to update status');
    } finally {
      setIsSaving(false);
    }
  };

  const completionFileInputRef = React.useRef<HTMLInputElement>(null);

  const handleAttachFile = () => {
    completionFileInputRef.current?.click();
  };

  const handleCompletionFilesSelected = async (files: FileList | null) => {
    if (!selectedTicket || !files?.length) return;
    setIsSaving(true);
    setErrorMessage(null);
    try {
      const existing = [...(selectedTicket.completionAttachments || [])];
      const addedNotes: string[] = [];
      for (const file of Array.from(files)) {
        if (file.size > 6 * 1024 * 1024) {
          throw new Error(`${file.name} is larger than 6MB`);
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
          reader.readAsDataURL(file);
        });
        if (!dataUrl) continue;
        existing.push({ name: file.name, url: dataUrl });
        addedNotes.push(file.name);
      }
      if (!addedNotes.length) return;
      const note = {
        date: new Date().toISOString(),
        message: `Attached completion file(s): ${addedNotes.join(', ')}`,
        author: 'Manager',
      };
      const updated = await api.updateMaintenanceRequest(selectedTicket.id, {
        completionAttachments: existing,
        updates: [...(selectedTicket.updates || []), note],
      });
      setRequests((prev) => prev.map((r) => (r.id === selectedTicket.id ? updated : r)));
      setSelectedTicket(updated);
      onMaintenanceChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to attach file');
    } finally {
      setIsSaving(false);
      if (completionFileInputRef.current) completionFileInputRef.current.value = '';
    }
  };

  const handleExport = () => {
    const csvContent = "data:text/csv;charset=utf-8," 
      + "ID,Tenant,Category,Status,Priority,Date\n"
      + filteredRequests.map(r => `${r.id},${tenantsMap[r.tenantId]?.name},${r.category},${r.status},${r.priority},${r.createdAt}`).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "maintenance_tickets.csv");
    document.body.appendChild(link);
    link.click();
  };

  // Color Helpers
  const getPriorityColor = (p: string) => {
    switch (p) {
      case 'Emergency': return 'bg-rose-100 text-rose-700 border-rose-200';
      case 'High': return 'bg-orange-100 text-orange-700 border-orange-200';
      case 'Medium': return 'bg-amber-100 text-amber-700 border-amber-200';
      default: return 'bg-blue-100 text-blue-700 border-blue-200';
    }
  };

  const getStatusColor = (s: string) => {
    switch (s) {
      case 'Open':
      case 'Under Review':
        return 'text-rose-600 bg-rose-50';
      case 'Assigned':
      case 'Scheduled':
      case 'In Progress':
      case 'Awaiting Parts':
        return 'text-amber-600 bg-amber-50';
      case 'Completed':
      case 'Resolved':
        return 'text-emerald-600 bg-emerald-50';
      case 'Closed':
        return 'text-slate-600 bg-slate-100';
      default:
        return 'text-slate-600';
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 h-full flex flex-col min-w-0">
      {/* Error Message */}
      {errorMessage && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-rose-800 text-sm flex items-center justify-between gap-2">
          <span className="min-w-0 break-words">{errorMessage}</span>
          <button onClick={() => setErrorMessage(null)} className="text-rose-600 hover:text-rose-800 inline-flex items-center justify-center min-h-[40px] min-w-[40px] -my-2 -mr-2 flex-shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header & Actions */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-800 break-words">Maintenance Hub</h2>
          <p className="text-slate-500 text-sm sm:text-base">Track repairs, assign vendors, and manage tenant requests.</p>
        </div>
        <div className="flex gap-2 w-full md:w-auto">
          <button 
            onClick={handleExport}
            className="flex-1 md:flex-none flex items-center justify-center px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium shadow-sm transition-colors min-h-[44px]"
          >
            <Download className="w-4 h-4 mr-2" /> Export CSV
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white p-3 sm:p-4 rounded-xl shadow-sm border border-slate-200 flex flex-col md:flex-row gap-3 sm:gap-4 items-stretch md:items-center">
        <div className="relative flex-1 w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input 
            type="text" 
            placeholder="Search tickets, tenants, or categories..."
            className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 outline-none text-slate-900 placeholder-slate-500 min-h-[44px]"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          <select 
            className="flex-1 min-w-0 basis-36 md:basis-auto p-2.5 border border-slate-300 rounded-lg bg-white text-sm font-medium text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500 min-h-[44px]"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="All">All Statuses</option>
            <option value="Open">Open</option>
            <option value="Under Review">Under Review</option>
            <option value="Assigned">Assigned</option>
            <option value="Scheduled">Scheduled</option>
            <option value="In Progress">In Progress</option>
            <option value="Awaiting Parts">Awaiting Parts</option>
            <option value="Completed">Completed</option>
            <option value="Resolved">Resolved</option>
            <option value="Closed">Closed</option>
          </select>
          <select 
            className="flex-1 md:flex-none min-w-0 basis-36 md:basis-auto p-2.5 min-h-[44px] border border-slate-300 rounded-lg bg-white text-sm font-medium text-slate-700 outline-none focus:ring-2 focus:ring-indigo-500"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
          >
            <option value="All">All Priorities</option>
            <option value="Emergency">Emergency</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 flex-1 min-h-0 lg:overflow-hidden">
        
        {/* Ticket List */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col min-h-0 min-w-0 lg:overflow-hidden">
          <div className="p-4 border-b border-slate-200 bg-slate-50 flex justify-between items-center">
            <h3 className="font-bold text-slate-800">Active Tickets ({filteredRequests.length})</h3>
          </div>
          <div className="flex-1 p-2 space-y-2 lg:overflow-y-auto max-h-none lg:max-h-full">
            {filteredRequests.map((req) => (
              <div 
                key={req.id} 
                onClick={() => setSelectedTicket(req)}
                className={`
                  p-3 sm:p-4 rounded-lg border transition-all cursor-pointer hover:shadow-md min-w-0
                  ${selectedTicket?.id === req.id 
                    ? 'bg-indigo-50 border-indigo-500 ring-1 ring-indigo-500' 
                    : 'bg-white border-slate-200 hover:border-indigo-300'}
                `}
              >
                <div className="flex justify-between items-start gap-2 mb-2">
                   <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
                      <span className="font-mono text-xs text-slate-500">#{req.id}</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border ${getPriorityColor(req.priority)}`}>
                        {req.priority}
                      </span>
                      <span className="text-sm font-bold text-slate-800 break-words min-w-0">{req.category}</span>
                   </div>
                   <span className={`text-xs font-bold px-2 py-1 rounded-full flex-shrink-0 whitespace-nowrap ${getStatusColor(req.status)}`}>
                      {req.status}
                   </span>
                </div>
                <p className="text-sm text-slate-600 line-clamp-2 mb-3 break-words">{req.description}</p>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-500">
                   <div className="flex items-center gap-2 min-w-0">
                      <User className="w-3 h-3 flex-shrink-0" />
                      <span className="truncate">{tenantsMap[req.tenantId]?.name}</span>
                      <span className="text-slate-300">|</span>
                      <span className="truncate">{tenantsMap[req.tenantId]?.propertyUnit}</span>
                   </div>
                   <div className="flex items-center gap-2 flex-shrink-0">
                      <Clock className="w-3 h-3" />
                      <span>{formatDateTime(req.createdAt)}</span>
                   </div>
                </div>
              </div>
            ))}
            {filteredRequests.length === 0 && (
               <div className="p-8 text-center text-slate-400">No tickets found matching your filters.</div>
            )}
          </div>
        </div>

        {/* Ticket Details Panel */}
        {(() => {
        const detailsPanel = (
        <div className={`bg-white rounded-xl shadow-sm border border-slate-200 flex-col overflow-hidden min-w-0 ${
          selectedTicket
            ? 'flex max-lg:fixed max-lg:inset-0 max-lg:z-[200] max-lg:h-[100dvh] max-lg:rounded-none max-lg:border-0 max-lg:shadow-2xl'
            : 'hidden lg:flex'
        }`}>
          {selectedTicket ? (
             <>
               <div className="px-4 py-2 sm:p-4 border-b border-slate-200 bg-slate-50 flex justify-between items-center gap-2 flex-shrink-0">
                 <div className="min-w-0">
                   <h3 className="font-bold text-slate-800 flex flex-wrap items-center gap-x-2">
                     Ticket Details <span className="text-slate-500 font-normal text-sm">#{selectedTicket.id}</span>
                   </h3>
                 </div>
                 <button onClick={() => setSelectedTicket(null)} className="text-slate-400 hover:text-slate-600 inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 flex-shrink-0" aria-label="Close ticket details">
                    <X className="w-5 h-5" />
                 </button>
               </div>
               
               <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-6">
                  {/* Status Control */}
                  <div className="space-y-3 bg-slate-50 p-3 rounded-lg border border-slate-200">
                     <div className="flex flex-wrap items-center justify-between gap-2">
                       <span className="text-sm font-medium text-slate-700">Current Status</span>
                       <select 
                         value={selectedTicket.status}
                         onChange={(e) => updateTicketStatus(selectedTicket.id, e.target.value as MaintenanceStatus)}
                         className={`text-sm font-bold border-none rounded focus:ring-0 cursor-pointer bg-transparent min-h-[40px] ${getStatusColor(selectedTicket.status)}`}
                       >
                          <option value={MaintenanceStatus.OPEN}>Open</option>
                          <option value={MaintenanceStatus.UNDER_REVIEW}>Under Review</option>
                          <option value={MaintenanceStatus.ASSIGNED}>Assigned</option>
                          <option value={MaintenanceStatus.SCHEDULED}>Scheduled</option>
                          <option value={MaintenanceStatus.IN_PROGRESS}>In Progress</option>
                          <option value={MaintenanceStatus.AWAITING_PARTS}>Awaiting Parts</option>
                          <option value={MaintenanceStatus.COMPLETED}>Completed</option>
                          <option value={MaintenanceStatus.RESOLVED}>Resolved</option>
                          <option value={MaintenanceStatus.CLOSED}>Closed</option>
                       </select>
                     </div>
                     <div className="flex flex-wrap gap-2">
                       <button
                         type="button"
                         disabled={isSaving || !selectedTicket.scheduledFor}
                         onClick={() => setWorkflowStatus(
                           selectedTicket.id,
                           MaintenanceStatus.SCHEDULED,
                           selectedTicket.scheduledFor
                             ? `Visit scheduled for ${formatVisitLabel(selectedTicket.scheduledFor)}.`
                             : 'Marked scheduled.',
                         )}
                         className="min-h-[40px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-40"
                       >
                         Confirm scheduled
                       </button>
                       <button
                         type="button"
                         disabled={isSaving}
                         onClick={() => setWorkflowStatus(selectedTicket.id, MaintenanceStatus.IN_PROGRESS, 'Work started on site.')}
                         className="min-h-[40px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                       >
                         Start work
                       </button>
                       <button
                         type="button"
                         disabled={isSaving}
                         onClick={() => setWorkflowStatus(selectedTicket.id, MaintenanceStatus.COMPLETED, 'Work completed.')}
                         className="min-h-[40px] px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 disabled:opacity-40"
                       >
                         Mark completed
                       </button>
                     </div>
                     <p className="text-[11px] text-slate-500">Typical path: assign vendor → set visit time → start work → completed.</p>
                  </div>

                  {/* Description */}
                  <div>
                     <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Issue Description</h4>
                     <p className="text-sm text-slate-800 leading-relaxed bg-slate-50 p-3 rounded border border-slate-100 break-words whitespace-pre-wrap">
                        {selectedTicket.description}
                     </p>
                  </div>

                  <TicketPhotos ticketId={selectedTicket.id} count={selectedTicket.imageCount || 0} />

                  {/* Work order */}
                  <div key={`work-order-${selectedTicket.id}`} className="space-y-3 border border-slate-200 rounded-lg p-3 bg-slate-50/60">
                     <h4 className="text-xs font-bold text-slate-500 uppercase">Work order</h4>
                     <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <label className="text-xs font-semibold text-slate-500">
                          WO #
                          <input
                            className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm bg-white"
                            defaultValue={selectedTicket.workOrderNumber || ''}
                            onBlur={async (e) => {
                              const val = e.target.value.trim();
                              if (val === (selectedTicket.workOrderNumber || '')) return;
                              setIsSaving(true);
                              try {
                                const updated = await api.updateMaintenanceRequest(selectedTicket.id, { workOrderNumber: val });
                                setRequests((prev) => prev.map((r) => (r.id === selectedTicket.id ? updated : r)));
                                setSelectedTicket(updated);
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                          />
                        </label>
                        <label className="text-xs font-semibold text-slate-500">
                          Scheduled
                          <input
                            type="datetime-local"
                            className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm bg-white"
                            defaultValue={toLocalInputValue(selectedTicket.scheduledFor)}
                            onBlur={async (e) => {
                              if (e.target.value === toLocalInputValue(selectedTicket.scheduledFor)) return;
                              const val = e.target.value ? new Date(e.target.value).toISOString() : '';
                              setIsSaving(true);
                              try {
                                const note = val
                                  ? {
                                      date: new Date().toISOString(),
                                      message: `Visit scheduled for ${formatVisitLabel(val)}${selectedTicket.vendorName || selectedTicket.assignedTo ? ` with ${selectedTicket.vendorName || selectedTicket.assignedTo}` : ''}.`,
                                      author: 'Manager',
                                    }
                                  : null;
                                const updated = await api.updateMaintenanceRequest(selectedTicket.id, {
                                  scheduledFor: val,
                                  status: val ? MaintenanceStatus.SCHEDULED : selectedTicket.status,
                                  ...(note ? { updates: [...(selectedTicket.updates || []), note] } : {}),
                                });
                                setRequests((prevReqs) => prevReqs.map((r) => (r.id === selectedTicket.id ? updated : r)));
                                setSelectedTicket(updated);
                                onMaintenanceChange?.();
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                          />
                        </label>
                        <label className="text-xs font-semibold text-slate-500">
                          Est. cost
                          <input
                            type="number"
                            step="0.01"
                            className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm bg-white"
                            defaultValue={selectedTicket.estimatedCost ?? ''}
                            onBlur={async (e) => {
                              const n = e.target.value === '' ? null : Number(e.target.value);
                              if (n === (selectedTicket.estimatedCost ?? null)) return;
                              setIsSaving(true);
                              try {
                                const updated = await api.updateMaintenanceRequest(selectedTicket.id, { estimatedCost: n });
                                setRequests((prev) => prev.map((r) => (r.id === selectedTicket.id ? updated : r)));
                                setSelectedTicket(updated);
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                          />
                        </label>
                        <label className="text-xs font-semibold text-slate-500">
                          Actual cost
                          <input
                            type="number"
                            step="0.01"
                            className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm bg-white"
                            defaultValue={selectedTicket.actualCost ?? ''}
                            onBlur={async (e) => {
                              const n = e.target.value === '' ? null : Number(e.target.value);
                              if (n === (selectedTicket.actualCost ?? null)) return;
                              setIsSaving(true);
                              try {
                                const updated = await api.updateMaintenanceRequest(selectedTicket.id, { actualCost: n });
                                setRequests((prev) => prev.map((r) => (r.id === selectedTicket.id ? updated : r)));
                                setSelectedTicket(updated);
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                          />
                        </label>
                        <label className="text-xs font-semibold text-slate-500 sm:col-span-2">
                          Vendor directory
                          <select
                            className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm bg-white"
                            value={selectedTicket.vendorId || ''}
                            onChange={async (e) => {
                              const vendorId = e.target.value || null;
                              const vendor = vendors.find((v) => String(v.id) === String(vendorId));
                              setIsSaving(true);
                              try {
                                const note = vendor
                                  ? {
                                      date: new Date().toISOString(),
                                      message: `Assigned to ${vendor.name}${vendor.trade ? ` (${vendor.trade})` : ''}.`,
                                      author: 'Manager',
                                    }
                                  : null;
                                const updated = await api.updateMaintenanceRequest(selectedTicket.id, {
                                  vendorId,
                                  assignedTo: vendor?.name || (vendorId ? selectedTicket.assignedTo : ''),
                                  status: vendorId ? MaintenanceStatus.ASSIGNED : selectedTicket.status,
                                  ...(note ? { updates: [...(selectedTicket.updates || []), note] } : {}),
                                });
                                setRequests((prev) => prev.map((r) => (r.id === selectedTicket.id ? updated : r)));
                                setSelectedTicket(updated);
                                onMaintenanceChange?.();
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                          >
                            <option value="">Select vendor…</option>
                            {[...vendors]
                              .sort((a, b) => {
                                const cat = String(selectedTicket.category || '').toLowerCase();
                                const score = (v: { trade?: string }) => {
                                  const trade = String(v.trade || '').toLowerCase();
                                  if (!cat || !trade) return 1;
                                  if (trade.includes(cat) || cat.includes(trade)) return 0;
                                  if (cat.includes('hvac') && (trade.includes('hvac') || trade.includes('hvac') || trade.includes('air'))) return 0;
                                  if (cat.includes('plumb') && trade.includes('plumb')) return 0;
                                  if (cat.includes('electr') && trade.includes('electr')) return 0;
                                  return 1;
                                };
                                return score(a) - score(b) || String(a.name).localeCompare(String(b.name));
                              })
                              .map((v) => (
                              <option key={v.id} value={String(v.id)}>
                                {v.name}{v.trade ? ` (${v.trade})` : ''}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-xs font-semibold text-slate-500 sm:col-span-2">
                          Scope of work
                          <textarea
                            className="mt-1 w-full min-w-0 min-h-[40px] border rounded-lg px-2 py-1.5 text-sm bg-white min-h-[64px]"
                            defaultValue={selectedTicket.scopeOfWork || ''}
                            onBlur={async (e) => {
                              const val = e.target.value;
                              if (val === (selectedTicket.scopeOfWork || '')) return;
                              setIsSaving(true);
                              try {
                                const updated = await api.updateMaintenanceRequest(selectedTicket.id, { scopeOfWork: val });
                                setRequests((prev) => prev.map((r) => (r.id === selectedTicket.id ? updated : r)));
                                setSelectedTicket(updated);
                              } finally {
                                setIsSaving(false);
                              }
                            }}
                          />
                        </label>
                     </div>
                  </div>

                  {/* Assignment */}
                  <div>
                     <h4 className="text-xs font-bold text-slate-500 uppercase mb-2">Assignment</h4>
                     {selectedTicket.assignedTo ? (
                        <div className="flex items-center justify-between gap-2 p-3 bg-indigo-50 border border-indigo-100 rounded-lg">
                           <div className="flex items-center gap-2 min-w-0">
                              <div className="w-8 h-8 flex-shrink-0 bg-indigo-200 rounded-full flex items-center justify-center text-indigo-700 text-xs font-bold">
                                 {selectedTicket.assignedTo.charAt(0)}
                              </div>
                              <div className="min-w-0">
                                 <p className="text-sm font-bold text-indigo-900 break-words">{selectedTicket.assignedTo}</p>
                                 <p className="text-xs text-indigo-600">
                                   {selectedTicket.vendorName ? 'Directory vendor' : 'Assigned Vendor'}
                                 </p>
                              </div>
                           </div>
                           <button onClick={() => updateTicketStatus(selectedTicket.id, MaintenanceStatus.OPEN)} className="text-xs text-indigo-500 hover:text-indigo-700 min-h-[40px] px-2 flex-shrink-0">Reassign</button>
                        </div>
                     ) : (
                        <div className="flex gap-2">
                           <input 
                             type="text" 
                             placeholder="Enter vendor name..." 
                             className="flex-1 min-w-0 p-2 min-h-[44px] border border-slate-300 rounded-lg text-sm bg-white text-slate-900 placeholder-slate-500"
                             value={assigneeName}
                             onChange={(e) => setAssigneeName(e.target.value)}
                           />
                           <button 
                             onClick={() => assignTicket(selectedTicket.id)}
                             disabled={!assigneeName}
                             className="px-3 py-2 min-h-[44px] flex-shrink-0 bg-slate-800 text-white text-sm font-medium rounded-lg hover:bg-slate-900 disabled:opacity-50"
                           >
                              Assign
                           </button>
                        </div>
                     )}
                  </div>

                  {/* Activity Feed */}
                  <div className="border-t border-slate-100 pt-4">
                     <h4 className="text-xs font-bold text-slate-500 uppercase mb-3">Updates & Comments</h4>
                     <div className="space-y-3 max-h-48 overflow-y-auto mb-4 pr-2">
                        {selectedTicket.updates?.map((u, i) => (
                           <div key={i} className="flex gap-3 text-sm">
                              <div className="flex-shrink-0 mt-0.5">
                                 {u.author === 'System' ? (
                                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                                 ) : (
                                    <MessageSquare className="w-4 h-4 text-slate-400" />
                                 )}
                              </div>
                              <div className="min-w-0">
                                 <p className="text-slate-800 break-words"><span className="font-bold text-slate-700">{u.author}:</span> {u.message}</p>
                                 <p className="text-xs text-slate-500">{formatDateTime(u.date)}</p>
                              </div>
                           </div>
                        ))}
                        {(!selectedTicket.updates || selectedTicket.updates.length === 0) && (
                           <p className="text-sm text-slate-400 italic">No updates yet.</p>
                        )}
                     </div>
                     
                     <div className="flex gap-2">
                        <input 
                          type="text"
                          placeholder="Add an internal note or update..."
                          className="flex-1 min-w-0 p-2 min-h-[44px] border border-slate-300 rounded-lg text-sm bg-white text-slate-900 placeholder-slate-500"
                          value={commentText}
                          onChange={(e) => setCommentText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && commentText) {
                              addUpdate(selectedTicket.id, commentText);
                              setCommentText('');
                            }
                          }}
                        />
                        <button 
                          onClick={() => {
                             if (commentText) {
                                addUpdate(selectedTicket.id, commentText);
                                setCommentText('');
                             }
                          }}
                          className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center flex-shrink-0 bg-slate-100 text-slate-600 rounded-lg hover:bg-slate-200"
                          aria-label="Add update"
                        >
                           <Send className="w-4 h-4" />
                        </button>
                     </div>
                  </div>

                  {/* Completion Actions */}
                  {(selectedTicket.status === MaintenanceStatus.COMPLETED
                    || selectedTicket.status === MaintenanceStatus.RESOLVED
                    || selectedTicket.status === MaintenanceStatus.CLOSED) && (
                     <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-lg">
                        <h4 className="text-sm font-bold text-emerald-800 mb-2">Resolution</h4>
                        <p className="text-xs text-emerald-800/80 mb-3">
                          Status email already goes to the tenant when you change status. Add a final note above if needed.
                        </p>
                        <div className="space-y-2">
                           <input
                             ref={completionFileInputRef}
                             type="file"
                             accept="image/*,.pdf,application/pdf"
                             multiple
                             className="hidden"
                             onChange={(e) => void handleCompletionFilesSelected(e.target.files)}
                           />
                           {selectedTicket.completionAttachments?.map((file, i) => (
                              <div key={i} className="flex items-center gap-2 text-sm text-emerald-700 bg-white/50 p-2 rounded">
                                 <FileText className="w-4 h-4 flex-shrink-0" />
                                 {file.url && file.url !== '#' ? (
                                   <a href={file.url} target="_blank" rel="noreferrer" className="flex-1 truncate underline hover:text-emerald-900">
                                     {file.name}
                                   </a>
                                 ) : (
                                   <span className="flex-1 truncate">{file.name}</span>
                                 )}
                                 <CheckCircle className="w-4 h-4 flex-shrink-0" />
                              </div>
                           ))}
                           <button 
                              type="button"
                              onClick={handleAttachFile}
                              disabled={isSaving}
                              className="w-full py-2 min-h-[44px] border border-dashed border-emerald-300 text-emerald-700 rounded-lg text-sm font-medium hover:bg-emerald-100 flex items-center justify-center gap-2 disabled:opacity-50"
                           >
                              <Paperclip className="w-4 h-4" /> {isSaving ? 'Uploading…' : 'Attach Photo / PDF'}
                           </button>
                        </div>
                     </div>
                  )}
               </div>
             </>
          ) : (
             <div className="flex-1 flex flex-col items-center justify-center text-slate-400 p-8 text-center">
                <Wrench className="w-12 h-12 mb-4 opacity-20" />
                <p className="font-medium">Select a ticket to view details</p>
                <p className="text-sm mt-2">Manage assignments, update status, and communicate with tenants.</p>
             </div>
          )}
        </div>
        );
        return isBelowLg && selectedTicket ? <ViewportPortal>{detailsPanel}</ViewportPortal> : detailsPanel;
        })()}
      </div>
      
      {/* Quick Add (Preserved for Manager usage) */}
      <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 md:hidden">
         <p className="text-xs font-bold text-slate-500 uppercase mb-2">Quick Add Ticket</p>
         <div className="flex gap-2">
            <input 
               type="text"
               placeholder="Describe issue..."
               className="flex-1 min-w-0 p-2 min-h-[44px] border border-slate-300 rounded-lg text-sm bg-white text-slate-900"
               value={newRequestDesc}
               onChange={(e) => setNewRequestDesc(e.target.value)}
            />
            <button onClick={handleAnalyze} className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center flex-shrink-0 bg-indigo-600 text-white rounded-lg" aria-label="Add ticket">
               {isAnalyzing ? <Loader2 className="w-4 h-4 animate-spin"/> : <ArrowRight className="w-4 h-4"/>}
            </button>
         </div>
      </div>

      {/* Alert Modal */}
      <Modal
        isOpen={alertModal.isOpen}
        onClose={() => setAlertModal({ ...alertModal, isOpen: false })}
        title={alertModal.title}
        message={alertModal.message}
        type={alertModal.type}
      />
    </div>
  );
};

export default MaintenanceView;
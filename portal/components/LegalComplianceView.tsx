import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Tenant, LegalNoticeType, LegalDocument, NoticeTemplate } from '../types';
import { api } from '../services/api';
import { 
  AlertTriangle, FileText, Send, Printer, Loader2, History, 
  FileSignature, Download, CheckCircle2, Search, Mail, PenTool, Save, Plus, X
} from 'lucide-react';
import Modal from './Modal';
import ViewportPortal from './ViewportPortal';
import PdfCanvasViewer from './PdfCanvasViewer';
import { formatDateMMDDYYYY } from '../utils/date';
import { buildLeaseDownloadFilename } from '../utils/leaseDocument';

const LeaseTemplateDesigner = lazy(() => import('./LeaseTemplateDesigner'));

interface LegalComplianceProps {
  tenants: Tenant[];
}

const LegalComplianceView: React.FC<LegalComplianceProps> = ({ tenants }) => {
  const [activeTab, setActiveTab] = useState<'signed-leases' | 'generate' | 'history' | 'templates' | 'lease-templates'>('signed-leases');
  
  // Generate State
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [noticeType, setNoticeType] = useState<LegalNoticeType>(LegalNoticeType.NOTICE_TO_VACATE_3_DAY);
  const [generatedDoc, setGeneratedDoc] = useState<string>('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedTemplateId, setGeneratedTemplateId] = useState<string>('');
  const [generatedDocId, setGeneratedDocId] = useState<string>('');
  const [blankValues, setBlankValues] = useState<Record<number, string>>({});
  const [savedLandlordSig, setSavedLandlordSig] = useState<string>('');
  const [landlordSigned, setLandlordSigned] = useState(false);

  useEffect(() => {
    api.getLandlordSignature().then(s => setSavedLandlordSig(s.image || '')).catch(() => setSavedLandlordSig(''));
  }, []);

  // History State
  const [history, setHistory] = useState<LegalDocument[]>([]);

  // Signed leases library (fully executed PDFs)
  const [signedLeases, setSignedLeases] = useState<any[]>([]);
  const [signedLeasesLoading, setSignedLeasesLoading] = useState(false);
  const [signedLeasesError, setSignedLeasesError] = useState<string | null>(null);
  const [signedSearch, setSignedSearch] = useState('');
  const [openingLeaseId, setOpeningLeaseId] = useState<string | null>(null);
  // URL of a preview pdf.js could not render (shows a download fallback instead).
  const [pdfPreviewFailedUrl, setPdfPreviewFailedUrl] = useState<string | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    url: string;
    title: string;
    filename: string;
  } | null>(null);

  useEffect(() => {
    if (activeTab !== 'signed-leases') return;
    let cancelled = false;
    const load = async () => {
      setSignedLeasesLoading(true);
      setSignedLeasesError(null);
      try {
        const rows = await api.getSignedLeases();
        if (!cancelled) setSignedLeases(rows);
      } catch (e) {
        if (!cancelled) {
          setSignedLeases([]);
          setSignedLeasesError(e instanceof Error ? e.message : 'Could not load signed leases.');
        }
      } finally {
        if (!cancelled) setSignedLeasesLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  const closePdfPreview = () => {
    setPdfPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  useEffect(() => {
    return () => {
      if (pdfPreview?.url) URL.revokeObjectURL(pdfPreview.url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!pdfPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePdfPreview();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pdfPreview]);

  const openSignedLeasePdf = async (
    docId: string,
    tenantLabel: string,
    unitLabel?: string,
    signedAt?: string,
  ) => {
    setOpeningLeaseId(docId);
    try {
      const blob = await api.getLegalDocumentPdfAsBlob(docId);
      const url = URL.createObjectURL(blob);
      const filename = buildLeaseDownloadFilename({
        tenantName: tenantLabel,
        propertyUnit: unitLabel,
        signedAt,
        prefix: 'Signed_Lease',
      });
      setPdfPreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return {
          url,
          title: tenantLabel ? `Signed lease — ${tenantLabel}` : 'Signed lease',
          filename,
        };
      });
    } catch (e) {
      setModalState({
        isOpen: true,
        title: 'Could not open lease',
        message: e instanceof Error ? e.message : 'Failed to load the signed PDF.',
        type: 'error',
      });
    } finally {
      setOpeningLeaseId(null);
    }
  };

  // Modal State
  const [modalState, setModalState] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info' as 'success' | 'error' | 'info' | 'warning',
  });

  // Templates State — loaded from backend LeaseTemplate
  const [templates, setTemplates] = useState<NoticeTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [editingTemplateContent, setEditingTemplateContent] = useState('');
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoadingTemplates(true);
      try {
        const apiTemplates = await api.getLeaseTemplates();
        if (cancelled) return;
        const mapped: NoticeTemplate[] = (apiTemplates || []).map((t: any) => ({
          id: String(t.id),
          name: t.name,
          type: t.name?.includes('Notice')
            ? LegalNoticeType.NOTICE_TO_VACATE_3_DAY
            : t.name?.includes('Termination')
              ? LegalNoticeType.LEASE_TERMINATION_30_DAY
              : LegalNoticeType.LEASE_VIOLATION,
          content: t.content || '',
          lastUpdated: t.updated_at || t.updatedAt || new Date().toISOString().slice(0, 10),
        }));
        // Residential lease docs first in Legal → Templates
        mapped.sort((a, b) => {
          const score = (n: string) => {
            if (n === 'Residential Lease Application') return 0;
            if (n === 'Authorization to Release Information') return 1;
            if (n.includes('Residential Lease')) return 2;
            return 3;
          };
          return score(a.name) - score(b.name) || a.name.localeCompare(b.name);
        });
        setTemplates(mapped);
        if (mapped.length > 0 && !selectedTemplateId) {
          setSelectedTemplateId(mapped[0].id);
          setEditingTemplateContent(mapped[0].content);
        }
      } catch (e) {
        console.error('Failed to load legal templates:', e);
      } finally {
        if (!cancelled) setIsLoadingTemplates(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const tenantsMap = tenants.reduce((acc, t) => ({ ...acc, [t.id]: t }), {} as Record<string, Tenant>);
  // Legal/Compliance actions should only be available for actual tenants
  // (not pending applicants).
  const eligibleTenants = tenants.filter(t => t.status === 'Active' || t.status === 'Eviction Pending');
  const delinquentTenants = eligibleTenants.filter(
    (t) => t.balance > 0 || t.status === 'Eviction Pending'
  );

  const filteredSignedLeases = signedLeases.filter((doc) => {
    const q = signedSearch.trim().toLowerCase();
    if (!q) return true;
    const hay = [
      doc.tenantName,
      doc.tenantUnit,
      tenantsMap[doc.tenantId]?.name,
      tenantsMap[doc.tenantId]?.propertyUnit,
      doc.type,
      doc.kind,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });

  // --- Actions ---

  const handleGenerate = async () => {
    if (!selectedTenantId) return;
    const tenant = tenants.find(t => t.id === selectedTenantId);
    if (!tenant) return;

    setIsGenerating(true);
    try {
      // Use the new generateLease API which now supports templates
      // NOTICE_TO_VACATE_3_DAY maps to our new "Texas 3-Day Notice to Pay or Quit" template in DB
      
      // First fetch templates to find the ID
      const templates = await api.getLeaseTemplates();
      let templateName = 'Standard Residential Lease';
      
      if (noticeType === LegalNoticeType.NOTICE_TO_VACATE_3_DAY) {
         templateName = 'Texas 3-Day Notice to Pay or Quit';
      } else if (noticeType === LegalNoticeType.LEASE_TERMINATION_30_DAY) {
         templateName = 'Texas Lease Termination Letter';
      }
          
      const templateToUse = templates.find(t => t.name === templateName) || templates[0];
      
      if (templateToUse) {
          const doc = await api.generateLease(tenant.id, templateToUse.id, undefined, undefined, true);
          setGeneratedDoc(doc.generated_content);
          setGeneratedTemplateId(String(templateToUse.id));
          setGeneratedDocId(String(doc.id));
          setBlankValues({});
          setLandlordSigned(false);
          // Also set history/state if needed
      } else {
         setGeneratedDoc("Template not found. Please contact support.");
      }
      
    } catch (e) {
      console.error(e);
      setGeneratedDoc("Error creating document. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  const BLANK_RE = /_{4,}|\[\s*\]/g;

  const MONEY_LINE_RE = /^\s*[^:\n]{1,40}:\s*\$/;
  const LANDLORD_SIG_RE = /Landlord(?:'s)?\s+Signature\s*:?\s*_{4,}/i;

  // Blank indexes on "Landlord Signature: ____" lines; they hold a Sign button and,
  // once clicked, the server stamps the saved signature there.
  const getLandlordSigIndexes = (): Set<number> => {
    const set = new Set<number>();
    if (!savedLandlordSig) return set;
    let idx = 0;
    for (const line of generatedDoc.split('\n')) {
      const blanks = line.match(BLANK_RE) || [];
      if (blanks.length && LANDLORD_SIG_RE.test(line)) set.add(idx);
      idx += blanks.length;
    }
    return set;
  };

  // Typed values plus auto totals: a blank on a "Total ...: $" line sums the
  // "$" amounts on the lines above it (back to the previous total). A "Date:"
  // blank just below the landlord signature defaults to today once signed.
  const getEffectiveValues = (): string[] => {
    const out: string[] = [];
    const sigIdx = getLandlordSigIndexes();
    const today = new Date().toLocaleDateString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric' });
    let idx = 0;
    let sum = 0;
    let hasAmount = false;
    let linesSinceSig = Infinity;
    for (const line of generatedDoc.split('\n')) {
      const blanks = line.match(BLANK_RE) || [];
      const isMoney = MONEY_LINE_RE.test(line);
      const isTotal = isMoney && /total/i.test(line);
      const isSigDate = /^\s*Date\s*:/i.test(line) && linesSinceSig <= 6;
      let lineHasSig = false;
      for (let k = 0; k < blanks.length; k++) {
        let v = blankValues[idx] || '';
        if (sigIdx.has(idx)) {
          v = '';
          lineHasSig = landlordSigned;
        } else if (isTotal && !v.trim() && hasAmount) {
          v = sum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        } else if (isSigDate && blanks[k][0] === '_' && blankValues[idx] === undefined) {
          v = today;
        }
        out.push(v);
        idx++;
      }
      linesSinceSig = lineHasSig ? 0 : linesSinceSig + 1;
      if (!isMoney) continue;
      if (isTotal) {
        sum = 0;
        hasAmount = false;
        continue;
      }
      const raw = blanks.length ? out[idx - blanks.length] : line.slice(line.indexOf('$') + 1);
      const n = parseFloat(String(raw || '').replace(/[^0-9.]/g, ''));
      if (!isNaN(n)) {
        sum += n;
        hasAmount = true;
      }
    }
    return out;
  };

  const buildFinalDoc = () => {
    const eff = getEffectiveValues();
    let i = 0;
    return generatedDoc.replace(BLANK_RE, (m) => {
      const v = (eff[i++] || '').trim();
      if (m.startsWith('[')) return v ? '[X]' : m;
      return v || m;
    });
  };

  const renderEditableDoc = () => {
    const parts: React.ReactNode[] = [];
    const eff = getEffectiveValues();
    const sigIdx = getLandlordSigIndexes();
    let last = 0;
    let i = 0;
    for (const m of generatedDoc.matchAll(BLANK_RE)) {
      const idx = i++;
      const start = m.index ?? 0;
      parts.push(generatedDoc.slice(last, start));
      if (sigIdx.has(idx)) {
        parts.push(
          landlordSigned ? (
            <span key={idx} className="inline-flex items-end gap-1 mx-1 align-bottom">
              <img
                src={savedLandlordSig}
                alt="Landlord signature"
                className="inline-block h-10 border-b border-slate-400"
              />
              <button
                type="button"
                onClick={() => setLandlordSigned(false)}
                className="font-sans text-[10px] text-rose-600 hover:underline"
              >
                remove
              </button>
            </span>
          ) : (
            <button
              key={idx}
              type="button"
              onClick={() => setLandlordSigned(true)}
              className="inline-flex items-center gap-1 mx-1 px-2.5 py-1 align-middle rounded-md bg-indigo-600 text-white font-sans text-xs font-semibold hover:bg-indigo-700"
            >
              <PenTool className="w-3 h-3" /> Sign
            </button>
          )
        );
      } else if (m[0].startsWith('[')) {
        parts.push(
          <input
            key={idx}
            type="checkbox"
            className="mx-1 align-middle w-4 h-4 accent-indigo-600 cursor-pointer"
            checked={!!blankValues[idx]}
            onChange={(e) => setBlankValues(prev => ({ ...prev, [idx]: e.target.checked ? 'X' : '' }))}
          />
        );
      } else {
        parts.push(
          <input
            key={idx}
            type="text"
            value={eff[idx] || ''}
            onChange={(e) => setBlankValues(prev => ({ ...prev, [idx]: e.target.value }))}
            placeholder="Type here"
            className="inline-block mx-1 px-1 border-0 border-b border-slate-400 bg-indigo-50/60 focus:bg-indigo-50 focus:outline-none focus:border-indigo-600 font-sans text-sm"
            style={{ width: `${Math.max(8, Math.min(40, Math.max(Math.round(m[0].length * 0.6), (eff[idx] || '').length + 2)))}ch` }}
          />
        );
      }
      last = start + m[0].length;
    }
    parts.push(generatedDoc.slice(last));
    return parts;
  };

  const handleSendNotice = async (method: 'Email' | 'Certified Mail' | 'Portal') => {
    if (!selectedTenantId || !generatedDoc) return;

    if (method === 'Certified Mail' || method === 'Email') {
        try {
            let latestDoc: any;
            const fillValues = getEffectiveValues();
            const signLandlord = landlordSigned && getLandlordSigIndexes().size > 0;
            const hasEdits = signLandlord || fillValues.some(v => v.trim() !== '');
            if (hasEdits || !generatedDocId) {
              latestDoc = await api.generateLease(selectedTenantId, generatedTemplateId || undefined, undefined, fillValues, true, signLandlord);
            } else if (generatedDocId) {
              latestDoc = { id: generatedDocId };
            } else {
              const docs = await api.getLegalDocuments(selectedTenantId);
              latestDoc = docs[docs.length - 1];
            }
            if (!latestDoc) return;

            await api.sendNoticeEmail(latestDoc.id, {
              deliveryMethod: method,
              noticeType: noticeType,
              trackingNumber: method === 'Certified Mail' ? 'PENDING-TRACKING' : undefined,
            });

            setModalState({
              isOpen: true,
              title: 'Notice Sent',
              message: method === 'Certified Mail'
                ? 'Official Notice prepared for Certified Mail.'
                : 'Official Notice sent via Email.',
              type: 'success',
            });

            // Update local history
            const newDoc: LegalDocument = {
              id: latestDoc.id,
              tenantId: selectedTenantId,
              type: noticeType,
              generatedContent: buildFinalDoc(),
              createdAt: new Date().toISOString().split('T')[0],
              status: 'Sent',
              deliveryMethod: method,
              trackingNumber: method === 'Certified Mail' ? 'PENDING-TRACKING' : undefined,
            };

            setHistory([newDoc, ...history]);
            setActiveTab('history');
            setGeneratedDoc('');
            setSelectedTenantId('');
            return;
        } catch (e) {
            console.error(e);
            const message = e instanceof Error ? e.message : 'Failed to send notice. Please try again.';
            setModalState({
              isOpen: true,
              title: 'Send Notice Error',
              message,
              type: 'error',
            });
            return;
        }
    }

    // Fallback for Portal / Mock
    const newDoc: LegalDocument = {
      id: `doc-${Date.now()}`,
      tenantId: selectedTenantId,
      type: noticeType,
      generatedContent: buildFinalDoc(),
      createdAt: new Date().toISOString().split('T')[0],
      status: 'Sent',
      deliveryMethod: method,
      trackingNumber: method === 'Certified Mail' ? 'PENDING-TRACKING' : undefined
    };

    setHistory([newDoc, ...history]);
    setActiveTab('history');
    setGeneratedDoc('');
    setSelectedTenantId('');
    setModalState({
      isOpen: true,
      title: 'Notice Sent',
      message: `Notice sent via ${method} successfully!`,
      type: 'success',
    });
  };

  const handleExportHistory = () => {
    const csvContent = "data:text/csv;charset=utf-8," 
      + "ID,Date,Tenant,Type,Status,Delivery Method,Tracking\n"
      + history.map(h => `${h.id},${h.createdAt},${tenantsMap[h.tenantId]?.name},${h.type},${h.status},${h.deliveryMethod},${h.trackingNumber || ''}`).join("\n");
    
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "compliance_audit_log.csv");
    document.body.appendChild(link);
    link.click();
  };

  const handleSaveTemplate = async () => {
    try {
      if (selectedTemplateId) {
        const existing = templates.find((t) => t.id === selectedTemplateId);
        await api.updateLeaseTemplate(selectedTemplateId, {
          name: existing?.name,
          content: editingTemplateContent,
          is_active: true,
        });
        setTemplates(
          templates.map((t) =>
            t.id === selectedTemplateId
              ? { ...t, content: editingTemplateContent, lastUpdated: new Date().toISOString().split('T')[0] }
              : t,
          ),
        );
      } else {
        const created = await api.createLeaseTemplate({
          name: 'New Custom Template',
          content: editingTemplateContent,
          is_active: true,
        });
        const newTpl: NoticeTemplate = {
          id: String(created.id),
          name: created.name || 'New Custom Template',
          type: LegalNoticeType.LEASE_VIOLATION,
          content: created.content || editingTemplateContent,
          lastUpdated: new Date().toISOString().split('T')[0],
        };
        setTemplates([...templates, newTpl]);
        setSelectedTemplateId(newTpl.id);
      }
      setModalState({
        isOpen: true,
        title: 'Template Saved',
        message: 'Template saved to the server.',
        type: 'success',
      });
    } catch (e) {
      setModalState({
        isOpen: true,
        title: 'Save Failed',
        message: e instanceof Error ? e.message : 'Could not save template.',
        type: 'error',
      });
    }
  };

  // --- Renderers ---

  return (
    <div className="space-y-4 sm:space-y-6 h-full flex flex-col animate-fade-in min-w-0">
      <div className="flex items-center justify-between min-w-0">
        <div className="min-w-0">
           <h2 className="text-xl sm:text-2xl font-bold text-slate-800 break-words">Legal Compliance Center</h2>
           <p className="text-sm sm:text-base text-slate-500">Texas Property Code Sec. 24.005 Compliant Tools</p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex border-b border-slate-200 overflow-x-auto -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
         {[
           { id: 'signed-leases', label: 'Signed leases', icon: CheckCircle2 },
           { id: 'generate', label: 'Generate & Send', icon: FileSignature },
           { id: 'history', label: 'Notice History', icon: History },
           { id: 'templates', label: 'Notice Templates', icon: FileText },
           { id: 'lease-templates', label: 'Lease Templates', icon: FileText },
         ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`
                flex flex-shrink-0 items-center px-3 sm:px-6 py-3 sm:py-4 min-h-[44px] text-sm font-medium border-b-2 transition-colors whitespace-nowrap
                ${activeTab === tab.id 
                  ? 'border-indigo-600 text-indigo-600 bg-indigo-50/50' 
                  : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'}
              `}
            >
              <tab.icon className="w-4 h-4 mr-2" />
              {tab.label}
            </button>
         ))}
      </div>

      <div className="flex-1 min-w-0">

        {activeTab === 'signed-leases' && (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            <div className="p-4 sm:p-6 border-b border-slate-200 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-slate-50">
              <div>
                <h3 className="font-bold text-slate-800 text-lg">Signed leases</h3>
              </div>
              <div className="relative w-full sm:w-72">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                <input
                  type="search"
                  value={signedSearch}
                  onChange={(e) => setSignedSearch(e.target.value)}
                  placeholder="Search tenant or unit…"
                  className="w-full pl-10 pr-3 py-2.5 min-h-[44px] rounded-lg border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 bg-white"
                />
              </div>
            </div>

            {signedLeasesLoading ? (
              <div className="p-12 flex items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin" />
                Loading signed leases…
              </div>
            ) : signedLeasesError ? (
              <div className="p-8 text-center text-rose-600 text-sm">{signedLeasesError}</div>
            ) : filteredSignedLeases.length === 0 ? (
              <div className="p-12 text-center text-slate-400">
                {signedSearch.trim()
                  ? 'No signed leases match that search.'
                  : 'No fully signed lease PDFs yet.'}
              </div>
            ) : (
              <>
                {/* Mobile cards */}
                <div className="md:hidden divide-y divide-slate-100">
                  {filteredSignedLeases.map((doc) => {
                    const tenantName =
                      doc.tenantName || tenantsMap[doc.tenantId]?.name || 'Unknown';
                    const unit =
                      doc.tenantUnit || tenantsMap[doc.tenantId]?.propertyUnit || '—';
                    const kindLabel =
                      doc.kind === 'renewal'
                        ? 'Renewal'
                        : doc.kind === 'amendment'
                          ? 'Amendment'
                          : 'Lease';
                    return (
                      <div key={doc.id} className="p-4 space-y-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 break-words">{tenantName}</p>
                          <p className="text-sm text-slate-500 mt-0.5 break-words">{unit}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                          <span>Signed {formatDateMMDDYYYY(doc.signedAt || doc.createdAt)}</span>
                          <span className="text-slate-300">·</span>
                          <span>{kindLabel}</span>
                        </div>
                        <button
                          type="button"
                          disabled={openingLeaseId === doc.id}
                          onClick={() =>
                            openSignedLeasePdf(
                              doc.id,
                              tenantName,
                              unit !== '—' ? unit : undefined,
                              doc.signedAt || doc.createdAt,
                            )
                          }
                          className="w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 min-h-[44px]"
                        >
                          {openingLeaseId === doc.id ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : null}
                          Open PDF
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full min-w-[680px] text-sm text-left">
                    <thead className="bg-white text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="px-6 py-4 font-medium">Tenant</th>
                        <th className="px-6 py-4 font-medium">Unit</th>
                        <th className="px-6 py-4 font-medium">Signed</th>
                        <th className="px-6 py-4 font-medium">Type</th>
                        <th className="px-6 py-4 font-medium text-right">Document</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSignedLeases.map((doc) => {
                        const tenantName =
                          doc.tenantName || tenantsMap[doc.tenantId]?.name || 'Unknown';
                        const unit =
                          doc.tenantUnit || tenantsMap[doc.tenantId]?.propertyUnit || '—';
                        const kindLabel =
                          doc.kind === 'renewal'
                            ? 'Renewal'
                            : doc.kind === 'amendment'
                              ? 'Amendment'
                              : 'Lease';
                        return (
                          <tr key={doc.id} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 font-medium text-slate-800">{tenantName}</td>
                            <td className="px-6 py-4 text-slate-600">{unit}</td>
                            <td className="px-6 py-4 text-slate-600">
                              {formatDateMMDDYYYY(doc.signedAt || doc.createdAt)}
                            </td>
                            <td className="px-6 py-4 text-slate-600">{kindLabel}</td>
                            <td className="px-6 py-4 text-right">
                              <button
                                type="button"
                                disabled={openingLeaseId === doc.id}
                                onClick={() =>
                                  openSignedLeasePdf(
                                    doc.id,
                                    tenantName,
                                    unit !== '—' ? unit : undefined,
                                    doc.signedAt || doc.createdAt,
                                  )
                                }
                                className="inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 min-h-[40px] min-w-[7.5rem]"
                              >
                                {openingLeaseId === doc.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : null}
                                Open PDF
                              </button>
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
        )}
        
        {activeTab === 'lease-templates' && (
          <Suspense
            fallback={
              <div className="flex items-center justify-center py-20 text-slate-500 gap-2">
                <Loader2 className="w-5 h-5 animate-spin" />
                Loading lease templates...
              </div>
            }
          >
            <LeaseTemplateDesigner />
          </Suspense>
        )}

        {/* 1. GENERATE TAB */}
        {activeTab === 'generate' && (
           <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 h-full">
              {/* Config Panel */}
              <div className="bg-white p-4 sm:p-6 rounded-xl shadow-sm border border-slate-200 space-y-6 h-fit min-w-0">
                 <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r">
                    <div className="flex">
                       <AlertTriangle className="h-5 w-5 text-amber-600 flex-shrink-0" />
                       <div className="ml-3">
                          <p className="text-sm text-amber-800 font-medium">Legal Disclaimer</p>
                          <p className="text-xs text-amber-700 mt-1">Ensure all notices comply with current Texas laws. Standard eviction requires 3-day notice.</p>
                       </div>
                    </div>
                 </div>

                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Select Tenant</label>
                    <select
                       className="w-full min-w-0 p-2.5 min-h-[44px] border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 bg-white text-slate-900"
                       value={selectedTenantId}
                       onChange={(e) => setSelectedTenantId(e.target.value)}
                    >
                       <option value="">-- Select Tenant --</option>
                       {delinquentTenants.map(t => (
                          <option key={t.id} value={t.id}>
                             {t.name}{t.propertyUnit ? ` — ${t.propertyUnit}` : ''} (Due: ${t.balance})
                          </option>
                       ))}
                       <option disabled>---</option>
                       {eligibleTenants.filter(t => !delinquentTenants.includes(t)).map(t => (
                          <option key={t.id} value={t.id}>{t.name}{t.propertyUnit ? ` — ${t.propertyUnit}` : ''} (Good Standing)</option>
                       ))}
                    </select>
                 </div>

                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-2">Notice Type</label>
                    <div className="space-y-2">
                       {Object.values(LegalNoticeType).map((type) => (
                          <button
                             key={type}
                             onClick={() => setNoticeType(type)}
                             className={`
                                w-full text-left px-4 py-3 rounded-lg border transition-all text-sm font-medium
                                ${noticeType === type 
                                   ? 'border-indigo-500 bg-indigo-50 text-indigo-700 shadow-sm ring-1 ring-indigo-500' 
                                   : 'border-slate-200 hover:bg-slate-50 text-slate-600'}
                             `}
                          >
                             {type}
                          </button>
                       ))}
                    </div>
                 </div>

                 <button
                    onClick={handleGenerate}
                    disabled={!selectedTenantId || isGenerating}
                    className="w-full flex items-center justify-center px-4 py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed font-bold shadow-sm transition-all"
                 >
                    {isGenerating ? (
                       <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Generating...</>
                    ) : (
                       <><FileSignature className="w-4 h-4 mr-2" /> Draft Notice</>
                    )}
                 </button>
              </div>

              {/* Preview Panel */}
              <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col overflow-hidden min-w-0">
                 <div className="p-3 sm:p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
                    <h3 className="font-bold text-slate-800">Document Preview</h3>
                    {generatedDoc && (
                       <div className="flex flex-wrap items-center gap-2">
                          <button className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-500 hover:bg-slate-200 rounded" title="Print PDF">
                             <Printer className="w-5 h-5" />
                          </button>
                          <button onClick={() => handleSendNotice('Email')} className="p-2 min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-500 hover:bg-slate-200 rounded" title="Email Notice">
                             <Mail className="w-5 h-5" />
                          </button>
                          <button 
                             onClick={() => handleSendNotice('Certified Mail')}
                             className="px-4 py-1.5 min-h-[44px] bg-emerald-600 text-white text-sm font-bold rounded-lg hover:bg-emerald-700 flex items-center justify-center gap-2 shadow-sm"
                          >
                             <Send className="w-4 h-4" /> Send Official Notice
                          </button>
                       </div>
                    )}
                 </div>
                 <div className="flex-1 bg-slate-100 p-2 min-[360px]:p-4 sm:p-6 lg:p-8 overflow-y-auto">
                    {generatedDoc ? (
                       <div className="bg-white shadow-lg min-h-[45vh] lg:min-h-[600px] p-4 sm:p-8 lg:p-12 max-w-[800px] mx-auto text-slate-900 font-serif leading-relaxed whitespace-pre-wrap break-words">
                          {renderEditableDoc()}
                       </div>
                    ) : (
                       <div className="h-full min-h-[30vh] flex flex-col items-center justify-center text-center px-4 text-slate-400">
                          <FileText className="w-16 h-16 mb-4 opacity-20" />
                          <p className="font-medium">Configure and generate a notice to view preview.</p>
                       </div>
                    )}
                 </div>
              </div>
           </div>
        )}

        {/* 2. HISTORY TAB */}
        {activeTab === 'history' && (
           <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="p-4 sm:p-6 border-b border-slate-200 flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center bg-slate-50">
                 <div className="min-w-0">
                    <h3 className="font-bold text-slate-800 text-lg">Compliance Audit Log</h3>
                    <p className="text-sm text-slate-500">Track delivery status of all sent legal notices.</p>
                 </div>
                 <button 
                    onClick={handleExportHistory}
                    className="flex items-center justify-center min-h-11 px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 font-medium shadow-sm"
                 >
                    <Download className="w-4 h-4 mr-2" /> Export CSV
                 </button>
              </div>
             {/* Phones: cards */}
             <div className="md:hidden divide-y divide-slate-100">
                {history.map((doc) => (
                   <div key={doc.id} className="p-4 space-y-1.5 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                         <div className="min-w-0">
                            <p className="font-semibold text-slate-800 break-words">{tenantsMap[doc.tenantId]?.name || 'Unknown'}</p>
                            <p className="text-sm text-slate-700 break-words">{doc.type}</p>
                         </div>
                         <span className={`px-2.5 py-1 rounded-full text-xs font-bold flex items-center flex-shrink-0 gap-1
                            ${doc.status === 'Delivered' ? 'bg-emerald-100 text-emerald-700' : 
                              doc.status === 'Filed' ? 'bg-purple-100 text-purple-700' : 
                              'bg-amber-100 text-amber-700'}`}>
                            {doc.status === 'Delivered' && <CheckCircle2 className="w-3 h-3"/>}
                            {doc.status}
                         </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                         <span>{formatDateMMDDYYYY(doc.createdAt)}</span>
                         <span className="inline-flex items-center gap-1">
                            {doc.deliveryMethod === 'Certified Mail' && <Mail className="w-3 h-3" />}
                            {doc.deliveryMethod === 'Email' && <Send className="w-3 h-3" />}
                            {doc.deliveryMethod}
                         </span>
                         {doc.trackingNumber && <span className="font-mono break-all">#{doc.trackingNumber}</span>}
                      </div>
                   </div>
                ))}
             </div>
             <div className="hidden md:block overflow-x-auto">
             <table className="w-full min-w-[760px] text-sm text-left">
                 <thead className="bg-white text-slate-500 border-b border-slate-100">
                    <tr>
                       <th className="px-6 py-4 font-medium">Date</th>
                       <th className="px-6 py-4 font-medium">Tenant</th>
                       <th className="px-6 py-4 font-medium">Document Type</th>
                       <th className="px-6 py-4 font-medium">Delivery Method</th>
                       <th className="px-6 py-4 font-medium">Status</th>
                       <th className="px-6 py-4 font-medium">Tracking #</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-100">
                    {history.map((doc) => (
                       <tr key={doc.id} className="hover:bg-slate-50 transition-colors">
                          <td className="px-6 py-4 text-slate-600">{formatDateMMDDYYYY(doc.createdAt)}</td>
                          <td className="px-6 py-4 font-medium text-slate-800">{tenantsMap[doc.tenantId]?.name || 'Unknown'}</td>
                          <td className="px-6 py-4 text-slate-800">{doc.type}</td>
                          <td className="px-6 py-4 text-slate-600 flex items-center gap-2">
                             {doc.deliveryMethod === 'Certified Mail' && <Mail className="w-3 h-3" />}
                             {doc.deliveryMethod === 'Email' && <Send className="w-3 h-3" />}
                             {doc.deliveryMethod}
                          </td>
                          <td className="px-6 py-4">
                             <span className={`px-2.5 py-1 rounded-full text-xs font-bold flex items-center w-fit gap-1
                                ${doc.status === 'Delivered' ? 'bg-emerald-100 text-emerald-700' : 
                                  doc.status === 'Filed' ? 'bg-purple-100 text-purple-700' : 
                                  'bg-amber-100 text-amber-700'}`}>
                                {doc.status === 'Delivered' && <CheckCircle2 className="w-3 h-3"/>}
                                {doc.status}
                             </span>
                          </td>
                          <td className="px-6 py-4 font-mono text-xs text-slate-500">
                             {doc.trackingNumber || '-'}
                          </td>
                       </tr>
                    ))}
                 </tbody>
             </table>
             </div>
              {history.length === 0 && (
                 <div className="p-12 text-center text-slate-400">No history available. Generate a notice first.</div>
              )}
           </div>
        )}

        {/* 3. TEMPLATES TAB */}
        {activeTab === 'templates' && (
           <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 min-h-[55vh] lg:min-h-[600px]">
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden flex flex-col min-w-0">
                 <div className="p-4 border-b border-slate-200 bg-slate-50 flex justify-between items-center">
                    <h3 className="font-bold text-slate-800">Saved Templates</h3>
                    <button onClick={() => { setSelectedTemplateId(''); setEditingTemplateContent(''); }} className="p-1 min-h-[44px] min-w-[44px] -my-2 -mr-2 inline-flex items-center justify-center hover:bg-slate-200 rounded" aria-label="New template">
                       <Plus className="w-5 h-5 text-slate-600" />
                    </button>
                 </div>
                 <div className="flex-1 overflow-y-auto max-h-[40dvh] lg:max-h-none divide-y divide-slate-100">
                    {isLoadingTemplates && (
                      <div className="p-6 text-sm text-slate-500 flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin" /> Loading templates…
                      </div>
                    )}
                    {!isLoadingTemplates && templates.length === 0 && (
                      <div className="p-6 text-sm text-slate-500">No templates found. Seed residential lease templates on the backend.</div>
                    )}
                    {templates.map(t => (
                       <div 
                          key={t.id} 
                          onClick={() => { setSelectedTemplateId(t.id); setEditingTemplateContent(t.content); }}
                          className={`p-4 cursor-pointer hover:bg-slate-50 transition-colors ${selectedTemplateId === t.id ? 'bg-indigo-50 border-l-4 border-indigo-500' : ''}`}
                       >
                          <p className="font-bold text-slate-800 text-sm break-words">{t.name}</p>
                          <p className="text-xs text-slate-500 mt-1">{t.type}</p>
                       </div>
                    ))}
                 </div>
              </div>

              <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 flex flex-col overflow-hidden min-w-0">
                 <div className="p-3 sm:p-4 border-b border-slate-200 bg-slate-50 flex flex-wrap justify-between items-center gap-2">
                    <div className="flex items-center gap-2 text-slate-700 font-bold min-w-0">
                       <PenTool className="w-4 h-4" /> 
                       {selectedTemplateId ? 'Edit Template' : 'Create New Template'}
                    </div>
                    <button 
                       onClick={handleSaveTemplate}
                       className="px-4 py-2 min-h-[44px] sm:min-h-[36px] bg-indigo-600 text-white text-xs font-bold rounded-lg hover:bg-indigo-700 flex items-center gap-2"
                    >
                       <Save className="w-3 h-3" /> Save Template
                    </button>
                 </div>
                 <div className="flex-1 bg-slate-50 p-2 sm:p-4">
                    <textarea 
                       className="w-full h-full min-h-[50dvh] lg:min-h-0 p-3 sm:p-6 border border-slate-200 rounded-xl shadow-inner font-mono text-sm resize-none focus:ring-2 focus:ring-indigo-500 focus:outline-none bg-white text-slate-900"
                       value={editingTemplateContent}
                       onChange={(e) => setEditingTemplateContent(e.target.value)}
                       placeholder="Enter template content here... Use {{Tenant Name}} for variables."
                    />
                 </div>
                 <div className="p-2 bg-slate-100 border-t border-slate-200 text-xs text-slate-500 flex flex-wrap gap-2">
                    <span className="font-bold">Variables:</span>
                    <span className="bg-white px-1 rounded border">{'{{Tenant Name}}'}</span>
                    <span className="bg-white px-1 rounded border">{'{{Address}}'}</span>
                    <span className="bg-white px-1 rounded border">{'{{Date}}'}</span>
                    <span className="bg-white px-1 rounded border">{'{{Amount}}'}</span>
                 </div>
              </div>
           </div>
        )}

      </div>

      {/* Modal */}
      <Modal
        isOpen={modalState.isOpen}
        onClose={() => setModalState({ ...modalState, isOpen: false })}
        title={modalState.title}
        message={modalState.message}
        type={modalState.type}
      />

      {pdfPreview && (
        <ViewportPortal>
          <div
            className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center bg-slate-900/55 p-0 sm:p-4 md:p-6"
            role="dialog"
            aria-modal="true"
            aria-label={pdfPreview.title}
            onClick={(e) => {
              if (e.target === e.currentTarget) closePdfPreview();
            }}
          >
            <div className="flex h-[100dvh] sm:h-[92dvh] sm:max-h-[92vh] w-full sm:max-w-5xl flex-col bg-white sm:rounded-2xl shadow-2xl overflow-hidden">
              <div className="flex items-center gap-2 sm:gap-3 px-3 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 bg-slate-50 safe-area-top">
                <div className="min-w-0 flex-1">
                  <p className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                    {pdfPreview.title}
                  </p>
                  <p className="text-xs text-slate-500 hidden sm:block">Preview</p>
                </div>
                <a
                  href={pdfPreview.url}
                  download={pdfPreview.filename}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 min-h-[44px] shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span className="hidden min-[360px]:inline">Download</span>
                </a>
                <button
                  type="button"
                  onClick={closePdfPreview}
                  className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 min-h-[44px] min-w-[44px] shrink-0"
                  aria-label="Close preview"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex-1 min-h-0 bg-slate-100">
                {pdfPreviewFailedUrl === pdfPreview.url ? (
                  <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
                    <p className="text-sm text-slate-700 font-medium">Couldn’t preview this PDF in the app.</p>
                    <a
                      href={pdfPreview.url}
                      download={pdfPreview.filename}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 min-h-[44px] rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
                    >
                      <Download className="w-4 h-4" /> Download PDF
                    </a>
                  </div>
                ) : (
                  <PdfCanvasViewer
                    src={pdfPreview.url}
                    className="w-full h-full overflow-auto overscroll-contain"
                    onError={() => setPdfPreviewFailedUrl(pdfPreview.url)}
                  />
                )}
              </div>
            </div>
          </div>
        </ViewportPortal>
      )}
    </div>
  );
};

export default LegalComplianceView;
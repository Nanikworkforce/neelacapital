
import React, { useState, useEffect, useRef } from 'react';
import { Tenant, TenantStatus } from '../types';
import { api, leasePdfVersion } from '../services/api';
import { getAuthHeader } from '../services/auth';
import { 
  Search, UserPlus, MoreVertical, CheckCircle, AlertCircle,
  FileText, X, Briefcase, Shield, MessageSquare, Download, ChevronRight, Loader2,
  Check, Sparkles, Send, PenTool, Printer, Edit, Archive, Save, RefreshCw, Eye, Upload
} from 'lucide-react';
import Modal from './Modal';
import ArchivedTenants from './ArchivedTenants';
import ScreeningPanel from './ScreeningPanel';
import ViewportPortal from './ViewportPortal';
import { formatDateMMDDYYYY, formatDateTimeUTC, resolveLeaseDatesFromApplication, toDateInputValue } from '../utils/date';
import { getApiOrigin } from '../utils/apiOrigin';
import { browserFetch, isNetworkFailure, softenMessage, userFacingError } from '../utils/userFacingError';
import { formatTenantPropertyLabel } from '../utils/propertyLabel';
import { LeaseOptions, mergeLeaseOptions } from '../utils/leaseOptions';
import LeaseExtraOptions from './LeaseExtraOptions';
import AddExistingTenantModal from './AddExistingTenantModal';
import SharePaymentDetailsModal from './SharePaymentDetailsModal';
import DocumentFieldPlacer from './DocumentFieldPlacer';
import {
  applicantIncome,
  formatIncomeToRentMultiple,
  formatRentToIncomeColonRatio,
  incomeGuidelineSnapshot,
} from '../utils/incomeGuideline';
import { pickPrimaryLeaseDocument } from '../utils/leaseDocument';
import LoadingProgressPanel from './LoadingProgressPanel';
import PdfCanvasViewer from './PdfCanvasViewer';

function twelveMonthTermHint(leaseStart?: string | null): string {
  const start = leaseStart ? new Date(`${String(leaseStart).slice(0, 10)}T00:00:00`) : null;
  if (!start || Number.isNaN(start.getTime())) return 'Runs 12 months from the lease start date.';
  const end = new Date(start);
  end.setFullYear(end.getFullYear() + 1);
  if (end.getDate() !== start.getDate()) end.setDate(0);
  return `Runs ${formatDateMMDDYYYY(start)} – ${formatDateMMDDYYYY(end)} (12 months).`;
}

interface TenantsProps {
  tenants: Tenant[];
  initialTab?: 'residents' | 'applicants';
  onTenantsChange?: () => void;
  /** When 'manager', hide admin-only chrome (add resident / create template). */
  mode?: 'admin' | 'manager';
}

const TenantsView: React.FC<TenantsProps> = ({ tenants, initialTab = 'residents', onTenantsChange, mode = 'admin' }) => {
  const isManagerMode = mode === 'manager';
  const [showArchived, setShowArchived] = useState(false);
  const [confirmModal, setConfirmModal] = useState({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });
  const [activeTab, setActiveTab] = useState<'residents' | 'applicants'>(initialTab);
  const [listSearch, setListSearch] = useState('');
  const [selectedApplicant, setSelectedApplicant] = useState<Tenant | null>(null);
  const [applicantModalTab, setApplicantModalTab] = useState<'overview' | 'screening' | 'notes' | 'lease'>('overview');
  
  // Application Review State
  const [internalNotes, setInternalNotes] = useState('');
  
  // Lease Generation State
  const [leaseTemplates, setLeaseTemplates] = useState<any[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);
  const [isCreatingTemplate, setIsCreatingTemplate] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [generatedLease, setGeneratedLease] = useState('');
  const [generatedLeaseDoc, setGeneratedLeaseDoc] = useState<any>(null);
  const [replacingLeaseDoc, setReplacingLeaseDoc] = useState<any>(null);
  const [isGeneratingLease, setIsGeneratingLease] = useState(false);
  const [leaseStatus, setLeaseStatus] = useState<'Draft' | 'Sent' | 'AwaitingOccupant' | 'AwaitingLandlord' | 'Signed'>('Draft');
  const [isSending, setIsSending] = useState(false);
  const [isEditingLease, setIsEditingLease] = useState(false);
  const [editedLeaseContent, setEditedLeaseContent] = useState('');
  const [isCheckingStatus, setIsCheckingStatus] = useState(false);
  const [isOpeningLandlordSign, setIsOpeningLandlordSign] = useState(false);
  const [isSharingPaymentDetails, setIsSharingPaymentDetails] = useState(false);
  const [leasePdfBlobUrl, setLeasePdfBlobUrl] = useState<string | null>(null);
  const [leasePdfBlobLoading, setLeasePdfBlobLoading] = useState(false);
  const leasePdfBlobUrlRef = useRef<string | null>(null);
  /** Bumps when switching applicants so late lease fetches cannot overwrite the open profile. */
  const leaseFetchGenRef = useRef(0);
  const selectedApplicantIdRef = useRef<string | null>(null);
  const [leaseOptions, setLeaseOptions] = useState<LeaseOptions>(mergeLeaseOptions());
  const [isSavingLeaseOptions, setIsSavingLeaseOptions] = useState(false);
  const [isUploadingLeasePdf, setIsUploadingLeasePdf] = useState(false);
  const [fieldPlacer, setFieldPlacer] = useState<{ templateId: number; versionId: number } | null>(null);
  const [activityFeed, setActivityFeed] = useState<any[]>([]);
  const [expiringLeases, setExpiringLeases] = useState<any[]>([]);
  const [moveOutModal, setMoveOutModal] = useState<{
    open: boolean;
    date: string;
    reason: string;
    inspectionNotes: string;
    depositNotes: string;
    terminationKind: 'voluntary' | 'expiry' | 'eviction';
    checklist: Record<string, boolean>;
  }>({
    open: false,
    date: '',
    reason: '',
    inspectionNotes: '',
    depositNotes: '',
    terminationKind: 'voluntary',
    checklist: {
      keys_returned: false,
      unit_cleaned: false,
      photos_taken: false,
      damages_noted: false,
      utilities_checked: false,
    },
  });
  const uploadLeaseInputRef = useRef<HTMLInputElement>(null);

  // Add/Edit Resident Modal State
  const [isResidentModalOpen, setIsResidentModalOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [isAddExistingOpen, setIsAddExistingOpen] = useState(false);
  const [isSendingProfileLink, setIsSendingProfileLink] = useState(false);
  const [isExportingTenants, setIsExportingTenants] = useState(false);
  const [isExportingTenant, setIsExportingTenant] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [processingAction, setProcessingAction] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [resubmitMessage, setResubmitMessage] = useState(
    'Please upload a second adult’s recent paycheck or bank statements showing additional household income so we can finish reviewing your application.',
  );
  const [isRequestingResubmit, setIsRequestingResubmit] = useState(false);
  const [formData, setFormData] = useState<Partial<Tenant>>({
    name: '',
    email: '',
    phone: '',
    status: TenantStatus.ACTIVE,
    propertyUnit: '',
    leaseStart: '',
    leaseEnd: '',
    rentAmount: 0,
    deposit: 0,
    balance: 0,
    creditScore: undefined,
    backgroundCheckStatus: undefined,
  });

  // Document Preview Modal (Screening & ID)
  const [documentPreview, setDocumentPreview] = useState<{ url: string; filename: string; isImage: boolean; isPdf: boolean } | null>(null);
  const [previewLoadFailed, setPreviewLoadFailed] = useState(false);
  const [documentPreviewBlobUrl, setDocumentPreviewBlobUrl] = useState<string | null>(null);
  const [documentPreviewBlobLoading, setDocumentPreviewBlobLoading] = useState(false);
  const documentPreviewBlobUrlRef = useRef<string | null>(null);

  // Filter Lists
  const residentsAll = tenants.filter(t =>
    t.status === TenantStatus.ACTIVE ||
    t.status === TenantStatus.PAST ||
    t.status === TenantStatus.MOVING_OUT ||
    t.status === TenantStatus.EVICTION_PENDING
  );
  // Keep Approved in Applications until Finalize Move-In (Active)
  const applicantsAll = tenants.filter(t =>
    t.status === TenantStatus.APPLICANT ||
    t.status === TenantStatus.DECLINED ||
    t.status === TenantStatus.APPROVED
  );
  const listQuery = listSearch.trim().toLowerCase();
  const matchesListSearch = (t: Tenant) => {
    if (!listQuery) return true;
    const hay = [
      t.name,
      t.email,
      t.phone,
      t.propertyUnit,
      formatTenantPropertyLabel(t),
      t.status,
      t.leaseStatus,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(listQuery);
  };
  const residents = residentsAll.filter(matchesListSearch);
  const applicants = applicantsAll.filter(matchesListSearch);
  const awaitingMoveIn = applicantsAll.filter(
    t => t.status === TenantStatus.APPROVED && t.leaseStatus === 'Signed'
  );

  // Keep open applicant badge in sync with refreshed tenant list (e.g. after dual sign → Approved).
  useEffect(() => {
    if (!selectedApplicant?.id) return;
    const fresh = tenants.find((t) => String(t.id) === String(selectedApplicant.id));
    if (!fresh) return;
    if (fresh.status === selectedApplicant.status && fresh.leaseStatus === selectedApplicant.leaseStatus) {
      return;
    }
    setSelectedApplicant((prev) =>
      prev && String(prev.id) === String(fresh.id)
        ? { ...prev, status: fresh.status, leaseStatus: fresh.leaseStatus }
        : prev,
    );
  }, [tenants, selectedApplicant?.id, selectedApplicant?.status, selectedApplicant?.leaseStatus]);
  const declined = tenants.filter(t => t.status === TenantStatus.DECLINED);

  const getStatusColor = (status: TenantStatus) => {
    switch (status) {
      case TenantStatus.ACTIVE: return 'bg-emerald-100 text-emerald-700';
      case TenantStatus.EVICTION_PENDING: return 'bg-rose-100 text-rose-700';
      case TenantStatus.APPLICANT: return 'bg-blue-100 text-blue-700';
      case TenantStatus.APPROVED: return 'bg-purple-100 text-purple-700';
      case TenantStatus.DECLINED: return 'bg-red-100 text-red-700';
      default: return 'bg-slate-100 text-slate-700';
    }
  };

  const API_BASE = getApiOrigin();
  const getMediaUrl = (rawPath: string) => {
    if (!rawPath) return '';
    // Already absolute URL (Cloudinary, signed URL, etc.)
    if (/^https?:\/\//i.test(rawPath)) return rawPath;
    // Normalize local media paths and avoid /media/media/... duplicates.
    let normalized = rawPath
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    // Remove one or more leading "media/" segments.
    normalized = normalized.replace(/^(media\/)+/i, '');
    return `${API_BASE.replace(/\/+$/, '')}/media/${normalized}`;
  };
  const isImageFile = (filename: string) => /\.(jpg|jpeg|png|webp|gif)$/i.test(filename || '');
  const isPdfFile = (filenameOrUrl: string) => /\.pdf(\?|#|$)/i.test(filenameOrUrl || '');

  /** Prefer authenticated document proxy — bare /media/ URLs 404 on Render. */
  const buildTenantDocumentUrl = (tenantId: string | number | undefined, rawPath: string): string | null => {
    if (!tenantId || !rawPath) return null;
    const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!/applications\/tenant_/i.test(normalized)) return null;
    return `${API_BASE.replace(/\/+$/, '')}/api/tenants/${tenantId}/document/?path=${encodeURIComponent(normalized)}`;
  };

  /** Get preview/download URL from file object (path, file, or url). */
  const getFilePreviewUrl = (file: any, tenantId?: string | number): string | null => {
    if (!file) return null;
    if (typeof file.url === 'string' && file.url.trim()) {
      const url = file.url.replace(/\/media\/media\//gi, '/media/');
      // Rewrite legacy bare /media/application links to the auth proxy.
      const mediaMatch = url.match(/\/media\/((?:media\/)?applications\/tenant_\d+\/[^?#]+)/i);
      if (mediaMatch && tenantId) {
        return buildTenantDocumentUrl(tenantId, mediaMatch[1]) || url;
      }
      return url;
    }
    const path = file.path || file.file;
    if (typeof path === 'string' && path.trim()) {
      return buildTenantDocumentUrl(tenantId, path) || getMediaUrl(path);
    }
    return null;
  };
  const getFileDownloadUrl = (file: any, tenantId?: string | number): string | null => {
    const previewUrl = getFilePreviewUrl(file, tenantId);
    if (!previewUrl) return null;
    // Force attachment download for backend proxy links.
    if (/\/api\/tenants\/\d+\/document\/\?/i.test(previewUrl)) {
      const separator = previewUrl.includes('?') ? '&' : '?';
      const filename = encodeURIComponent(file?.filename || 'document');
      return `${previewUrl}${separator}download=1&filename=${filename}`;
    }
    return previewUrl;
  };

  /** Download via authenticated fetch — <a target=_blank> cannot send Bearer token. */
  const downloadFileAuthenticated = async (file: any, tenantId: string | number | undefined, fallbackName: string) => {
    const url = getFileDownloadUrl(file, tenantId);
    if (!url) {
      setErrorMessage('Download link unavailable for this document.');
      return;
    }
    try {
      const headers: Record<string, string> = {};
      const authHeader = getAuthHeader();
      if (authHeader) headers['Authorization'] = authHeader;
      const response = await fetch(url, { headers });
      if (!response.ok) {
        throw new Error(`Download failed (${response.status})`);
      }
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = file?.filename || fallbackName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      console.error(err);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to download document');
    }
  };

  /** Safe filename segment: letters/numbers/dashes only, collapsed. */
  const leaseFilenamePart = (raw: string | undefined | null, max = 40) => {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
    return (cleaned || 'Unknown').slice(0, max);
  };

  /** e.g. Lease_Jane_Doe_6705_Sherman_Street_2026-11-02.pdf */
  const buildLeaseDownloadName = () => {
    const name = leaseFilenamePart(selectedApplicant?.name, 48);
    const unit = leaseFilenamePart(selectedApplicant?.propertyUnit, 48);
    const date = new Date().toISOString().slice(0, 10);
    return `Lease_${name}_${unit}_${date}.pdf`;
  };

  /** Lease PDF open/download must use auth blob — raw pdfUrl links 403 without JWT. */
  const openLeasePdfAuthenticated = async (mode: 'view' | 'download' = 'view') => {
    const docId = generatedLeaseDoc?.id;
    if (!docId) {
      setErrorMessage('No lease document to open.');
      return;
    }
    try {
      const blob = await api.getLegalDocumentPdfAsBlob(String(docId), leasePdfVersion(generatedLeaseDoc));
      const objectUrl = URL.createObjectURL(blob);
      if (mode === 'download') {
        const anchor = document.createElement('a');
        anchor.href = objectUrl;
        anchor.download = buildLeaseDownloadName();
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(objectUrl);
      } else {
        window.open(objectUrl, '_blank', 'noopener,noreferrer');
        setTimeout(() => URL.revokeObjectURL(objectUrl), 120_000);
      }
    } catch (err) {
      console.error(err);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to open lease PDF');
    }
  };

  const buildDocumentPreview = (file: any, fallbackName: string, tenantId?: string | number) => {
    const url = getFilePreviewUrl(file, tenantId) || '';
    const filename = file?.filename || fallbackName;
    const isImage = isImageFile(filename);
    const isPdf = isPdfFile(filename) || isPdfFile(url);
    return { url, filename, isImage, isPdf };
  };

  const parseEmergencyContact = (raw?: string | null) => {
    const parts = (raw || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    // Expected format from application submit:
    // "Name, Relationship, Phone"
    return {
      name: parts[0] || '',
      relationship: parts[1] || '',
      phone: parts[2] || '',
      hasAll: parts.length >= 3,
    };
  };

  const addOneYearToDateString = (rawDate?: string | null) => {
    if (!rawDate) return '';
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) return '';
    const nextYear = new Date(parsed);
    nextYear.setFullYear(nextYear.getFullYear() + 1);
    return nextYear.toISOString().split('T')[0];
  };

  const handleStatusChange = async (tenantId: string, newStatus: TenantStatus) => {
    setIsSaving(true);
    setProcessingAction(newStatus === TenantStatus.DECLINED ? 'decline' : 'update');
    setErrorMessage(null);
    setSuccessMessage(null);
    
    try {
      await api.updateTenant(tenantId, { status: newStatus });
      setSuccessMessage(`Application ${String(newStatus) === 'Declined' ? 'declined' : 'status updated'} successfully.`);
      
      // Update local state if selected
      if (selectedApplicant && selectedApplicant.id === tenantId) {
        setSelectedApplicant({ ...selectedApplicant, status: newStatus });
      }
      
      // Refresh list
      if (onTenantsChange) onTenantsChange();
      
      // Close modal after brief delay if declined
      if (newStatus === TenantStatus.DECLINED || newStatus === TenantStatus.PAST) {
        setTimeout(() => setSelectedApplicant(null), 1500);
      }
      
    } catch (error) {
      console.error('Error updating status:', error);
      setErrorMessage(error instanceof Error ? error.message : 'Failed to update application status');
    } finally {
      setIsSaving(false);
      setProcessingAction(null);
    }
  };

  const applicantIncomeFlag = (t: Tenant | null | undefined) => {
    if (!t) {
      return { below: false, income: 0, required: 0, incomeToRentRatio: 0, colonRatio: '—', multipleLabel: '—' };
    }
    const income = applicantIncome(t.applicationData);
    const snap = incomeGuidelineSnapshot(income, t.rentAmount || 0);
    const below = Boolean(t.applicationData?.incomeBelow3xRent) || snap.incomeBelow3xRent;
    const incomeToRentRatio = snap.incomeToRentRatio || 0;
    const multiple = formatIncomeToRentMultiple(incomeToRentRatio);
    return {
      below,
      income,
      required: snap.incomeRequiredFor3x,
      incomeToRentRatio,
      colonRatio: formatRentToIncomeColonRatio(incomeToRentRatio),
      multipleLabel: multiple === '—' ? '—' : `${multiple}×`,
    };
  };

  const handleRequestResubmit = async () => {
    if (!selectedApplicant?.id) return;
    const message = resubmitMessage.trim();
    if (!message) {
      setErrorMessage('Add a short note telling the applicant what to send.');
      return;
    }
    setIsRequestingResubmit(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const updated = await api.requestApplicationResubmit(selectedApplicant.id, message);
      setSelectedApplicant({
        ...selectedApplicant,
        ...updated,
        applicationData: updated.applicationData || selectedApplicant.applicationData,
      });
      setSuccessMessage('Application reopened. The applicant was emailed and can update income / pay stubs.');
      onTenantsChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to request more information');
    } finally {
      setIsRequestingResubmit(false);
    }
  };

  const handleApproveApplication = async () => {
    if (!selectedApplicant) return;

    setIsSaving(true);
    setProcessingAction('approve');
    setErrorMessage(null);
    setSuccessMessage(null);
    
    try {
      await api.updateTenant(selectedApplicant.id, {
        status: TenantStatus.APPROVED
      });
      
      // Auto-generate residential lease application packet (blank + tenant fields filled by app)
      try {
        const templates = await api.getLeaseTemplates();
        const preferNames = [
          'Residential Lease Application',
          'Texas Standard Residential Lease',
          'Standard Residential Lease',
        ];
        const templateToUse =
          preferNames.map((n) => templates.find((t) => t.name === n)).find(Boolean) ||
          templates.find((t) => t.name?.includes('Residential Lease')) ||
          templates[0];
        
        if (templateToUse) {
           await api.generateLease(selectedApplicant.id, templateToUse.id);
           setSuccessMessage('Application approved! Lease packet generated and email notification sent.');
        } else {
           setSuccessMessage('Application approved! Email notification sent. Please generate a lease template.');
        }
      } catch (leaseError) {
        console.error('Failed to auto-generate lease:', leaseError);
        setSuccessMessage('Application approved, but lease auto-generation failed. Please generate manually.');
      }
      
      // Refresh tenant list
      if (onTenantsChange) {
        onTenantsChange();
      }
      
      // Update selected applicant status
      setSelectedApplicant({
        ...selectedApplicant,
        status: TenantStatus.APPROVED
      });
      
      // Transition to Lease Generation tab instead of closing
      setSuccessMessage('Application approved! You can now review and send the lease.');
      setApplicantModalTab('lease');
      
      // Fetch the generated lease immediately
      fetchLeaseDocument(selectedApplicant.id);

    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to approve application');
    } finally {
      setIsSaving(false);
      setProcessingAction(null);
    }
  };

  const handleFinalizeMoveIn = async () => {
    if (!selectedApplicant) return;
    if (leaseStatus !== 'Signed') {
      setErrorMessage('Lease must be fully signed before Finalize Move-In.');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    
    try {
      await api.updateTenant(selectedApplicant.id, {
        status: TenantStatus.ACTIVE
      });
      
      setSuccessMessage('Move-in finalized! Applicant is now an active resident.');
      
      // Refresh tenant list
      if (onTenantsChange) {
        onTenantsChange();
      }
      
      // Update selected applicant status locally
      setSelectedApplicant({
        ...selectedApplicant,
        status: TenantStatus.ACTIVE
      });
      
      // Close modal after a short delay and switch tab
      setTimeout(() => {
        leaseFetchGenRef.current += 1;
        selectedApplicantIdRef.current = null;
        setSelectedApplicant(null);
        setSuccessMessage(null);
        setActiveTab('residents');
      }, 2000);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to finalize move-in');
    } finally {
      setIsSaving(false);
    }
  };

  // Load lease templates when component mounts
  useEffect(() => {
    const loadTemplates = async () => {
      setIsLoadingTemplates(true);
      setTemplateError(null);
      try {
        const templates = await api.getLeaseTemplates();
        
        // Filter out notice/termination templates from the Lease dropdown
        const leaseOnlyTemplates = templates.filter(t => 
            !t.name.includes('Notice') && 
            !t.name.includes('Termination')
        );
        // Prefer Neela Texas Residential Lease first in the dropdown
        const sorted = [...leaseOnlyTemplates].sort((a, b) => {
          const score = (name: string) => {
            if (name === 'Neela Texas Residential Lease') return 0;
            if (name.includes('Neela Texas')) return 1;
            if (name === 'Residential Lease Application') return 2;
            if (name === 'Authorization to Release Information') return 3;
            if (name.includes('Residential Lease')) return 4;
            return 5;
          };
          return score(a.name || '') - score(b.name || '');
        });
        
        setLeaseTemplates(sorted);
        if (sorted.length > 0 && !selectedTemplateId) {
          setSelectedTemplateId(String(sorted[0].id));
        }
      } catch (error) {
        console.error('Failed to load lease templates:', error);
        setTemplateError('Failed to load templates');
      } finally {
        setIsLoadingTemplates(false);
      }
    };
    loadTemplates();
  }, []);

  const handleCreateDefaultTemplate = async () => {
    setIsCreatingTemplate(true);
    setErrorMessage(null);
    try {
      const defaultTemplate = {
        name: 'Standard Residential Lease',
        content: `RESIDENTIAL LEASE AGREEMENT

This Lease Agreement ("Lease") is entered into on {{current_date}} between {{property_manager}} ("Landlord") and {{tenant_name}} ("Tenant").

1. PROPERTY
Landlord leases to Tenant the property located at {{property_unit}} (the "Property").

2. TERM
The lease term begins on {{lease_start_date}} and ends on {{lease_end_date}}.

3. RENT
Tenant agrees to pay Landlord monthly rent of {{rent_amount}} per month, due on the first day of each month.

4. DEPOSIT
Tenant shall pay a deposit of {{deposit_amount}} prior to move-in (or as otherwise agreed). The deposit will be held by Landlord as security for the performance of Tenant's obligations under this Lease and is not treated as paid until Landlord confirms receipt.

5. TENANT INFORMATION
Tenant Name: {{tenant_name}}
Email: {{tenant_email}}
Phone: {{tenant_phone}}
Employer: {{employer}}
Job Title: {{job_title}}
Monthly Income: {{monthly_income}}

6. OBLIGATIONS
Tenant agrees to:
- Pay rent on time
- Keep the Property clean and in good condition
- Not disturb other tenants
- Comply with all applicable laws and regulations

7. DEFAULT
If Tenant fails to pay rent or breaches any term of this Lease, Landlord may terminate this Lease.

8. SIGNATURES
By signing below, both parties agree to the terms of this Lease.

_________________________          _________________________
Landlord                            Tenant
{{current_date}}                    {{current_date}}`,
        is_active: true
      };

      const newTemplate = await api.createLeaseTemplate(defaultTemplate);
      setLeaseTemplates(prev => [...prev, newTemplate]);
      setSelectedTemplateId(String(newTemplate.id));
      setSuccessMessage('Default lease template created successfully!');
    } catch (error) {
      console.error('Failed to create default template:', error);
      setErrorMessage('Failed to create default lease template');
    } finally {
      setIsCreatingTemplate(false);
    }
  };

  const applyLeaseDocToUi = (
    leaseDoc: any,
    tenantId: string,
    fetchGen: number,
  ) => {
    if (fetchGen !== leaseFetchGenRef.current) return;
    if (String(selectedApplicantIdRef.current || '') !== String(tenantId)) return;

    setGeneratedLeaseDoc({
      ...leaseDoc,
      templateId: leaseDoc.template_id || leaseDoc.templateId,
      templateVersionId:
        leaseDoc.template_version ||
        leaseDoc.template_version_id ||
        leaseDoc.templateVersionId,
      pdfUrl: leaseDoc.pdf_url || leaseDoc.pdfUrl,
      generatedContent: leaseDoc.generated_content || leaseDoc.generatedContent,
    });
    const newStatus =
      (leaseDoc.status as 'Draft' | 'Sent' | 'AwaitingOccupant' | 'AwaitingLandlord' | 'Signed') ||
      'Draft';
    setLeaseStatus(newStatus);

    const content = leaseDoc.generatedContent || leaseDoc.generated_content || '';
    if (content) {
      setGeneratedLease(content);
    } else if (leaseDoc.pdf_url || leaseDoc.pdfUrl) {
      setGeneratedLease('(Lease PDF ready)');
    }

    if (newStatus === 'Signed') {
      setSuccessMessage(
        'Lease fully signed by both parties. Tenant account setup email sent — use Finalize Move-In when ready.',
      );
      setSelectedApplicant((prev) =>
        prev && String(prev.id) === String(tenantId)
          ? {
              ...prev,
              status:
                prev.status === TenantStatus.ACTIVE ? TenantStatus.ACTIVE : TenantStatus.APPROVED,
              leaseStatus: 'Signed',
            }
          : prev,
      );
      if (onTenantsChange) onTenantsChange();
    } else if (newStatus === 'AwaitingOccupant') {
      setSuccessMessage('Tenant has signed. Waiting for the adult occupant to sign (emailed).');
    } else if (newStatus === 'AwaitingLandlord') {
      setSuccessMessage('Tenant has signed. Check your email for the landlord signing link.');
    } else if (newStatus === 'Sent') {
      setSuccessMessage('Lease sent to the tenant. Waiting for their signature.');
    } else {
      setSuccessMessage(null);
    }
  };

  const fetchLeaseDocument = async (tenantId: string) => {
    const fetchGen = leaseFetchGenRef.current;
    try {
      const docs = await api.getLegalDocuments(tenantId);
      if (fetchGen !== leaseFetchGenRef.current) return;
      if (String(selectedApplicantIdRef.current || '') !== String(tenantId)) return;

      const leaseDoc = pickPrimaryLeaseDocument(docs);
      if (!leaseDoc) return;

      applyLeaseDocToUi(leaseDoc, tenantId, fetchGen);

      if (
        leaseDoc.status === 'Sent' ||
        leaseDoc.status === 'AwaitingOccupant' ||
        leaseDoc.status === 'AwaitingLandlord'
      ) {
        void handleCheckStatus(leaseDoc.id, tenantId, fetchGen);
      }
    } catch (error) {
      if (!isNetworkFailure(error)) {
        console.error('Could not load lease documents:', error);
      }
    }
  };

  const handleCheckStatus = async (
    docId?: string,
    tenantIdOverride?: string,
    fetchGenOverride?: number,
  ) => {
    const tenantId = String(tenantIdOverride || selectedApplicantIdRef.current || '');
    if (!tenantId) return;
    const fetchGen = fetchGenOverride ?? leaseFetchGenRef.current;

    setIsCheckingStatus(true);
    try {
      const docs = await api.getLegalDocuments(tenantId);
      if (fetchGen !== leaseFetchGenRef.current) return;
      if (String(selectedApplicantIdRef.current || '') !== tenantId) return;

      // Prefer furthest-along lease (AwaitingLandlord over a newer Sent), not only the open doc id.
      const updatedDoc =
        pickPrimaryLeaseDocument(docs) ||
        (docId || generatedLeaseDoc?.id
          ? docs.find((d: any) => String(d.id) === String(docId || generatedLeaseDoc?.id))
          : null);
      if (!updatedDoc) {
        throw new Error('Document not found');
      }
      applyLeaseDocToUi(updatedDoc, tenantId, fetchGen);
    } catch (error) {
      console.error('Failed to check lease status:', error);
      // Don't show error message to user on auto-check, only on manual
      if (!docId) {
        setErrorMessage('Failed to check lease status');
      }
    } finally {
      if (fetchGen === leaseFetchGenRef.current) {
        setIsCheckingStatus(false);
      }
    }
  };

  // Signing happens in another tab: when the admin comes back, re-check so the badge and the
  // preview pick up the new signatures without a manual Refresh.
  const leaseDocIdForFocus = generatedLeaseDoc?.id ? String(generatedLeaseDoc.id) : '';
  const leaseOpenStage = leaseDocIdForFocus && leaseStatus !== 'Signed' && leaseStatus !== 'Draft';
  useEffect(() => {
    if (!selectedApplicant?.id || !leaseOpenStage) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void handleCheckStatus(leaseDocIdForFocus);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedApplicant?.id, leaseDocIdForFocus, leaseOpenStage]);

  // Fetch PDF as blob for iframe preview (avoids "refused to connect" when backend blocks embedding).
  // Re-fetch when status changes so tenant-signed / fully-signed PDFs replace the draft blob.
  useEffect(() => {
    const docId = generatedLeaseDoc?.id;
    if (!docId || !generatedLeaseDoc?.pdfUrl) {
      if (leasePdfBlobUrlRef.current) {
        URL.revokeObjectURL(leasePdfBlobUrlRef.current);
        leasePdfBlobUrlRef.current = null;
      }
      setLeasePdfBlobUrl(null);
      return;
    }
    let cancelled = false;
    setLeasePdfBlobLoading(true);
    api.getLegalDocumentPdfAsBlob(String(docId), leasePdfVersion(generatedLeaseDoc))
      .then((blob) => {
        if (cancelled) return;
        if (leasePdfBlobUrlRef.current) URL.revokeObjectURL(leasePdfBlobUrlRef.current);
        const url = URL.createObjectURL(blob);
        leasePdfBlobUrlRef.current = url;
        setLeasePdfBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) setLeasePdfBlobUrl(null);
      })
      .finally(() => {
        if (!cancelled) setLeasePdfBlobLoading(false);
      });
    return () => {
      cancelled = true;
      if (leasePdfBlobUrlRef.current) {
        URL.revokeObjectURL(leasePdfBlobUrlRef.current);
        leasePdfBlobUrlRef.current = null;
      }
      setLeasePdfBlobUrl(null);
    };
  }, [
    generatedLeaseDoc?.id,
    generatedLeaseDoc?.pdfUrl,
    leaseStatus,
    generatedLeaseDoc?.status,
    generatedLeaseDoc?.signedAt,
    generatedLeaseDoc?.signed_at,
  ]);

  // Fetch document preview files as blob URLs (avoids iframe/embed issues on direct backend/media URLs)
  useEffect(() => {
    if (!documentPreview || (!documentPreview.isPdf && !documentPreview.isImage)) {
      if (documentPreviewBlobUrlRef.current) {
        URL.revokeObjectURL(documentPreviewBlobUrlRef.current);
        documentPreviewBlobUrlRef.current = null;
      }
      setDocumentPreviewBlobUrl(null);
      setDocumentPreviewBlobLoading(false);
      return;
    }

    let cancelled = false;
    setPreviewLoadFailed(false);
    setDocumentPreviewBlobLoading(true);

    const headers: Record<string, string> = {};
    const authHeader = getAuthHeader();
    if (authHeader) headers['Authorization'] = authHeader;

    browserFetch(documentPreview.url, {
      method: 'GET',
      headers,
    })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to fetch preview file (${response.status})`);
        }
        return response.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        if (documentPreviewBlobUrlRef.current) {
          URL.revokeObjectURL(documentPreviewBlobUrlRef.current);
        }
        const blobUrl = URL.createObjectURL(blob);
        documentPreviewBlobUrlRef.current = blobUrl;
        setDocumentPreviewBlobUrl(blobUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setDocumentPreviewBlobUrl(null);
          setPreviewLoadFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setDocumentPreviewBlobLoading(false);
      });

    return () => {
      cancelled = true;
      if (documentPreviewBlobUrlRef.current) {
        URL.revokeObjectURL(documentPreviewBlobUrlRef.current);
        documentPreviewBlobUrlRef.current = null;
      }
      setDocumentPreviewBlobUrl(null);
      setDocumentPreviewBlobLoading(false);
    };
  }, [documentPreview?.url, documentPreview?.isPdf, documentPreview?.isImage]);

  const openApplicationReview = (applicant: Tenant) => {
    leaseFetchGenRef.current += 1;
    selectedApplicantIdRef.current = String(applicant.id);
    setSelectedApplicant(applicant);
    setInternalNotes(applicant.applicationData?.internalNotes || '');
    if (applicant.applicationData?.requestResubmitMessage) {
      setResubmitMessage(applicant.applicationData.requestResubmitMessage);
    }
    setApplicantModalTab('overview');
    setSuccessMessage(null);
    setErrorMessage(null);
    void loadActivity(applicant.id);

    const app = (applicant.applicationData || {}) as Record<string, unknown>;
    const merged = mergeLeaseOptions(app.leaseOptions as Record<string, unknown> | undefined);
    if (merged.earlyMoveInAllowed === null && typeof app.earlyMoveInRequested === 'boolean') {
      merged.earlyMoveInAllowed = app.earlyMoveInRequested;
      merged.earlyMoveInDate = String(app.earlyMoveInDate || '');
    }
    if (merged.petsAllowed === null && typeof app.hasPets === 'boolean') {
      merged.petsAllowed = app.hasPets;
      merged.petTerms = String(app.petsWhich || '');
    }
    if (typeof app.agreesNoSmoking === 'boolean') {
      merged.smokingAllowed = !app.agreesNoSmoking;
    }
    const savedOpts = (app.leaseOptions || {}) as Record<string, unknown>;
    if (app.rentIncludesUtilities === true && savedOpts.landlordPaysUtilities === undefined) {
      merged.landlordPaysUtilities = true;
      merged.utilitiesList = merged.utilitiesList || 'Water, electricity, Wi-Fi';
    }
    if (!String(merged.monthlyRent || '').trim()) {
      merged.monthlyRent = applicant.rentAmount != null ? String(applicant.rentAmount) : '';
    }
    if (!String(merged.securityDepositAmount || '').trim()) {
      merged.securityDepositAmount = applicant.deposit != null ? String(applicant.deposit) : '';
    }
    if (merged.securityDepositRequired === false) {
      merged.securityDepositAmount = '0';
    }
    setLeaseOptions(merged);
    
    // Reset local state — status comes from the lease document, not tenant.leaseStatus
    setGeneratedLease('');
    setGeneratedLeaseDoc(null);
    setReplacingLeaseDoc(null);
    setLeaseStatus('Draft');
    
    // Fetch latest lease document info
    fetchLeaseDocument(String(applicant.id));
  };

  const saveLeaseOptions = async () => {
    if (!selectedApplicant) return;
    setIsSavingLeaseOptions(true);
    try {
      const nextOpts = { ...leaseOptions };
      const rentRaw = String(nextOpts.monthlyRent || '').trim();
      const depRaw = nextOpts.securityDepositRequired
        ? String(nextOpts.securityDepositAmount || nextOpts.amountsDue.deposit || '').trim()
        : '0';
      if (rentRaw) nextOpts.monthlyRent = rentRaw;
      nextOpts.securityDepositAmount = depRaw;
      nextOpts.amountsDue = {
        ...nextOpts.amountsDue,
        deposit: nextOpts.securityDepositRequired ? (nextOpts.amountsDue.deposit || depRaw) : '0',
      };
      setLeaseOptions(nextOpts);

      const nextApp = {
        ...(selectedApplicant.applicationData || {}),
        leaseOptions: nextOpts,
      };
      const patch: Partial<Tenant> = { applicationData: nextApp } as any;
      if (rentRaw && !Number.isNaN(parseFloat(rentRaw))) {
        patch.rentAmount = parseFloat(rentRaw);
      }
      if (depRaw !== '' && !Number.isNaN(parseFloat(depRaw))) {
        patch.deposit = parseFloat(depRaw);
      }
      const updated = await api.updateTenant(selectedApplicant.id, patch);
      setSelectedApplicant({
        ...selectedApplicant,
        ...updated,
        applicationData: nextApp,
        rentAmount: updated.rentAmount ?? selectedApplicant.rentAmount,
        deposit: updated.deposit ?? selectedApplicant.deposit,
        balance: updated.balance ?? selectedApplicant.balance,
      });
      if (onTenantsChange) await onTenantsChange();
    } finally {
      setIsSavingLeaseOptions(false);
    }
  };

  const handleGenerateLease = async () => {
    if (!selectedApplicant) return;
    setIsGeneratingLease(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      // Persist admin/PM ticks before fill so PDF stays in sync
      if (!isEditingLease) {
        await saveLeaseOptions();
      }
      // Generate lease via API - include custom content if editing
      const customContent = isEditingLease && editedLeaseContent ? editedLeaseContent : undefined;
      const replaceId = replacingLeaseDoc?.id ? String(replacingLeaseDoc.id) : undefined;
      const leaseDoc = await api.generateLease(
        selectedApplicant.id, selectedTemplateId || undefined, customContent,
        undefined, undefined, undefined, replaceId,
      );
      setReplacingLeaseDoc(null);
      setGeneratedLeaseDoc({
        ...leaseDoc,
        id: String(leaseDoc.id),
        generatedContent: leaseDoc.generated_content || leaseDoc.generatedContent || '',
        pdfUrl: leaseDoc.pdf_url || leaseDoc.pdfUrl,
      });
      setGeneratedLease(leaseDoc.generated_content || leaseDoc.generatedContent || '(Lease PDF ready)');
      setLeaseStatus(leaseDoc.status || 'Draft');
      setIsEditingLease(false);
      setEditedLeaseContent('');
      setSuccessMessage(
        replaceId
          ? 'Updated lease ready. The old signing link no longer works — review the new lease, then click Send Lease to email it.'
          : 'Lease generated successfully!'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to generate lease');
    } finally {
      setIsGeneratingLease(false);
    }
  };

  const startRegenerateLease = () => {
    if (!generatedLeaseDoc?.id || leaseStatus === 'Signed') return;
    const docToReplace = generatedLeaseDoc;
    setConfirmModal({
      isOpen: true,
      title: 'Regenerate Lease',
      message: (leaseStatus === 'AwaitingLandlord' || leaseStatus === 'AwaitingOccupant')
        ? 'A party already signed this lease. Regenerating clears those signatures and they will need to sign the new lease again.'
        : 'Rebuild this lease with the tenant\'s current details (rent, deposit, unit, dates)? The old signing link will stop working once the new lease is generated.',
      onConfirm: () => {
        setErrorMessage(null);
        setSuccessMessage(null);
        setReplacingLeaseDoc(docToReplace);
        setIsEditingLease(false);
        setEditedLeaseContent('');
        setGeneratedLease('');
        setLeaseStatus('Draft');
      },
    });
  };

  const cancelRegenerateLease = () => {
    setReplacingLeaseDoc(null);
    if (selectedApplicant?.id) fetchLeaseDocument(selectedApplicant.id);
  };

  const handleEditLeaseContent = () => {
    if (generatedLease) {
      setEditedLeaseContent(generatedLease);
      setIsEditingLease(true);
    }
  };

  const handleCancelEdit = () => {
    setIsEditingLease(false);
    setEditedLeaseContent('');
  };

  const handleOpenLandlordSign = async () => {
    if (!generatedLeaseDoc?.id) {
      setErrorMessage('No lease document available.');
      return;
    }
    setIsOpeningLandlordSign(true);
    setErrorMessage(null);
    try {
      const res = await api.getLandlordSigningLink(String(generatedLeaseDoc.id));
      const url = res?.signing_url;
      if (!url) throw new Error('No signing link returned');
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to open landlord signing link');
    } finally {
      setIsOpeningLandlordSign(false);
    }
  };

  const handleSharePaymentDetails = async () => {
    if (!selectedApplicant?.id) {
      setErrorMessage('No tenant selected.');
      return;
    }
    if (leaseStatus !== 'Signed') {
      setErrorMessage('Share payment details only after both parties have signed.');
      return;
    }
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsSharingPaymentDetails(true);
  };

  const refreshLeaseDocFromServer = async () => {
    if (!selectedApplicant?.id) return;
    const updatedDoc = await api.getLegalDocuments(selectedApplicant.id);
    const latest = pickPrimaryLeaseDocument(updatedDoc);
    if (latest) {
      setGeneratedLeaseDoc(latest);
      setLeaseStatus((latest.status as 'Draft' | 'Sent' | 'AwaitingOccupant' | 'AwaitingLandlord' | 'Signed') || 'Sent');
    }
  };

  const handleUploadLeasePdf = async (file: File | null) => {
    if (!file || !selectedApplicant?.id) return;
    setIsUploadingLeasePdf(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const doc = await api.uploadLeaseForSigning(selectedApplicant.id, file);
      setGeneratedLeaseDoc({
        ...doc,
        id: String(doc.id),
        generatedContent: doc.generated_content || doc.generatedContent || '',
        pdfUrl: doc.pdf_url || doc.pdfUrl,
        templateId: doc.template_id,
        templateVersionId: doc.template_version_id,
      });
      setGeneratedLease(doc.generated_content || '(Uploaded lease PDF ready)');
      setLeaseStatus(doc.status || 'Draft');
      if (doc.template_id && doc.template_version_id) {
        setFieldPlacer({ templateId: Number(doc.template_id), versionId: Number(doc.template_version_id) });
      }
      setSuccessMessage('PDF uploaded. Place signature fields, save, then Send Lease.');
      onTenantsChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to upload lease PDF');
    } finally {
      setIsUploadingLeasePdf(false);
      if (uploadLeaseInputRef.current) uploadLeaseInputRef.current.value = '';
    }
  };

  const handleCreateRenewal = async (emailTenant = false) => {
    if (!generatedLeaseDoc?.id || !selectedApplicant) return;
    try {
      const start = selectedApplicant.leaseEnd || new Date().toISOString().slice(0, 10);
      const doc = await api.createLeaseRenewal(String(generatedLeaseDoc.id), {
        lease_start: start,
        rent_amount: selectedApplicant.rentAmount,
        email_tenant: emailTenant,
      } as any);
      setGeneratedLeaseDoc({
        ...doc,
        id: String(doc.id),
        generatedContent: doc.generated_content || '',
        pdfUrl: doc.pdf_url || doc.pdfUrl,
      });
      setGeneratedLease(doc.generated_content || '(Renewal draft ready)');
      setLeaseStatus('Draft');
      setSuccessMessage(
        emailTenant
          ? 'Renewal draft created and offered to the tenant. Current lease dates stay until they sign.'
          : 'Renewal draft created (live lease dates unchanged). Review, then Send Lease — or Offer to tenant from the expiring list.',
      );
      onTenantsChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to create renewal');
    }
  };

  const handleOfferRenewalFromList = async (tenantRow: any) => {
    try {
      const start = tenantRow.lease_end || tenantRow.leaseEnd || new Date().toISOString().slice(0, 10);
      await api.offerLeaseRenewal(String(tenantRow.id), {
        lease_start: start,
        rent_amount: tenantRow.rent_amount ?? tenantRow.rentAmount,
      });
      setSuccessMessage(`Renewal offered to ${tenantRow.name}. They can accept or decline in the portal.`);
      onTenantsChange?.();
      try {
        const data = await api.getExpiringLeases(90);
        setExpiringLeases(data?.results || []);
      } catch { /* ignore */ }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not offer renewal');
    }
  };

  const handleCreateAmendment = async () => {
    if (!generatedLeaseDoc?.id) return;
    const note = window.prompt('Describe the amendment (rent change, occupant, etc.)');
    if (!note?.trim()) return;
    try {
      const doc = await api.createLeaseAmendment(String(generatedLeaseDoc.id), note.trim());
      setGeneratedLeaseDoc({
        ...doc,
        id: String(doc.id),
        generatedContent: doc.generated_content || '',
        pdfUrl: doc.pdf_url || doc.pdfUrl,
      });
      setGeneratedLease(doc.generated_content || '(Amendment draft ready)');
      setLeaseStatus('Draft');
      setSuccessMessage('Amendment draft created. Review and send for signature.');
      onTenantsChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to create amendment');
    }
  };

  const openMoveOutModal = () => {
    if (!selectedApplicant) return;
    setMoveOutModal({
      open: true,
      date: selectedApplicant.leaseEnd || new Date().toISOString().slice(0, 10),
      reason: '',
      inspectionNotes: '',
      depositNotes: '',
      terminationKind: 'voluntary',
      checklist: {
        keys_returned: false,
        unit_cleaned: false,
        photos_taken: false,
        damages_noted: false,
        utilities_checked: false,
      },
    });
  };

  const handleStartMoveOut = async () => {
    if (!selectedApplicant?.id) return;
    try {
      const updated = await api.startMoveOut(selectedApplicant.id, {
        move_out_date: moveOutModal.date,
        reason: moveOutModal.reason,
        inspection_notes: moveOutModal.inspectionNotes,
        deposit_notes: moveOutModal.depositNotes,
        termination_kind: moveOutModal.terminationKind,
        inspection_checklist: moveOutModal.checklist,
      });
      setSelectedApplicant({
        ...selectedApplicant,
        status: updated.status || (moveOutModal.terminationKind === 'eviction' ? TenantStatus.EVICTION_PENDING : TenantStatus.MOVING_OUT),
        applicationData: updated.application_data || updated.applicationData || selectedApplicant.applicationData,
      });
      setMoveOutModal((m) => ({ ...m, open: false }));
      setSuccessMessage(
        moveOutModal.terminationKind === 'eviction'
          ? 'Eviction move-out started. Deposit still needs separate reconciliation after completion.'
          : 'Move-out started. Completing move-out will not refund the deposit — reconcile it under Operations → Deposits.',
      );
      onTenantsChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to start move-out');
    }
  };

  const handleCompleteMoveOut = async () => {
    if (!selectedApplicant?.id) return;
    try {
      const updated = await api.completeMoveOut(selectedApplicant.id, {
        inspection_notes: moveOutModal.inspectionNotes || undefined,
        deposit_notes: moveOutModal.depositNotes || undefined,
      });
      setSelectedApplicant({
        ...selectedApplicant,
        status: updated.status || TenantStatus.PAST,
        applicationData: updated.application_data || updated.applicationData || selectedApplicant.applicationData,
      });
      setSuccessMessage('Move-out completed. Unit vacated; deposit ledger opened when applicable.');
      onTenantsChange?.();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to complete move-out');
    }
  };

  useEffect(() => {
    let cancelled = false;
    api.getExpiringLeases(90)
      .then((data) => {
        if (!cancelled) setExpiringLeases(Array.isArray(data?.results) ? data.results : []);
      })
      .catch(() => {
        if (!cancelled) setExpiringLeases([]);
      });
    return () => { cancelled = true; };
  }, [tenants]);

  const loadActivity = async (tenantId: string) => {
    try {
      const rows = await api.getActivityLogs(tenantId);
      setActivityFeed(rows || []);
    } catch {
      setActivityFeed([]);
    }
  };

  const handleSendLease = async () => {
    if (!generatedLeaseDoc?.id) {
      setErrorMessage('No lease document available. Please generate the lease first.');
      return;
    }

    const recipientEmail = (selectedApplicant?.email || '').trim();
    if (!recipientEmail) {
      setErrorMessage('This applicant has no email on file. Update their email, then try Send Lease again.');
      return;
    }

    setIsSending(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      await api.sendLeaseInhouse(generatedLeaseDoc.id);
      setSuccessMessage(
        'Lease sent to the tenant. After they sign, check your email for the landlord signing link — both signatures are required before Finalize Move-In.'
      );

      await refreshLeaseDocFromServer();
      if (!selectedApplicant?.id) {
        setLeaseStatus('Sent');
      }
    } catch (error) {
      const err = error as Error & { signingUrl?: string };
      const link = err.signingUrl;
      if (link) {
        setErrorMessage(
          `${err.message}\n\nShare this signing link manually:\n${link}`
        );
        try {
          await navigator.clipboard.writeText(link);
          setSuccessMessage('Signing link copied to clipboard — paste it to the applicant while email is fixed.');
        } catch {
          /* clipboard may be blocked */
        }
      } else {
        setErrorMessage(userFacingError(error, 'Failed to send lease'));
      }
    } finally {
      setIsSending(false);
    }
  };

  // Demo utility removed for production — use real signing / Resend Link only.

  // Add/Edit Resident Handlers
  const handleExportAllTenants = async () => {
    setIsExportingTenants(true);
    setErrorMessage(null);
    try {
      await api.exportTenantsCsv(activeTab === 'residents' ? 'Active' : undefined);
      setSuccessMessage(
        activeTab === 'residents'
          ? 'Active residents CSV downloaded.'
          : 'Tenants CSV downloaded.',
      );
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setIsExportingTenants(false);
    }
  };

  const handleExportSelectedTenant = async () => {
    if (!selectedApplicant?.id) return;
    setIsExportingTenant(true);
    setErrorMessage(null);
    try {
      await api.exportTenantPacket(String(selectedApplicant.id), 'zip');
      setSuccessMessage(`Export packet downloaded for ${selectedApplicant.name}.`);
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setIsExportingTenant(false);
    }
  };

  const openAddResidentModal = () => {
    setEditingTenant(null);
    setFormData({
      name: '',
      email: '',
      phone: '',
      status: TenantStatus.ACTIVE,
      propertyUnit: '',
      leaseStart: '',
      leaseEnd: '',
      rentAmount: 0,
      deposit: 0,
      balance: 0,
      creditScore: undefined,
      backgroundCheckStatus: undefined,
    });
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsResidentModalOpen(true);
  };

  const openEditResidentModal = (tenant: Tenant) => {
    const current = tenants.find(t => t.id === tenant.id) ?? tenant;
    const dates = resolveLeaseDatesFromApplication({
      leaseStart: current.leaseStart,
      leaseEnd: current.leaseEnd,
      applicationData: current.applicationData as Record<string, unknown> | undefined,
    });
    setEditingTenant(current);
    setFormData({
      name: current.name,
      email: current.email,
      phone: current.phone,
      status: current.status,
      propertyUnit: current.propertyUnit,
      // Date inputs need YYYY-MM-DD; fall back to approved early move-in / desired move-in
      leaseStart: toDateInputValue(dates.leaseStart) || toDateInputValue(current.leaseStart) || '',
      leaseEnd: toDateInputValue(dates.leaseEnd) || toDateInputValue(current.leaseEnd) || '',
      rentAmount: current.rentAmount,
      deposit: current.deposit,
      balance: current.balance,
      creditScore: current.creditScore,
      backgroundCheckStatus: current.backgroundCheckStatus,
      applicationData: current.applicationData,
      leaseStatus: current.leaseStatus,
      signedLeaseUrl: current.signedLeaseUrl,
    });
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsResidentModalOpen(true);
  };

  const handleSaveResident = async () => {
    // Validation
    if (!formData.name || !formData.email || !formData.phone || !formData.propertyUnit) {
      setErrorMessage('Please fill in all required fields (Name, Email, Phone, Property Unit)');
      return;
    }
    if (formData.rentAmount === undefined || formData.rentAmount < 0) {
      setErrorMessage('Rent amount must be a valid number');
      return;
    }
    if (formData.deposit === undefined || formData.deposit < 0) {
      setErrorMessage('Deposit must be a valid number');
      return;
    }

    setIsSaving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      if (editingTenant) {
        // Update existing tenant
        console.log('Updating tenant:', editingTenant.id, 'with data:', formData);
        const updatedTenant = await api.updateTenant(editingTenant.id, formData);
        console.log('Tenant updated, new balance:', updatedTenant.balance);
        setSuccessMessage('Resident updated successfully!');
      } else {
        // Create new tenant
        console.log('Creating new tenant with data:', formData);
        await api.createTenant(formData);
        setSuccessMessage('Resident added successfully!');
      }
      
      // Refresh tenant list and wait for it to complete
      if (onTenantsChange) {
        console.log('Refreshing tenant list...');
        await onTenantsChange();
        console.log('Tenant list refreshed');
      }
      
      // Close modal after a short delay
      setTimeout(() => {
        setIsResidentModalOpen(false);
        setSuccessMessage(null);
      }, 1500);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save resident');
    } finally {
      setIsSaving(false);
    }
  };

  const handleArchive = async (tenant: Tenant) => {
    setConfirmModal({
      isOpen: true,
      title: `Archive ${tenant.name}?`,
      message: `${tenant.name} will leave your lists, lose access to the portal and stop being billed. Their payment history and documents are kept, and you can restore them from the Archived tab.`,
      onConfirm: async () => {
        try {
          await api.archiveTenant(tenant.id);
          if (onTenantsChange) {
            await onTenantsChange();
          }
          setSuccessMessage(`${tenant.name} archived`);
          setTimeout(() => setSuccessMessage(null), 3000);
        } catch (error) {
          setErrorMessage(error instanceof Error ? error.message : 'Could not archive this person.');
          setTimeout(() => setErrorMessage(null), 5000);
        }
      },
    });
  };

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in px-0.5 sm:px-0 min-w-0">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-4">
        <div className="w-full sm:w-auto min-w-0">
          <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold text-slate-800 break-words">
            {showArchived ? 'Archived' : activeTab === 'residents' ? 'Current Residents' : 'Application Management'}
          </h2>
          <p className="text-slate-500 text-xs sm:text-sm mt-1">
            {showArchived
              ? 'People you have taken off your lists.'
              : activeTab === 'residents'
              ? 'Manage leases, balances, and tenant profiles.' 
              : 'Review, screen, and approve incoming applications.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:gap-3 w-full sm:w-auto">
           <div className="flex bg-white p-0.5 sm:p-1 rounded-lg border border-slate-200 shadow-sm basis-full min-[400px]:basis-auto flex-1 sm:flex-none">
             <button 
                onClick={() => { setActiveTab('residents'); setShowArchived(false); setListSearch(''); }}
                className={`flex-1 sm:flex-none min-h-[40px] px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${activeTab === 'residents' && !showArchived ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:text-slate-900'}`}
             >
                Residents
             </button>
             <button 
                onClick={() => { setActiveTab('applicants'); setShowArchived(false); setListSearch(''); }}
                className={`flex-1 sm:flex-none min-h-[40px] px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${activeTab === 'applicants' && !showArchived ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:text-slate-900'}`}
             >
                <span className="hidden sm:inline">Applications </span><span className="sm:hidden">Applicants </span>({applicantsAll.length})
             </button>
             <button
                onClick={() => setShowArchived(true)}
                className={`flex-1 sm:flex-none min-h-[40px] px-3 sm:px-4 py-1.5 sm:py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${showArchived ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600 hover:text-slate-900'}`}
             >
                Archived
             </button>
           </div>
           <button
             type="button"
             onClick={() => void handleExportAllTenants()}
             disabled={isExportingTenants}
             className="flex-1 min-[400px]:flex-none justify-center min-h-[44px] sm:min-h-0 px-3 sm:px-4 py-1.5 sm:py-2 bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors text-xs sm:text-sm font-medium flex items-center gap-1.5 sm:gap-2 whitespace-nowrap disabled:opacity-50"
             title={activeTab === 'residents' ? 'Download Active residents as CSV' : 'Download all tenants as CSV'}
           >
             {isExportingTenants ? <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin" /> : <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
             <span className="hidden sm:inline">{activeTab === 'residents' ? 'Export residents' : 'Export CSV'}</span>
             <span className="sm:hidden">Export</span>
           </button>
           {activeTab === 'residents' && (
             <button
               onClick={() => setIsAddExistingOpen(true)}
               className="flex-1 min-[400px]:flex-none justify-center min-h-[44px] sm:min-h-0 px-3 sm:px-4 py-1.5 sm:py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors text-xs sm:text-sm font-medium flex items-center gap-1.5 sm:gap-2 whitespace-nowrap"
             >
               <UserPlus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
               <span className="hidden sm:inline">Add Resident</span>
               <span className="sm:hidden">Add</span>
             </button>
           )}
        </div>
      </div>

      {activeTab === 'residents' && expiringLeases.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 sm:px-4 py-3 min-w-0">
          <p className="text-sm font-semibold text-amber-900">
            {expiringLeases.length} lease{expiringLeases.length === 1 ? '' : 's'} ending within 90 days
          </p>
          <ul className="mt-2 space-y-2 max-h-64 sm:max-h-40 overflow-y-auto overscroll-contain divide-y divide-amber-200/60 sm:divide-y-0">
            {expiringLeases.slice(0, 8).map((t: any) => {
              const decision = t.application_data?.renewalDecision?.decision || t.applicationData?.renewalDecision?.decision || '';
              return (
              <li key={t.id} className="text-xs text-amber-900 flex flex-wrap items-center gap-2 pt-2 sm:pt-0 first:pt-0 min-w-0">
                <span className="font-medium break-words min-w-0">{t.name}</span>
                <span>· ends {t.lease_end || t.leaseEnd}</span>
                <span className="text-amber-700/80">{t.property_unit || t.propertyUnit || ''}</span>
                {decision ? (
                  <span className="px-1.5 py-0.5 rounded bg-white/70 border border-amber-200 capitalize">{String(decision).replace('_', ' ')}</span>
                ) : null}
                <select
                  className="flex-1 sm:flex-none min-w-0 min-h-[40px] sm:min-h-0 border border-amber-300 rounded px-1.5 py-0.5 bg-white text-[11px]"
                  defaultValue={decision || ''}
                  onChange={async (e) => {
                    const val = e.target.value as 'renew' | 'not_renew' | 'undecided';
                    if (!val) return;
                    try {
                      await api.setRenewalDecision(String(t.id), val);
                      setExpiringLeases((prev) => prev.map((row) => (
                        String(row.id) === String(t.id)
                          ? { ...row, application_data: { ...(row.application_data || {}), renewalDecision: { decision: val } } }
                          : row
                      )));
                      onTenantsChange?.();
                    } catch (err) {
                      setErrorMessage(err instanceof Error ? err.message : 'Could not save renewal decision');
                    }
                  }}
                >
                  <option value="">Renewal intent…</option>
                  <option value="renew">Will renew</option>
                  <option value="not_renew">Will not renew</option>
                  <option value="undecided">Undecided</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleOfferRenewalFromList(t)}
                  className="min-h-[40px] sm:min-h-0 px-2 py-0.5 rounded border border-amber-400 bg-white text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                >
                  Offer renewal
                </button>
              </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* APPLICATION REVIEW MODAL */}
      {selectedApplicant && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full max-w-5xl h-[100dvh] sm:h-[min(92dvh,92vh)] lg:h-[min(88dvh,88vh)] flex flex-col animate-in zoom-in-95 duration-200 overflow-hidden">
            {/* Modal Header */}
            <div className="px-3 py-2.5 sm:p-6 border-b border-slate-100 flex flex-row justify-between items-center gap-2 sm:gap-3 bg-slate-50 shrink-0">
              <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                <div className="h-9 w-9 sm:h-12 sm:w-12 bg-indigo-100 rounded-full flex items-center justify-center text-indigo-600 font-bold text-base sm:text-xl flex-shrink-0">
                   {selectedApplicant.name.charAt(0)}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-base sm:text-xl font-bold text-slate-800 truncate leading-tight">
                    {(selectedApplicant.name || '').trim().split(/\s+/)[0] || selectedApplicant.name}
                  </h3>
                  <div className="flex min-w-0 text-xs sm:text-sm text-slate-500">
                     <span className="block truncate min-w-0" title={formatTenantPropertyLabel(selectedApplicant)}>Applying for: {formatTenantPropertyLabel(selectedApplicant)}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
                 <div className={`px-2 sm:px-3 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-sm font-bold whitespace-nowrap ${getStatusColor(selectedApplicant.status)}`}>
                    {selectedApplicant.status === TenantStatus.APPROVED && leaseStatus === 'Signed'
                      ? 'Ready for Move-In'
                      : selectedApplicant.status}
                 </div>
                 <button onClick={() => {
                   leaseFetchGenRef.current += 1;
                   selectedApplicantIdRef.current = null;
                   setSelectedApplicant(null);
                   setSuccessMessage(null);
                   setErrorMessage(null);
                 }} className="p-1.5 sm:p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-200 rounded-full transition-colors" aria-label="Close modal">
                    <X className="w-5 h-5 sm:w-6 sm:h-6" />
                 </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex flex-col sm:flex-row flex-1 overflow-hidden">
              {/* Sidebar Tabs */}
              <div className="w-full sm:w-44 md:w-48 lg:w-64 shrink-0 bg-slate-50 border-b sm:border-b-0 sm:border-r border-slate-200 px-2 py-1.5 sm:p-4 flex flex-row sm:flex-col gap-1 sm:gap-2 overflow-x-auto sm:overflow-x-visible sm:overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                 {[
                   { id: 'overview', label: 'Application Details', shortLabel: 'Details', icon: FileText },
                   { id: 'screening', label: 'Screening & ID', shortLabel: 'Screening', icon: Shield },
                   { id: 'notes', label: 'Internal Notes', shortLabel: 'Notes', icon: MessageSquare },
                   { id: 'lease', label: 'Lease Generation', shortLabel: 'Lease', icon: Sparkles },
                 ].map(tab => (
                    <button
                      key={tab.id}
                      onClick={() => setApplicantModalTab(tab.id as any)}
                      className={`
                        flex items-center sm:w-full px-2.5 sm:px-4 py-1.5 sm:py-3 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap flex-shrink-0 sm:flex-shrink
                        ${applicantModalTab === tab.id 
                          ? 'bg-white text-indigo-600 shadow-sm border border-slate-200' 
                          : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'}
                      `}
                    >
                       <tab.icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 sm:mr-3 flex-shrink-0" />
                       <span className="hidden sm:inline">{tab.label}</span>
                       <span className="sm:hidden">{tab.shortLabel}</span>
                       {tab.id === 'lease' && leaseStatus === 'Signed' && (
                         <CheckCircle className="w-3 h-3 ml-1.5 sm:ml-auto text-emerald-500 flex-shrink-0" />
                       )}
                    </button>
                 ))}

                 {/* Action Buttons — dual lease signature = approved in backend; Finalize → Active */}
                 <div className="mt-auto space-y-2 pt-4 sm:pt-6 border-t border-slate-200 hidden sm:block">
                    {leaseStatus === 'Signed' ? (
                       <button 
                         onClick={handleFinalizeMoveIn}
                         disabled={isSaving || selectedApplicant.status === TenantStatus.ACTIVE}
                         className="w-full py-2 sm:py-2.5 bg-emerald-600 text-white rounded-lg font-bold hover:bg-emerald-700 shadow-sm flex items-center justify-center gap-2 disabled:bg-emerald-400 disabled:cursor-not-allowed text-sm"
                       >
                         {isSaving ? (
                           <>
                             <Loader2 className="w-4 h-4 animate-spin" /> Finalizing...
                           </>
                         ) : (
                           <>
                             <UserPlus className="w-4 h-4" /> Finalize Move-In
                           </>
                         )}
                       </button>
                    ) : (
                      <button
                        onClick={() => setApplicantModalTab('lease')}
                        className="w-full py-2 sm:py-2.5 bg-indigo-600 text-white rounded-lg font-bold hover:bg-indigo-700 shadow-sm flex items-center justify-center gap-2 text-sm"
                      >
                        <Sparkles className="w-4 h-4" />
                        {leaseStatus === 'AwaitingLandlord'
                          ? 'Awaiting Landlord Signature'
                          : leaseStatus === 'AwaitingOccupant'
                            ? 'Awaiting Occupant Signature'
                          : leaseStatus === 'Sent'
                            ? 'Lease Sent — Waiting on Tenant'
                            : generatedLeaseDoc && !replacingLeaseDoc
                              ? 'Lease Ready — Send to Tenant'
                              : 'Generate & Send Lease'}
                      </button>
                    )}
                        <button 
                          onClick={() => {
                            setConfirmModal({
                              isOpen: true,
                              title: 'Decline Application',
                              message: 'Are you sure you want to decline this application?',
                              onConfirm: () => {
                                handleStatusChange(selectedApplicant.id, TenantStatus.DECLINED);
                              },
                            });
                          }}
                          disabled={isSaving}
                          className="w-full py-2 sm:py-2.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-medium hover:bg-slate-50 transition-colors text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                           {isSaving && processingAction === 'decline' ? (
                             <>
                               <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Declining...
                             </>
                           ) : 'Decline'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportSelectedTenant()}
                          disabled={isExportingTenant}
                          className="w-full py-2 sm:py-2.5 bg-white border border-slate-300 text-slate-700 rounded-lg font-medium hover:bg-slate-50 transition-colors text-sm disabled:opacity-50 flex items-center justify-center gap-2"
                          title="Download ZIP with profile, payments, and documents"
                        >
                          {isExportingTenant ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                          {isExportingTenant ? 'Exporting…' : 'Export tenant file'}
                        </button>
                 </div>
              </div>

              {/* Content Area */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-6 lg:p-8">
                 {/* Success/Error Messages */}
                 {successMessage && (
                   <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-lg text-sm">
                     {successMessage}
                   </div>
                 )}
                 {errorMessage && (
                   <div className="mb-4 bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-lg text-sm">
                     {softenMessage(errorMessage)}
                   </div>
                 )}
                 {applicantModalTab === 'overview' && (
                    <div className="space-y-6 animate-fade-in">
                       {/* Basic Information Section - Always Show */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Basic Information</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
                             <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 sm:gap-4 [&>*]:min-w-0">
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Email</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.email}</p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Phone</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.phone || 'N/A'}</p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Property Unit</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{formatTenantPropertyLabel(selectedApplicant)}</p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Status</p>
                                   <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getStatusColor(selectedApplicant.status)}`}>
                                      {selectedApplicant.status}
                                   </span>
                                </div>
                             </div>
                          </div>
                       </div>

                       {/* Financial Summary - Show if applicationData exists */}
                       {selectedApplicant.applicationData?.monthlyIncome || selectedApplicant.applicationData?.employment?.monthlyIncome ? (
                          (() => {
                            const flag = applicantIncomeFlag(selectedApplicant);
                            return (
                          <div className={`p-4 rounded-lg border ${flag.below ? 'bg-amber-50 border-amber-200' : 'bg-indigo-50 border-indigo-100'}`}>
                             <div className="flex flex-wrap justify-between items-center gap-3 sm:gap-4">
                             <div className="min-w-0">
                                <p className={`text-xs font-bold uppercase ${flag.below ? 'text-amber-700' : 'text-indigo-600'}`}>Monthly Income</p>
                                <p className={`text-xl sm:text-2xl font-bold tabular-nums break-words ${flag.below ? 'text-amber-950' : 'text-indigo-900'}`}>
                                   ${flag.income.toLocaleString()}
                                </p>
                             </div>
                             <div className="text-right min-w-0">
                                <p className={`text-xs font-bold uppercase ${flag.below ? 'text-amber-700' : 'text-indigo-600'}`}>Rent-to-Income</p>
                                <p className={`text-xl sm:text-2xl font-bold tabular-nums ${flag.below ? 'text-amber-950' : 'text-indigo-900'}`}>
                                   {flag.colonRatio}
                                </p>
                                {flag.multipleLabel !== '—' && (
                                  <p className={`text-xs mt-0.5 ${flag.below ? 'text-amber-800' : 'text-indigo-800'}`}>
                                    Income is {flag.multipleLabel} rent
                                  </p>
                                )}
                             </div>
                             </div>
                             {flag.below && (
                               <div className="mt-3 text-sm text-amber-900">
                                 <p className="font-semibold">Income below 3× rent</p>
                                 <p className="text-amber-800 mt-0.5">
                                   Guideline is about ${flag.required.toLocaleString()}/mo for ${Number(selectedApplicant.rentAmount || 0).toLocaleString()} rent.
                                   Application still came through — ask for a co-applicant paycheck or more stubs if needed.
                                 </p>
                               </div>
                             )}
                             {selectedApplicant.status === TenantStatus.APPLICANT && flag.below && (
                               <div className="mt-4 space-y-2 border-t border-amber-200/60 pt-3">
                                 <label className="block text-xs font-bold text-slate-600 uppercase tracking-wide">
                                   Ask for more / reopen application
                                 </label>
                                 <textarea
                                   value={resubmitMessage}
                                   onChange={(e) => setResubmitMessage(e.target.value)}
                                   rows={3}
                                   className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 text-slate-800"
                                   placeholder="Tell the applicant what to send (e.g. second paycheck, co-signer income)…"
                                 />
                                 <button
                                   type="button"
                                   onClick={handleRequestResubmit}
                                   disabled={isRequestingResubmit}
                                   className="inline-flex items-center justify-center gap-2 min-h-[44px] px-3 py-2 text-sm font-semibold rounded-lg bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-50"
                                 >
                                   {isRequestingResubmit ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                                   {selectedApplicant.applicationData?.resubmitAllowed ? 'Resend request' : 'Request more info'}
                                 </button>
                                 {selectedApplicant.applicationData?.resubmitAllowed && (
                                   <p className="text-xs text-amber-800">
                                     Application is open for updates. Waiting on the applicant to resubmit.
                                   </p>
                                 )}
                                 {selectedApplicant.applicationData?.resubmittedAt && !selectedApplicant.applicationData?.resubmitAllowed && (
                                   <p className="text-xs text-emerald-700">
                                     Applicant sent updates {formatDateTimeUTC(selectedApplicant.applicationData.resubmittedAt)}.
                                   </p>
                                 )}
                               </div>
                             )}
                          </div>
                            );
                          })()
                       ) : (
                          <div className="bg-slate-50 p-4 rounded-lg border border-slate-200">
                             <p className="text-sm text-slate-600">No financial information available</p>
                          </div>
                       )}

                       {/* Property Preferences */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Property Preferences</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Interested Property</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.propertyAddress || 'N/A'}</p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Bedrooms Desired</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.bedroomsDesired && selectedApplicant.applicationData.bedroomsDesired.length > 0 ? selectedApplicant.applicationData.bedroomsDesired.join(', ') : 'N/A'}</p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Bathrooms Desired</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.bathroomsDesired && selectedApplicant.applicationData.bathroomsDesired.length > 0 ? selectedApplicant.applicationData.bathroomsDesired.join(', ') : 'N/A'}</p>
                             </div>
                          </div>
                       </div>

                       {(activityFeed.length > 0
                         || selectedApplicant.status === TenantStatus.ACTIVE
                         || selectedApplicant.status === TenantStatus.MOVING_OUT
                         || selectedApplicant.status === TenantStatus.EVICTION_PENDING) && (
                       <div>
                          {activityFeed.length > 0 && (
                            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 max-h-40 overflow-auto space-y-1">
                              <p className="text-xs font-bold text-slate-600 uppercase tracking-wide">Recent activity</p>
                              {activityFeed.slice(0, 8).map((row) => (
                                <p key={row.id} className="text-xs text-slate-600 break-words">
                                  {row.created_at ? formatDateTimeUTC(row.created_at) : ''} — {row.summary || row.action}
                                </p>
                              ))}
                            </div>
                          )}
                          {(selectedApplicant.status === TenantStatus.ACTIVE
                            || selectedApplicant.status === TenantStatus.MOVING_OUT
                            || selectedApplicant.status === TenantStatus.EVICTION_PENDING) && (
                            <div className="mt-3 flex flex-wrap gap-2">
                              {selectedApplicant.status === TenantStatus.ACTIVE && (
                                <button type="button" onClick={openMoveOutModal} className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 text-amber-800 bg-amber-50 hover:bg-amber-100">
                                  Start move-out
                                </button>
                              )}
                              {(selectedApplicant.status === TenantStatus.MOVING_OUT
                                || selectedApplicant.status === TenantStatus.EVICTION_PENDING) && (
                                <button type="button" onClick={handleCompleteMoveOut} className="min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100">
                                  Complete move-out
                                </button>
                              )}
                            </div>
                          )}
                       </div>
                       )}

                       {/* Personal Information */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Personal Information</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 sm:gap-4 [&>*]:min-w-0">
                                <div>
                                   <p className="text-xs text-slate-500 font-medium">Date of Birth</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.dateOfBirth || selectedApplicant.applicationData?.dob || 'N/A'}</p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium">Phone</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.phone}</p>
                                </div>
                             </div>
                             {selectedApplicant.applicationData?.currentAddress && (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium">Current Address</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData.currentAddress}</p>
                                </div>
                             )}
                          </div>
                       </div>

                       {/* Occupants */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Occupants</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Other Occupants</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.otherOccupants || 'N/A'}</p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Other Adults (18+)</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.hasOtherAdults !== undefined ? (selectedApplicant.applicationData.hasOtherAdults ? 'Yes' : 'No') : 'N/A'}</p>
                             </div>
                          </div>
                       </div>

                       {/* Employment Section */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3 flex items-center gap-2"><Briefcase className="w-4 h-4" /> Employment</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <p className="text-slate-800 font-medium [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.currentEmployer || selectedApplicant.applicationData?.employment?.employer || 'N/A'}</p>
                             {selectedApplicant.applicationData?.employment?.jobTitle && (
                                <p className="text-slate-600">{selectedApplicant.applicationData.employment.jobTitle}</p>
                             )}
                             <p className="text-sm text-slate-500 break-words">Employed for: {selectedApplicant.applicationData?.employment?.duration || 'N/A'}</p>
                          </div>
                       </div>

                       {/* Rental History */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Rental History</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Rented in Past 2 Years</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.hasRentedRecently !== undefined ? (selectedApplicant.applicationData.hasRentedRecently ? 'Yes' : 'No') : 'N/A'}</p>
                             </div>
                             {selectedApplicant.applicationData?.previousLandlordInfo && (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium">Previous Landlord</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData.previousLandlordInfo}</p>
                                </div>
                             )}
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Eviction/Felony History</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.hasEvictionOrFelony !== undefined ? (selectedApplicant.applicationData.hasEvictionOrFelony ? 'Yes' : 'No') : 'N/A'}</p>
                             </div>
                             {selectedApplicant.applicationData?.evictionFelonyExplanation && (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium">Explanation</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData.evictionFelonyExplanation}</p>
                                </div>
                             )}
                          </div>
                       </div>

                       {/* Policies & Preferences */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Additional Information</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Moving in with pets</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">
                                  {selectedApplicant.applicationData?.hasPets != null
                                    ? selectedApplicant.applicationData.hasPets
                                      ? `Yes — ${selectedApplicant.applicationData.petCount || '?'} pet(s): ${selectedApplicant.applicationData.petsWhich || 'Not specified'}`
                                      : 'No'
                                    : selectedApplicant.applicationData?.agreesToPolicy === false
                                      ? 'No (legacy application)'
                                      : 'N/A'}
                                </p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Agrees to no-smoking policy</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">
                                  {selectedApplicant.applicationData?.agreesNoSmoking != null
                                    ? (selectedApplicant.applicationData.agreesNoSmoking ? 'Yes' : 'No')
                                    : selectedApplicant.applicationData?.agreesToPolicy != null
                                      ? (selectedApplicant.applicationData.agreesToPolicy ? 'Yes' : 'No')
                                      : 'N/A'}
                                </p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Desired Move-In Date</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.desiredMoveInDate || 'N/A'}</p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Early Move-In Requested</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">
                                  {selectedApplicant.applicationData?.earlyMoveInRequested === true
                                    ? `Yes${selectedApplicant.applicationData?.earlyMoveInDate ? ` — ${selectedApplicant.applicationData.earlyMoveInDate}` : ''}`
                                    : selectedApplicant.applicationData?.earlyMoveInRequested === false
                                      ? 'No'
                                      : 'N/A'}
                                </p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Preferred Lease Length</p>
                                <p className="text-slate-800 [overflow-wrap:anywhere]">
                                  {selectedApplicant.applicationData?.desiredLeaseMonths
                                    ? `${selectedApplicant.applicationData.desiredLeaseMonths} month${Number(selectedApplicant.applicationData.desiredLeaseMonths) === 1 ? '' : 's'}`
                                    : 'N/A'}
                                </p>
                             </div>
                             <div>
                                <p className="text-xs text-slate-500 font-medium">Emergency Contact</p>
                                {(() => {
                                  const ec = parseEmergencyContact(selectedApplicant.applicationData?.emergencyContact);
                                  if (!ec.hasAll) {
                                    return <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData?.emergencyContact || 'N/A'}</p>;
                                  }

                                  return (
                                    <div className="text-slate-800 space-y-1">
                                      <p>
                                        <span className="text-xs font-medium text-slate-500">Name: </span>
                                        {ec.name}
                                      </p>
                                      <p>
                                        <span className="text-xs font-medium text-slate-500">Relationship: </span>
                                        {ec.relationship}
                                      </p>
                                      <p>
                                        <span className="text-xs font-medium text-slate-500">Phone: </span>
                                        {ec.phone}
                                      </p>
                                    </div>
                                  );
                                })()}
                             </div>
                             {selectedApplicant.applicationData?.additionalNotes && (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium">Additional Notes</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">{selectedApplicant.applicationData.additionalNotes}</p>
                                </div>
                             )}
                          </div>
                       </div>

                       {/* Documents Section */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Uploaded Documents</h4>
                          <div className="space-y-3">
                             {/* Photo ID Files */}
                             {selectedApplicant.photoIdFiles && selectedApplicant.photoIdFiles.length > 0 ? (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-2">Photo IDs</p>
                                   <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                     {selectedApplicant.photoIdFiles.map((file: any, idx: number) => {
                                        const fileUrl = getFilePreviewUrl(file, selectedApplicant.id);
                                        const label = file.filename || 'Photo ID';
                                        return (
                                        <div key={idx} className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg hover:bg-slate-50 min-w-0 overflow-hidden">
                                            <div className="flex items-center gap-3 min-w-0 flex-1">
                                               <div className="p-2 bg-slate-100 rounded text-slate-500 shrink-0">
                                                  <FileText className="w-4 h-4" />
                                               </div>
                                               <div className="min-w-0 overflow-hidden">
                                                  <p className="text-sm font-medium text-slate-800 truncate" title={label}>{label}</p>
                                                  <p className="text-xs text-slate-500">{file.size ? `${(file.size / 1024).toFixed(1)} KB` : ''}</p>
                                               </div>
                                            </div>
                                           {fileUrl && (
                                              <button
                                                   type="button"
                                                   onClick={() => void downloadFileAuthenticated(file, selectedApplicant.id, file.filename || 'document')}
                                                   className="flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors shrink-0"
                                                   title="Download"
                                                 >
                                                   <Download className="w-4 h-4" /> Download
                                                 </button>
                                            )}
                                         </div>
                                     ); })}
                                   </div>
                                </div>
                             ) : null}
                             
                             {/* Income Verification Files */}
                             {selectedApplicant.incomeVerificationFiles && selectedApplicant.incomeVerificationFiles.length > 0 ? (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-2">Income Verification</p>
                                   <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                     {selectedApplicant.incomeVerificationFiles.map((file: any, idx: number) => {
                                        const fileUrl = getFilePreviewUrl(file, selectedApplicant.id);
                                        const label = file.filename || 'Income Document';
                                        return (
                                        <div key={idx} className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg hover:bg-slate-50 min-w-0 overflow-hidden">
                                            <div className="flex items-center gap-3 min-w-0 flex-1">
                                               <div className="p-2 bg-slate-100 rounded text-slate-500 shrink-0">
                                                  <FileText className="w-4 h-4" />
                                               </div>
                                               <div className="min-w-0 overflow-hidden">
                                                  <p className="text-sm font-medium text-slate-800 truncate" title={label}>{label}</p>
                                                  <p className="text-xs text-slate-500">{file.size ? `${(file.size / 1024).toFixed(1)} KB` : ''}</p>
                                               </div>
                                            </div>
                                           {fileUrl && (
                                              <button
                                                   type="button"
                                                   onClick={() => void downloadFileAuthenticated(file, selectedApplicant.id, file.filename || 'document')}
                                                   className="flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors shrink-0"
                                                   title="Download"
                                                 >
                                                   <Download className="w-4 h-4" /> Download
                                                 </button>
                                            )}
                                         </div>
                                     ); })}
                                   </div>
                                </div>
                             ) : null}
                             
                             {/* Legacy Documents */}
                             {selectedApplicant.applicationData?.documents && selectedApplicant.applicationData.documents.length > 0 ? (
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-2">Other Documents</p>
                                   <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                      {selectedApplicant.applicationData.documents.map((doc: any, idx: number) => (
                                         <div key={idx} className="flex items-center justify-between gap-3 p-3 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer min-w-0 overflow-hidden">
                                            <div className="flex items-center gap-3 min-w-0 flex-1">
                                               <div className="p-2 bg-slate-100 rounded text-slate-500 shrink-0">
                                                  <FileText className="w-4 h-4" />
                                               </div>
                                               <div className="min-w-0 overflow-hidden">
                                                  <p className="text-sm font-medium text-slate-800 truncate" title={doc.name}>{doc.name}</p>
                                                  <p className="text-xs text-slate-500 truncate">{doc.type}</p>
                                               </div>
                                            </div>
                                            <Download className="w-4 h-4 text-slate-400 shrink-0" />
                                         </div>
                                      ))}
                                   </div>
                                </div>
                             ) : null}
                             
                             {!selectedApplicant.photoIdFiles?.length && !selectedApplicant.incomeVerificationFiles?.length && !selectedApplicant.applicationData?.documents?.length && (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                                   <p className="text-sm text-slate-600">No documents uploaded</p>
                                </div>
                             )}
                          </div>
                       </div>

                       {/* Additional Information */}
                       <div>
                          <h4 className="font-bold text-slate-800 mb-3">Lease Information</h4>
                          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
                             <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 sm:gap-4 [&>*]:min-w-0">
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Lease Start</p>
                                  <p className="text-slate-800 [overflow-wrap:anywhere]">
                                    {selectedApplicant.leaseStart || selectedApplicant.applicationData?.desiredMoveInDate || 'Not set'}
                                  </p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Lease End</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">
                                     {selectedApplicant.leaseEnd || addOneYearToDateString(selectedApplicant.leaseStart || selectedApplicant.applicationData?.desiredMoveInDate) || 'Not set'}
                                   </p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Rent Amount</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">${selectedApplicant.rentAmount?.toLocaleString() || '0'}/month</p>
                                </div>
                                <div>
                                   <p className="text-xs text-slate-500 font-medium mb-1">Deposit</p>
                                   <p className="text-slate-800 [overflow-wrap:anywhere]">${selectedApplicant.deposit?.toLocaleString() || '0'}</p>
                                </div>
                             </div>
                          </div>
                       </div>
                    </div>
                 )}

                 {applicantModalTab === 'screening' && (
                    <div className="space-y-8 animate-fade-in">
                       <h3 className="font-bold text-slate-800 text-lg">Screening & ID Documents</h3>
                       <ScreeningPanel tenantId={selectedApplicant.id} />

                       {/* Uploaded ID Documents */}
                       <div className="space-y-4">
                          <h4 className="font-semibold text-slate-700 text-base">Uploaded Documents</h4>
                          
                          {/* Government-Issued Photo IDs */}
                          <div>
                             <h4 className="font-semibold text-slate-700 mb-3 flex items-center gap-2">
                                <FileText className="w-4 h-4" />
                                Government-Issued Photo ID
                             </h4>
                             {selectedApplicant.photoIdFiles && selectedApplicant.photoIdFiles.length > 0 ? (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                   {selectedApplicant.photoIdFiles.map((file: any, idx: number) => {
                                      const fileUrl = getFilePreviewUrl(file, selectedApplicant.id);
                                      const fileDownloadUrl = getFileDownloadUrl(file, selectedApplicant.id);
                                      return (
                                      <div key={idx} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 border border-slate-200 rounded-xl hover:bg-slate-50/80 bg-white shadow-sm min-w-0 overflow-hidden">
                                         <div className="flex items-center gap-3 min-w-0 flex-1">
                                            <div className="p-2.5 bg-indigo-100 rounded-lg text-indigo-600 shrink-0">
                                               <FileText className="w-5 h-5" />
                                            </div>
                                            <div className="min-w-0 overflow-hidden">
                                               <p className="text-sm font-medium text-slate-800 truncate" title={file.filename || 'Photo ID'}>{file.filename || 'Photo ID'}</p>
                                               <p className="text-xs text-slate-500">{file.size ? `${(file.size / 1024).toFixed(1)} KB` : ''}</p>
                                            </div>
                                         </div>
                                         <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                            {fileUrl ? (
                                               <>
                                                 <button
                                                   type="button"
                                                  onClick={() => {
                                                    setPreviewLoadFailed(false);
                                                    setDocumentPreview(buildDocumentPreview(file, 'Photo ID', selectedApplicant.id));
                                                  }}
                                                   className="flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 bg-indigo-600 text-white text-sm font-medium rounded-lg hover:bg-indigo-700 transition-colors shadow-sm"
                                                   title="Preview document"
                                                 >
                                                   <Eye className="w-4 h-4" /> Preview
                                                 </button>
                                                <button
                                                   type="button"
                                                   onClick={() => void downloadFileAuthenticated(file, selectedApplicant.id, file.filename || 'document')}
                                                   className="flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors"
                                                   title="Download"
                                                 >
                                                   <Download className="w-4 h-4" /> Download
                                                 </button>
                                               </>
                                            ) : (
                                               <span className="text-xs text-amber-600 bg-amber-50 px-2 py-1.5 rounded-lg">Preview unavailable</span>
                                            )}
                                         </div>
                                      </div>
                                   ); })}
                                </div>
                             ) : (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                                   <p className="text-sm text-slate-600">No photo IDs uploaded</p>
                                </div>
                             )}
                          </div>
                          
                          {/* Income Verification Documents */}
                          <div>
                             <h4 className="font-semibold text-slate-700 mb-3 flex items-center gap-2">
                                <FileText className="w-4 h-4" />
                                Pay Stubs / Bank Statements
                             </h4>
                             {selectedApplicant.incomeVerificationFiles && selectedApplicant.incomeVerificationFiles.length > 0 ? (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                   {selectedApplicant.incomeVerificationFiles.map((file: any, idx: number) => {
                                      const fileUrl = getFilePreviewUrl(file, selectedApplicant.id);
                                      const fileDownloadUrl = getFileDownloadUrl(file, selectedApplicant.id);
                                      return (
                                      <div key={idx} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 border border-slate-200 rounded-xl hover:bg-slate-50/80 bg-white shadow-sm min-w-0 overflow-hidden">
                                         <div className="flex items-center gap-3 min-w-0 flex-1">
                                            <div className="p-2.5 bg-green-100 rounded-lg text-green-600 shrink-0">
                                               <FileText className="w-5 h-5" />
                                            </div>
                                            <div className="min-w-0 overflow-hidden">
                                               <p className="text-sm font-medium text-slate-800 truncate" title={file.filename || 'Income Document'}>{file.filename || 'Income Document'}</p>
                                               <p className="text-xs text-slate-500">{file.size ? `${(file.size / 1024).toFixed(1)} KB` : ''}</p>
                                            </div>
                                         </div>
                                         <div className="flex items-center gap-2 shrink-0 flex-wrap">
                                            {fileUrl ? (
                                               <>
                                                 <button
                                                   type="button"
                                                  onClick={() => {
                                                    setPreviewLoadFailed(false);
                                                    setDocumentPreview(buildDocumentPreview(file, 'Income Document', selectedApplicant.id));
                                                  }}
                                                   className="flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 bg-green-600 text-white text-sm font-medium rounded-lg hover:bg-green-700 transition-colors shadow-sm"
                                                   title="Preview document"
                                                 >
                                                   <Eye className="w-4 h-4" /> Preview
                                                 </button>
                                                <button
                                                   type="button"
                                                   onClick={() => void downloadFileAuthenticated(file, selectedApplicant.id, file.filename || 'document')}
                                                   className="flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 border border-slate-300 text-slate-700 text-sm font-medium rounded-lg hover:bg-slate-50 transition-colors"
                                                   title="Download"
                                                 >
                                                   <Download className="w-4 h-4" /> Download
                                                 </button>
                                               </>
                                            ) : (
                                               <span className="text-xs text-amber-600 bg-amber-50 px-2 py-1.5 rounded-lg">Preview unavailable</span>
                                            )}
                                         </div>
                                      </div>
                                   ); })}
                                </div>
                             ) : (
                                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                                   <p className="text-sm text-slate-600">No income verification documents uploaded</p>
                                </div>
                             )}
                          </div>
                          
                       </div>
                    </div>
                 )}

                 {applicantModalTab === 'notes' && (
                    <div className="h-full flex flex-col animate-fade-in">
                       <h3 className="font-bold text-slate-800 mb-4">Internal Notes</h3>
                       <textarea
                          className="flex-1 min-h-[40dvh] lg:min-h-0 p-3 sm:p-4 border border-slate-300 rounded-xl resize-none focus:ring-2 focus:ring-indigo-500 bg-slate-50 focus:bg-white transition-colors"
                          placeholder="Add notes about interactions, showing feedback, or exceptions..."
                          value={internalNotes}
                          onChange={(e) => setInternalNotes(e.target.value)}
                       ></textarea>
                       <div className="mt-4 flex justify-end">
                          <button className="w-full sm:w-auto min-h-[44px] px-6 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700">Save Notes</button>
                       </div>
                    </div>
                 )}

                 {applicantModalTab === 'lease' && (
                    <div className="animate-fade-in sm:h-full flex flex-col">
                       <div className="flex flex-wrap items-center justify-between gap-2 mb-3 sm:mb-6">
                          <h3 className="font-bold text-slate-800">Lease Generation & Signing</h3>
                          <div className="flex items-center gap-2 flex-wrap">
                             {generatedLeaseDoc && (leaseStatus === 'Sent' || leaseStatus === 'AwaitingOccupant' || leaseStatus === 'AwaitingLandlord' || leaseStatus === 'Signed') && (
                               <span className={`px-3 py-1 rounded-full text-xs font-bold border
                                  ${leaseStatus === 'Sent' ? 'bg-amber-100 text-amber-700 border-amber-200' : 
                                    leaseStatus === 'AwaitingOccupant' ? 'bg-violet-100 text-violet-700 border-violet-200' :
                                    leaseStatus === 'AwaitingLandlord' ? 'bg-indigo-100 text-indigo-700 border-indigo-200' :
                                    'bg-emerald-100 text-emerald-700 border-emerald-200'}`}>
                                  {leaseStatus === 'AwaitingOccupant' ? 'TENANT SIGNED — AWAITING OCCUPANT'
                                    : leaseStatus === 'AwaitingLandlord' ? 'AWAITING LANDLORD' : leaseStatus.toUpperCase()}
                               </span>
                             )}
                             {generatedLeaseDoc?.signedAt && (
                               <span className="text-xs text-slate-500">
                                 Signed {formatDateMMDDYYYY(generatedLeaseDoc.signedAt)}
                               </span>
                             )}
                          </div>
                       </div>

                       {/* Control Bar */}
                       {!generatedLease ? (
                          <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-6 mb-4 sm:mb-6 shadow-sm space-y-4 sm:space-y-5">
                             {replacingLeaseDoc && (
                               <div className="flex flex-col gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                                 <div className="flex items-start gap-2">
                                   <RefreshCw className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                                   <p className="text-xs text-amber-800">
                                     <span className="font-bold">Updating the lease.</span> Check the tenant's rent, deposit and dates and the details below, then click Generate. The old signing link stops working once the new lease is generated.
                                   </p>
                                 </div>
                                 <button
                                   type="button"
                                   onClick={cancelRegenerateLease}
                                   disabled={isGeneratingLease}
                                   className="shrink-0 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                                 >
                                   Cancel
                                 </button>
                               </div>
                             )}
                             <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                                <div>
                                   <label className="block text-sm font-medium text-slate-700 mb-1">Lease Template</label>
                                   <select 
                                     className="w-full p-2 border border-slate-300 rounded-lg"
                                     value={selectedTemplateId || ''}
                                     onChange={(e) => setSelectedTemplateId(e.target.value)}
                                     disabled={isLoadingTemplates || !!templateError}
                                   >
                                      {isLoadingTemplates ? (
                                        <option value="">Loading templates...</option>
                                      ) : templateError ? (
                                        <option value="">Error loading templates</option>
                                      ) : leaseTemplates.length === 0 ? (
                                        <option value="">No templates available</option>
                                      ) : (
                                        leaseTemplates.map(template => (
                                          <option key={template.id} value={template.id}>
                                            {template.name}
                                          </option>
                                        ))
                                      )}
                                   </select>
                                   {leaseTemplates.length === 0 && !isLoadingTemplates && !templateError && !isManagerMode && (
                                      <button 
                                        onClick={handleCreateDefaultTemplate}
                                        disabled={isCreatingTemplate}
                                        className="mt-2 text-xs text-indigo-600 font-medium hover:underline flex items-center gap-1"
                                      >
                                        {isCreatingTemplate ? <Loader2 className="w-3 h-3 animate-spin"/> : <Sparkles className="w-3 h-3"/>}
                                        Create Default Template
                                      </button>
                                   )}
                                </div>
                                <div>
                                   <label className="block text-sm font-medium text-slate-700 mb-1">Lease Term (from applicant)</label>
                                   <div className="flex items-center text-sm text-slate-600 p-2 bg-slate-50 rounded-lg border border-slate-200">
                                      {(selectedApplicant.leaseStart || selectedApplicant.applicationData?.desiredMoveInDate || '—')}
                                      {' to '}
                                      {(selectedApplicant.leaseEnd
                                        || addOneYearToDateString(
                                          selectedApplicant.leaseStart || selectedApplicant.applicationData?.desiredMoveInDate,
                                        )
                                        || '—')}
                                   </div>
                                </div>
                             </div>

                             <div className="border border-slate-200 rounded-xl p-3 sm:p-4 bg-slate-50/60 space-y-4">
                               <div>
                                 <h4 className="font-bold text-slate-800 text-sm">Lease details (property / policy ticks)</h4>
                                 <p className="text-xs text-slate-500 mt-0.5">
                                   Set these before generating. Application fields (name, phone, pets, move-in) fill automatically.
                                 </p>
                               </div>
                               <div className="grid sm:grid-cols-2 gap-3">
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Residence type</label>
                                   <input className="w-full p-2 border border-slate-300 rounded-lg text-sm" value={leaseOptions.residenceType}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, residenceType: e.target.value })} />
                                 </div>
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Term type</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm" value={leaseOptions.termType}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, termType: e.target.value as LeaseOptions['termType'] })}>
                                     <option value="month_to_month">Month-to-month</option>
                                     <option value="twelve_month">12-month lease (landlord approved)</option>
                                     <option value="standard">Standard (fixed end date)</option>
                                   </select>
                                   {leaseOptions.termType === 'twelve_month' && (
                                     <p className="mt-1 text-[11px] leading-snug text-emerald-700">
                                       {twelveMonthTermHint(selectedApplicant.leaseStart || selectedApplicant.applicationData?.desiredMoveInDate)} The lease note will state the Landlord approved a 12-month term.
                                     </p>
                                   )}
                                 </div>
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Furnished?</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.furnished === null ? '' : leaseOptions.furnished ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({
                                       ...leaseOptions,
                                       furnished: e.target.value === '' ? null : e.target.value === 'yes',
                                     })}>
                                     <option value="">Use property default</option>
                                     <option value="yes">Furnished</option>
                                     <option value="no">Not furnished</option>
                                   </select>
                                 </div>
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Appliances included</label>
                                   <input className="w-full p-2 border border-slate-300 rounded-lg text-sm" value={leaseOptions.appliances}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, appliances: e.target.value })} />
                                 </div>
                                 {leaseOptions.furnished && (
                                   <div className="sm:col-span-2">
                                     <label className="block text-xs font-medium text-slate-600 mb-1">Furnishings list</label>
                                     <input className="w-full p-2 border border-slate-300 rounded-lg text-sm" value={leaseOptions.furnishingsList}
                                       onChange={(e) => setLeaseOptions({ ...leaseOptions, furnishingsList: e.target.value })} />
                                   </div>
                                 )}
                                 <div className="sm:col-span-2">
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Electricity in tenant&apos;s name</label>
                                   <div className="flex gap-4 text-sm">
                                     <label className="flex items-center gap-2 cursor-pointer">
                                       <input type="radio" checked={leaseOptions.electricityInTenantName === true}
                                         onChange={() => setLeaseOptions({ ...leaseOptions, electricityInTenantName: true })} />
                                       Must
                                     </label>
                                     <label className="flex items-center gap-2 cursor-pointer">
                                       <input type="radio" checked={leaseOptions.electricityInTenantName === false}
                                         onChange={() => setLeaseOptions({ ...leaseOptions, electricityInTenantName: false })} />
                                       Must Not
                                     </label>
                                   </div>
                                 </div>
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Landlord pays utilities?</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.landlordPaysUtilities ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, landlordPaysUtilities: e.target.value === 'yes' })}>
                                     <option value="no">No — tenant responsible</option>
                                     <option value="yes">Yes — landlord pays some</option>
                                   </select>
                                 </div>
                                 {leaseOptions.landlordPaysUtilities && (
                                   <div>
                                     <label className="block text-xs font-medium text-slate-600 mb-1">Utilities landlord pays</label>
                                     <input className="w-full p-2 border border-slate-300 rounded-lg text-sm" value={leaseOptions.utilitiesList}
                                       onChange={(e) => setLeaseOptions({ ...leaseOptions, utilitiesList: e.target.value })}
                                       placeholder="e.g. Water, trash" />
                                   </div>
                                 )}
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Deposit required?</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.securityDepositRequired ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, securityDepositRequired: e.target.value === 'yes' })}>
                                     <option value="yes">Yes</option>
                                     <option value="no">No</option>
                                   </select>
                                 </div>
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Early move-in allowed?</label>
                                   {selectedApplicant.applicationData?.earlyMoveInRequested === true && (
                                     <p className="text-[11px] text-amber-700 mb-1">
                                       Applicant requested early move-in
                                       {selectedApplicant.applicationData?.earlyMoveInDate
                                         ? ` (${selectedApplicant.applicationData.earlyMoveInDate})`
                                         : ''}
                                       . Confirm or adjust below.
                                     </p>
                                   )}
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.earlyMoveInAllowed === null ? '' : leaseOptions.earlyMoveInAllowed ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({
                                       ...leaseOptions,
                                       earlyMoveInAllowed: e.target.value === '' ? null : e.target.value === 'yes',
                                     })}>
                                     <option value="">From application</option>
                                     <option value="yes">Yes</option>
                                     <option value="no">No</option>
                                   </select>
                                 </div>
                                 {leaseOptions.earlyMoveInAllowed && (
                                   <>
                                     <div>
                                       <label className="block text-xs font-medium text-slate-600 mb-1">Early move-in date</label>
                                       <input type="date" className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                         value={leaseOptions.earlyMoveInDate}
                                         onChange={(e) => setLeaseOptions({ ...leaseOptions, earlyMoveInDate: e.target.value })} />
                                     </div>
                                     <div>
                                       <label className="block text-xs font-medium text-slate-600 mb-1">Pro-rated rent</label>
                                       <input className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                         value={leaseOptions.earlyMoveInProrated}
                                         onChange={(e) => setLeaseOptions({ ...leaseOptions, earlyMoveInProrated: e.target.value })}
                                         placeholder="e.g. 250.00" />
                                     </div>
                                   </>
                                 )}
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Renters insurance required?</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.rentersInsuranceRequired ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, rentersInsuranceRequired: e.target.value === 'yes' })}>
                                     <option value="no">Optional</option>
                                     <option value="yes">Required</option>
                                   </select>
                                 </div>
                                 {leaseOptions.rentersInsuranceRequired && (
                                   <div>
                                     <label className="block text-xs font-medium text-slate-600 mb-1">Min liability coverage</label>
                                     <input className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                       value={leaseOptions.rentersInsuranceMin}
                                       onChange={(e) => setLeaseOptions({ ...leaseOptions, rentersInsuranceMin: e.target.value })}
                                       placeholder="e.g. 100000" />
                                   </div>
                                 )}
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">Built before 1978 (lead paint)?</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.leadPaintPre1978 ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, leadPaintPre1978: e.target.value === 'yes' })}>
                                     <option value="no">No / after 1978</option>
                                     <option value="yes">Yes / pre-1978</option>
                                   </select>
                                 </div>
                                 <div>
                                   <label className="block text-xs font-medium text-slate-600 mb-1">In 100-year floodplain?</label>
                                   <select className="w-full p-2 border border-slate-300 rounded-lg text-sm"
                                     value={leaseOptions.floodplainAware ? 'yes' : 'no'}
                                     onChange={(e) => setLeaseOptions({ ...leaseOptions, floodplainAware: e.target.value === 'yes' })}>
                                     <option value="no">Not aware / no</option>
                                     <option value="yes">Yes, aware</option>
                                   </select>
                                 </div>
                                 <LeaseExtraOptions
                                   leaseOptions={leaseOptions}
                                   setLeaseOptions={setLeaseOptions}
                                   rentAmount={Number(selectedApplicant.rentAmount) || undefined}
                                   depositAmount={Number(selectedApplicant.deposit) || undefined}
                                 />
                               </div>
                               <button
                                 type="button"
                                 onClick={async () => {
                                   try {
                                     await saveLeaseOptions();
                                     setSuccessMessage('Lease details saved.');
                                   } catch (e) {
                                     setErrorMessage(e instanceof Error ? e.message : 'Failed to save lease details');
                                   }
                                 }}
                                 disabled={isSavingLeaseOptions}
                                 className="text-xs font-medium text-indigo-700 hover:underline disabled:opacity-50"
                               >
                                 {isSavingLeaseOptions ? 'Saving…' : 'Save lease details'}
                               </button>
                             </div>

                             <button 
                                onClick={handleGenerateLease}
                                disabled={isGeneratingLease || !selectedTemplateId}
                                className="w-full py-3 bg-indigo-600 text-white font-bold rounded-lg hover:bg-indigo-700 disabled:bg-indigo-400 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                             >
                                {isGeneratingLease ? <Loader2 className="animate-spin w-4 h-4"/> : <Sparkles className="w-4 h-4"/>}
                                {isGeneratingLease ? 'Generating Lease PDF...' : 'Generate Lease PDF'}
                             </button>
                             <div className="relative">
                               <input
                                 ref={uploadLeaseInputRef}
                                 type="file"
                                 accept="application/pdf"
                                 className="hidden"
                                 onChange={(e) => handleUploadLeasePdf(e.target.files?.[0] || null)}
                               />
                               <button
                                 type="button"
                                 disabled={isUploadingLeasePdf}
                                 onClick={() => uploadLeaseInputRef.current?.click()}
                                 className="w-full mt-2 py-3 bg-white border-2 border-dashed border-indigo-300 text-indigo-700 font-bold rounded-lg hover:bg-indigo-50 disabled:opacity-50 flex items-center justify-center gap-2"
                               >
                                 {isUploadingLeasePdf ? <Loader2 className="animate-spin w-4 h-4"/> : <Upload className="w-4 h-4"/>}
                                 {isUploadingLeasePdf ? 'Uploading…' : 'Upload existing PDF for signing'}
                               </button>
                             </div>
                          </div>
                       ) : (
                          <div className="flex flex-wrap items-center gap-2 mb-4">
                             {leaseStatus === 'Draft' && (
                               <>
                                 <button 
                                    onClick={() => setGeneratedLease('')} 
                                    className="px-3 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                                 >
                                    Back to Config
                                 </button>
                                 {!isEditingLease && generatedLeaseDoc?.pdfUrl && (
                                   <button 
                                      onClick={handleEditLeaseContent}
                                      className="px-3 py-2 bg-white border border-indigo-300 text-indigo-700 rounded-lg text-sm font-medium hover:bg-indigo-50 flex items-center gap-2"
                                   >
                                      <Edit className="w-4 h-4" /> Edit Content
                                   </button>
                                 )}
                                 {isEditingLease && (
                                   <>
                                     <button 
                                        onClick={handleCancelEdit}
                                        className="px-3 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg text-sm font-medium hover:bg-slate-50"
                                     >
                                        Cancel
                                     </button>
                                     <button 
                                        onClick={handleGenerateLease}
                                        disabled={isGeneratingLease}
                                        className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm font-bold hover:bg-indigo-700 flex items-center gap-2"
                                     >
                                        {isGeneratingLease ? <Loader2 className="animate-spin w-4 h-4"/> : <Save className="w-4 h-4"/>}
                                        {isGeneratingLease ? 'Regenerating...' : 'Save & Regenerate PDF'}
                                     </button>
                                   </>
                                 )}
                               </>
                             )}
                             <div className="hidden sm:block flex-1"></div>
                             {leaseStatus === 'Draft' && !isEditingLease && (
                               <>
                                 {(() => {
                                   const templateId = Number(
                                     generatedLeaseDoc?.templateId
                                     || generatedLeaseDoc?.template_id
                                     || 0,
                                   );
                                   const versionId = Number(
                                     generatedLeaseDoc?.templateVersionId
                                     || generatedLeaseDoc?.template_version_id
                                     || generatedLeaseDoc?.template_version
                                     || 0,
                                   );
                                   if (!templateId || !versionId) return null;
                                   return (
                                     <button
                                       type="button"
                                       onClick={() => setFieldPlacer({ templateId, versionId })}
                                       className="px-3 py-2 bg-white border border-indigo-300 text-indigo-700 rounded-lg text-sm font-medium hover:bg-indigo-50"
                                     >
                                       Place fields
                                     </button>
                                   );
                                 })()}
                                 <button
                                   onClick={handleSendLease}
                                    disabled={isSending || !(selectedApplicant.email || '').trim()}
                                    className="px-4 py-2 text-white rounded-lg text-sm font-bold flex items-center gap-2 shadow-lg bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200 disabled:bg-indigo-400 disabled:cursor-not-allowed"
                                 >
                                    {isSending ? <Loader2 className="animate-spin w-4 h-4"/> : <Send className="w-4 h-4"/>}
                                    {isSending ? 'Sending...' : 'Send Lease'}
                                 </button>
                               </>
                             )}
                             {leaseStatus === 'Signed' && (
                               <div className="flex flex-wrap gap-2">
                                 <button type="button" onClick={() => handleCreateRenewal(false)} className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 hover:bg-slate-50">Create renewal</button>
                                 <button type="button" onClick={() => handleCreateRenewal(true)} className="px-3 py-2 text-xs font-semibold rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-50">Offer renewal to tenant</button>
                                 <button type="button" onClick={handleCreateAmendment} className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 hover:bg-slate-50">Create amendment</button>
                               </div>
                             )}
                             {leaseStatus === 'Sent' && (
                                <p className="text-xs text-slate-500 sm:px-2 basis-full sm:basis-auto sm:flex-1 min-w-0">
                                  Waiting for the tenant to sign. After they sign, any adult occupant with email signs next, then you counter-sign as landlord.
                                </p>
                             )}
                             {leaseStatus === 'AwaitingOccupant' && (
                                <p className="text-xs text-violet-700 sm:px-2 font-medium basis-full sm:basis-auto sm:flex-1 min-w-0">
                                  Tenant signed. Waiting for the adult occupant to sign (they were emailed a link).
                                </p>
                             )}
                             {leaseStatus === 'AwaitingLandlord' && (
                                <p className="text-xs text-indigo-600 sm:px-2 font-medium basis-full sm:basis-auto sm:flex-1 min-w-0">
                                  Prior signatures done. Open the landlord signing link from your email to complete execution.
                                </p>
                             )}
                             {generatedLeaseDoc?.pdfUrl && !isEditingLease && (
                                <button
                                  type="button"
                                  onClick={() => openLeasePdfAuthenticated('download')}
                                  className={`px-4 py-2 rounded-lg text-sm font-bold flex items-center gap-2 ${
                                    leaseStatus === 'Signed'
                                      ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-lg shadow-emerald-200'
                                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                   <Download className="w-4 h-4" />
                                   {leaseStatus === 'Signed' ? 'Download Executed PDF' : 'Download PDF'}
                                </button>
                             )}
                          </div>
                       )}

                       {/* Lease Status Messages */}
                       {generatedLeaseDoc && leaseStatus === 'Sent' && (
                          <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                             <div className="flex items-center gap-3">
                                <Loader2 className="w-5 h-5 text-blue-500 animate-spin shrink-0" />
                                <div>
                                   <p className="text-sm font-bold text-blue-800">Waiting for tenant signature</p>
                                   <p className="text-xs text-blue-600">
                                     Lease sent. After they sign, you will get an email to add the landlord signature.
                                   </p>
                                </div>
                             </div>
                             <div className="grid grid-cols-1 min-[420px]:grid-cols-3 sm:flex sm:items-center gap-2 shrink-0">
                               <button 
                                 onClick={() => handleCheckStatus()}
                                 disabled={isCheckingStatus}
                                 className="h-8 px-3 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-100 rounded-lg flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                               >
                                 <RefreshCw className={`w-3.5 h-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`} />
                                 {isCheckingStatus ? 'Checking...' : 'Refresh Status'}
                               </button>
                               <button
                                 onClick={handleSendLease}
                                 disabled={isSending || !(selectedApplicant.email || '').trim()}
                                 className="h-8 px-3 text-xs font-semibold text-blue-700 bg-white border border-blue-200 hover:bg-blue-100 rounded-lg flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                               >
                                 <Send className="w-3.5 h-3.5" />
                                 {isSending ? 'Resending...' : 'Resend Link'}
                               </button>
                               <button
                                 type="button"
                                 onClick={startRegenerateLease}
                                 disabled={isSending}
                                 className="h-8 px-3 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                               >
                                 <FileText className="w-3.5 h-3.5" />
                                 Regenerate &amp; Resend
                               </button>
                             </div>
                          </div>
                       )}
                       {generatedLeaseDoc && leaseStatus === 'AwaitingOccupant' && (
                          <div className="mb-4 p-3 bg-violet-50 border border-violet-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                             <div className="flex items-center gap-3">
                                <Loader2 className="w-5 h-5 text-violet-500 animate-spin shrink-0" />
                                <div>
                                   <p className="text-sm font-bold text-violet-900">Waiting for adult occupant</p>
                                   <p className="text-xs text-violet-700">
                                     Tenant signed. The adult occupant was emailed a signing link. Landlord signs after they finish.
                                   </p>
                                </div>
                             </div>
                             <div className="grid grid-cols-1 min-[420px]:grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
                               <button
                                 onClick={() => handleCheckStatus()}
                                 disabled={isCheckingStatus}
                                 className="h-8 px-3 text-xs font-semibold text-violet-700 bg-white border border-violet-200 hover:bg-violet-100 rounded-lg flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                               >
                                 <RefreshCw className={`w-3.5 h-3.5 ${isCheckingStatus ? 'animate-spin' : ''}`} />
                                 {isCheckingStatus ? 'Checking...' : 'Refresh Status'}
                               </button>
                               <button
                                 type="button"
                                 onClick={startRegenerateLease}
                                 disabled={isSending}
                                 className="h-8 px-3 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-700 rounded-lg flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                               >
                                 <FileText className="w-3.5 h-3.5" />
                                 Regenerate &amp; Resend
                               </button>
                             </div>
                          </div>
                       )}
                       {generatedLeaseDoc && leaseStatus === 'AwaitingLandlord' && (
                          <div className="mb-4 p-3 bg-indigo-50 border border-indigo-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                             <div className="flex items-center gap-3">
                                <PenTool className="w-5 h-5 text-indigo-600 shrink-0" />
                                <div>
                                   <p className="text-sm font-bold text-indigo-900">Ready for landlord signature</p>
                                   <p className="text-xs text-indigo-700">
                                     Counter-sign the lease now, or use the link from your email.
                                   </p>
                                </div>
                             </div>
                             <div className="flex flex-wrap gap-2 shrink-0">
                               <button
                                 type="button"
                                 onClick={() => void handleOpenLandlordSign()}
                                 disabled={isOpeningLandlordSign}
                                 className="text-xs text-white font-bold bg-indigo-600 hover:bg-indigo-700 px-3 py-1.5 rounded flex items-center gap-1 disabled:opacity-50"
                               >
                                 {isOpeningLandlordSign ? <Loader2 className="w-3 h-3 animate-spin" /> : <PenTool className="w-3 h-3" />}
                                 {isOpeningLandlordSign ? 'Opening…' : 'Sign Lease'}
                               </button>
                               <button
                                 type="button"
                                 onClick={() => handleCheckStatus()}
                                 disabled={isCheckingStatus}
                                 className="text-xs text-indigo-700 font-bold hover:text-indigo-900 flex items-center gap-1 bg-indigo-100 px-2 py-1 rounded"
                               >
                                 <RefreshCw className={`w-3 h-3 ${isCheckingStatus ? 'animate-spin' : ''}`} />
                                 {isCheckingStatus ? 'Checking...' : 'Refresh'}
                               </button>
                               <button
                                 type="button"
                                 onClick={startRegenerateLease}
                                 className="text-xs text-indigo-700 font-medium hover:text-indigo-900 underline px-1"
                               >
                                 Regenerate lease
                               </button>
                             </div>
                          </div>
                       )}
                       {leaseStatus === 'Signed' && (
                          <div className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded-lg flex flex-col gap-3">
                             <div className="flex items-start gap-3">
                                <CheckCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                                <div>
                                   <p className="text-sm font-bold text-amber-900">Reminder: Finalize Move-In</p>
                                   <p className="text-xs text-amber-800 mt-0.5">
                                     Lease is signed and status is Approved. Share payment details, then Finalize Move-In to activate the tenant as a resident.
                                   </p>
                                </div>
                             </div>
                             <div className="flex flex-col sm:flex-row gap-2 sm:justify-end">
                               <button
                                 type="button"
                                 onClick={() => void handleSharePaymentDetails()}
                                 disabled={isSharingPaymentDetails}
                                 className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-amber-900 bg-white border border-amber-300 hover:bg-amber-100 px-3 py-1.5 rounded disabled:opacity-50"
                               >
                                 <Send className="w-3.5 h-3.5" />
                                 Share Payment Details
                               </button>
                               <button
                                 type="button"
                                 onClick={() => void handleFinalizeMoveIn()}
                                 disabled={isSaving || selectedApplicant?.status === TenantStatus.ACTIVE}
                                 className="inline-flex items-center justify-center gap-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 rounded disabled:opacity-50"
                               >
                                 <UserPlus className="w-3.5 h-3.5" />
                                 Finalize Move-In
                               </button>
                             </div>
                          </div>
                       )}
                       {isSharingPaymentDetails && selectedApplicant?.id && (
                          <SharePaymentDetailsModal
                            tenantId={String(selectedApplicant.id)}
                            onClose={() => setIsSharingPaymentDetails(false)}
                            onSent={(msg) => {
                              setIsSharingPaymentDetails(false);
                              setSuccessMessage(msg);
                            }}
                          />
                       )}
                       {fieldPlacer && (
                          <DocumentFieldPlacer
                            templateId={fieldPlacer.templateId}
                            versionId={fieldPlacer.versionId}
                            title="Place fields on uploaded lease"
                            onClose={() => setFieldPlacer(null)}
                            onSaved={() => setSuccessMessage('Signature fields saved. You can Send Lease now.')}
                          />
                       )}

                       {/* Editor / Preview */}
                       {generatedLease && (
                          <div className="sm:flex-1 sm:min-h-[420px] relative border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm flex flex-col">
                             <div className="bg-slate-50 px-3 sm:px-4 py-2 border-b border-slate-200 flex justify-between items-center">
                                <span className="text-xs font-bold text-slate-500 uppercase tracking-wide">
                                  {generatedLeaseDoc?.pdfUrl ? 'PDF Preview' : 'Document Editor'}
                                </span>
                                <div className="flex gap-2">
                                   {generatedLeaseDoc?.pdfUrl && (
                                     <button
                                       type="button"
                                       onClick={() => openLeasePdfAuthenticated('download')}
                                       className="p-1.5 hover:bg-slate-200 rounded text-slate-500"
                                       title="Download PDF"
                                     >
                                       <Download className="w-4 h-4"/>
                                     </button>
                                   )}
                                   <button
                                     type="button"
                                     onClick={() => openLeasePdfAuthenticated('view')}
                                     className="p-1.5 hover:bg-slate-200 rounded text-slate-500"
                                     title="Open PDF"
                                   >
                                     <Printer className="w-4 h-4"/>
                                   </button>
                                </div>
                             </div>
                             {isEditingLease ? (
                               <textarea 
                                 value={editedLeaseContent}
                                 onChange={(e) => setEditedLeaseContent(e.target.value)}
                                 className="flex-1 min-h-[60dvh] sm:min-h-0 p-4 sm:p-8 font-serif text-sm text-slate-800 leading-relaxed resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500 w-full border-2 border-indigo-200"
                                 placeholder="Edit lease content here..."
                               />
                             ) : generatedLeaseDoc?.pdfUrl ? (
                               <>
                                 {leasePdfBlobLoading && (
                                   <LoadingProgressPanel
                                     className="flex-1 !bg-slate-50"
                                     label="Loading lease PDF…"
                                     detail="Preparing preview"
                                   />
                                 )}
                                 {!leasePdfBlobLoading && leasePdfBlobUrl && (
                                   <PdfCanvasViewer
                                     src={leasePdfBlobUrl}
                                     className="sm:flex-1 sm:min-h-0 sm:overflow-auto sm:overscroll-contain"
                                     onError={() => setLeasePdfBlobUrl(null)}
                                   />
                                 )}
                                 {!leasePdfBlobLoading && !leasePdfBlobUrl && (
                                   <div className="flex-1 min-h-[220px] flex flex-col items-center justify-center gap-2 bg-slate-50 p-4 sm:p-6 text-center">
                                     <p className="text-slate-600 text-sm">Preview could not load. Try opening or downloading with your admin session.</p>
                                     <div className="flex flex-wrap justify-center gap-x-4 gap-y-1">
                                       <button
                                         type="button"
                                         onClick={() => openLeasePdfAuthenticated('view')}
                                         className="text-indigo-600 hover:underline text-sm font-semibold"
                                       >
                                         Open PDF in new tab
                                       </button>
                                       <button
                                         type="button"
                                         onClick={() => openLeasePdfAuthenticated('download')}
                                         className="text-indigo-600 hover:underline text-sm font-semibold"
                                       >
                                         Download PDF
                                       </button>
                                     </div>
                                   </div>
                                 )}
                               </>
                             ) : (
                               <textarea 
                                 value={generatedLease}
                                 onChange={(e) => setGeneratedLease(e.target.value)}
                                 readOnly={leaseStatus !== 'Draft'}
                                 className="flex-1 min-h-[60dvh] sm:min-h-0 p-4 sm:p-8 font-serif text-sm text-slate-800 leading-relaxed resize-none focus:outline-none w-full"
                               />
                             )}
                          </div>
                       )}
                       
                       {!generatedLease && (
                          <div className="flex-1 flex flex-col items-center justify-center text-center p-6 sm:p-12 border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                             <FileText className="w-12 h-12 sm:w-16 sm:h-16 text-slate-200 mb-4" />
                             <p className="text-slate-400">Select a template and click Generate to draft the lease.</p>
                          </div>
                       )}
                    </div>
                 )}
              </div>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {isAddExistingOpen && (
        <AddExistingTenantModal
          onClose={() => setIsAddExistingOpen(false)}
          onSaved={async () => { if (onTenantsChange) await onTenantsChange(); }}
        />
      )}

      {/* ADD/EDIT RESIDENT MODAL */}
      {isResidentModalOpen && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
          style={{ position: 'fixed', inset: 0 }}
        >
          <div className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full sm:max-w-3xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="px-4 py-3 sm:p-6 border-b border-slate-200 flex justify-between items-center gap-2 bg-slate-50 flex-shrink-0">
              <h3 className="text-lg sm:text-xl font-bold text-slate-800 min-w-0">
                {editingTenant ? 'Edit Resident' : 'Add New Resident'}
              </h3>
              <button 
                onClick={() => setIsResidentModalOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-200 rounded-full inline-flex items-center justify-center min-h-[44px] min-w-[44px] flex-shrink-0"
                aria-label="Close"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
              {/* Success/Error Messages */}
              {successMessage && (
                <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-sm">
                  {successMessage}
                </div>
              )}
              {errorMessage && (
                <div className="mb-4 p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-sm">
                  {softenMessage(errorMessage)}
                </div>
              )}

              {/* Form */}
              <div className="space-y-6">
                {/* Basic Information */}
                <div>
                  <h4 className="text-sm font-bold text-slate-700 mb-4">Basic Information</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Name <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        autoComplete="off"
                        value={formData.name || ''}
                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                        placeholder="Full Name"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Email <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="email"
                        autoComplete="off"
                        value={formData.email || ''}
                        onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                        placeholder="email@example.com"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Phone <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="tel"
                        autoComplete="off"
                        value={formData.phone || ''}
                        onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                        placeholder="(555) 123-4567"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Status
                      </label>
                      <select
                        value={formData.status || TenantStatus.ACTIVE}
                        onChange={(e) => setFormData({ ...formData, status: e.target.value as TenantStatus })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                      >
                        <option value={TenantStatus.ACTIVE}>Active</option>
                        <option value={TenantStatus.APPLICANT}>Applicant</option>
                        <option value={TenantStatus.APPROVED}>Approved</option>
                        <option value={TenantStatus.PAST}>Past</option>
                        <option value={TenantStatus.MOVING_OUT}>Moving Out</option>
                        <option value={TenantStatus.EVICTION_PENDING}>Eviction Pending</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Property Information */}
                <div>
                  <h4 className="text-sm font-bold text-slate-700 mb-4">Property Information</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Property Unit <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={formData.propertyUnit || ''}
                        onChange={(e) => setFormData({ ...formData, propertyUnit: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                        placeholder="Unit 101"
                      />
                    </div>
                  </div>
                </div>

                {/* Lease Information */}
                <div>
                  <h4 className="text-sm font-bold text-slate-700 mb-4">Lease Information</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Lease Start Date
                      </label>
                      <input
                        type="date"
                        value={formData.leaseStart || ''}
                        onChange={(e) => setFormData({ ...formData, leaseStart: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Lease End Date
                      </label>
                      <input
                        type="date"
                        value={formData.leaseEnd || ''}
                        onChange={(e) => setFormData({ ...formData, leaseEnd: e.target.value })}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Financial Information */}
                <div>
                  <h4 className="text-sm font-bold text-slate-700 mb-4">Financial Information</h4>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Rent Amount <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                        <input
                          type="number"
                          step="0.01"
                          value={formData.rentAmount || ''}
                          onChange={(e) => setFormData({ ...formData, rentAmount: parseFloat(e.target.value) || 0 })}
                          className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                          placeholder="0.00"
                          min="0"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Deposit <span className="text-rose-500">*</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                        <input
                          type="number"
                          step="0.01"
                          value={formData.deposit || ''}
                          onChange={(e) => setFormData({ ...formData, deposit: parseFloat(e.target.value) || 0 })}
                          className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                          placeholder="0.00"
                          min="0"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        {editingTenant ? 'Current balance (from payments)' : 'Current Balance (Preview)'}
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                        <input
                          type="text"
                          value={editingTenant
                            ? (formData.balance ?? 0).toFixed(2)
                            : ((formData.rentAmount || 0) - (formData.deposit || 0)).toFixed(2)}
                          disabled
                          className={`w-full pl-8 pr-3 py-2 border border-slate-300 rounded-lg bg-slate-50 cursor-not-allowed ${
                            (editingTenant ? (formData.balance ?? 0) : ((formData.rentAmount || 0) - (formData.deposit || 0))) < 0
                              ? 'text-green-600 font-medium'
                              : (editingTenant ? (formData.balance ?? 0) : ((formData.rentAmount || 0) - (formData.deposit || 0))) > 0
                              ? 'text-rose-600 font-medium'
                              : 'text-slate-600'
                          }`}
                          title={editingTenant ? 'Calculated from rent, deposit, and payments' : 'Automatically calculated from rent amount and deposit'}
                        />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {editingTenant
                          ? 'Calculated from rent, deposit, and payments. Recalculated after save.'
                          : 'Initial balance (Rent - Deposit). Will be recalculated when payments are recorded.'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:p-6 border-t border-slate-200 bg-slate-50 flex flex-col gap-3 flex-shrink-0">
              {editingTenant && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 mr-auto w-full sm:w-auto rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-emerald-950">Ask resident to finish their profile</p>
                    <p className="text-xs text-emerald-800 sm:truncate break-words">
                      Emails {editingTenant.email || 'their inbox'} a secure link to review and fill missing details.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setIsSendingProfileLink(true);
                      setErrorMessage(null);
                      try {
                        const res = await api.sendTenantProfileLink(editingTenant.id);
                        setSuccessMessage(res.message || `Profile link emailed to ${editingTenant.email}.`);
                      } catch (e) {
                        setErrorMessage(e instanceof Error ? e.message : 'Failed to send link');
                      } finally {
                        setIsSendingProfileLink(false);
                      }
                    }}
                    disabled={isSendingProfileLink || isSaving || !editingTenant.email}
                    className="shrink-0 min-h-[44px] px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-semibold flex items-center justify-center gap-2 disabled:opacity-50 text-sm"
                  >
                    {isSendingProfileLink ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    {isSendingProfileLink ? 'Sending…' : 'Send profile link'}
                  </button>
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2 sm:gap-3 [&>button]:flex-1 sm:[&>button]:flex-none">
              {editingTenant?.id && (
                <button
                  type="button"
                  onClick={async () => {
                    setIsExportingTenant(true);
                    setErrorMessage(null);
                    try {
                      await api.exportTenantPacket(String(editingTenant.id), 'zip');
                      setSuccessMessage(`Export packet downloaded for ${editingTenant.name}.`);
                    } catch (e) {
                      setErrorMessage(e instanceof Error ? e.message : 'Export failed');
                    } finally {
                      setIsExportingTenant(false);
                    }
                  }}
                  disabled={isExportingTenant || isSaving}
                  className="min-h-[44px] px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50"
                  title="Download ZIP with profile, payments, and documents"
                >
                  {isExportingTenant ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  {isExportingTenant ? 'Exporting…' : 'Export file'}
                </button>
              )}
              <button
                onClick={() => setIsResidentModalOpen(false)}
                className="min-h-[44px] px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                disabled={isSaving}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveResident}
                disabled={isSaving}
                className="basis-full min-[360px]:basis-auto min-h-[44px] px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    {editingTenant ? 'Update Resident' : 'Add Resident'}
                  </>
                )}
              </button>
              </div>
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}

      {showArchived && <ArchivedTenants onRestored={onTenantsChange} />}

      {/* MAIN TABLE CONTENT */}
      <div hidden={showArchived} className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        {activeTab === 'applicants' && awaitingMoveIn.length > 0 && (
          <div className="px-3 sm:px-4 py-3 bg-amber-50 border-b border-amber-200 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
            <div className="flex items-start gap-2 flex-1 min-w-0">
              <UserPlus className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-amber-900">
                  {awaitingMoveIn.length === 1
                    ? `Reminder: Finalize Move-In for ${awaitingMoveIn[0].name}`
                    : `Reminder: Finalize Move-In for ${awaitingMoveIn.length} tenants`}
                </p>
                <p className="text-xs text-amber-800">
                  Lease signed and Approved — open the application and use Finalize Move-In to activate residency.
                </p>
              </div>
            </div>
            {awaitingMoveIn.length === 1 && (
              <button
                type="button"
                onClick={() => openApplicationReview(awaitingMoveIn[0])}
                className="shrink-0 min-h-[40px] text-xs font-bold text-amber-950 bg-amber-200 hover:bg-amber-300 px-3 py-1.5 rounded"
              >
                Open application
              </button>
            )}
          </div>
        )}
        <div className="p-3 sm:p-4 border-b border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-3 sm:gap-4 bg-slate-50">
          <div className="relative flex-1 max-w-full sm:max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
            <input 
              type="text"
              value={listSearch}
              onChange={(e) => setListSearch(e.target.value)}
              placeholder={activeTab === 'residents' ? 'Search name, email, unit…' : 'Search applicant, email, unit…'}
              className="w-full pl-10 pr-4 py-2 min-h-[44px] sm:min-h-0 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none text-slate-900 placeholder-slate-500 text-sm sm:text-base"
              aria-label={activeTab === 'residents' ? 'Search residents' : 'Search applicants'}
            />
          </div>
          {listQuery ? (
            <p className="text-xs text-slate-500 sm:ml-auto">
              Showing {(activeTab === 'residents' ? residents : applicants).length} of{' '}
              {activeTab === 'residents' ? residentsAll.length : applicantsAll.length}
            </p>
          ) : null}
        </div>

        {/* Phones: compact cards (table from md up) */}
        <ul className="md:hidden divide-y divide-slate-100">
          {(activeTab === 'residents' ? residents : applicants).map((t) => {
            const readyForMoveIn = t.status === TenantStatus.APPROVED && t.leaseStatus === 'Signed';
            const flag = activeTab === 'applicants' ? applicantIncomeFlag(t) : null;
            return (
              <li key={t.id} className="p-3 min-[360px]:p-4 space-y-2 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-800 truncate">{t.name}</p>
                    <p className="text-xs text-slate-500 truncate">{t.email}</p>
                  </div>
                  <span className={`inline-flex flex-shrink-0 items-center px-2 py-0.5 rounded-full text-[11px] font-medium whitespace-nowrap ${
                    readyForMoveIn ? 'bg-amber-100 text-amber-800' : getStatusColor(t.status)
                  }`}>
                    {readyForMoveIn ? 'Ready for Move-In' : t.status}
                  </span>
                </div>
                <p className="text-xs text-slate-600 break-words">{formatTenantPropertyLabel(t)}</p>
                {activeTab === 'residents' ? (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span>
                      Balance:{' '}
                      <span className={`font-semibold tabular-nums ${t.balance > 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                        ${t.balance.toLocaleString()}
                      </span>
                    </span>
                    <span>Lease End: {t.leaseEnd ? formatDateMMDDYYYY(t.leaseEnd) : '—'}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                    <span>Submitted: {formatDateTimeUTC(t.applicationData?.submissionDate) || 'N/A'}</span>
                    {flag?.income ? <span className="tabular-nums">${flag.income.toLocaleString()}/mo</span> : null}
                    {flag?.below && (
                      <span className="inline-flex text-[10px] font-bold uppercase tracking-wide text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                        Below 3× rent
                      </span>
                    )}
                    {t.applicationData?.resubmitAllowed && (
                      <span className="inline-flex text-[10px] font-bold uppercase tracking-wide text-indigo-800 bg-indigo-100 px-1.5 py-0.5 rounded">
                        Awaiting update
                      </span>
                    )}
                  </div>
                )}
                <div className="flex items-center gap-2 pt-0.5">
                  {activeTab === 'applicants' && (
                    <button
                      onClick={() => openApplicationReview(t)}
                      className="flex-1 min-h-[44px] px-3 bg-white border border-indigo-200 text-indigo-600 rounded-lg hover:bg-indigo-50 text-sm font-bold"
                    >
                      Review
                    </button>
                  )}
                  {(activeTab === 'residents' || !isManagerMode) && (
                    <>
                      <button
                        onClick={() => openEditResidentModal(t)}
                        className={`${activeTab === 'residents' ? 'flex-1 gap-1.5 px-3' : 'w-11'} min-h-[44px] inline-flex items-center justify-center text-indigo-600 border border-slate-200 hover:bg-indigo-50 rounded-lg text-sm font-medium`}
                        title="Edit"
                        aria-label={activeTab === 'residents' ? 'Edit resident' : 'Edit applicant'}
                      >
                        <Edit className="w-4 h-4" />
                        {activeTab === 'residents' && <span>Edit</span>}
                      </button>
                      <button
                        onClick={() => handleArchive(t)}
                        className="w-11 min-h-[44px] inline-flex items-center justify-center text-rose-600 border border-slate-200 hover:bg-rose-50 rounded-lg"
                        title="Archive"
                        aria-label={activeTab === 'residents' ? 'Archive resident' : 'Archive applicant'}
                      >
                        <Archive className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
          {(activeTab === 'residents' ? residents : applicants).length === 0 && (
            <li className="px-4 py-12 text-center text-slate-400 text-sm">
              {listQuery
                ? `No ${activeTab} match “${listSearch.trim()}”.`
                : `No ${activeTab} found.`}
            </li>
          )}
        </ul>

        <div className="hidden md:block overflow-x-auto pb-1">
          <div className="inline-block min-w-full align-middle">
            <table className="w-full min-w-[720px] lg:min-w-[880px] text-xs sm:text-sm text-left">
              <thead className="bg-slate-50 text-slate-700 font-semibold border-b border-slate-200">
                <tr>
                  <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4">{activeTab === 'residents' ? 'Tenant' : 'Applicant'}</th>
                  <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4">Status</th>
                  <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 hidden sm:table-cell">Unit</th>
                  {activeTab === 'residents' ? (
                     <>
                       <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 hidden md:table-cell">Balance</th>
                       <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 hidden lg:table-cell">Lease End</th>
                     </>
                  ) : (
                     <>
                       <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 hidden md:table-cell">Submitted</th>
                       <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 hidden lg:table-cell">Income</th>
                     </>
                  )}
                  <th className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(activeTab === 'residents' ? residents : applicants).map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4">
                      <div className="flex flex-col min-w-0">
                        <span className="font-medium text-slate-800 truncate">{t.name}</span>
                        <span className="text-xs text-slate-500 truncate">{t.email}</span>
                        <span className="text-xs text-slate-500 sm:hidden mt-0.5">{formatTenantPropertyLabel(t)}</span>
                        {activeTab === 'residents' && (
                          <>
                            <span className="text-xs text-slate-500 md:hidden mt-0.5">Balance: ${t.balance.toLocaleString()}</span>
                            <span className="text-xs text-slate-500 lg:hidden mt-0.5">
                              Lease End: {t.leaseEnd ? formatDateMMDDYYYY(t.leaseEnd) : '—'}
                            </span>
                          </>
                        )}
                        {activeTab === 'applicants' && (
                          <span className="text-xs text-slate-500 md:hidden mt-0.5">Submitted: {formatDateTimeUTC(t.applicationData?.submissionDate) || 'N/A'}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4">
                      <span className={`inline-flex items-center px-2 sm:px-2.5 py-0.5 rounded-full text-xs font-medium ${
                        t.status === TenantStatus.APPROVED && t.leaseStatus === 'Signed'
                          ? 'bg-amber-100 text-amber-800'
                          : getStatusColor(t.status)
                      }`}>
                        {t.status === TenantStatus.APPROVED && t.leaseStatus === 'Signed'
                          ? 'Ready for Move-In'
                          : t.status}
                      </span>
                    </td>
                    <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-slate-600 hidden sm:table-cell">{formatTenantPropertyLabel(t)}</td>
                    
                    {activeTab === 'residents' ? (
                      <>
                        <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 hidden md:table-cell">
                          <span className={`font-medium ${t.balance > 0 ? 'text-rose-600' : 'text-slate-600'}`}>
                            ${t.balance.toLocaleString()}
                          </span>
                        </td>
                        <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-slate-500 hidden lg:table-cell">
                          {t.leaseEnd ? formatDateMMDDYYYY(t.leaseEnd) : '—'}
                        </td>
                        <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-right">
                           <div className="flex items-center justify-end gap-1 sm:gap-2">
                             <button 
                               onClick={() => openEditResidentModal(t)}
                               className="p-1.5 sm:p-2 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors"
                               title="Edit"
                               aria-label="Edit resident"
                             >
                               <Edit className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                             </button>
                             <button 
                               onClick={() => handleArchive(t)}
                               className="p-1.5 sm:p-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors"
                               title="Archive"
                               aria-label="Archive resident"
                             >
                               <Archive className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                             </button>
                           </div>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-slate-500 hidden md:table-cell">{formatDateTimeUTC(t.applicationData?.submissionDate) || 'N/A'}</td>
                        <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-slate-600 font-medium hidden lg:table-cell">
                           {(() => {
                             const flag = applicantIncomeFlag(t);
                             if (!flag.income) return 'N/A';
                             return (
                               <div>
                                 <div>${flag.income.toLocaleString()}/mo</div>
                                 {flag.below && (
                                   <span className="inline-flex mt-1 text-[10px] font-bold uppercase tracking-wide text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                                     Below 3× rent
                                   </span>
                                 )}
                                 {t.applicationData?.resubmitAllowed && (
                                   <span className="inline-flex mt-1 ml-1 text-[10px] font-bold uppercase tracking-wide text-indigo-800 bg-indigo-100 px-1.5 py-0.5 rounded">
                                     Awaiting update
                                   </span>
                                 )}
                               </div>
                             );
                           })()}
                        </td>
                        <td className="px-3 sm:px-4 lg:px-6 py-3 sm:py-4 text-right">
                          <div className="flex items-center justify-end gap-1 sm:gap-2">
                           <button 
                             onClick={() => openApplicationReview(t)}
                             className="px-2 sm:px-3 py-1 sm:py-1.5 bg-white border border-indigo-200 text-indigo-600 rounded-lg hover:bg-indigo-50 hover:border-indigo-300 text-xs font-bold transition-all whitespace-nowrap"
                           >
                              Review
                           </button>
                           {!isManagerMode && (
                             <>
                               <button
                                 onClick={() => openEditResidentModal(t)}
                                 className="p-1.5 sm:p-2 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors"
                                 title="Edit"
                                 aria-label="Edit applicant"
                               >
                                 <Edit className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                               </button>
                               <button
                                 onClick={() => handleArchive(t)}
                                 className="p-1.5 sm:p-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors"
                                 title="Archive"
                                 aria-label="Archive applicant"
                               >
                                 <Archive className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                               </button>
                             </>
                           )}
                          </div>
                        </td>
                      </>
                    )}
                  </tr>
                ))}
                {(activeTab === 'residents' ? residents : applicants).length === 0 && (
                   <tr>
                      <td colSpan={6} className="px-6 py-12 text-center text-slate-400">
                         {listQuery
                           ? `No ${activeTab} match “${listSearch.trim()}”.`
                           : `No ${activeTab} found.`}
                      </td>
                   </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {moveOutModal.open && selectedApplicant && (
        <ViewportPortal>
          <div className="fixed inset-0 z-[210] flex items-stretch sm:items-center justify-center bg-black/50 p-0 sm:p-4" onClick={() => setMoveOutModal((m) => ({ ...m, open: false }))}>
            <div className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full sm:max-w-md p-4 sm:p-5 space-y-3 h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-y-auto overscroll-contain" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-bold text-slate-900">Start move-out</h3>
              <p className="text-sm text-slate-600">
                {selectedApplicant.name}. Completing move-out later does <span className="font-semibold">not</span> refund the deposit — reconcile under Operations → Deposits.
              </p>
              <label className="block text-xs font-semibold text-slate-500">
                Type
                <select
                  className="mt-1 w-full min-w-0 min-h-[44px] sm:min-h-[38px] border rounded-lg px-2 py-1.5 text-sm"
                  value={moveOutModal.terminationKind}
                  onChange={(e) => setMoveOutModal((m) => ({ ...m, terminationKind: e.target.value as 'voluntary' | 'expiry' | 'eviction' }))}
                >
                  <option value="voluntary">Voluntary termination</option>
                  <option value="expiry">Normal lease expiry</option>
                  <option value="eviction">Eviction</option>
                </select>
              </label>
              <label className="block text-xs font-semibold text-slate-500">
                Move-out date
                <input type="date" className="mt-1 w-full min-w-0 min-h-[44px] sm:min-h-[38px] border rounded-lg px-2 py-1.5 text-sm" value={moveOutModal.date} onChange={(e) => setMoveOutModal((m) => ({ ...m, date: e.target.value }))} />
              </label>
              <label className="block text-xs font-semibold text-slate-500">
                Reason
                <input className="mt-1 w-full min-w-0 min-h-[44px] sm:min-h-[38px] border rounded-lg px-2 py-1.5 text-sm" value={moveOutModal.reason} onChange={(e) => setMoveOutModal((m) => ({ ...m, reason: e.target.value }))} />
              </label>
              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <p className="text-xs font-bold text-slate-600 uppercase tracking-wide">Inspection checklist</p>
                {Object.entries(moveOutModal.checklist).map(([key, checked]) => (
                  <label key={key} className="flex items-center gap-2 text-sm text-slate-700 min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setMoveOutModal((m) => ({
                        ...m,
                        checklist: { ...m.checklist, [key]: e.target.checked },
                      }))}
                    />
                    {key.replace(/_/g, ' ')}
                  </label>
                ))}
              </div>
              <label className="block text-xs font-semibold text-slate-500">
                Inspection notes
                <textarea className="mt-1 w-full min-w-0 min-h-[44px] sm:min-h-[38px] border rounded-lg px-2 py-1.5 text-sm min-h-[56px]" value={moveOutModal.inspectionNotes} onChange={(e) => setMoveOutModal((m) => ({ ...m, inspectionNotes: e.target.value }))} />
              </label>
              <label className="block text-xs font-semibold text-slate-500">
                Deposit notes (for later reconcile — not a refund)
                <textarea className="mt-1 w-full min-w-0 min-h-[44px] sm:min-h-[38px] border rounded-lg px-2 py-1.5 text-sm min-h-[56px]" value={moveOutModal.depositNotes} onChange={(e) => setMoveOutModal((m) => ({ ...m, depositNotes: e.target.value }))} />
              </label>
              <div className="sticky bottom-0 -mx-4 sm:-mx-5 -mb-4 sm:-mb-5 px-4 sm:px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-5 bg-white border-t border-slate-100 flex flex-wrap gap-2 justify-end">
                <button type="button" className="flex-1 sm:flex-none min-h-[44px] px-3 py-2 text-sm font-semibold text-slate-600 rounded-lg border border-slate-200 sm:border-0" onClick={() => setMoveOutModal((m) => ({ ...m, open: false }))}>Cancel</button>
                <button type="button" className="flex-1 sm:flex-none min-h-[44px] px-3 py-2 text-sm font-bold rounded-lg bg-amber-600 text-white" onClick={handleStartMoveOut}>Start move-out</button>
              </div>
            </div>
          </div>
        </ViewportPortal>
      )}

      {/* Confirmation Modal */}
      <Modal
        isOpen={confirmModal.isOpen}
        onClose={() => setConfirmModal({ ...confirmModal, isOpen: false })}
        title={confirmModal.title}
        message={confirmModal.message}
        type="confirm"
        onConfirm={confirmModal.onConfirm}
        confirmText="Confirm"
        cancelText="Cancel"
      />

      {/* Document Preview Modal (Screening & ID) */}
      {documentPreview && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] flex items-stretch sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
          onClick={() => setDocumentPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Document preview"
        >
          <div
            className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full sm:max-w-5xl h-[100dvh] sm:h-[min(92dvh,95vh)] max-h-[100dvh] sm:max-h-[min(92dvh,95vh)] overflow-hidden flex flex-col border-0 sm:border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 sm:gap-3 px-3 py-2 sm:p-4 border-b border-slate-200 shrink-0 bg-slate-50">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">Document preview</p>
                <h3 className="font-semibold text-slate-800 truncate pr-2">{documentPreview.filename}</h3>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (documentPreviewBlobUrl) {
                      window.open(documentPreviewBlobUrl, '_blank', 'noopener,noreferrer');
                      return;
                    }
                    void downloadFileAuthenticated(
                      { url: documentPreview.url, filename: documentPreview.filename },
                      selectedApplicant?.id,
                      documentPreview.filename,
                    );
                  }}
                  className="flex items-center gap-1.5 min-h-[44px] px-2 sm:px-3 py-2 text-xs sm:text-sm font-medium text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors"
                >
                  Open / Download
                </button>
                <button
                  type="button"
                  onClick={() => setDocumentPreview(null)}
                  className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] p-2.5 text-slate-500 hover:text-slate-700 hover:bg-slate-200 rounded-lg transition-colors"
                  aria-label="Close preview"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-auto overscroll-contain p-2 sm:p-6 flex items-center justify-center bg-slate-200">
              {documentPreviewBlobLoading && (documentPreview.isImage || documentPreview.isPdf) ? (
                <LoadingProgressPanel
                  compact
                  className="!bg-transparent max-w-sm w-full"
                  label="Loading preview…"
                  detail="Preparing the file"
                />
              ) : documentPreview.isImage && documentPreviewBlobUrl ? (
                <img
                  src={documentPreviewBlobUrl}
                  alt={documentPreview.filename}
                  className="max-w-full max-h-full object-contain rounded-lg shadow-md"
                />
              ) : documentPreview.isPdf && !previewLoadFailed && documentPreviewBlobUrl ? (
                <PdfCanvasViewer
                  src={documentPreviewBlobUrl}
                  className="w-full h-full overflow-auto rounded-lg bg-slate-100"
                  onError={() => setPreviewLoadFailed(true)}
                />
              ) : (
                <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-4 sm:p-6 text-center shadow-sm">
                  <p className="text-slate-800 font-semibold mb-1">Preview not available in-app</p>
                  <p className="text-sm text-slate-500 mb-4">
                    This file type is best viewed in a new tab or downloaded.
                  </p>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (documentPreviewBlobUrl) {
                          window.open(documentPreviewBlobUrl, '_blank', 'noopener,noreferrer');
                          return;
                        }
                        void downloadFileAuthenticated(
                          { url: documentPreview.url, filename: documentPreview.filename },
                          selectedApplicant?.id,
                          documentPreview.filename,
                        );
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
                    >
                      Open / Download
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
        </ViewportPortal>
      )}
    </div>
  );
};

export default TenantsView;


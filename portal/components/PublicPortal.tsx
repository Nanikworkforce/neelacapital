//PublicPortal.tsx
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Listing, ApplicationForm, MaintenanceStatus, Invoice, PortalNotification, MaintenanceRequest, Property, Tenant, Payment, LegalDocument, TenantStatus } from '../types';
import { analyzeMaintenanceRequest } from '../services/geminiService';
import { api, leasePdfVersion } from '../services/api';
import { isAuthenticated, logout } from '../services/auth';
import { useAuth, LoginModal, CheckStatusView, checkAuthOnMount } from './Auth';
import { usePayments, PaymentModal, renderPaymentInstructions, PaymentSubTab, PaymentMethod } from './Payments';
import { useApplication, ApplicationFormView } from './Application';
import { Listings } from './Listings';
import ShortStayPortal, { ShortStayPromoPopup } from './ShortStayPortal';
import NeelaLogo from './NeelaLogo';
import { ApplicantPortalStatus, StatusTrackerView } from './Status';
import { OnboardingTour } from './OnboardingTour';
import LeaseSigningOverlay from './LeaseSigningOverlay';
import LoadingProgressPanel from './LoadingProgressPanel';
import ViewportPortal from './ViewportPortal';
import PdfCanvasViewer from './PdfCanvasViewer';
import type { LeaseSigningMetadata } from '../types';
import { getOnboardingSteps, getOnboardingCompleted, setOnboardingCompleted } from '../constants/onboardingSteps';
import { formatDateMMDDYYYY, formatDateTime } from '../utils/date';
import {
  buildLeaseDownloadFilename,
  filterDocumentsForTenantPortal,
  filterLeasesForTenantPortal,
  filterNoticesForTenantPortal,
  noticeDownloadPrefix,
  pickPrimaryLeaseDocument,
} from '../utils/leaseDocument';
import { paymentStatusDisplay, paymentStatusPillClass } from '../utils/paymentStatus';
import { SEO_PAGES, usePageMeta } from '../utils/seo';
import { 
  MapPin, BedDouble, Bath, Maximize, Check, ArrowLeft, 
  FileText, Save, Send, User, FileSignature, Download, 
  CreditCard, Clock, AlertCircle, Building2, PenTool,
  Bell, Smartphone, Banknote, Image as ImageIcon, Loader2, X,
  MessageSquare, History, FileCheck, Mail, Lock, LogIn, ChevronRight, Upload,
  Wallet, DollarSign, Copy, Info, RefreshCw, Search, Shield, CheckCircle, CheckCircle2,
  Home, Calendar, ShieldCheck, Users, FileLock, Zap, Sparkles, ChevronDown,
  Building, House, Key, Star, Eye, Phone, Settings, HelpCircle,
  TrendingUp, Shield as ShieldIcon, Award, Target, Globe
} from 'lucide-react';

type PortalView = 'listings' | 'application' | 'dashboard' | 'lease_signing' | 'status_check' | 'status_tracker' | 'short_stay';
type UserStatus = 'guest' | 'applicant_pending' | 'applicant_approved' | 'resident';
type ResidentTab = 'overview' | 'payments' | 'maintenance' | 'documents';
type LoginType = 'admin' | 'tenant' | null;

const RESIDENT_TABS: { id: ResidentTab; label: string; icon: React.ElementType }[] = [
  { id: 'overview', label: 'Overview', icon: Building2 },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'maintenance', label: 'Maintenance', icon: PenTool },
  { id: 'documents', label: 'Documents', icon: FileText },
];

interface PublicPortalProps {
  onAdminLogin?: () => void;
  tenantId?: string;
  onMaintenanceCreated?: () => void;
}

const PublicPortal: React.FC<PublicPortalProps> = ({ onAdminLogin, tenantId, onMaintenanceCreated }) => {
  const navigate = useNavigate();
  const [view, setView] = useState<PortalView>('listings');
  const [userStatus, setUserStatus] = useState<UserStatus>('guest');
  const [activeTab, setActiveTab] = useState<ResidentTab>('overview');
  const [showShortStayPromo, setShowShortStayPromo] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [authBootstrapping, setAuthBootstrapping] = useState(() => {
    try {
      return typeof window !== 'undefined' && !!localStorage.getItem('neela_tenant_access_token');
    } catch {
      return false;
    }
  });

  useEffect(() => {
    window.scrollTo({ top: 0 });
    const scroller = document.querySelector('[data-app-scroll]');
    if (scroller instanceof HTMLElement) scroller.scrollTo({ top: 0 });
  }, [activeTab, view]);

  useEffect(() => {
    if (view === 'application' || view === 'check_status' || view === 'status_tracker') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [view]);

  const {
    loginType,
    setLoginType,
    isLoggingIn,
    loginError,
    loginEmail,
    setLoginEmail,
    loginPassword,
    setLoginPassword,
    clearLoginError,
    currentUser,
    currentTenant,
    loadingTenant,
    tempTenant,
    setTempTenant,
    handleLoginSubmit,
    handleStatusFound: handleStatusFoundFromAuth,
    refreshApplicationStatus,
    setCurrentUser,
    setCurrentTenant,
    setLoadingTenant,
  } = useAuth();

  const handleStatusFound = (status: string, tenant: any) => {
    handleStatusFoundFromAuth(status, tenant, setView);
  };

  const [currentLeaseId, setCurrentLeaseId] = useState<string | null>(null);

  // Contact Manager (email-only)
  const [contactMessage, setContactMessage] = useState('');
  const [isSendingContactMessage, setIsSendingContactMessage] = useState(false);
  const [contactMessageSuccess, setContactMessageSuccess] = useState<string | null>(null);
  const [contactMessageError, setContactMessageError] = useState<string | null>(null);

  const {
    formData,
    setFormData,
    selectedListing,
    setSelectedListing,
    isSubmittingApplication,
    applicationError,
    applicationErrorModalOpen,
    applicationSuccess,
    draftSaveMessage,
    handleApply: handleApplyFromHook,
    handleSubmitApplication: handleSubmitApplicationFromHook,
    handleSaveDraft,
    handleClearForm,
    propertyToListing,
    confirmModal,
    setConfirmModal,
    clearApplicationError,
  } = useApplication();

  const {
    showPaymentModal,
    setShowPaymentModal,
    manualPaymentMode,
    setManualPaymentMode,
    payments,
    loadingPayments,
    paymentSubTab,
    setPaymentSubTab,
    selectedPaymentMethod,
    setSelectedPaymentMethod,
    paymentInfo,
    downloadReceipt,
    submitPaymentWithProof,
  } = usePayments(currentTenant, tenantId);

  const [paymentModalMode, setPaymentModalMode] = useState<'rent' | 'deposit'>('rent');
  const depositAmount = currentTenant ? parseFloat(String(currentTenant.deposit || 0)) : 0;
  const rentAmount = currentTenant ? parseFloat(String(currentTenant.rentAmount || 0)) : 0;
  const moveInDue = rentAmount + depositAmount;
  const paymentCollected = (p: (typeof payments)[number]) =>
    Number(p.confirmedAmount != null ? p.confirmedAmount : p.amount) || 0;
  // Deposit can be a typed Deposit payment OR one move-in payment covering rent+deposit.
  const hasPaidDeposit =
    !!currentTenant?.depositPaid ||
    payments.some((p) => p.type === 'Deposit' && p.status === 'Paid') ||
    (moveInDue > 0 &&
      payments.some((p) => p.status === 'Paid' && paymentCollected(p) + 0.01 >= moveInDue));
  const hasPendingDeposit =
    !hasPaidDeposit &&
    (!!currentTenant?.depositPending ||
      payments.some((p) => p.type === 'Deposit' && p.status === 'Pending') ||
      (moveInDue > 0 &&
        payments.some(
          (p) =>
            p.status === 'Pending' &&
            !!p.proofOfPaymentFiles?.length &&
            Number(p.amount || 0) + 0.01 >= moveInDue,
        )));
  const needsDepositPayment =
    !!currentTenant &&
    depositAmount > 0 &&
    !hasPaidDeposit &&
    (userStatus === 'resident' || currentTenant.status === 'Active' || currentTenant.status === 'Approved');

  const openDepositPayment = () => {
    setPaymentModalMode('deposit');
    setManualPaymentMode(false);
    setShowPaymentModal(true);
  };
  const openRentPayment = () => {
    setPaymentModalMode('rent');
    setShowPaymentModal(true);
  };

  const handlePaymentProofSubmit = async (data: Parameters<typeof submitPaymentWithProof>[0]) => {
    await submitPaymentWithProof(data);
    setPaymentModalMode('rent');
    try {
      const me = await api.getMyTenant();
      if (me) setCurrentTenant(me);
    } catch {
      /* ignore */
    }
  };

  const handleSendContactMessage = async () => {
    const msg = contactMessage.trim();
    if (!msg) return;
    try {
      setIsSendingContactMessage(true);
      setContactMessageError(null);
      setContactMessageSuccess(null);

      await api.sendContactManagerMessage({
        message: msg,
        tenant_id: currentTenant?.id || tenantId,
        sender_name: currentTenant?.name || undefined,
        sender_email: currentTenant?.email || undefined,
      });

      setContactMessage('');
      setContactMessageSuccess('Message sent. A manager will get back to you soon.');
      setTimeout(() => setContactMessageSuccess(null), 4000);
    } catch (e) {
      setContactMessageError(e instanceof Error ? e.message : 'Failed to send message');
    } finally {
      setIsSendingContactMessage(false);
    }
  };

  const [showMaintenanceForm, setShowMaintenanceForm] = useState(false);
  const [maintenanceDesc, setMaintenanceDesc] = useState('');
  const [maintenanceCategory, setMaintenanceCategory] = useState<'Plumbing'|'Electrical'|'HVAC'|'Appliance'|'General'>('General');
  const [maintenanceUrgency, setMaintenanceUrgency] = useState<'Low'|'Medium'|'High'|'Emergency'>('Medium');
  const [isAnalyzingMaintenance, setIsAnalyzingMaintenance] = useState(false);
  const [isSubmittingMaintenance, setIsSubmittingMaintenance] = useState(false);
  const [maintenanceError, setMaintenanceError] = useState<string | null>(null);
  const [maintenanceSuccess, setMaintenanceSuccess] = useState<string | null>(null);
  const [myTickets, setMyTickets] = useState<MaintenanceRequest[]>([]);
  const [maintenanceImages, setMaintenanceImages] = useState<File[]>([]);
  const [maintenanceImagePreviews, setMaintenanceImagePreviews] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  
  const [proofFilesForMethod, setProofFilesForMethod] = useState<File[]>([]);
  const [isSubmittingProofForMethod, setIsSubmittingProofForMethod] = useState(false);
  const [isDownloadingStatement, setIsDownloadingStatement] = useState(false);
  const [statementDownloadError, setStatementDownloadError] = useState<string | null>(null);
  const [proofUploadErrorForMethod, setProofUploadErrorForMethod] = useState<string | null>(null);
  const [proofUploadSuccessForMethod, setProofUploadSuccessForMethod] = useState<string | null>(null);

  const [documents, setDocuments] = useState<any[]>([]);
  const [loadingDocuments, setLoadingDocuments] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  
  const [leaseDocument, setLeaseDocument] = useState<any | null>(null);
  const [loadingLease, setLoadingLease] = useState(false);
  const [leaseError, setLeaseError] = useState<string | null>(null);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [leasePreviewFailed, setLeasePreviewFailed] = useState(false);
  useEffect(() => { setLeasePreviewFailed(false); }, [pdfBlobUrl]);
  // Phones/tablets: the instructions card sits below the method list — bring it into view on pick.
  const paymentInstructionsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!selectedPaymentMethod || typeof window === 'undefined' || window.innerWidth >= 1024) return;
    const t = setTimeout(() => paymentInstructionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    return () => clearTimeout(t);
  }, [selectedPaymentMethod]);
  const [loadingPdfBlob, setLoadingPdfBlob] = useState(false);
  const [leaseSigningMetadata, setLeaseSigningMetadata] = useState<LeaseSigningMetadata | null>(null);
  const [loadingSigningMetadata, setLoadingSigningMetadata] = useState(false);
  const [documentPdfLoadingId, setDocumentPdfLoadingId] = useState<string | null>(null);
  const [documentOpenError, setDocumentOpenError] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab !== 'documents') setDocumentOpenError(null);
  }, [activeTab]);

  // First-time onboarding for residents
  useEffect(() => {
    if (view === 'dashboard' && userStatus === 'resident' && !loadingTenant) {
      if (!getOnboardingCompleted()) {
        setShowOnboarding(true);
      }
    }
  }, [view, userStatus, loadingTenant]);

  useEffect(() => {
    setProofFilesForMethod([]);
    setProofUploadErrorForMethod(null);
    setProofUploadSuccessForMethod(null);
  }, [selectedPaymentMethod]);
  
  useEffect(() => {
    const tenantIdToUse = currentTenant?.id || tenantId;
    if (!tenantIdToUse || view !== 'dashboard') {
      return;
    }
    
    let isMounted = true;
    
    const fetchLeaseForStatus = async () => {
      try {
        const docs = await api.getLegalDocuments(tenantIdToUse);
        const lease = pickPrimaryLeaseDocument(docs);
        if (isMounted && lease) {
          setLeaseDocument(lease);
          setCurrentLeaseId(lease.id);
        }
      } catch (error) {
        console.error("Error fetching lease for status:", error);
      }
    };
    
    fetchLeaseForStatus();
    
    return () => {
      isMounted = false;
    };
  }, [currentTenant?.id, tenantId, view]);
  
  const residentBalance = currentTenant ? parseFloat(currentTenant.balance.toString()) : 0;
  const unpaidDeposit = hasPaidDeposit ? 0 : Math.min(depositAmount, Math.max(0, residentBalance));
  const balanceBreakdown = [
    { label: 'Rent', amount: Math.max(0, residentBalance - unpaidDeposit) },
    ...(unpaidDeposit > 0 ? [{ label: 'Deposit (refundable)', amount: unpaidDeposit }] : []),
  ];
  const fmtUsd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const today = new Date();
  const nextDueDate = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const diffTime = nextDueDate.getTime() - today.getTime();
  const daysUntilDue = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  const dueDateLabel = formatDateMMDDYYYY(nextDueDate);

  const [portalNotifications, setPortalNotifications] = useState<PortalNotification[]>(
    residentBalance > 0
      ? [{ id: 'n1', type: 'Rent', title: 'Rent Due Soon', message: `Your rent of $${residentBalance} is due on ${dueDateLabel}.`, date: '', read: false }]
      : [],
  );
  const notifications = portalNotifications;
  const invoices: Invoice[] = [];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Guests have no session — skip notifications API (avoids 401 + refresh noise).
      if (!isAuthenticated('tenant')) {
        const rentDue =
          residentBalance > 0
            ? [{
                id: 'n-rent-due',
                type: 'Rent' as const,
                title: 'Rent Due Soon',
                message: `Your balance of $${residentBalance} is due on ${dueDateLabel}.`,
                date: '',
                read: false,
              }]
            : [];
        if (!cancelled) setPortalNotifications(rentDue);
        return;
      }
      try {
        const data = await api.getNotifications();
        if (cancelled) return;
        const rows = (data.results || []).map((n: any) => ({
          id: String(n.id),
          type: (n.category === 'maintenance' ? 'Maintenance' : 'System') as PortalNotification['type'],
          title: n.title,
          message: n.body || '',
          date: n.created_at || '',
          read: Boolean(n.read_at),
        }));
        const rentDue =
          residentBalance > 0
            ? [{
                id: 'n-rent-due',
                type: 'Rent' as const,
                title: 'Rent Due Soon',
                message: `Your balance of $${residentBalance} is due on ${dueDateLabel}.`,
                date: '',
                read: false,
              }]
            : [];
        setPortalNotifications([...rentDue, ...rows]);
      } catch {
        /* keep rent-due fallback */
      }
    })();
    return () => { cancelled = true; };
  }, [residentBalance, dueDateLabel, currentTenant?.id]);

  useEffect(() => {
    let cancelled = false;
    checkAuthOnMount(
      setCurrentUser,
      setCurrentTenant,
      setLoadingTenant,
      setUserStatus,
      setView
    ).finally(() => {
      if (!cancelled) setAuthBootstrapping(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRefreshApplicationStatus = async () => {
    await refreshApplicationStatus(setUserStatus);
  };

  useEffect(() => {
    const tenantIdToUse = currentTenant?.id || tenantId;
    if (!tenantIdToUse) {
      setMyTickets([]);
      return;
    }
    
    let isMounted = true;
    
    const fetchMaintenanceRequests = async () => {
      try {
        const allRequests = await api.getMaintenanceRequests();
        if (isMounted) {
          const tenantRequests = allRequests.filter(req => req.tenantId === tenantIdToUse);
          setMyTickets(tenantRequests);
        }
      } catch (error) {
        console.error("Error fetching maintenance requests:", error);
        if (isMounted) {
          setMyTickets([]);
        }
      }
    };
    
    fetchMaintenanceRequests();
    
    return () => {
      isMounted = false;
    };
  }, [currentTenant?.id, tenantId]);

  useEffect(() => {
    const tenantIdToUse = currentTenant?.id || tenantId;
    if (!tenantIdToUse || view !== 'lease_signing') {
      // Keep leaseDocument for overview status — don't wipe it when leaving signing
      return;
    }

    let isMounted = true;

    const fetchLeaseDocument = async () => {
      // If dashboard already loaded the primary lease, show it immediately
      const alreadyHave =
        leaseDocument &&
        String(leaseDocument.type || '') === 'Lease Agreement' &&
        String(leaseDocument.status || '') !== 'Voided';
      if (!alreadyHave) setLoadingLease(true);
      setLeaseError(null);
      try {
        const docs = await api.getLegalDocuments(tenantIdToUse);
        const lease = pickPrimaryLeaseDocument(docs);
        if (isMounted) {
          if (lease) {
            setLeaseDocument(lease);
            setCurrentLeaseId(lease.id);
          } else if (!alreadyHave) {
            setLeaseError('No lease document found. Please contact your property manager.');
          }
        }
      } catch (error) {
        console.error("Error fetching lease document:", error);
        if (isMounted && !alreadyHave) {
          setLeaseError(error instanceof Error ? error.message : 'Failed to load lease document');
        }
      } finally {
        if (isMounted) setLoadingLease(false);
      }
    };

    fetchLeaseDocument();

    return () => {
      isMounted = false;
    };
  }, [currentTenant?.id, tenantId, view]);

  // Fetch PDF with auth and show via blob URL so iframe gets the same auth
  const pdfBlobUrlRef = useRef<string | null>(null);
  const pdfBlobDocIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (view !== 'lease_signing' || !leaseDocument?.id) {
      return;
    }
    const docId = String(leaseDocument.id);
    const pdfVersion = leasePdfVersion(leaseDocument);
    const shownKey = `${docId}#${pdfVersion}`;
    // Same doc at the same signing stage already shown — skip reload
    if (pdfBlobDocIdRef.current === shownKey && pdfBlobUrlRef.current) {
      setLoadingPdfBlob(false);
      return;
    }

    let cancelled = false;
    const cached = api.peekLegalDocumentPdfBlob(docId, pdfVersion);
    if (cached) {
      if (pdfBlobUrlRef.current) URL.revokeObjectURL(pdfBlobUrlRef.current);
      const url = URL.createObjectURL(cached);
      pdfBlobUrlRef.current = url;
      pdfBlobDocIdRef.current = shownKey;
      setPdfBlobUrl(url);
      setLoadingPdfBlob(false);
      return;
    }

    setLoadingPdfBlob(true);
    api.getLegalDocumentPdfAsBlob(docId, pdfVersion)
      .then((blob) => {
        if (cancelled) return;
        if (pdfBlobUrlRef.current) URL.revokeObjectURL(pdfBlobUrlRef.current);
        const url = URL.createObjectURL(blob);
        pdfBlobUrlRef.current = url;
        pdfBlobDocIdRef.current = shownKey;
        setPdfBlobUrl(url);
      })
      .catch(() => {
        if (!cancelled) setLeaseError('Could not load lease PDF.');
      })
      .finally(() => {
        if (!cancelled) setLoadingPdfBlob(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, leaseDocument?.id, leaseDocument ? leasePdfVersion(leaseDocument) : '']);

  // signed_pdf_url is set after each party stamps — only status/signedAt mean fully executed
  const leaseIsSigned = Boolean(
    leaseDocument && (
      String(leaseDocument.status || '').toLowerCase() === 'signed'
      || leaseDocument.signedAt
      || leaseDocument.signed_at
    ),
  );

  // Fetch signing metadata for in-house e-sign when lease still needs a signature.
  useEffect(() => {
    if (view !== 'lease_signing' || !leaseDocument?.id || leaseIsSigned) {
      setLeaseSigningMetadata(null);
      setLoadingSigningMetadata(false);
      return;
    }
    let cancelled = false;
    setLoadingSigningMetadata(true);
    api.getLeaseSigningMetadata(leaseDocument.id)
      .then((meta) => {
        if (!cancelled) setLeaseSigningMetadata(meta);
      })
      .catch(() => {
        if (!cancelled) setLeaseSigningMetadata(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingSigningMetadata(false);
      });
    return () => {
      cancelled = true;
    };
  }, [view, leaseDocument?.id, leaseDocument?.status, leaseIsSigned]);

  const refreshLeaseDocument = async () => {
    const tenantIdToUse = currentTenant?.id || tenantId;
    if (!tenantIdToUse) return;
    try {
      const docs = await api.getLegalDocuments(tenantIdToUse);
      const lease = pickPrimaryLeaseDocument(docs);
      if (lease) {
        setLeaseDocument(lease);
        setCurrentLeaseId(lease.id);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const tenantIdToUse = currentTenant?.id || tenantId;
    if (!tenantIdToUse || activeTab !== 'documents') {
      return;
    }
    
    let isMounted = true;
    
    const fetchDocuments = async () => {
      setLoadingDocuments(true);
      try {
        const docs = await api.getLegalDocuments(tenantIdToUse);
        if (isMounted) {
          // One current lease (signed preferred) + notices — not every regenerate draft
          setDocuments(filterDocumentsForTenantPortal(docs));
        }
      } catch (error) {
        console.error("Error fetching documents:", error);
        if (isMounted) {
          setDocuments([]);
        }
      } finally {
        if (isMounted) {
          setLoadingDocuments(false);
        }
      }
    };
    
    fetchDocuments();
    
    return () => {
      isMounted = false;
    };
  }, [currentTenant?.id, tenantId, activeTab]);

  useEffect(() => {
    if (view !== 'listings') return;
    if (sessionStorage.getItem('short_stay_promo_dismissed') === '1') return;
    const timer = setTimeout(() => setShowShortStayPromo(true), 1200);
    return () => clearTimeout(timer);
  }, [view]);

  const dismissShortStayPromo = () => {
    sessionStorage.setItem('short_stay_promo_dismissed', '1');
    setShowShortStayPromo(false);
  };

  const openShortStay = () => {
    dismissShortStayPromo();
    navigate('/portal/short-stays');
  };

  usePageMeta(SEO_PAGES.home);

  const handleApply = (listing: Listing) => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    handleApplyFromHook(listing, setView);
  };

  const handleSubmitApplication = async () => {
    await handleSubmitApplicationFromHook(setUserStatus, setView);
  };

  const handleLoginSubmitWrapper = async (e: React.FormEvent) => {
    await handleLoginSubmit(e, onAdminLogin, setUserStatus, setView);
  };

  const handleSignLease = async () => {
    const leaseId = currentLeaseId || (leaseDocument as any)?.id;
    
    if (!leaseId) {
      console.error("No lease ID available for signing");
      setTimeout(() => {
        setUserStatus('resident');
        setView('dashboard');
      }, 1500);
      return;
    }
    
    try {
      await api.updateLegalDocument(leaseId, {
        status: 'Signed',
        signed_at: new Date().toISOString()
      });
      
      setTimeout(() => {
        setUserStatus('resident');
        setView('dashboard');
      }, 1500);
    } catch (error) {
      console.error("Error signing lease:", error);
      setTimeout(() => {
        setUserStatus('resident');
        setView('dashboard');
      }, 1500);
    }
  };

  const handleMaintenanceSubmit = async () => {
    if(!maintenanceDesc) {
      setMaintenanceError('Please provide a description of the maintenance issue.');
      return;
    }
    
    const tenantIdToUse = currentTenant?.id || tenantId;
    if(!tenantIdToUse) {
      setMaintenanceError('Unable to identify tenant. Please refresh the page or contact support.');
      return;
    }
    
    setIsSubmittingMaintenance(true);
    setMaintenanceError(null);
    setMaintenanceSuccess(null);
    
    try {
      const imageUrls: string[] = [];
      for (const file of maintenanceImages) {
        const reader = new FileReader();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          reader.onloadend = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        imageUrls.push(dataUrl);
      }

      const newRequest: Partial<MaintenanceRequest> = {
        tenantId: tenantIdToUse,
        category: maintenanceCategory,
        description: maintenanceDesc,
        priority: maintenanceUrgency,
        status: MaintenanceStatus.OPEN,
        images: imageUrls.length > 0 ? imageUrls : undefined,
      };
      
      const created = await api.createMaintenanceRequest(newRequest);
      setMyTickets([created, ...myTickets]);
      setShowMaintenanceForm(false);
      setMaintenanceDesc('');
      setMaintenanceCategory('General');
      setMaintenanceUrgency('Medium');
      setMaintenanceImages([]);
      setMaintenanceImagePreviews([]);
      setMaintenanceSuccess('Ticket submitted successfully! You will receive email updates.');
      setTimeout(() => setMaintenanceSuccess(null), 5000);
      
      onMaintenanceCreated?.();
    } catch (error) {
      setMaintenanceError(error instanceof Error ? error.message : 'Failed to submit maintenance request');
    } finally {
      setIsSubmittingMaintenance(false);
    }
  };

  const handleAnalyzeIssue = async () => {
     if(!maintenanceDesc) return;
     setIsAnalyzingMaintenance(true);
     try {
       const result = await analyzeMaintenanceRequest(maintenanceDesc);
       if (result.priority) {
          setMaintenanceUrgency(result.priority as any);
       }
     } catch (e) {
       console.error(e);
     } finally {
       setIsAnalyzingMaintenance(false);
     }
  };

  const handleImageUploadClick = () => {
    fileInputRef.current?.click();
  };

  const handleImageChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const newFiles = Array.from(files);
    setMaintenanceImages(prev => [...prev, ...newFiles]);

    newFiles.forEach((file: File) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        setMaintenanceImagePreviews(prev => [...prev, reader.result as string]);
      };
      reader.readAsDataURL(file);
    });
  };

  const handleRemoveImage = (index: number) => {
    setMaintenanceImages(prev => prev.filter((_, i) => i !== index));
    setMaintenanceImagePreviews(prev => prev.filter((_, i) => i !== index));
  };

  const LandingHeader = () => (
    <header className="bg-gradient-to-b from-white via-white to-gray-50/50 backdrop-blur-xl border-b border-gray-200/30 sticky top-0 z-50 shadow-lg safe-area-top">
      <div className="w-full pl-2 pr-3 sm:pl-3 sm:pr-5 lg:pl-4 lg:pr-8">
        <div className="h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3 min-w-0">
        <div 
            className="flex items-center gap-2 sm:gap-3 cursor-pointer group min-w-0 shrink-0" 
          onClick={() => { setView('listings'); setUserStatus('guest'); }}
        >
            <NeelaLogo variant="full" size="sm" showGlow className="group-hover:scale-[1.02] transition-transform duration-300" />
           <div className="flex flex-col min-w-0 hidden sm:flex border-l border-gray-200/80 pl-2 sm:pl-3 ml-0.5">
              <span className="text-[10px] sm:text-xs font-medium text-gray-500 uppercase tracking-[0.15em] sm:tracking-[0.2em] leading-tight whitespace-nowrap">Resident Portal</span>
           </div>
        </div>
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          {(view === 'check_status' || view === 'status_tracker' || view === 'application') && (
            <button
              type="button"
              onClick={() => { setView('listings'); setUserStatus('guest'); }}
              aria-label="Back to Home"
              className="inline-flex items-center gap-2 min-h-[44px] py-2 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-bold text-indigo-700 whitespace-nowrap bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 hover:border-indigo-300 focus:outline-none focus:ring-4 focus:ring-indigo-500/30 transition-all"
            >
              <Home className="w-4 h-4 flex-shrink-0" aria-hidden />
              <span className="hidden min-[340px]:inline">Back to Home</span>
            </button>
          )}
          {userStatus !== 'guest' && currentUser && (
              <div className="flex items-center gap-3 sm:gap-6">
                <div className="hidden md:block text-right">
                  <span className="text-xs sm:text-sm font-semibold text-gray-900 block truncate max-w-[150px] lg:max-w-none">
                    Welcome back, {currentUser.first_name || currentUser.email}
                </span>
                  <span className="text-[10px] sm:text-xs text-gray-500">
                    {userStatus === 'resident' ? 'Resident Dashboard' : 'Application Portal'}
                  </span>
                </div>
                <div className="relative">
                  <button
                    type="button"
                    aria-expanded={userMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setUserMenuOpen((v) => !v)}
                    className="w-11 h-11 sm:w-10 sm:h-10 bg-gradient-to-br from-gray-100 to-gray-50 rounded-lg sm:rounded-xl flex items-center justify-center border border-gray-300/30 cursor-pointer hover:shadow-md transition-all duration-300"
                  >
                    <User className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" />
                  </button>
                  {userMenuOpen && (
                  <div className="absolute right-0 top-full mt-2 sm:mt-3 w-56 max-w-[calc(100vw-1.5rem)] bg-white/95 backdrop-blur-xl rounded-xl sm:rounded-2xl shadow-2xl z-50 overflow-hidden border border-gray-200">
                    <div className="p-3 sm:p-4">
                      <div className="text-xs sm:text-sm font-semibold text-gray-900 truncate">{currentUser.first_name} {currentUser.last_name}</div>
                      <div className="text-[10px] sm:text-xs text-gray-500 truncate">{currentUser.email}</div>
                      <div className="h-px bg-gradient-to-r from-transparent via-gray-300 to-transparent my-2 sm:my-3"></div>
                <button 
                   onClick={() => { 
                     logout();
                     setUserStatus('guest'); 
                     setView('listings');
                     setCurrentUser(null);
                     setCurrentTenant(null);
                     setUserMenuOpen(false);
                   }}
                        className="w-full text-left min-h-[44px] px-2 sm:px-3 py-2 sm:py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-100 rounded-lg transition-colors duration-200 hover:text-red-600 flex items-center gap-2"
                >
                        <LogIn className="w-3.5 h-3.5 sm:w-4 sm:h-4 rotate-180" />
                   Sign Out
                </button>
             </div>
        </div>
                  )}
      </div>
          </div>
        )}
        </div>
      </div>
        </div>
    </header>
  );

  const renderPaymentInstructionsWrapper = (method: string) => {
    return renderPaymentInstructions({ method, residentBalance, paymentInfo });
  };

  if (authBootstrapping) {
    return (
      <div className="min-h-[100dvh] flex items-center justify-center bg-gradient-to-b from-gray-50 via-white to-blue-50/20">
        <div className="text-center px-4">
          <Loader2 className="w-10 h-10 text-indigo-600 animate-spin mx-auto mb-4" aria-label="Loading" />
          <p className="text-slate-600 font-medium">Loading your dashboard…</p>
        </div>
      </div>
    );
  }

    return (
    <div className="min-h-[100dvh] bg-gradient-to-b from-gray-50 via-white to-blue-50/20 flex flex-col min-w-0 overflow-x-clip">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-blue-50/30 via-transparent to-transparent"></div>
      <LandingHeader />
      {loginType && (
        <LoginModal 
          isOpen={!!loginType}
          loginType={loginType}
          onClose={() => setLoginType(null)}
          onSubmit={handleLoginSubmitWrapper}
          email={loginEmail}
          setEmail={setLoginEmail}
          password={loginPassword}
          setPassword={setLoginPassword}
          isLoading={isLoggingIn}
          error={loginError}
          onApplyClick={() => {setLoginType(null); setView('listings')}}
          onRetry={clearLoginError}
        />
      )}
      
      <div className="relative flex-1 flex flex-col">
        {view === 'lease_signing' && (
          <div className="max-w-6xl mx-auto w-full min-w-0 px-3 min-[360px]:px-4 md:px-8 py-4 sm:py-8 flex-1 flex flex-col animate-fadeIn">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4 sm:mb-8">
              <button onClick={() => setView('dashboard')} className="flex items-center min-h-[44px] text-gray-600 hover:text-gray-900 group transition-all duration-300 px-4 py-2.5 rounded-xl hover:bg-gray-100 border border-gray-300/30">
                <ArrowLeft className="w-4 h-4 mr-2 group-hover:-translate-x-1 transition-transform" /> 
                <span className="font-semibold">Back to Dashboard</span>
              </button>
              <div className="flex items-center gap-3">
                <div className="relative">
                  <div className="absolute inset-0 bg-gradient-to-r from-blue-500 to-indigo-500 rounded-lg blur-md opacity-10"></div>
                  <div className="relative px-3 sm:px-5 py-2 sm:py-2.5 bg-white/80 backdrop-blur-sm rounded-lg border border-gray-300/30 flex items-center gap-2 sm:gap-3 shadow-sm">
                    <Shield className="w-5 h-5 text-indigo-600" />
                    <span className="text-xs sm:text-sm font-bold text-gray-700">Secure in-house signing</span>
              </div>
            </div>
              </div>
            </div>
            <div className="flex-1 min-w-0 bg-white rounded-2xl shadow-xl border border-gray-200 overflow-hidden flex flex-col lg:flex-row">
              <div className="flex-1 min-w-0 bg-gray-50 p-2 min-[360px]:p-3 sm:p-6 lg:p-8 lg:overflow-y-auto lg:border-r border-gray-200 lg:max-h-[calc(100dvh-220px)]">
                  {loadingLease ? (
                    <LoadingProgressPanel
                      className="!bg-transparent min-h-[45dvh] md:min-h-[55dvh]"
                      label="Loading lease document…"
                      detail="Preparing your agreement"
                    />
                  ) : leaseError ? (
                    <div className="flex items-center justify-center min-h-[45dvh] md:min-h-[55dvh]">
                    <div className="text-center bg-red-50 border border-red-200 rounded-xl p-8 max-w-md">
                      <AlertCircle className="w-12 h-12 mx-auto text-red-500 mb-4" />
                      <p className="text-red-800 font-medium mb-2">Unable to Load Lease</p>
                      <p className="text-red-600 text-sm">{leaseError}</p>
                      </div>
                    </div>
                  ) : loadingPdfBlob && leaseDocument?.id ? (
                    <div className="flex items-center justify-center min-h-[45dvh] md:min-h-[55dvh]">
                      <div className="text-center">
                        <Loader2 className="w-8 h-8 mx-auto animate-spin text-blue-600 mb-4" />
                        <p className="text-gray-600">Loading PDF...</p>
                      </div>
                    </div>
                  ) : loadingSigningMetadata && !leaseIsSigned ? (
                    <div className="flex items-center justify-center min-h-[45dvh] md:min-h-[55dvh]">
                      <div className="text-center">
                        <Loader2 className="w-8 h-8 mx-auto animate-spin text-blue-600 mb-4" />
                        <p className="text-gray-600">Preparing signing form...</p>
                      </div>
                    </div>
                  ) : !leaseIsSigned && leaseSigningMetadata && (pdfBlobUrl || leaseSigningMetadata.pdfUrl) ? (
                    <div className="bg-white shadow-lg rounded-xl overflow-hidden min-h-[45dvh] md:min-h-[55dvh] p-3 sm:p-4">
                      <LeaseSigningOverlay
                        metadata={leaseSigningMetadata}
                        pdfUrlOverride={pdfBlobUrl}
                        onSubmitSuccess={async () => {
                          if (leaseDocument?.id) {
                            api.invalidateLegalDocumentPdfBlob(String(leaseDocument.id));
                            pdfBlobDocIdRef.current = null;
                          }
                          await refreshLeaseDocument();
                          await refreshApplicationStatus(setUserStatus);
                        }}
                      />
                    </div>
                  ) : pdfBlobUrl && leaseDocument?.id ? (
                  <div className="bg-white shadow-lg rounded-xl overflow-hidden min-h-[45dvh] md:min-h-[55dvh]">
                      {leasePreviewFailed ? (
                        <div className="flex flex-col items-center justify-center gap-3 min-h-[45dvh] px-4 py-8 text-center">
                          <p className="text-sm text-gray-600">The lease preview could not be shown here.</p>
                          <a
                            href={pdfBlobUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
                          >
                            Open lease PDF
                          </a>
                        </div>
                      ) : (
                        <PdfCanvasViewer
                          key={pdfBlobUrl}
                          src={pdfBlobUrl}
                          className="w-full h-[65dvh] md:h-[60dvh] lg:h-[65dvh] overflow-auto"
                          onError={() => setLeasePreviewFailed(true)}
                        />
                      )}
                    </div>
                  ) : (
                  <div className="bg-white shadow-lg rounded-xl min-h-[45dvh] md:min-h-[55dvh] p-5 sm:p-8 lg:p-12 max-w-3xl mx-auto text-gray-800">
                      <h1 className="text-2xl font-bold serif mb-2 text-center">RESIDENTIAL LEASE AGREEMENT</h1>
                    <p className="text-center text-gray-500 mb-8">Texas Property Code</p>
                    <div className="space-y-6 font-serif text-sm leading-relaxed text-gray-800">
                         <p>This agreement is made between Neela Capital Investment and {currentTenant?.name || formData.firstName + ' ' + formData.lastName}.</p>
                         <p>Rent: ${currentTenant?.rentAmount || selectedListing?.price || 1850}.00 per month.</p>
                      <div className="my-8 p-4 bg-yellow-50 border border-yellow-200 rounded-lg text-yellow-800 text-xs">
                           <p className="font-bold mb-1">Sign Here:</p>
                           <div className="h-12 border-b border-yellow-400"></div>
                         </div>
                      </div>
                    </div>
                  )}
               </div>
              <div className="w-full lg:w-96 shrink-0 bg-white p-4 sm:p-6 lg:p-8 flex flex-col border-t lg:border-t-0">
                <h3 className="font-bold text-gray-900 text-lg mb-6">Action Required</h3>
                  {leaseIsSigned ? (
                    <>
                    <div className="mb-6 p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                      <div className="flex items-center gap-3">
                        <CheckCircle className="w-5 h-5 text-emerald-600" />
                        <div>
                          <p className="text-emerald-800 font-semibold">✓ Lease Signed</p>
                        {(leaseDocument?.signedAt || leaseDocument?.signed_at) && (
                          <p className="text-emerald-600 text-xs mt-1">Signed on {formatDateMMDDYYYY(leaseDocument.signedAt || leaseDocument.signed_at)}</p>
                        )}
                        </div>
                      </div>
                      </div>
                      {pdfBlobUrl ? (
                        <a
                          href={pdfBlobUrl}
                          download={buildLeaseDownloadFilename({
                            tenantName: currentTenant?.name || `${formData.firstName || ''} ${formData.lastName || ''}`.trim(),
                            propertyUnit: (currentTenant as any)?.propertyUnit || (currentTenant as any)?.property_unit,
                            signedAt: leaseDocument?.signedAt || leaseDocument?.signed_at,
                            prefix: 'Signed_Lease',
                          })}
                        className="w-full py-3.5 bg-gradient-to-r from-blue-600 to-indigo-700 text-white font-bold rounded-xl hover:shadow-lg hover:shadow-blue-200 transition-all duration-300 text-center mb-3 flex items-center justify-center"
                        >
                        <Download className="w-4 h-4 mr-2" />
                          Download Signed Lease
                        </a>
                      ) : null}
                    </>
                  ) : (loadingLease || loadingPdfBlob || loadingSigningMetadata) ? (
                    <div className="flex items-center gap-3 text-sm text-gray-600">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
                      Preparing your lease…
                    </div>
                  ) : leaseSigningMetadata ? (
                    <p className="text-sm text-gray-600">Complete all required fields on the document and click <strong>Complete & Sign</strong> below.</p>
                  ) : pdfBlobUrl ? (
                    <>
                      <p className="text-sm text-gray-600 mb-4">
                        Your lease is ready to view on the left.
                        {leaseDocument?.status === 'Sent' || leaseDocument?.status === 'AwaitingOccupant' || leaseDocument?.status === 'AwaitingLandlord'
                          ? ' If you still need to sign, use the signing link from your email or refresh this page.'
                          : null}
                      </p>
                      {leaseDocument?.status === 'Draft' ? (
                        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3">
                          This lease is still being prepared. Signatures will appear after everyone has signed.
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <p className="text-sm text-gray-600">Your lease document is loading. Please wait a moment.</p>
                  )}
               </div>
            </div>
          </div>
        )}

        {view === 'listings' && (
          <Listings
            setView={setView}
            setLoginType={setLoginType}
            handleApply={handleApply}
            propertyToListing={propertyToListing}
            onExploreShortStay={openShortStay}
          />
        )}

        {view === 'short_stay' && (
          <ShortStayPortal onBack={() => setView('listings')} />
        )}

        {showShortStayPromo && view === 'listings' && (
          <ShortStayPromoPopup onExplore={openShortStay} onDismiss={dismissShortStayPromo} />
        )}

        {view === 'check_status' && (
           <CheckStatusView 
              onBack={() => setView('listings')} 
              onStatusFound={handleStatusFound} 
           />
        )}

        {view === 'status_tracker' && tempTenant && (
          <StatusTrackerView
            tempTenant={tempTenant}
            setView={setView}
          />
        )}

        {view === 'application' && (
          <ApplicationFormView
            formData={formData}
            setFormData={setFormData}
            selectedListing={selectedListing}
            isSubmittingApplication={isSubmittingApplication}
            applicationError={applicationError}
            applicationErrorModalOpen={applicationErrorModalOpen}
            applicationSuccess={applicationSuccess}
            draftSaveMessage={draftSaveMessage}
            handleSubmitApplication={handleSubmitApplication}
            handleSaveDraft={handleSaveDraft}
            handleClearForm={handleClearForm}
            setView={setView}
            confirmModal={confirmModal}
            setConfirmModal={setConfirmModal}
            clearApplicationError={clearApplicationError}
          />
        )}

        {(view === 'dashboard') && (
          <div className={`max-w-7xl mx-auto w-full min-w-0 px-3 min-[360px]:px-4 md:px-8 py-6 sm:py-8 animate-fadeIn ${userStatus === 'resident' ? 'pb-[calc(5.5rem+env(safe-area-inset-bottom))] lg:pb-20' : 'pb-20'}`}>
            {showOnboarding && userStatus === 'resident' && (
              <OnboardingTour
                steps={getOnboardingSteps(daysUntilDue, residentBalance, showMaintenanceForm)}
                isActive={showOnboarding}
                onComplete={() => {
                  setOnboardingCompleted(true);
                  setShowOnboarding(false);
                }}
                onSkip={() => {
                  setOnboardingCompleted(true);
                  setShowOnboarding(false);
                }}
                currentTab={activeTab}
                onTabChange={(tab) => setActiveTab(tab as ResidentTab)}
                paymentSubTab={paymentSubTab}
                onPaymentSubTabChange={setPaymentSubTab}
              />
            )}
            {showPaymentModal && (
              <PaymentModal
                showPaymentModal={showPaymentModal}
                setShowPaymentModal={(show) => {
                  setShowPaymentModal(show);
                  if (!show) setPaymentModalMode('rent');
                }}
                manualPaymentMode={manualPaymentMode}
                setManualPaymentMode={setManualPaymentMode}
                residentBalance={residentBalance}
                daysUntilDue={daysUntilDue}
                tenantId={currentTenant?.id || tenantId}
                renderPaymentInstructions={renderPaymentInstructionsWrapper}
                onSubmitPaymentWithProof={handlePaymentProofSubmit}
                paymentType={paymentModalMode === 'deposit' ? 'Deposit' : 'Rent'}
                fixedAmount={paymentModalMode === 'deposit' ? depositAmount : undefined}
                paymentLabel={paymentModalMode === 'deposit' ? 'Deposit Due' : undefined}
              />
            )}
            
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 sm:mb-8 lg:mb-10 gap-4 sm:gap-0">
              <div className="w-full sm:w-auto min-w-0" data-onboarding="welcome-header">
                <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 tracking-tight break-words">
                  {userStatus === 'resident' 
                    ? `Welcome Home, ${currentUser?.first_name || currentTenant?.name?.split(' ')[0] || 'Resident'}` 
                    : 'Application Status'}
                </h1>
                <p className="text-gray-600 mt-1 sm:mt-2 text-sm sm:text-base">
                  {userStatus === 'resident' 
                    ? 'Manage your home, payments, and requests.' 
                    : 'Track your application progress below.'}
                </p>
              </div>
              <div className="flex items-center gap-3 sm:gap-4 w-full sm:w-auto">
                {userStatus !== 'resident' && (
                  <button 
                    onClick={handleRefreshApplicationStatus}
                    disabled={loadingTenant}
                    className="flex items-center min-h-[44px] px-3 sm:px-4 py-2 sm:py-2.5 bg-white border border-gray-300 text-gray-700 rounded-lg sm:rounded-xl text-xs sm:text-sm font-medium hover:bg-gray-50 hover:border-gray-400 transition-all duration-200 shadow-sm w-full sm:w-auto justify-center"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1.5 sm:mr-2 ${loadingTenant ? 'animate-spin' : ''}`} />
                    <span className="hidden sm:inline">Refresh Status</span>
                    <span className="sm:hidden">Refresh</span>
                  </button>
                )}
                {userStatus === 'resident' && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setOnboardingCompleted(false);
                        setShowOnboarding(true);
                      }}
                      className="flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 py-2 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors text-xs sm:text-sm font-medium"
                      title="Take a tour of the dashboard"
                      aria-label="Take tour"
                    >
                      <HelpCircle className="w-4 h-4" />
                      <span className="hidden sm:inline">Take Tour</span>
                    </button>
                    <div className="relative" data-onboarding="notifications-bell">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('overview');
                          setTimeout(() => document.getElementById('notifications-section')?.scrollIntoView({ behavior: 'smooth' }), 150);
                        }}
                        className="flex items-center justify-center min-h-[44px] min-w-[44px] p-2 sm:p-2.5 rounded-lg sm:rounded-xl bg-gray-50 hover:bg-gray-100 transition-colors duration-200"
                        aria-label="Notifications"
                      >
                        <Bell className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" />
                        <span className="absolute -top-0.5 -right-0.5 sm:-top-1 sm:-right-1 w-2.5 h-2.5 sm:w-3 sm:h-3 bg-red-500 rounded-full border-2 border-white"></span>
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        logout();
                        setUserStatus('guest');
                        setView('listings');
                        setCurrentUser(null);
                        setCurrentTenant(null);
                      }}
                      className="ml-auto sm:ml-0 flex items-center gap-2 min-h-[44px] px-3 sm:px-4 py-2 sm:py-2.5 text-gray-700 bg-white border border-gray-300 rounded-lg sm:rounded-xl text-xs sm:text-sm font-semibold hover:bg-gray-50 hover:border-gray-400 transition-colors duration-200"
                      data-onboarding="logout-button"
                    >
                      <LogIn className="w-3.5 h-3.5 sm:w-4 sm:h-4 rotate-180" />
                      Log out
                    </button>
                  </>
                )}
              </div>
            </div>
            
            {loadingTenant && (
              <div className="flex items-center justify-center py-20">
                <Loader2 className="w-10 h-10 animate-spin text-blue-600" />
              </div>
            )}

            {userStatus !== 'resident' && !loadingTenant && (
              <ApplicantPortalStatus
                userStatus={userStatus}
                currentTenant={currentTenant}
                tempTenant={tempTenant}
                leaseDocumentStatus={leaseDocument?.status}
                hasLeaseDocument={Boolean(leaseDocument)}
                onSignLease={() => setView('lease_signing')}
                onUpdateApplication={() => setView('check_status')}
              />
            )}

            {userStatus === 'resident' && !loadingTenant && (
              <div className="space-y-6 sm:space-y-8">
                {/* Phones / tablets: fixed bottom tab bar so every section is one tap away */}
                <ViewportPortal lockScroll={false}>
                  <nav
                    aria-label="Resident sections"
                    className="lg:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 backdrop-blur border-t border-gray-200 shadow-[0_-4px_16px_rgba(15,23,42,0.06)] pb-[env(safe-area-inset-bottom)]"
                  >
                    <div className="grid grid-cols-4 max-w-xl mx-auto">
                      {RESIDENT_TABS.map(tab => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setActiveTab(tab.id)}
                          aria-current={activeTab === tab.id ? 'page' : undefined}
                          data-onboarding={`${tab.id}-tab`}
                          className={`flex flex-col items-center justify-center gap-0.5 min-h-[56px] px-0.5 text-[10px] min-[360px]:text-[11px] font-semibold transition-colors min-w-0 ${
                            activeTab === tab.id ? 'text-blue-600' : 'text-gray-500 active:text-gray-800'
                          }`}
                        >
                          <span className={`flex items-center justify-center w-10 h-7 rounded-full ${activeTab === tab.id ? 'bg-blue-50' : ''}`}>
                            <tab.icon className="w-5 h-5" />
                          </span>
                          <span className="truncate max-w-full">{tab.label}</span>
                        </button>
                      ))}
                    </div>
                  </nav>
                </ViewportPortal>
                <div className="hidden lg:flex border-b border-gray-200 mb-6 sm:mb-8 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {RESIDENT_TABS.map(tab => (
                    <button
                      key={tab.id}
                      onClick={() => setActiveTab(tab.id)}
                      data-onboarding={`${tab.id}-tab`}
                      className={`
                        flex items-center px-4 sm:px-6 lg:px-8 py-3 sm:py-4 text-xs sm:text-sm font-semibold border-b-2 transition-all duration-300 whitespace-nowrap flex-shrink-0
                        ${activeTab === tab.id 
                          ? 'border-blue-600 text-blue-600' 
                          : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}
                      `}
                    >
                      <tab.icon className="w-4 h-4 sm:w-5 sm:h-5 mr-2 sm:mr-3 flex-shrink-0" />
                      {tab.label}
                    </button>
                  ))}
                </div>

                {activeTab === 'overview' && (
                  <div className="space-y-6 sm:space-y-8 animate-fadeIn">
                    {(() => {
                      const offer = currentTenant?.applicationData?.renewalOffer as
                        | { status?: string; lease_start?: string; lease_end?: string; rent_amount?: string | number }
                        | undefined;
                      const decision = (currentTenant?.applicationData as any)?.renewalDecision?.decision;
                      const leaseEnd = currentTenant?.leaseEnd;
                      const daysToEnd = leaseEnd
                        ? Math.ceil((new Date(leaseEnd).getTime() - Date.now()) / (1000 * 60 * 60 * 24))
                        : null;
                      const showOffer = offer && ['offered', 'draft', 'accepted'].includes(String(offer.status || ''));
                      const showSoon = !showOffer && daysToEnd != null && daysToEnd >= 0 && daysToEnd <= 90;
                      if (!showOffer && !showSoon) return null;
                      return (
                        <div className="p-4 sm:p-5 rounded-xl border border-indigo-200 bg-indigo-50/90 text-indigo-950">
                          <p className="font-bold text-base sm:text-lg">Lease renewal</p>
                          {showOffer ? (
                            <>
                              <p className="text-sm mt-1">
                                Proposed term{' '}
                                <strong>{offer?.lease_start || '—'}</strong>
                                {' → '}
                                <strong>{offer?.lease_end || '—'}</strong>
                                {offer?.rent_amount != null && offer.rent_amount !== '' ? (
                                  <> · rent <strong>${Number(offer.rent_amount).toLocaleString()}</strong>/mo</>
                                ) : null}
                              </p>
                              {offer?.status === 'accepted' || decision === 'renew' ? (
                                <p className="text-sm mt-2 text-emerald-800">
                                  You accepted — staff will send the renewal lease to sign. Your current lease stays active until then.
                                </p>
                              ) : offer?.status === 'declined' || decision === 'not_renew' ? (
                                <p className="text-sm mt-2">You declined this offer. Contact the office if that changes.</p>
                              ) : (
                                <div className="flex flex-wrap gap-2 mt-3">
                                  <button
                                    type="button"
                                    className="flex-1 sm:flex-none min-h-[44px] px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
                                    onClick={async () => {
                                      if (!currentTenant?.id) return;
                                      try {
                                        const updated = await api.setRenewalDecision(String(currentTenant.id), 'renew');
                                        setCurrentTenant({
                                          ...currentTenant,
                                          applicationData: updated.application_data || updated.applicationData || {
                                            ...(currentTenant.applicationData || {}),
                                            renewalDecision: { decision: 'renew' },
                                            renewalOffer: {
                                              ...(offer || {}),
                                              status: 'accepted',
                                            },
                                          },
                                        });
                                      } catch (e) {
                                        alert(e instanceof Error ? e.message : 'Could not save');
                                      }
                                    }}
                                  >
                                    Accept renewal
                                  </button>
                                  <button
                                    type="button"
                                    className="flex-1 sm:flex-none min-h-[44px] px-4 py-2 rounded-lg border border-indigo-300 bg-white text-indigo-900 text-sm font-semibold hover:bg-indigo-100"
                                    onClick={async () => {
                                      if (!currentTenant?.id) return;
                                      try {
                                        const updated = await api.setRenewalDecision(String(currentTenant.id), 'not_renew');
                                        setCurrentTenant({
                                          ...currentTenant,
                                          applicationData: updated.application_data || updated.applicationData || {
                                            ...(currentTenant.applicationData || {}),
                                            renewalDecision: { decision: 'not_renew' },
                                            renewalOffer: {
                                              ...(offer || {}),
                                              status: 'declined',
                                            },
                                          },
                                        });
                                      } catch (e) {
                                        alert(e instanceof Error ? e.message : 'Could not save');
                                      }
                                    }}
                                  >
                                    Decline
                                  </button>
                                </div>
                              )}
                            </>
                          ) : (
                            <p className="text-sm mt-1">
                              Your lease ends in about {daysToEnd} day{daysToEnd === 1 ? '' : 's'}
                              {leaseEnd ? ` (${leaseEnd})` : ''}. When staff sends an offer, you can accept or decline here.
                            </p>
                          )}
                        </div>
                      );
                    })()}
                    {needsDepositPayment && (
                      <div className="p-4 sm:p-5 lg:p-6 rounded-xl sm:rounded-2xl border-l-4 border-indigo-500 bg-indigo-50/90 text-indigo-950 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 backdrop-blur-sm">
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                          <AlertCircle className="w-5 h-5 sm:w-6 sm:h-6 flex-shrink-0 text-indigo-600" />
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-base sm:text-lg">
                              {hasPendingDeposit ? 'Deposit proof under review' : 'Deposit required'}
                            </p>
                            <p className="text-xs sm:text-sm opacity-90 mt-1">
                              {hasPendingDeposit
                                ? `We received your move-in / deposit proof ($${depositAmount.toLocaleString()} deposit). An admin will confirm it — then this notice clears.`
                                : `Your lease lists a $${depositAmount.toLocaleString()} deposit. If you already paid rent + deposit together at signing, submit that proof once (or ask the office to confirm it) and this will clear.`}
                            </p>
                          </div>
                        </div>
                        {!hasPendingDeposit && (
                          <button
                            type="button"
                            onClick={openDepositPayment}
                            className="min-h-[44px] px-4 sm:px-5 py-2 sm:py-2.5 rounded-lg sm:rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm w-full sm:w-auto"
                          >
                            Pay deposit
                          </button>
                        )}
                      </div>
                    )}
                    {daysUntilDue <= 3 && residentBalance > 0 && (
                        <div
                        data-onboarding="rent-alert"
                        className={`
                        p-4 sm:p-5 lg:p-6 rounded-xl sm:rounded-2xl border-l-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 sm:gap-0 backdrop-blur-sm
                        ${daysUntilDue < 0 ? 'bg-red-50/80 border-red-500 text-red-900' : 
                          daysUntilDue === 0 ? 'bg-orange-50/80 border-orange-500 text-orange-900' : 
                          'bg-amber-50/80 border-amber-500 text-amber-900'}
                      `}>
                        <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                          <AlertCircle className="w-5 h-5 sm:w-6 sm:h-6 flex-shrink-0" />
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-base sm:text-lg">
                                {daysUntilDue < 0 ? 'Rent is Overdue' : daysUntilDue === 0 ? 'Rent is Due Today' : 'Rent Due Soon'}
                              </p>
                            <p className="text-xs sm:text-sm opacity-90 mt-1">
                                   {daysUntilDue < 0 
                                   ? `Your payment was due ${Math.abs(daysUntilDue)} days ago. Pay soon to avoid or limit late fees.` 
                                   : `Upcoming charge of $${residentBalance} due on ${dueDateLabel}.`}
                              </p>
                            </div>
                          </div>
                        <button 
                          onClick={() => { setActiveTab('payments'); openRentPayment(); }} 
                          disabled={residentBalance === 0}
                          className={`min-h-[44px] px-4 sm:px-5 py-2 sm:py-2.5 rounded-lg sm:rounded-xl text-xs sm:text-sm font-bold border transition-all duration-200 shadow-sm w-full sm:w-auto sm:ml-4 shrink-0 ${
                            residentBalance === 0 
                              ? 'bg-gray-300 text-gray-500 cursor-not-allowed opacity-50 border-transparent' 
                              : 'bg-white hover:bg-white/90 border-transparent hover:border-black/10'
                          }`}
                        >
                            Pay Now
                          </button>
                        </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 lg:gap-8">
                      <div className="bg-white p-5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl shadow-lg border border-gray-100 hover:shadow-xl transition-all duration-300" data-onboarding="current-balance">
                        <div className="flex items-center justify-between mb-4 sm:mb-6">
                          <h3 className="font-semibold text-gray-500 text-sm sm:text-base">Current Balance</h3>
                          <div className="p-2 sm:p-2.5 bg-emerald-50 rounded-lg">
                            <Banknote className="text-emerald-600 w-4 h-4 sm:w-5 sm:h-5" />
                         </div>
                        </div>
                        <p className="text-3xl sm:text-4xl font-bold text-gray-900 mb-1 sm:mb-2">${residentBalance}.00</p>
                        <div className="text-xs sm:text-sm text-gray-500 mb-4 sm:mb-6 space-y-0.5">
                          {balanceBreakdown.map((row) => (
                            <div key={row.label} className="flex justify-between gap-2">
                              <span>{row.label}</span>
                              <span className="font-medium text-gray-700">{fmtUsd(row.amount)}</span>
                            </div>
                          ))}
                        </div>
                        <button 
                          onClick={openRentPayment} 
                          disabled={residentBalance === 0}
                          className={`w-full py-2.5 sm:py-3 lg:py-3.5 rounded-lg sm:rounded-xl font-semibold transition-all duration-300 text-sm sm:text-base ${
                            residentBalance === 0 
                              ? 'bg-gray-300 text-gray-500 cursor-not-allowed opacity-50' 
                              : 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white hover:shadow-lg hover:shadow-blue-200'
                          }`}
                        >
                            Make Payment
                         </button>
                      </div>
                      
                      <div className="bg-white p-5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl shadow-lg border border-gray-100 hover:shadow-xl transition-all duration-300" data-onboarding="lease-status">
                        <div className="flex items-center justify-between mb-4 sm:mb-6">
                          <h3 className="font-semibold text-gray-500 text-sm sm:text-base">Lease Status</h3>
                          <div className="p-2 sm:p-2.5 bg-blue-50 rounded-lg">
                            <FileSignature className="text-blue-600 w-4 h-4 sm:w-5 sm:h-5" />
                          </div>
                         </div>
                         {leaseDocument ? (
                           <>
                            <div className="mb-5">
                              <span className={`inline-flex px-4 py-1.5 rounded-full text-sm font-bold mb-3
                                  ${leaseDocument.status === 'Signed' ? 'bg-emerald-100 text-emerald-700' :
                                    leaseDocument.status === 'Sent' ? 'bg-amber-100 text-amber-700' :
                                  'bg-gray-100 text-gray-700'}`}>
                                  {leaseDocument.status || 'Draft'}
                                </span>
                             </div>
                             {leaseDocument.status === 'Signed' && leaseDocument.signedAt && (
                              <p className="text-sm text-gray-500 mb-3">
                                 Signed: {formatDateMMDDYYYY(leaseDocument.signedAt)}
                               </p>
                             )}
                             {leaseDocument.status === 'Sent' && (
                              <p className="text-sm text-amber-600 mb-3">
                                 Waiting for your signature
                               </p>
                             )}
                             {leaseDocument.status === 'Draft' && (
                              <p className="text-sm text-gray-500 mb-3">
                                 Lease is being prepared
                               </p>
                             )}
                             <button 
                               onClick={() => setView('lease_signing')} 
                              className="w-full py-2.5 sm:py-3 lg:py-3.5 bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-lg sm:rounded-xl font-semibold hover:shadow-lg hover:shadow-blue-200 transition-all duration-300 text-xs sm:text-sm"
                             >
                               {leaseDocument.status === 'Signed' ? 'View Signed Lease' : 
                                leaseDocument.status === 'Sent' ? 'Sign Lease' : 
                                'View Lease'}
                             </button>
                           </>
                         ) : (
                           <>
                            <p className="text-xs sm:text-sm text-gray-500 mb-3 sm:mb-4">No lease document available</p>
                            <p className="text-[10px] sm:text-xs text-gray-400">Contact your property manager</p>
                           </>
                         )}
                      </div>
                      
                      <div className="bg-white p-5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl shadow-lg border border-gray-100 hover:shadow-xl transition-all duration-300">
                        <h3 className="font-semibold text-gray-500 mb-4 sm:mb-6 text-sm sm:text-base">Quick Actions</h3>
                        <div className="space-y-3 sm:space-y-4">
                          <button 
                            onClick={() => setActiveTab('maintenance')} 
                            data-onboarding="quick-actions-request-repair"
                            className="w-full py-2.5 sm:py-3 lg:py-3.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded-lg sm:rounded-xl font-medium border border-gray-200 hover:border-gray-300 transition-all duration-200 flex items-center justify-center group text-sm sm:text-base"
                          >
                            <PenTool className="w-4 h-4 sm:w-5 sm:h-5 mr-2 sm:mr-3 text-orange-500 group-hover:scale-110 transition-transform" /> 
                            Request Repair
                         </button>
                          <button 
                            onClick={() => setActiveTab('documents')} 
                            data-onboarding="quick-actions-message-manager"
                            className="w-full py-2.5 sm:py-3 lg:py-3.5 bg-gray-50 hover:bg-gray-100 text-gray-700 rounded-lg sm:rounded-xl font-medium border border-gray-200 hover:border-gray-300 transition-all duration-200 flex items-center justify-center group text-sm sm:text-base"
                          >
                            <MessageSquare className="w-4 h-4 sm:w-5 sm:h-5 mr-2 sm:mr-3 text-blue-500 group-hover:scale-110 transition-transform" /> 
                            Message Manager
                         </button>
                          <button 
                            onClick={() => { setActiveTab('payments'); setPaymentSubTab('payment-options'); setShowPaymentModal(true); }} 
                            disabled={residentBalance === 0}
                            data-onboarding="quick-actions-upload-proof"
                            className={`w-full py-2.5 sm:py-3 lg:py-3.5 rounded-lg sm:rounded-xl font-medium border border-gray-200 transition-all duration-200 flex items-center justify-center group text-sm sm:text-base ${
                              residentBalance === 0 
                                ? 'bg-gray-100 text-gray-400 cursor-not-allowed border-gray-200' 
                                : 'bg-gray-50 hover:bg-gray-100 text-gray-700 hover:border-gray-300 border-gray-200'
                            }`}
                          >
                            <Upload className="w-4 h-4 sm:w-5 sm:h-5 mr-2 sm:mr-3 text-emerald-500 group-hover:scale-110 transition-transform" /> 
                            Upload proof of payment
                         </button>
                        </div>
                      </div>

                      <div id="notifications-section" data-onboarding="notifications-section" className="sm:col-span-2 lg:col-span-3 bg-white p-5 sm:p-6 lg:p-7 rounded-xl sm:rounded-2xl shadow-lg border border-gray-100">
                        <h3 className="font-semibold text-gray-500 mb-4 sm:mb-6 text-sm sm:text-base">Notifications</h3>
                        <div className="space-y-3 sm:space-y-4 lg:space-y-5">
                            {notifications.map(n => (
                            <div key={n.id} className="flex gap-3 sm:gap-4 items-start p-3 sm:p-4 rounded-lg sm:rounded-xl hover:bg-gray-50 transition-colors duration-200">
                              <div className={`w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full mt-1.5 sm:mt-2 flex-shrink-0 ${n.read ? 'bg-gray-300' : 'bg-blue-500'}`}></div>
                              <div className="flex-1 min-w-0">
                                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1 sm:gap-0">
                                  <p className="font-semibold text-gray-900 text-sm sm:text-base">{n.title}</p>
                                  <span className="text-xs text-gray-400 whitespace-nowrap">{formatDateTime(n.date)}</span>
                                </div>
                                <p className="text-xs sm:text-sm text-gray-600 mt-1 leading-relaxed">{n.message}</p>
                                  </div>
                               </div>
                            ))}
                         </div>
                      </div>
                    </div>
                  </div>
                )}

                {activeTab === 'payments' && (
                  <div className="space-y-6 sm:space-y-8 animate-fadeIn">
                    <div className="border-b border-gray-200 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      <nav className="-mb-px grid grid-cols-2 sm:flex sm:space-x-6 lg:space-x-10">
                           <button
                              data-onboarding="payment-history-subtab"
                              onClick={() => {
                                 setPaymentSubTab('history');
                                 setSelectedPaymentMethod(null);
                              }}
                              className={`
                            whitespace-nowrap min-h-[44px] py-3 sm:py-4 lg:py-5 px-1 border-b-2 font-semibold text-xs sm:text-sm transition-all duration-300 flex-shrink-0 min-w-0 truncate
                                ${paymentSubTab === 'history'
                              ? 'border-blue-600 text-blue-600'
                              : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}
                              `}
                           >
                          <History className="w-4 h-4 sm:w-5 sm:h-5 inline mr-2 sm:mr-3" />
                              Payment History
                           </button>
                           <button
                              data-onboarding="payment-options-subtab"
                              onClick={() => {
                                 setPaymentSubTab('payment-options');
                                 setSelectedPaymentMethod(null);
                              }}
                              className={`
                            whitespace-nowrap min-h-[44px] py-3 sm:py-4 lg:py-5 px-1 border-b-2 font-semibold text-xs sm:text-sm transition-all duration-300 flex-shrink-0 min-w-0 truncate
                                ${paymentSubTab === 'payment-options'
                              ? 'border-blue-600 text-blue-600'
                              : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'}
                              `}
                           >
                          <CreditCard className="w-4 h-4 sm:w-5 sm:h-5 inline mr-2 sm:mr-3" />
                              Payment Options
                           </button>
                        </nav>
                     </div>

                    {paymentSubTab === 'history' && (
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 lg:gap-8">
                        <div className="lg:col-span-2 bg-white rounded-xl sm:rounded-2xl shadow-lg border border-gray-100 overflow-hidden" data-onboarding="payment-history-table">
                          <div className="p-4 sm:p-5 lg:p-6 border-b border-gray-100 flex flex-col gap-2 bg-gray-50">
                            <h3 className="font-bold text-gray-900 flex items-center text-sm sm:text-base">
                              <History className="w-4 h-4 sm:w-5 sm:h-5 mr-2 sm:mr-3"/> Payment History
                            </h3>
                            {payments.some((p) => paymentStatusDisplay(p).tone === 'review') && (
                              <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                                You have proof <strong>under review</strong>. We’ll update your balance after staff confirms it.
                              </p>
                            )}
                            {payments.some((p) => paymentStatusDisplay(p).tone === 'rejected') && (
                              <p className="text-xs text-rose-900 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                                A proof was rejected — check the status note and upload a clearer receipt if needed.
                              </p>
                            )}
                          </div>
                          {loadingPayments ? (
                            <div className="p-8 sm:p-12 text-center">
                              <Loader2 className="w-6 h-6 sm:w-8 sm:h-8 mx-auto animate-spin text-blue-600 mb-3 sm:mb-4" />
                              <p className="text-gray-500 text-xs sm:text-sm">Loading payments...</p>
                            </div>
                          ) : payments.length === 0 ? (
                            <div className="p-8 sm:p-12 text-center text-gray-500 text-xs sm:text-sm">
                              <History className="w-10 h-10 sm:w-14 sm:h-14 mx-auto mb-3 sm:mb-4 text-gray-300" />
                              <p>No payment history available.</p>
                            </div>
                          ) : (
                            <>
                            {/* Phones: one card per payment */}
                            <ul className="sm:hidden divide-y divide-gray-100">
                              {payments.map((payment) => {
                                const st = paymentStatusDisplay(payment);
                                return (
                                  <li key={payment.id} className="px-4 py-3 flex items-start gap-3">
                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-baseline justify-between gap-2">
                                        <span className="text-base font-bold text-gray-900">${payment.amount.toFixed(2)}</span>
                                        <span className="text-xs text-gray-500 shrink-0">{formatDateMMDDYYYY(payment.date)}</span>
                                      </div>
                                      <p className="text-xs text-gray-500 mt-0.5 break-words">{payment.type}</p>
                                      <span className={`inline-flex mt-1.5 px-2 py-1 rounded-full text-xs font-bold ${paymentStatusPillClass(st.tone)}`}>
                                        {st.label}
                                      </span>
                                      {st.detail ? (
                                        <p className="text-[11px] text-rose-700 mt-1 break-words">{st.detail}</p>
                                      ) : null}
                                    </div>
                                    {payment.status === 'Paid' && (
                                      <button
                                        onClick={() => downloadReceipt(payment.id)}
                                        className="shrink-0 w-11 h-11 flex items-center justify-center text-blue-600 hover:bg-blue-50 rounded-lg"
                                        title="Download Receipt"
                                        aria-label="Download receipt"
                                      >
                                        <Download className="w-5 h-5" />
                                      </button>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                            <div className="hidden sm:block overflow-x-auto">
                              <table className="w-full text-xs sm:text-sm text-left">
                                <thead className="bg-gray-50 border-b border-gray-200 text-gray-500">
                                  <tr>
                                    <th className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 font-medium">Date</th>
                                    <th className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 font-medium hidden sm:table-cell">Type</th>
                                    <th className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 font-medium">Amount</th>
                                    <th className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 font-medium">Status</th>
                                    <th className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 font-medium text-right">Receipt</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                  {payments.map((payment) => (
                                    <tr key={payment.id} className="hover:bg-gray-50 transition-colors duration-200">
                                      <td className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 lg:py-5 text-gray-600">
                                        <div className="flex flex-col">
                                          <span>{formatDateMMDDYYYY(payment.date)}</span>
                                          <span className="text-xs text-gray-400 sm:hidden mt-0.5">{payment.type}</span>
                                        </div>
                                      </td>
                                      <td className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 lg:py-5 text-gray-900 font-semibold hidden sm:table-cell">{payment.type}</td>
                                      <td className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 lg:py-5 text-gray-900 font-bold">${payment.amount.toFixed(2)}</td>
                                      <td className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 lg:py-5">
                                        {(() => {
                                          const st = paymentStatusDisplay(payment);
                                          return (
                                            <div>
                                              <span className={`inline-flex px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-xs font-bold ${paymentStatusPillClass(st.tone)}`}>
                                                {st.label}
                                              </span>
                                              {st.detail ? (
                                                <p className="text-[11px] text-rose-700 mt-1 max-w-[12rem]" title={st.detail}>{st.detail}</p>
                                              ) : null}
                                            </div>
                                          );
                                        })()}
                                      </td>
                                      <td className="px-4 sm:px-6 lg:px-8 py-3 sm:py-4 lg:py-5 text-right">
                                        {payment.status === 'Paid' && (
                                          <button 
                                            onClick={() => downloadReceipt(payment.id)} 
                                            className="text-blue-600 hover:text-blue-800 hover:bg-blue-50 p-1.5 sm:p-2 lg:p-2.5 rounded-lg sm:rounded-xl transition-colors duration-200" 
                                            title="Download Receipt"
                                            aria-label="Download receipt"
                                          >
                                            <Download className="w-4 h-4 sm:w-5 sm:h-5" />
                                          </button>
                                        )}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                            </>
                          )}
                        </div>

                        <div className="space-y-4 sm:space-y-6 lg:space-y-8">
                          <div className="bg-gradient-to-br from-blue-600 to-indigo-700 rounded-xl sm:rounded-2xl p-5 sm:p-7 lg:p-8 text-white shadow-2xl" data-onboarding="total-balance-payments">
                            <p className="text-blue-200 text-xs sm:text-sm font-medium mb-1 sm:mb-2">Total Balance</p>
                            <p className="text-3xl sm:text-4xl lg:text-5xl font-bold mb-6 sm:mb-8">${residentBalance}.00</p>
                            <div className="space-y-3 sm:space-y-4">
                              {balanceBreakdown.map((row) => (
                                <div key={row.label} className="flex justify-between text-xs sm:text-sm border-b border-blue-500/30 pb-2 sm:pb-3">
                                  <span>{row.label === 'Rent' ? `Rent (${formatDateMMDDYYYY(nextDueDate)})` : row.label}</span>
                                  <span>{fmtUsd(row.amount)}</span>
                                </div>
                              ))}
                            </div>
                            <button 
                              onClick={openRentPayment} 
                              disabled={residentBalance === 0}
                              className={`w-full mt-6 sm:mt-8 py-2.5 sm:py-3 lg:py-3.5 font-bold rounded-lg sm:rounded-xl transition-all duration-300 shadow-lg text-sm sm:text-base ${
                                residentBalance === 0 
                                  ? 'bg-gray-300 text-gray-500 cursor-not-allowed opacity-50' 
                                  : 'bg-white text-blue-900 hover:bg-blue-50'
                              }`}
                            >
                              Pay Now
                            </button>
                            {currentTenant?.id && (
                              <>
                                <button
                                  type="button"
                                  disabled={isDownloadingStatement}
                                  onClick={async () => {
                                    setIsDownloadingStatement(true);
                                    setStatementDownloadError(null);
                                    try {
                                      // Omit id — backend resolves the logged-in resident (avoids stale-id 404)
                                      const blob = await api.downloadAccountStatement(undefined, 'pdf');
                                      if (!blob || blob.size === 0) {
                                        throw new Error('Statement file was empty. Try again or contact the office.');
                                      }
                                      const url = URL.createObjectURL(blob);
                                      const a = document.createElement('a');
                                      a.href = url;
                                      a.download = `Neela_Account_Statement_${currentTenant.id}.pdf`;
                                      a.rel = 'noopener';
                                      document.body.appendChild(a);
                                      a.click();
                                      a.remove();
                                      setTimeout(() => URL.revokeObjectURL(url), 1500);
                                    } catch (e) {
                                      console.error(e);
                                      setStatementDownloadError(
                                        e instanceof Error ? e.message : 'Could not download statement. Please try again.',
                                      );
                                    } finally {
                                      setIsDownloadingStatement(false);
                                    }
                                  }}
                                  className="w-full mt-3 py-2.5 font-semibold rounded-xl border border-white/40 text-white hover:bg-white/10 text-sm disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-2"
                                >
                                  {isDownloadingStatement ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                                  {isDownloadingStatement ? 'Preparing PDF…' : 'Download account statement'}
                                </button>
                                {statementDownloadError && (
                                  <p className="mt-2 text-xs text-rose-100 bg-rose-900/40 rounded-lg px-3 py-2">
                                    {statementDownloadError}
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {paymentSubTab === 'payment-options' && (
                      <div className="space-y-6 sm:space-y-8">
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 lg:gap-8 items-start">
                          {/* Left: all payment methods — cash under digital */}
                          <div className="bg-white rounded-xl sm:rounded-2xl shadow-lg border border-gray-200 p-4 sm:p-6 lg:p-8 space-y-6 min-w-0" data-onboarding="digital-payments-section">
                            <div data-onboarding="zelle-primary-section">
                              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3">Primary — Zelle</h4>
                              <button
                                type="button"
                                onClick={() => setSelectedPaymentMethod('zelle')}
                                className={`w-full text-left rounded-xl border-2 p-4 sm:p-5 transition-all ${
                                  selectedPaymentMethod === 'zelle'
                                    ? 'border-emerald-500 bg-emerald-50 shadow-sm'
                                    : 'border-emerald-200 bg-emerald-50/50 hover:border-emerald-400'
                                }`}
                              >
                                <div className="flex flex-wrap items-center gap-2 mb-1">
                                  <Smartphone className="w-5 h-5 text-emerald-700" />
                                  <span className="text-lg font-bold text-emerald-950">Zelle</span>
                                  <span className="text-[10px] font-bold uppercase tracking-wide bg-emerald-600 text-white px-2 py-0.5 rounded">Preferred</span>
                                </div>
                                <p className="text-sm text-emerald-900">
                                  Send to <span className="font-mono font-semibold break-all">{paymentInfo?.zelle?.email || 'neelarealestatellc@gmail.com'}</span>
                                </p>
                              </button>
                            </div>

                            <div>
                              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3 flex items-center">
                                <Smartphone className="w-4 h-4 mr-1.5 text-blue-600" />
                                Other digital options
                              </h4>
                              <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3 sm:gap-4">
                                {[
                                  { id: 'cashapp', label: 'CashApp', desc: 'Mobile payment' },
                                  { id: 'venmo', label: 'Venmo', desc: 'Social payment' },
                                  { id: 'applepay', label: 'Apple Pay', desc: 'Apple device' },
                                  { id: 'ach', label: 'ACH', desc: 'Bank account' },
                                  { id: 'card', label: 'Card', desc: 'Credit/Debit' },
                                ].map((method) => (
                                  <button
                                    key={method.id}
                                    type="button"
                                    onClick={() => setSelectedPaymentMethod(method.id as PaymentMethod)}
                                    className={`min-h-[44px] min-w-0 p-3 sm:p-4 rounded-lg sm:rounded-xl border-2 text-left transition-all duration-300 lg:hover:scale-[1.02] ${
                                      selectedPaymentMethod === method.id
                                        ? 'border-blue-500 bg-blue-50 shadow-sm'
                                        : 'border-gray-200 hover:border-blue-300 hover:bg-gray-50'
                                    }`}
                                  >
                                    <div className="font-semibold text-gray-900 text-sm sm:text-base">{method.label}</div>
                                    <div className="text-xs text-gray-500 mt-1">{method.desc}</div>
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="pt-2 border-t border-gray-100" data-onboarding="cash-payments-section">
                              <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-3 flex items-center">
                                <DollarSign className="w-4 h-4 mr-1.5 text-emerald-600" />
                                Cash payments
                              </h4>
                              <button
                                type="button"
                                onClick={() => setSelectedPaymentMethod('cash')}
                                className={`w-full p-4 sm:p-5 rounded-lg sm:rounded-xl border-2 text-left transition-all duration-300 lg:hover:scale-[1.02] ${
                                  selectedPaymentMethod === 'cash'
                                    ? 'border-emerald-500 bg-emerald-50 shadow-sm'
                                    : 'border-gray-200 hover:border-emerald-300 hover:bg-gray-50'
                                }`}
                              >
                                <div className="font-semibold text-gray-900 text-base sm:text-lg mb-1">Cash</div>
                                <div className="text-xs sm:text-sm text-gray-500">
                                  In person at the office — call {(paymentInfo?.office?.phone || '(832) 429-6309')} first
                                </div>
                              </button>
                            </div>
                          </div>

                          {/* Right: instructions for whichever method is selected */}
                          <div
                            ref={paymentInstructionsRef}
                            className="bg-white rounded-xl sm:rounded-2xl shadow-lg border border-gray-200 p-4 sm:p-6 lg:p-8 lg:sticky lg:top-4 scroll-mt-24 min-w-0"
                            data-onboarding="upload-proof-section"
                          >
                            {selectedPaymentMethod ? (
                              <div className="animate-fadeIn">
                                <div className="flex items-start justify-between mb-4 sm:mb-6 gap-3">
                                  <h4 className="text-lg min-[360px]:text-xl sm:text-2xl font-bold text-gray-900 break-words min-w-0">
                                    {selectedPaymentMethod === 'zelle' && 'Zelle Payment Instructions'}
                                    {selectedPaymentMethod === 'cashapp' && 'CashApp Payment Instructions'}
                                    {selectedPaymentMethod === 'venmo' && 'Venmo Payment Instructions'}
                                    {selectedPaymentMethod === 'applepay' && 'Apple Pay Payment Instructions'}
                                    {selectedPaymentMethod === 'ach' && 'ACH Payment Instructions'}
                                    {selectedPaymentMethod === 'card' && 'Card Payment Instructions'}
                                    {selectedPaymentMethod === 'cash' && 'Cash Payment Instructions'}
                                  </h4>
                                </div>
                                {renderPaymentInstructions({ method: selectedPaymentMethod, residentBalance, paymentInfo })}
                                <div className="mt-6 pt-6 border-t border-gray-200">
                                  <h5 className="font-semibold text-gray-900 mb-3 flex items-center">
                                    <Upload className="w-4 h-4 mr-2 text-emerald-600" />
                                    Upload proof of payment
                                  </h5>
                                  <p className="text-sm text-gray-500 mb-3">Attach screenshots or receipts of your payment</p>
                                  <input
                                    type="file"
                                    accept=".pdf,.jpg,.jpeg,.png"
                                    multiple
                                    onChange={(e) => {
                                      setProofFilesForMethod(Array.from(e.target.files || []));
                                      setProofUploadErrorForMethod(null);
                                      setProofUploadSuccessForMethod(null);
                                    }}
                                    className="w-full text-sm text-gray-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-emerald-50 file:text-emerald-700 file:font-medium hover:file:bg-emerald-100 mb-3"
                                  />
                                  {proofFilesForMethod.length > 0 && (
                                    <p className="text-xs text-gray-500 mb-3">{proofFilesForMethod.length} file(s) selected</p>
                                  )}
                                  <button
                                    type="button"
                                    disabled={!(currentTenant?.id || tenantId) || residentBalance <= 0 || proofFilesForMethod.length === 0 || isSubmittingProofForMethod}
                                    onClick={async () => {
                                      const tenantIdToUse = currentTenant?.id || tenantId;
                                      if (!tenantIdToUse || residentBalance <= 0 || proofFilesForMethod.length === 0) return;
                                      const methodDisplayNames: Record<string, string> = {
                                        zelle: 'Zelle', cashapp: 'CashApp', venmo: 'Venmo', applepay: 'Apple Pay',
                                        ach: 'ACH', card: 'Credit/Debit Card', cash: 'Cash',
                                      };
                                      const methodName = methodDisplayNames[selectedPaymentMethod!] || selectedPaymentMethod;
                                      setIsSubmittingProofForMethod(true);
                                      setProofUploadErrorForMethod(null);
                                      setProofUploadSuccessForMethod(null);
                                      try {
                                        await submitPaymentWithProof({
                                          amount: residentBalance,
                                          method: methodName,
                                          type: 'Rent',
                                          date: new Date().toISOString().split('T')[0],
                                          proofFiles: proofFilesForMethod,
                                        });
                                        setProofUploadSuccessForMethod('Proof of payment submitted. The property manager will review and confirm.');
                                        setProofFilesForMethod([]);
                                        setTimeout(() => setProofUploadSuccessForMethod(null), 5000);
                                      } catch (e) {
                                        setProofUploadErrorForMethod(e instanceof Error ? e.message : 'Failed to submit');
                                      } finally {
                                        setIsSubmittingProofForMethod(false);
                                      }
                                    }}
                                    className="w-full min-h-[48px] py-3 bg-emerald-600 text-white font-bold rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                                  >
                                    {isSubmittingProofForMethod ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                                    {isSubmittingProofForMethod ? 'Submitting...' : 'Submit proof of payment'}
                                  </button>
                                  {proofUploadErrorForMethod && (
                                    <div className="mt-2 p-3 rounded-lg bg-rose-50 border border-rose-200">
                                      <p className="text-sm font-medium text-rose-800">Something went wrong. Try again.</p>
                                      <p className="mt-1 text-xs text-rose-600">{proofUploadErrorForMethod}</p>
                                      <button type="button" onClick={() => setProofUploadErrorForMethod(null)} className="mt-2 text-sm font-medium text-rose-700 hover:text-rose-900 underline">Try again</button>
                                    </div>
                                  )}
                                  {proofUploadSuccessForMethod && <p className="mt-2 text-sm text-emerald-600 font-medium">{proofUploadSuccessForMethod}</p>}
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-col items-center justify-center text-center py-12 px-4 min-h-[280px]">
                                <Smartphone className="w-10 h-10 text-slate-300 mb-3" />
                                <p className="text-base font-semibold text-gray-800 mb-1">Select a payment method</p>
                                <p className="text-sm text-gray-500 max-w-xs">
                                  Choose Zelle, another digital option, or cash on the left — instructions appear here.
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'maintenance' && (
                  <div className="space-y-6 sm:space-y-8 animate-fadeIn">
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 sm:gap-0">
                      <h2 className="text-xl sm:text-2xl font-bold text-gray-900">Maintenance Requests</h2>
                      <button 
                        data-onboarding="new-request-button"
                        onClick={() => {
                          if (showMaintenanceForm) {
                            setMaintenanceDesc('');
                            setMaintenanceCategory('General');
                            setMaintenanceUrgency('Medium');
                            setMaintenanceImages([]);
                            setMaintenanceImagePreviews([]);
                            setMaintenanceError(null);
                            setMaintenanceSuccess(null);
                          }
                          setShowMaintenanceForm(!showMaintenanceForm);
                        }} 
                        className="flex items-center min-h-[44px] px-4 sm:px-5 py-2.5 sm:py-3 bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-lg sm:rounded-xl hover:shadow-lg hover:shadow-blue-200 transition-all duration-300 text-sm sm:text-base w-full sm:w-auto justify-center"
                      >
                        {showMaintenanceForm ? <X className="w-4 h-4 sm:w-5 sm:h-5 mr-1.5 sm:mr-2"/> : <PenTool className="w-4 h-4 sm:w-5 sm:h-5 mr-1.5 sm:mr-2" />}
                        {showMaintenanceForm ? 'Cancel' : 'New Request'}
                      </button>
                    </div>

                    {showMaintenanceForm && (
                      <div className="bg-white p-4 sm:p-6 lg:p-8 rounded-xl sm:rounded-2xl shadow-xl border border-gray-200 animate-slideIn border-l-4 border-l-blue-500 min-w-0" data-onboarding="maintenance-form">
                        <h3 className="font-bold text-gray-900 text-lg sm:text-xl mb-4 sm:mb-6">Submit New Ticket</h3>
                        <div className="space-y-4 sm:space-y-6 max-w-2xl">
                          <div>
                            <label className="block text-xs sm:text-sm font-semibold text-gray-700 mb-1.5 sm:mb-2">Describe the issue</label>
                            <textarea 
                              value={maintenanceDesc}
                              onChange={(e) => setMaintenanceDesc(e.target.value)}
                              rows={3} 
                              className="w-full p-3 sm:p-4 border border-gray-300 rounded-lg sm:rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white text-gray-900 transition-all duration-200 text-sm sm:text-base"
                              placeholder="e.g., Leaking faucet in master bath..."
                            />
                            <button 
                              onClick={handleAnalyzeIssue}
                              disabled={isAnalyzingMaintenance || !maintenanceDesc}
                              className="mt-2 sm:mt-3 min-h-[44px] sm:min-h-0 text-xs sm:text-sm text-blue-600 font-semibold flex items-center hover:text-blue-800 transition-colors"
                            >
                              {isAnalyzingMaintenance ? <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin mr-1.5 sm:mr-2"/> : "✨ Auto-detect urgency with AI"}
                            </button>
                          </div>
                          
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6">
                            <div>
                              <label className="block text-xs sm:text-sm font-semibold text-gray-700 mb-1.5 sm:mb-2">Category</label>
                              <select 
                                value={maintenanceCategory}
                                onChange={(e) => setMaintenanceCategory(e.target.value as any)}
                                className="w-full p-3 sm:p-3.5 border border-gray-300 rounded-lg sm:rounded-xl bg-white text-gray-900 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 text-sm sm:text-base"
                              >
                                <option value="Plumbing">Plumbing</option>
                                <option value="Electrical">Electrical</option>
                                <option value="HVAC">HVAC</option>
                                <option value="Appliance">Appliance</option>
                                <option value="General">General</option>
                              </select>
                            </div>
                            <div>
                              <label className="block text-xs sm:text-sm font-semibold text-gray-700 mb-1.5 sm:mb-2">Urgency</label>
                              <select 
                                value={maintenanceUrgency}
                                onChange={(e) => setMaintenanceUrgency(e.target.value as any)}
                                className="w-full p-3 sm:p-3.5 border border-gray-300 rounded-lg sm:rounded-xl bg-white text-gray-900 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200 text-sm sm:text-base"
                              >
                                <option value="Low">Low (Cosmetic)</option>
                                <option value="Medium">Normal (Standard repair)</option>
                                <option value="High">High (Affects daily life)</option>
                                <option value="Emergency">Emergency (Safety/Water)</option>
                              </select>
                            </div>
                          </div>

                          <div>
                            <label className="block text-xs sm:text-sm font-semibold text-gray-700 mb-1.5 sm:mb-2">
                              Photos <span className="text-gray-400 font-normal text-[10px] sm:text-xs">(Optional)</span>
                            </label>
                            <div 
                              onClick={handleImageUploadClick}
                              className="border-2 border-dashed border-gray-300 rounded-lg sm:rounded-xl p-6 sm:p-8 flex flex-col items-center justify-center text-gray-500 hover:bg-gray-50 cursor-pointer transition-all duration-200 hover:border-blue-300"
                            >
                              <ImageIcon className="w-6 h-6 sm:w-8 sm:h-8 mb-2 sm:mb-3" />
                              <span className="text-xs sm:text-sm font-medium">Click to upload images</span>
                              <span className="text-[10px] sm:text-xs text-gray-400 mt-1">JPEG, PNG up to 5MB</span>
                              <input 
                                ref={fileInputRef}
                                type="file" 
                                className="hidden" 
                                multiple 
                                accept="image/*"
                                onChange={handleImageChange}
                              />
                            </div>
                            
                            {maintenanceImagePreviews.length > 0 && (
                              <div className="mt-4 sm:mt-6 grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
                                {maintenanceImagePreviews.map((preview, index) => (
                                  <div key={index} className="relative group">
                                    <div className="relative overflow-hidden rounded-lg sm:rounded-xl border border-gray-200">
                                      <img 
                                        src={preview} 
                                        alt={`Preview ${index + 1}`}
                                        className="w-full h-24 sm:h-32 object-cover group-hover:scale-105 transition-transform duration-300"
                                      />
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleRemoveImage(index);
                                        }}
                                        className="absolute top-1 right-1 sm:top-2 sm:right-2 w-9 h-9 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1.5 bg-red-500 text-white rounded-lg opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100 transition-all duration-200 hover:bg-red-600"
                                        aria-label="Remove image"
                                      >
                                        <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                      </button>
                                    </div>
                                    <p className="text-[10px] sm:text-xs text-gray-500 mt-1.5 sm:mt-2 truncate">
                                      {maintenanceImages[index]?.name}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {maintenanceError && (
                            <div className="bg-red-50 border border-red-200 rounded-lg sm:rounded-xl p-3 sm:p-4 text-red-800 text-xs sm:text-sm">
                              {maintenanceError}
                            </div>
                          )}
                          {maintenanceSuccess && (
                            <div className="bg-emerald-50 border border-emerald-200 rounded-lg sm:rounded-xl p-3 sm:p-4 text-emerald-800 text-xs sm:text-sm">
                              {maintenanceSuccess}
                            </div>
                          )}

                          <div className="pt-2">
                            <button 
                              onClick={handleMaintenanceSubmit} 
                              disabled={isSubmittingMaintenance || !maintenanceDesc || !(currentTenant?.id || tenantId)}
                              className="w-full sm:w-auto min-h-[48px] sm:min-h-0 px-6 sm:px-8 py-2.5 sm:py-3 lg:py-3.5 bg-gradient-to-r from-gray-900 to-gray-800 text-white font-semibold rounded-lg sm:rounded-xl hover:shadow-lg disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-300 flex items-center justify-center gap-2 sm:gap-3 text-sm sm:text-base"
                              type="button"
                            >
                              {isSubmittingMaintenance ? (
                                <>
                                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                                  Submitting...
                                </>
                              ) : (
                                'Submit Ticket'
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="space-y-6" data-onboarding="my-tickets-list">
                        {myTickets.length === 0 && !showMaintenanceForm && (
                        <div className="bg-white p-8 sm:p-12 rounded-2xl shadow-lg border border-gray-200 text-center">
                          <PenTool className="w-12 h-12 mx-auto mb-4 text-gray-300" />
                          <p className="text-gray-500">No maintenance requests yet.</p>
                           </div>
                        )}
                        {myTickets.map((ticket) => {
                          const doneStatuses = [
                            MaintenanceStatus.COMPLETED,
                            MaintenanceStatus.RESOLVED,
                            MaintenanceStatus.CLOSED,
                          ];
                          const progressWidth =
                            doneStatuses.includes(ticket.status) ? '100%'
                            : ticket.status === MaintenanceStatus.IN_PROGRESS || ticket.status === MaintenanceStatus.AWAITING_PARTS ? '70%'
                            : ticket.status === MaintenanceStatus.SCHEDULED ? '55%'
                            : ticket.status === MaintenanceStatus.ASSIGNED || ticket.status === MaintenanceStatus.UNDER_REVIEW ? '35%'
                            : '12%';
                          const statusChip =
                            ticket.status === MaintenanceStatus.OPEN ? 'bg-red-100 text-red-700'
                            : ticket.status === MaintenanceStatus.SCHEDULED ? 'bg-indigo-100 text-indigo-800'
                            : ticket.status === MaintenanceStatus.ASSIGNED || ticket.status === MaintenanceStatus.UNDER_REVIEW ? 'bg-blue-100 text-blue-800'
                            : ticket.status === MaintenanceStatus.IN_PROGRESS || ticket.status === MaintenanceStatus.AWAITING_PARTS ? 'bg-amber-100 text-amber-800'
                            : doneStatuses.includes(ticket.status) ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-gray-100 text-gray-700';
                          return (
                        <div key={ticket.id} className="bg-white p-4 sm:p-7 rounded-xl sm:rounded-2xl shadow-lg border border-gray-200 hover:shadow-xl transition-all duration-300 min-w-0">
                          <div className="flex flex-col-reverse sm:flex-row justify-between items-start gap-2 sm:gap-4 mb-4 sm:mb-6">
                                 <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 mb-2">
                                <span className="font-bold text-gray-900">{ticket.category}</span>
                                <span className="text-gray-400 text-xs sm:text-sm">• {formatDateTime(ticket.createdAt)}</span>
                                    </div>
                              <p className="text-gray-600 text-sm sm:text-base break-words">{ticket.description}</p>
                                    {(ticket.vendorName || ticket.assignedTo) && (
                                <p className="text-sm text-gray-500 mt-3">
                                  Assigned to: <span className="font-semibold">{ticket.vendorName || ticket.assignedTo}</span>
                                       </p>
                                    )}
                                    {ticket.scheduledFor && (
                                <p className="text-sm text-indigo-800 mt-2 font-medium flex items-center gap-1.5">
                                  <Calendar className="w-4 h-4 flex-shrink-0" />
                                  Visit scheduled: {formatDateTime(ticket.scheduledFor)}
                                </p>
                                    )}
                                 </div>
                                 <div className="flex flex-col items-end shrink-0">
                              <span className={`px-3 sm:px-4 py-1 sm:py-1.5 rounded-full text-xs sm:text-sm font-bold sm:mb-3 ${statusChip}`}>
                                       {ticket.status}
                                    </span>
                                 </div>
                              </div>

                          <div className="relative pt-4 pb-3">
                            <div className="flex mb-3 items-center justify-between text-xs sm:text-sm font-semibold text-gray-500">
                              <span className={ticket.status !== MaintenanceStatus.OPEN ? 'text-blue-600' : ''}>Received</span>
                              <span className={
                                [MaintenanceStatus.ASSIGNED, MaintenanceStatus.SCHEDULED, MaintenanceStatus.IN_PROGRESS, MaintenanceStatus.AWAITING_PARTS, ...doneStatuses].includes(ticket.status)
                                  ? 'text-blue-600' : ''
                              }>Scheduled</span>
                              <span className={doneStatuses.includes(ticket.status) ? 'text-blue-600' : ''}>Done</span>
                                 </div>
                            <div className="h-2.5 bg-gray-100 rounded-full overflow-hidden">
                                    <div 
                                className="h-full bg-gradient-to-r from-blue-500 to-blue-600 transition-all duration-700" 
                                       style={{ width: progressWidth }}
                                    ></div>
                                 </div>
                              </div>

                              {ticket.updates && ticket.updates.length > 0 && (
                            <div className="mt-6 bg-gray-50 p-4 rounded-xl text-sm border border-gray-100">
                              <p className="font-semibold text-gray-700 text-xs uppercase mb-3">Latest Update</p>
                                    {ticket.updates.map((u, idx) => (
                                <div key={idx} className="flex flex-col sm:flex-row gap-0.5 sm:gap-3 text-gray-600 mb-2 last:mb-0">
                                  <span className="text-gray-400 text-xs shrink-0">{formatDateTime(u.date)}:</span>
                                          <span className="min-w-0 break-words">{u.message}</span>
                                       </div>
                                    ))}
                                 </div>
                              )}
                           </div>
                          );
                        })}
                     </div>
                  </div>
                )}

                {activeTab === 'documents' && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8 animate-fadeIn">
                    <div className="lg:col-span-2 space-y-6 sm:space-y-8 min-w-0">
                      {(() => {
                        const leaseDocs = filterLeasesForTenantPortal(documents);
                        const noticeDocs = filterNoticesForTenantPortal(documents);
                        const downloadDoc = async (doc: any, prefix: string) => {
                          setDocumentOpenError(null);
                          setDocumentPdfLoadingId(doc.id);
                          try {
                            const blob = await api.getLegalDocumentPdfAsBlob(doc.id, leasePdfVersion(doc));
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = url;
                            a.download = buildLeaseDownloadFilename({
                              tenantName: currentTenant?.name,
                              propertyUnit: (currentTenant as any)?.propertyUnit || (currentTenant as any)?.property_unit,
                              signedAt: doc.signedAt || doc.signed_at || doc.createdAt || doc.created_at,
                              prefix,
                            });
                            document.body.appendChild(a);
                            a.click();
                            a.remove();
                            setTimeout(() => URL.revokeObjectURL(url), 30_000);
                          } catch {
                            setDocumentOpenError('Could not load document.');
                          } finally {
                            setDocumentPdfLoadingId(null);
                          }
                        };
                        return (
                          <>
                      <h3 className="font-bold text-gray-900 text-xl" data-onboarding="official-documents-section">Lease documents</h3>
                      {documentOpenError && (
                        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-red-700 text-sm flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 flex-shrink-0" />
                          {documentOpenError}
                        </div>
                      )}
                         {loadingDocuments ? (
                        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 p-12 text-center">
                          <Loader2 className="w-8 h-8 mx-auto animate-spin text-blue-600 mb-4" />
                          <p className="text-gray-500 text-sm">Loading documents...</p>
                           </div>
                         ) : leaseDocs.length === 0 ? (
                        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 p-8 sm:p-12 text-center text-gray-500 text-sm" data-onboarding="document-list">
                          <FileCheck className="w-14 h-14 mx-auto mb-4 text-gray-300" />
                             <p>No lease documents available yet.</p>
                           </div>
                         ) : (
                        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 divide-y divide-gray-100 overflow-hidden" data-onboarding="document-list">
                              {leaseDocs.map((doc) => {
                                const docDate = doc.created_at ? formatDateMMDDYYYY(doc.created_at) : 'N/A';
                                const isSigned = String(doc.status || '') === 'Signed';
                                const docName = isSigned ? 'Signed Lease Agreement' : 'Lease Agreement';
                                return (
                              <div key={doc.id} className="p-4 sm:p-6 flex items-center justify-between gap-3 hover:bg-gray-50 transition-colors duration-200">
                                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                                  <div className={`p-2.5 sm:p-3 rounded-xl shrink-0 ${isSigned ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'}`}>
                                    <FileText className="w-6 h-6" />
                                        </div>
                                        <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                      <p className="font-semibold text-gray-900 break-words">{docName}</p>
                                              {isSigned && (
                                        <span className="px-2.5 py-1 bg-emerald-100 text-emerald-700 text-xs font-bold rounded-full">
                                                  Signed
                                                </span>
                                              )}
                                              {doc.status === 'Sent' && (
                                        <span className="px-2.5 py-1 bg-amber-100 text-amber-700 text-xs font-bold rounded-full">
                                                  Pending Signature
                                                </span>
                                              )}
                                           </div>
                                    <p className="text-sm text-gray-500 mt-1">
                                              {docDate}
                                              {doc.signed_at && ` • Signed ${formatDateMMDDYYYY(doc.signed_at)}`}
                                           </p>
                                        </div>
                                     </div>
                                     {doc.id && (
                                       <button
                                         type="button"
                                         onClick={() => downloadDoc(doc, isSigned ? 'Signed_Lease' : 'Lease')}
                                         className="shrink-0 w-11 h-11 flex items-center justify-center text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all duration-200 disabled:opacity-50"
                                         aria-label={isSigned ? 'Download Signed PDF' : 'Download PDF'}
                                         title={isSigned ? 'Download Signed PDF' : 'Download PDF'}
                                       >
                                         {documentPdfLoadingId === doc.id ? (
                                           <Loader2 className="w-5 h-5 animate-spin" />
                                         ) : (
                                           <Download className="w-5 h-5" />
                                         )}
                                       </button>
                                     )}
                                  </div>
                                );
                              })}
                           </div>
                         )}

                      <h3 className="font-bold text-gray-900 text-xl pt-2" data-onboarding="notice-archive">Notice archive</h3>
                      <p className="text-sm text-gray-500 -mt-4">
                        Official notices staff sent you (rent reminders, late notices, and other compliance letters). Re-download anytime.
                      </p>
                      {loadingDocuments ? null : noticeDocs.length === 0 ? (
                        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 p-6 sm:p-10 text-center text-gray-500 text-sm">
                          <Mail className="w-14 h-14 mx-auto mb-4 text-gray-300" />
                          <p>No notices yet. When the office sends a rent reminder or formal notice, it will show up here.</p>
                        </div>
                      ) : (
                        <div className="bg-white rounded-2xl shadow-lg border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                          {noticeDocs.map((doc) => {
                            const docDate = doc.created_at || doc.createdAt
                              ? formatDateMMDDYYYY(doc.created_at || doc.createdAt)
                              : 'N/A';
                            const docType = doc.type || 'Notice';
                            const delivery = doc.delivery_method || doc.deliveryMethod || '';
                            return (
                              <div key={doc.id} className="p-4 sm:p-6 flex items-center justify-between gap-3 hover:bg-gray-50 transition-colors">
                                <div className="flex items-center gap-3 sm:gap-4 min-w-0">
                                  <div className="p-3 rounded-xl bg-amber-50 text-amber-700 flex-shrink-0">
                                    <Mail className="w-5 h-5" />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="font-semibold text-gray-900 truncate">{docType}</p>
                                    <p className="text-sm text-gray-500 mt-0.5 break-words">
                                      {docDate}
                                      {delivery ? ` · via ${delivery}` : ''}
                                      {doc.status ? ` · ${doc.status}` : ''}
                                    </p>
                                  </div>
                                </div>
                                {doc.id && (
                                  <button
                                    type="button"
                                    onClick={() => downloadDoc(doc, noticeDownloadPrefix(docType))}
                                    className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all flex-shrink-0 disabled:opacity-50"
                                    aria-label="Download notice PDF"
                                    title="Download notice PDF"
                                  >
                                    {documentPdfLoadingId === doc.id ? (
                                      <Loader2 className="w-5 h-5 animate-spin" />
                                    ) : (
                                      <Download className="w-5 h-5" />
                                    )}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                          </>
                        );
                      })()}
                      </div>

                    <div className="space-y-6 sm:space-y-8 min-w-0">
                      <div className="bg-white p-4 sm:p-7 rounded-2xl shadow-lg border border-gray-200" data-onboarding="contact-manager-section">
                        <h3 className="font-bold text-gray-900 text-lg mb-6 flex items-center">
                          <Mail className="w-5 h-5 mr-3"/> Contact Manager
                        </h3>
                        <div className="space-y-4">
                               <textarea 
                            className="w-full p-4 border border-gray-300 rounded-xl text-sm h-36 resize-none focus:ring-2 focus:ring-blue-500 focus:border-transparent bg-white text-gray-900 transition-all duration-200" 
                                  placeholder="Type your message here..."
                                  value={contactMessage}
                                  onChange={(e) => setContactMessage(e.target.value)}
                               ></textarea>

                               {contactMessageError && (
                                 <div className="text-xs text-rose-600 font-semibold">{contactMessageError}</div>
                               )}
                               {contactMessageSuccess && (
                                 <div className="text-xs text-emerald-600 font-semibold">{contactMessageSuccess}</div>
                               )}

                          <button
                            onClick={handleSendContactMessage}
                            disabled={isSendingContactMessage || !contactMessage.trim()}
                            className="w-full min-h-[48px] py-3.5 bg-gradient-to-r from-gray-900 to-gray-800 text-white rounded-xl font-semibold hover:shadow-lg transition-all duration-300 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                                  {isSendingContactMessage ? 'Sending...' : 'Send Message'}
                               </button>
                            </div>
                        <div className="mt-6 pt-6 border-t border-gray-100 text-sm text-gray-500">
                          <p className="mb-2 font-semibold text-gray-700">Office Hours:</p>
                               <p>Mon-Fri: 9am - 6pm</p>
                               <p>Sat: 10am - 4pm</p>
                          <p className="mt-4 text-blue-600 font-semibold">(512) 555-0199</p>
                            </div>
                         </div>
                      </div>
                   </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default PublicPortal;
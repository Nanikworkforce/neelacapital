import React, { useState, useEffect } from 'react';
import { 
  DollarSign, CreditCard, Plus, Download, Mail, Filter, 
  AlertCircle, CheckCircle, Clock, FileText, Search, 
  MoreVertical, ArrowUpRight, ArrowDownLeft, Wallet, Trash2, X, Eye, Loader2
} from 'lucide-react';
import { Tenant, Payment, Invoice } from '../types';
import { api } from '../services/api';
import Modal from './Modal';
import ViewportPortal from './ViewportPortal';
import PdfCanvasViewer from './PdfCanvasViewer';
import { getApiOrigin } from '../utils/apiOrigin';
import { formatDateMMDDYYYY } from '../utils/date';
import {
  isPaymentAwaitingProofReview,
  paymentStatusDisplay,
  paymentStatusPillClass,
} from '../utils/paymentStatus';
import { isRentCollectionResident } from '../utils/tenantStatus';

interface PaymentsViewProps {
  tenants: Tenant[];
  payments: Payment[];
  invoices: Invoice[];
  onDataChange?: () => void; // Callback to refresh data after payment is recorded
}

const PaymentsView: React.FC<PaymentsViewProps> = ({ 
  tenants: initialTenants, 
  payments: initialPayments, 
  invoices: _initialInvoices,
  onDataChange
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'invoices' | 'transactions' | 'pending-proof' | 'email-logs'>('overview');
  const [aging, setAging] = useState<any | null>(null);
  const [agingError, setAgingError] = useState<string | null>(null);
  const [emailLogs, setEmailLogs] = useState<any[]>([]);
  const [emailLogsError, setEmailLogsError] = useState<string | null>(null);
  const [emailFailedOnly, setEmailFailedOnly] = useState(true);
  const [retryingEmailId, setRetryingEmailId] = useState<string | null>(null);
  const [exportFrom, setExportFrom] = useState('');
  const [exportTo, setExportTo] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [isCreatingInvoice, setIsCreatingInvoice] = useState(false);
  const [isRecordingPayment, setIsRecordingPayment] = useState(false);
  const [recordMethod, setRecordMethod] = useState('Check');
  const [recordReference, setRecordReference] = useState('');
  
  // Open charges from the real payment ledger (replaces fake local-only invoice rows)
  const invoices: Invoice[] = initialPayments
    .filter((p) => p.status === 'Pending' || p.status === 'Overdue')
    .map((p) => ({
      id: String(p.id),
      tenantId: String(p.tenantId),
      date: p.date,
      dueDate: p.date,
      amount: p.amount,
      period: p.reference || p.type,
      status: p.status === 'Overdue' ? 'Overdue' : 'Pending',
    }));
  const [financeAutoBilling, setFinanceAutoBilling] = useState<boolean | null>(null);
  
  // Modals State
  const [showCreateInvoice, setShowCreateInvoice] = useState(false);
  const [showRecordPayment, setShowRecordPayment] = useState(false);
  const [showAdjustment, setShowAdjustment] = useState(false);
  const [showSendNotice, setShowSendNotice] = useState(false);

  // Filter State
  const [searchTerm, setSearchTerm] = useState('');
  
  // Form State (Generic holders)
  const [selectedTenantId, setSelectedTenantId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  
  // Adjustment State
  const [adjustmentType, setAdjustmentType] = useState<string>('Late Fee (Charge)');
  const [adjustmentAmount, setAdjustmentAmount] = useState('');
  const [pendingAdjustments, setPendingAdjustments] = useState<{ adjustmentType: string; amount: number; chargeOrCredit: 'Charge' | 'Waive' }[]>([]);
  const [isApplyingAdjustments, setIsApplyingAdjustments] = useState(false);
  
  // Send Notice State
  const [selectedNoticeType, setSelectedNoticeType] = useState<string>('Notice of Late Rent');
  const [isSendingNotice, setIsSendingNotice] = useState(false);
  const [confirmingPaymentId, setConfirmingPaymentId] = useState<string | null>(null);
  const [reviewModal, setReviewModal] = useState<{
    mode: 'confirm' | 'reject';
    paymentId: string;
    tenantName: string;
    invoiceAmount: number;
    method?: string;
    type?: string;
  } | null>(null);
  const [reviewAmount, setReviewAmount] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewReason, setReviewReason] = useState('Proof could not be verified.');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [proofPreview, setProofPreview] = useState<{
    url: string;
    filename: string;
    tenantName: string;
    amount: number;
    method?: string;
  } | null>(null);
  const [proofPreviewFailed, setProofPreviewFailed] = useState(false);
  // pdf.js needs CORS on remote /media files; if it can't read one, fall back to the browser's iframe viewer (works on desktop).
  const [proofPdfUseIframe, setProofPdfUseIframe] = useState(false);

  // Modal State
  const [modalState, setModalState] = useState({
    isOpen: false,
    title: '',
    message: '',
    type: 'info' as 'success' | 'error' | 'info' | 'warning',
  });

  const tenantsMap = initialTenants.reduce(
    (acc, t) => ({ ...acc, [String(t.id)]: t }),
    {} as Record<string, Tenant>,
  );

  const paymentTenantName = (p: Payment) =>
    p.tenantName || tenantsMap[String(p.tenantId)]?.name || 'Unknown';

  // Derived Data - Use props directly to ensure reactivity
  const totalCollected = initialPayments
    .filter(p => p.status === 'Paid' && new Date(p.date).getMonth() === new Date().getMonth())
    .reduce((acc, p) => acc + p.amount, 0);
  
  // Total Overdue: residents only (exclude applicants / approved pre-move-in)
  const totalOverdue = initialTenants
    .filter(t => isRentCollectionResident(t.status) && t.balance > 0)
    .reduce((acc, t) => acc + t.balance, 0);
  
  // Projected Revenue: Sum of all active tenants' rent amounts
  const projectedRevenue = initialTenants
    .filter(t => t.status === 'Active')
    .reduce((acc, t) => acc + (t.rentAmount || 0), 0);

  const recentActivity = [...initialPayments]
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 8);

  const overdueTenants = initialTenants.filter(
    t => isRentCollectionResident(t.status) && t.balance > 0,
  );

  const pendingPaymentsWithProof = [...initialPayments]
    .filter(isPaymentAwaitingProofReview)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  /** Prefer Cloudinary/storage URL from API; never double-prefix /media/media/... */
  const getProofUrl = (file: any): string => {
    if (!file) return '';
    const direct = (file.url || '').trim();
    if (/^https?:\/\//i.test(direct)) return direct;
    const raw = String(file.path || file.file || direct || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^(media\/)+/i, '');
    return `${getApiOrigin().replace(/\/+$/, '')}/media/${normalized}`;
  };

  const isProofImage = (filename: string, url: string) =>
    /\.(jpg|jpeg|png|webp|gif)(\?|#|$)/i.test(filename || '') ||
    /\.(jpg|jpeg|png|webp|gif)(\?|#|$)/i.test(url || '');

  const isProofPdf = (filename: string, url: string) =>
    /\.pdf(\?|#|$)/i.test(filename || '') || /\.pdf(\?|#|$)/i.test(url || '');

  const openProofPreview = (pay: Payment, file: any) => {
    const url = getProofUrl(file);
    if (!url) {
      setModalState({
        isOpen: true,
        title: 'Preview unavailable',
        message: 'Could not resolve a URL for this proof file.',
        type: 'error',
      });
      return;
    }
    setProofPreviewFailed(false);
    setProofPdfUseIframe(false);
    setProofPreview({
      url,
      filename: file?.filename || 'Proof of payment',
      tenantName: paymentTenantName(pay),
      amount: pay.amount,
      method: pay.method,
    });
  };
  // Handlers
  const handleCreateInvoice = async () => {
    if (!selectedTenantId || !amount) {
      setModalState({
        isOpen: true,
        title: 'Validation Error',
        message: 'Please select a tenant and enter an amount.',
        type: 'error',
      });
      return;
    }
    
    const invoiceAmount = parseFloat(amount);
    if (isNaN(invoiceAmount) || invoiceAmount <= 0) {
      setModalState({
        isOpen: true,
        title: 'Validation Error',
        message: 'Please enter a valid positive amount.',
        type: 'error',
      });
      return;
    }
    
    setIsCreatingInvoice(true);
    try {
      const newPayment: Partial<Payment> = {
        tenantId: selectedTenantId,
        amount: invoiceAmount,
        date: new Date().toISOString().split('T')[0],
        status: 'Pending',
        type: 'Rent',
        method: 'Invoice',
        reference: description || 'Manual Invoice',
      };

      const created = await api.createPayment(newPayment);

      setShowCreateInvoice(false);
      const tenantName = tenantsMap[selectedTenantId]?.name ?? 'tenant';
      const emailQueued = created.invoice_email_sent !== false;
      setModalState({
        isOpen: true,
        title: 'Invoice Created',
        message: emailQueued
          ? `Invoice created for ${tenantName}. An email is being sent to their inbox.`
          : `Invoice created for ${tenantName}, but the email could not be queued. Check Email logs / SendGrid settings if they do not receive it.`,
        type: emailQueued ? 'success' : 'info',
      });
      resetForms();

      // Refresh balances in the background — don't block the success UI
      if (onDataChange) {
        void onDataChange().catch((err) => console.error('Refresh after invoice failed:', err));
      }
    } catch (error) {
      console.error('Error creating invoice:', error);
      setModalState({
        isOpen: true,
        title: 'Invoice Error',
        message: error instanceof Error ? error.message : 'Failed to create invoice',
        type: 'error',
      });
    } finally {
      setIsCreatingInvoice(false);
    }
  };

  const openConfirmReview = (paymentId: string) => {
    const pay = initialPayments.find((p) => p.id === paymentId);
    if (!pay) return;
    setReviewError(null);
    setReviewAmount(String(pay.amount));
    setReviewNotes('');
    setReviewReason('Proof could not be verified.');
    setReviewModal({
      mode: 'confirm',
      paymentId,
      tenantName: paymentTenantName(pay),
      invoiceAmount: pay.amount,
      method: pay.method,
      type: pay.type,
    });
  };

  const openRejectReview = (paymentId: string) => {
    const pay = initialPayments.find((p) => p.id === paymentId);
    if (!pay) return;
    setReviewError(null);
    setReviewAmount(String(pay.amount));
    setReviewNotes('');
    setReviewReason('Proof could not be verified.');
    setReviewModal({
      mode: 'reject',
      paymentId,
      tenantName: paymentTenantName(pay),
      invoiceAmount: pay.amount,
      method: pay.method,
      type: pay.type,
    });
  };

  const closeReviewModal = () => {
    if (confirmingPaymentId) return;
    setReviewModal(null);
    setReviewError(null);
  };

  const submitReviewModal = async () => {
    if (!reviewModal) return;
    setReviewError(null);

    if (reviewModal.mode === 'confirm') {
      const confirmedAmount = Number(reviewAmount);
      if (Number.isNaN(confirmedAmount) || confirmedAmount < 0) {
        setReviewError('Enter a valid amount received.');
        return;
      }
      const amountDiffers = Math.abs(confirmedAmount - reviewModal.invoiceAmount) > 0.001;
      if (amountDiffers && !reviewNotes.trim()) {
        setReviewError('Add a short note when the confirmed amount differs from the invoice.');
        return;
      }
      setConfirmingPaymentId(reviewModal.paymentId);
      try {
        await api.confirmPayment(reviewModal.paymentId, {
          confirmedAmount,
          varianceNotes: amountDiffers ? reviewNotes.trim() : undefined,
        });
        setReviewModal(null);
        setModalState({
          isOpen: true,
          title: 'Payment Confirmed',
          message: 'Payment approved. Only the confirmed amount counts toward collections and balance. A receipt email was sent.',
          type: 'success',
        });
        if (onDataChange) await onDataChange();
      } catch (error) {
        setReviewError(error instanceof Error ? error.message : 'Failed to confirm payment');
      } finally {
        setConfirmingPaymentId(null);
      }
      return;
    }

    if (!reviewReason.trim()) {
      setReviewError('Enter a reason for rejecting this proof.');
      return;
    }
    setConfirmingPaymentId(reviewModal.paymentId);
    try {
      await api.rejectPaymentProof(reviewModal.paymentId, reviewReason.trim());
      setReviewModal(null);
      setModalState({
        isOpen: true,
        title: 'Proof Rejected',
        message: 'The tenant was notified. They can upload a clearer proof.',
        type: 'info',
      });
      if (onDataChange) await onDataChange();
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : 'Failed to reject proof');
    } finally {
      setConfirmingPaymentId(null);
    }
  };

  const handleRecordPayment = async () => {
    if (!selectedTenantId || !amount) return;
    const paymentAmount = Number(amount);
    if (Number.isNaN(paymentAmount) || paymentAmount <= 0) {
      setModalState({
        isOpen: true,
        title: 'Validation Error',
        message: 'Please enter a valid positive amount.',
        type: 'error',
      });
      return;
    }

    setIsRecordingPayment(true);
    try {
      const newPayment: Partial<Payment> = {
        tenantId: selectedTenantId,
        amount: paymentAmount,
        date: new Date().toISOString().split('T')[0],
        status: 'Paid',
        type: 'Rent',
        method: recordMethod as Payment['method'],
        reference: recordReference.trim() || undefined,
      };

      await api.createPayment(newPayment);

      const tenantName = tenantsMap[selectedTenantId]?.name ?? 'tenant';
      setShowRecordPayment(false);
      setRecordMethod('Check');
      setRecordReference('');
      resetForms();
      setModalState({
        isOpen: true,
        title: 'Payment Recorded',
        message: `$${paymentAmount.toLocaleString()} recorded for ${tenantName}. Receipt email is being sent.`,
        type: 'success',
      });

      if (onDataChange) {
        void onDataChange().catch((err) => console.error('Refresh after record payment failed:', err));
      }
    } catch (error) {
      console.error('Error recording payment:', error);
      setModalState({
        isOpen: true,
        title: 'Payment Error',
        message: error instanceof Error ? error.message : 'Failed to record payment',
        type: 'error',
      });
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const handleAddAdjustmentToList = (chargeOrCredit: 'Charge' | 'Waive') => {
    if (!selectedTenantId || !adjustmentAmount) {
      setModalState({
        isOpen: true,
        title: 'Validation Error',
        message: 'Please enter an amount for the adjustment.',
        type: 'error',
      });
      return;
    }
    const adjustmentValue = parseFloat(adjustmentAmount);
    if (isNaN(adjustmentValue) || adjustmentValue <= 0) {
      setModalState({
        isOpen: true,
        title: 'Validation Error',
        message: 'Please enter a valid positive amount.',
        type: 'error',
      });
      return;
    }
    setPendingAdjustments(prev => [...prev, { adjustmentType, amount: adjustmentValue, chargeOrCredit }]);
    setAdjustmentAmount('');
  };

  const handleRemovePendingAdjustment = (index: number) => {
    setPendingAdjustments(prev => prev.filter((_, i) => i !== index));
  };

  const handleApplyAllAdjustments = async () => {
    if (!selectedTenantId || pendingAdjustments.length === 0) {
      setModalState({
        isOpen: true,
        title: 'Validation Error',
        message: 'Add at least one charge or credit before applying.',
        type: 'error',
      });
      return;
    }
    const currentTenant = initialTenants.find(t => t.id === selectedTenantId);
    if (!currentTenant) {
      setModalState({ isOpen: true, title: 'Error', message: 'Tenant not found', type: 'error' });
      return;
    }
    const backendTypeMap: Record<string, Payment['type']> = {
      'Late Fee (Charge)': 'Late Fee',
      'Maintenance Charge': 'Late Fee',
      'Waive Fee (Credit)': 'Rent',
      'Security Deposit Return': 'Deposit',
      'Deposit Return': 'Deposit',
    };
    const count = pendingAdjustments.length;
    setIsApplyingAdjustments(true);
    try {
      for (const item of pendingAdjustments) {
        const backendType = backendTypeMap[item.adjustmentType] ?? 'Rent';
        await api.createPayment({
          tenantId: selectedTenantId,
          amount: item.amount,
          date: new Date().toISOString().split('T')[0],
          status: item.chargeOrCredit === 'Charge' ? 'Pending' : 'Paid',
          type: backendType,
          method: 'Adjustment',
          reference: `Adjustment: ${item.adjustmentType}`,
        });
      }
      if (onDataChange) await onDataChange();
      setShowAdjustment(false);
      setPendingAdjustments([]);
      resetForms();
      setModalState({
        isOpen: true,
        title: 'Adjustments Applied',
        message: `${count} adjustment(s) applied successfully. Balance has been updated.`,
        type: 'success',
      });
    } catch (error) {
      setModalState({
        isOpen: true,
        title: 'Adjustment Error',
        message: error instanceof Error ? error.message : 'Failed to apply adjustments',
        type: 'error',
      });
    } finally {
      setIsApplyingAdjustments(false);
    }
  };

  const handleReceipt = async (paymentId: string) => {
    try {
      const result = await api.sendPaymentReceipt(paymentId);
      setModalState({
        isOpen: true,
        title: result.receipt_email_sent === false ? 'Receipt Email Not Sent' : 'Receipt Sent',
        message: result.receipt_email_sent === false
          ? 'Receipt email could not be sent to the resident. Please check email configuration (e.g. SendGrid API key and from-address).'
          : 'Receipt email sent successfully to tenant!',
        type: result.receipt_email_sent === false ? 'info' : 'success',
      });
    } catch (error) {
      console.error('Error sending receipt:', error);
      setModalState({
        isOpen: true,
        title: 'Send Receipt Error',
        message: error instanceof Error ? error.message : 'Failed to send receipt email',
        type: 'error',
      });
    }
  };

  const handleViewDownloadInvoice = async (invoice: Invoice) => {
    try {
      const blob = await api.downloadPaymentDocument(String(invoice.id));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `invoice-${invoice.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      setModalState({
        isOpen: true,
        title: 'Invoice Download Failed',
        message: error instanceof Error ? error.message : 'Could not download invoice PDF',
        type: 'error',
      });
    }
  };

  const handleDownloadPaymentPdf = async (paymentId: string, status: string) => {
    try {
      const blob = await api.downloadPaymentDocument(paymentId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${status === 'Paid' ? 'receipt' : 'invoice'}-${paymentId}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      setModalState({
        isOpen: true,
        title: 'Download Failed',
        message: error instanceof Error ? error.message : 'Could not download PDF',
        type: 'error',
      });
    }
  };

  const handleSendNotice = async () => {
    if (!selectedTenantId || !selectedNoticeType) return;
    
    setIsSendingNotice(true);
    try {
      const response = await api.generateLegalNotice(selectedTenantId, selectedNoticeType);
      setModalState({
        isOpen: true,
        title: response.notice_email_sent === false ? 'Notice Created, Email Not Sent' : 'Notice Sent',
        message: response.notice_email_sent === false
          ? `Notice was created (Document ID: ${response.id}) but the email could not be delivered to the resident. Please check email configuration (e.g. SendGrid API key and from-address).`
          : `Notice sent successfully to tenant! Document ID: ${response.id}`,
        type: response.notice_email_sent === false ? 'info' : 'success',
      });
      setShowSendNotice(false);
      resetForms();
    } catch (error) {
      console.error('Error sending notice:', error);
      setModalState({
        isOpen: true,
        title: 'Send Notice Error',
        message: error instanceof Error ? error.message : 'Failed to send notice',
        type: 'error',
      });
    } finally {
      setIsSendingNotice(false);
    }
  };

  const resetForms = () => {
    setSelectedTenantId('');
    setAmount('');
    setDescription('');
    setAdjustmentType('Late Fee (Charge)');
    setAdjustmentAmount('');
    setPendingAdjustments([]);
  };

  const closeAdjustmentModal = () => {
    setShowAdjustment(false);
    setPendingAdjustments([]);
  };

  // Debug: Log when tenants prop changes
  useEffect(() => {
    console.log('PaymentsView - Tenants updated:', initialTenants.length, 'tenants');
    console.log('PaymentsView - Overdue tenants:', overdueTenants.length);
  }, [initialTenants]);

  useEffect(() => {
    let cancelled = false;
    api.getRentAging()
      .then((data) => { if (!cancelled) setAging(data); })
      .catch((e) => { if (!cancelled) setAgingError(e instanceof Error ? e.message : 'Aging unavailable'); });
    return () => { cancelled = true; };
  }, [initialTenants, initialPayments]);

  const loadEmailLogs = async (failedOnly = emailFailedOnly) => {
    try {
      const rows = await api.getEmailLogs(failedOnly);
      setEmailLogs(rows);
      setEmailLogsError(null);
    } catch (e) {
      setEmailLogsError(e instanceof Error ? e.message : 'Could not load email logs');
    }
  };

  useEffect(() => {
    if (activeTab !== 'email-logs') return;
    loadEmailLogs(emailFailedOnly);
  }, [activeTab, emailFailedOnly]);

  useEffect(() => {
    let cancelled = false;
    api.getFinanceSettings()
      .then((data) => {
        if (!cancelled) setFinanceAutoBilling(Boolean(data.auto_rent_charges));
      })
      .catch(() => {
        if (!cancelled) setFinanceAutoBilling(null);
      });
    return () => { cancelled = true; };
  }, []);

  const handleExportAging = async () => {
    setIsExporting(true);
    try {
      await api.downloadRentAgingCsv();
    } catch (e) {
      setModalState({
        isOpen: true,
        title: 'Export failed',
        message: e instanceof Error ? e.message : 'Could not export aging CSV',
        type: 'error',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportLedger = async () => {
    setIsExporting(true);
    try {
      await api.downloadPaymentsLedgerCsv({
        from: exportFrom || undefined,
        to: exportTo || undefined,
      });
    } catch (e) {
      setModalState({
        isOpen: true,
        title: 'Export failed',
        message: e instanceof Error ? e.message : 'Could not export payments CSV',
        type: 'error',
      });
    } finally {
      setIsExporting(false);
    }
  };

  const handleRetryEmail = async (id: string | number) => {
    setRetryingEmailId(String(id));
    try {
      const res = await api.retryEmailLog(id);
      setModalState({
        isOpen: true,
        title: 'Retry sent',
        message: res.message || 'Retry attempted. Refresh the log list for the new result.',
        type: 'success',
      });
      await loadEmailLogs(emailFailedOnly);
    } catch (e) {
      setModalState({
        isOpen: true,
        title: 'Retry failed',
        message: e instanceof Error ? e.message : 'Could not retry email',
        type: 'error',
      });
    } finally {
      setRetryingEmailId(null);
    }
  };

  const failedEmailCount = emailLogs.filter((r) => r.status === 'failed').length;

  return (
    <div className="space-y-4 sm:space-y-6 animate-fade-in px-0.5 sm:px-0">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div className="min-w-0">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-800 break-words">Rent & Payments</h2>
          <p className="text-slate-500 text-sm sm:text-base">Manage invoices, transactions, and financial reporting.</p>
        </div>
        <div className="flex flex-wrap gap-2 w-full md:w-auto shrink-0">
          <button 
            onClick={() => setShowRecordPayment(true)}
            className="flex-1 basis-full min-[360px]:basis-0 sm:flex-none whitespace-nowrap flex items-center justify-center px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium shadow-sm min-h-[44px]"
          >
            <Wallet className="w-4 h-4 mr-2" /> Record Payment
          </button>
          <button 
            onClick={() => setShowCreateInvoice(true)}
            className="flex-1 basis-full min-[360px]:basis-0 sm:flex-none whitespace-nowrap flex items-center justify-center px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium shadow-sm min-h-[44px]"
          >
            <Plus className="w-4 h-4 mr-2" /> Create Invoice
          </button>
        </div>
      </div>

      {financeAutoBilling !== null && (
        <div className={`rounded-xl border px-4 py-3 text-sm ${financeAutoBilling ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
          <strong>
            {financeAutoBilling ? 'Monthly auto-billing is on.' : 'Monthly auto-billing is off.'}
          </strong>
        </div>
      )}

      {(aging || agingError) && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wide">Receivables aging</h3>
              <p className="text-xs text-slate-500">
                Open balances by age{aging?.as_of ? ` · as of ${aging.as_of}` : ''}
                {aging ? ` · ${aging.total_count} tenants · $${Number(aging.total_amount || 0).toLocaleString()}` : ''}
              </p>
            </div>
            <button
              type="button"
              onClick={handleExportAging}
              disabled={isExporting || !aging}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 min-h-[40px] disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              Export aging CSV
            </button>
          </div>
          {agingError && <p className="text-sm text-rose-600">{agingError}</p>}
          {aging?.buckets && (
            <div className="grid grid-cols-1 min-[360px]:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
              {Object.entries(aging.buckets).map(([key, bucket]: [string, any]) => (
                <div key={key} className="rounded-lg border border-slate-100 bg-slate-50/80 p-3 min-w-0">
                  <p className="text-[11px] font-semibold uppercase text-slate-500">{bucket.label}</p>
                  <p className="text-base sm:text-lg font-bold text-slate-900 mt-1 tabular-nums break-words">${Number(bucket.amount || 0).toLocaleString()}</p>
                  <p className="text-xs text-slate-500">{bucket.count} tenant{bucket.count === 1 ? '' : 's'}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Stats Grid */}
      <div className="grid grid-cols-1 min-[360px]:grid-cols-2 md:grid-cols-3 gap-2.5 sm:gap-4 lg:gap-6">
        <div className="bg-white p-3.5 sm:p-6 rounded-xl shadow-sm border border-slate-200 min-w-0 last:min-[360px]:max-md:col-span-2">
           <div className="flex justify-between items-start gap-2 mb-2">
              <div className="p-2 bg-emerald-50 text-emerald-600 rounded-lg flex-shrink-0">
                 <DollarSign className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <span className="text-[10px] sm:text-xs font-medium truncate min-w-0 bg-emerald-100 text-emerald-700 px-2 py-1 rounded">This Month</span>
           </div>
           <p className="text-slate-600 text-xs sm:text-sm font-medium truncate">Collected Revenue</p>
           <h3 className="text-xl sm:text-3xl font-bold text-slate-800 tabular-nums break-words">${totalCollected.toLocaleString()}</h3>
        </div>

        <div className="bg-white p-3.5 sm:p-6 rounded-xl shadow-sm border border-slate-200 min-w-0 last:min-[360px]:max-md:col-span-2">
           <div className="flex justify-between items-start gap-2 mb-2">
              <div className="p-2 bg-rose-50 text-rose-600 rounded-lg flex-shrink-0">
                 <AlertCircle className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <span className="text-[10px] sm:text-xs font-medium truncate min-w-0 bg-rose-100 text-rose-700 px-2 py-1 rounded">{overdueTenants.length} Tenants</span>
           </div>
           <p className="text-slate-600 text-xs sm:text-sm font-medium truncate">Total Overdue</p>
           <h3 className="text-xl sm:text-3xl font-bold text-slate-800 tabular-nums break-words">${totalOverdue.toLocaleString()}</h3>
        </div>

        <div className="bg-white p-3.5 sm:p-6 rounded-xl shadow-sm border border-slate-200 min-w-0 last:min-[360px]:max-md:col-span-2">
           <div className="flex justify-between items-start gap-2 mb-2">
              <div className="p-2 bg-blue-50 text-blue-600 rounded-lg flex-shrink-0">
                 <CreditCard className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <span className="text-[10px] sm:text-xs font-medium truncate min-w-0 bg-blue-100 text-blue-700 px-2 py-1 rounded">Auto-Pay Active</span>
           </div>
           <p className="text-slate-600 text-xs sm:text-sm font-medium truncate">Projection</p>
           <h3 className="text-xl sm:text-3xl font-bold text-slate-800 tabular-nums break-words">${projectedRevenue.toLocaleString()}</h3>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="border-b border-slate-200 overflow-x-auto -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <nav className="-mb-px flex gap-3 sm:gap-6 lg:gap-8 min-w-max pr-2">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'invoices', label: 'Invoices' },
            { id: 'transactions', label: 'Transactions' },
            { id: 'pending-proof', label: 'Proof queue', badge: pendingPaymentsWithProof.length },
            { id: 'email-logs', label: 'Email log', badge: activeTab === 'email-logs' ? failedEmailCount : undefined },
          ].map(({ id, label, badge }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id as any)}
              className={`
                whitespace-nowrap py-3 sm:py-4 px-1 border-b-2 font-medium text-sm min-h-[44px]
                ${activeTab === id
                  ? 'border-indigo-500 text-indigo-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700 hover:border-slate-300'}
              `}
            >
              {label}
              {badge !== undefined && badge > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 bg-amber-100 text-amber-700 text-xs font-bold rounded-full">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {/* Content Areas */}
      <div className="min-h-[400px]">
        
        {/* 1. OVERVIEW TAB */}
        {activeTab === 'overview' && (
           <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 sm:gap-6 animate-fade-in">
              {pendingPaymentsWithProof.length > 0 && (
                <div className="lg:col-span-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-amber-950">
                      {pendingPaymentsWithProof.length} payment{pendingPaymentsWithProof.length === 1 ? '' : 's'} waiting for proof review
                    </p>
                    <p className="text-xs text-amber-900 mt-0.5">
                      Tenants uploaded Zelle/cash proof — confirm or reject so balances update.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('pending-proof')}
                    className="shrink-0 px-3 py-2 text-xs font-bold rounded-lg bg-amber-600 text-white hover:bg-amber-700 min-h-[40px]"
                  >
                    Open proof queue
                  </button>
                </div>
              )}
              <div className="xl:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden min-w-0">
                 <div className="p-4 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                    <h3 className="font-bold text-slate-800">Attention Needed</h3>
                 </div>
                 {/* Mobile: Card layout */}
                 <div className="md:hidden divide-y divide-slate-100">
                    {overdueTenants.length === 0 ? (
                      <div className="p-6 text-center text-slate-400">All caught up! No overdue balances.</div>
                    ) : (
                      overdueTenants.map(t => (
                        <div key={t.id} className="p-4 sm:p-5 flex flex-col gap-3 hover:bg-slate-50/50">
                          <div className="flex flex-col gap-1 min-w-0">
                            <p className="font-semibold text-slate-800 truncate">{t.name}</p>
                            <p className="text-sm text-slate-600 truncate">{t.propertyUnit}</p>
                            <p className="text-rose-600 font-bold text-lg">${t.balance.toLocaleString()}</p>
                          </div>
                          <div className="flex gap-2 flex-wrap">
                            <button 
                              onClick={() => { setSelectedTenantId(t.id); setShowAdjustment(true); }}
                              className="flex-1 min-w-[100px] py-2.5 text-indigo-600 hover:text-indigo-800 text-sm font-bold hover:bg-indigo-50 rounded-lg border border-indigo-200 transition-colors"
                            >
                              Adjust
                            </button>
                            <button 
                              onClick={() => { setSelectedTenantId(t.id); setShowSendNotice(true); }}
                              className="flex-1 min-w-[100px] py-2.5 text-rose-600 hover:text-rose-800 text-sm font-bold hover:bg-rose-50 rounded-lg border border-rose-200 transition-colors"
                            >
                              Send Notice
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                 </div>
                 {/* Desktop: Table layout */}
                 <div className="hidden md:block overflow-x-auto">
                    <table className="w-full text-sm text-left min-w-[500px]">
                       <thead className="bg-white text-slate-500 border-b border-slate-100">
                          <tr>
                             <th className="px-4 lg:px-6 py-3 font-medium">Tenant</th>
                             <th className="px-4 lg:px-6 py-3 font-medium">Unit</th>
                             <th className="px-4 lg:px-6 py-3 font-medium">Balance</th>
                             <th className="px-4 lg:px-6 py-3 font-medium text-right">Action</th>
                          </tr>
                       </thead>
                       <tbody className="divide-y divide-slate-100">
                          {overdueTenants.map(t => (
                             <tr key={t.id} className="hover:bg-slate-50">
                                <td className="px-4 lg:px-6 py-4 font-medium text-slate-800">{t.name}</td>
                                <td className="px-4 lg:px-6 py-4 text-slate-600">{t.propertyUnit}</td>
                                <td className="px-4 lg:px-6 py-4 text-rose-600 font-bold">${t.balance.toLocaleString()}</td>
                                <td className="px-4 lg:px-6 py-4 text-right">
                                   <div className="flex justify-end gap-2 flex-wrap">
                                      <button 
                                        onClick={() => { setSelectedTenantId(t.id); setShowAdjustment(true); }}
                                        className="text-indigo-600 hover:text-indigo-800 text-xs font-bold px-3 py-1.5 min-h-[36px] hover:bg-indigo-50 rounded"
                                      >
                                        Adjust
                                      </button>
                                      <button 
                                        onClick={() => { setSelectedTenantId(t.id); setShowSendNotice(true); }}
                                        className="text-rose-600 hover:text-rose-800 text-xs font-bold px-3 py-1.5 min-h-[36px] hover:bg-rose-50 rounded border border-rose-200"
                                      >
                                        Send Notice
                                      </button>
                                   </div>
                                </td>
                             </tr>
                          ))}
                          {overdueTenants.length === 0 && (
                             <tr><td colSpan={4} className="p-6 text-center text-slate-400">All caught up! No overdue balances.</td></tr>
                          )}
                       </tbody>
                    </table>
                 </div>
              </div>

              <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-6 min-w-0">
                 <h3 className="font-bold text-slate-800 mb-4">Recent Activity</h3>
                 <div className="space-y-4">
                    {recentActivity.map((p) => {
                      const awaitingApproval =
                        (p.status === 'Pending' || p.status === 'Overdue')
                        && Boolean(
                          p.hasProof
                          || (p.proofOfPaymentFiles?.length ?? 0) > 0
                          || p.reviewLabel === 'under_review',
                        );
                      const isPaid = p.status === 'Paid';
                      return (
                       <div key={p.id} className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                             <div className={`p-2 rounded-full ${isPaid ? 'bg-emerald-100 text-emerald-600' : awaitingApproval ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>
                                {isPaid ? <ArrowDownLeft className="w-4 h-4"/> : <AlertCircle className="w-4 h-4"/>}
                             </div>
                             <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-800 truncate">{paymentTenantName(p)}</p>
                                <p className="text-xs text-slate-500">
                                  {formatDateMMDDYYYY(p.date)} • {p.type}
                                  {awaitingApproval ? ' • Awaiting approval' : isPaid ? '' : ` • ${p.status}`}
                                </p>
                             </div>
                          </div>
                          <span className={`font-bold tabular-nums flex-shrink-0 ${isPaid ? 'text-emerald-700' : 'text-slate-500'}`}>
                            {isPaid ? `+$${p.amount}` : `$${p.amount}`}
                          </span>
                       </div>
                      );
                    })}
                 </div>
                 <button onClick={() => setActiveTab('transactions')} className="w-full mt-6 py-2 text-sm text-indigo-600 font-medium hover:bg-indigo-50 rounded-lg transition-colors">
                    View All Transactions
                 </button>
              </div>
           </div>
        )}

        {/* 2. INVOICES TAB */}
        {activeTab === 'invoices' && (
           <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in">
              <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4 bg-slate-50">
                 <div className="relative w-full sm:flex-1 sm:max-w-md">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                    <input 
                       type="text" 
                       placeholder="Search by invoice # or tenant..."
                       value={searchTerm}
                       onChange={(e) => setSearchTerm(e.target.value)}
                       className="w-full pl-10 pr-4 py-2 bg-white border border-slate-300 rounded-lg focus:ring-2 focus:ring-indigo-500 text-slate-900 placeholder-slate-500"
                    />
                 </div>
                 <div className="flex items-center gap-2">
                    <Filter className="w-4 h-4 text-slate-400" />
                    <select className="border-none bg-transparent text-sm font-medium text-slate-600 focus:ring-0 min-h-[40px]">
                       <option>All Statuses</option>
                       <option>Paid</option>
                       <option>Overdue</option>
                       <option>Pending</option>
                    </select>
                 </div>
              </div>
              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-slate-100">
                 {invoices.map((inv) => (
                    <div key={inv.id} className="p-4 space-y-2.5">
                       <div className="flex justify-between gap-3">
                          <div className="min-w-0">
                             <p className="font-semibold text-slate-800 truncate">{tenantsMap[inv.tenantId]?.name}</p>
                             <p className="text-xs text-slate-500 break-words">{inv.period} · Due {formatDateMMDDYYYY(inv.dueDate)}</p>
                             <p className="text-[11px] text-slate-400 font-mono truncate">{inv.id}</p>
                          </div>
                          <div className="text-right shrink-0">
                             <p className="font-bold text-slate-800 tabular-nums">${inv.amount}</p>
                             <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-medium
                                ${inv.status === 'Paid' ? 'bg-emerald-100 text-emerald-700' : 
                                  inv.status === 'Overdue' ? 'bg-rose-100 text-rose-700' : 
                                  'bg-amber-100 text-amber-700'}`}>
                                {inv.status}
                             </span>
                          </div>
                       </div>
                       <button 
                         onClick={() => handleViewDownloadInvoice(inv)}
                         className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 text-indigo-600 text-xs font-medium border border-indigo-200 rounded-lg hover:bg-indigo-50"
                       >
                          <Download className="w-4 h-4" />
                          View/Download
                       </button>
                    </div>
                 ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm text-left">
                 <thead className="bg-white text-slate-500 border-b border-slate-100">
                    <tr>
                       <th className="px-6 py-3 font-medium">Invoice ID</th>
                       <th className="px-6 py-3 font-medium">Tenant</th>
                       <th className="px-6 py-3 font-medium">Period</th>
                       <th className="px-6 py-3 font-medium">Due Date</th>
                       <th className="px-6 py-3 font-medium">Amount</th>
                       <th className="px-6 py-3 font-medium">Status</th>
                       <th className="px-6 py-3 font-medium text-right">Actions</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-100">
                    {invoices.map((inv) => (
                       <tr key={inv.id} className="hover:bg-slate-50">
                          <td className="px-6 py-4 text-slate-500 font-mono text-xs">{inv.id}</td>
                          <td className="px-6 py-4 font-medium text-slate-800">{tenantsMap[inv.tenantId]?.name}</td>
                          <td className="px-6 py-4 text-slate-600">{inv.period}</td>
                          <td className="px-6 py-4 text-slate-600">{formatDateMMDDYYYY(inv.dueDate)}</td>
                          <td className="px-6 py-4 font-bold text-slate-800">${inv.amount}</td>
                          <td className="px-6 py-4">
                             <span className={`px-2.5 py-0.5 rounded-full text-xs font-medium
                                ${inv.status === 'Paid' ? 'bg-emerald-100 text-emerald-700' : 
                                  inv.status === 'Overdue' ? 'bg-rose-100 text-rose-700' : 
                                  'bg-amber-100 text-amber-700'}`}>
                                {inv.status}
                             </span>
                          </td>
                          <td className="px-6 py-4 text-right">
                             <button 
                               onClick={() => handleViewDownloadInvoice(inv)}
                               className="flex items-center gap-1 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 px-3 py-1.5 min-h-10 lg:min-h-0 rounded transition-colors text-xs font-medium"
                             >
                                <Download className="w-4 h-4" />
                                View/Download
                             </button>
                          </td>
                       </tr>
                    ))}
                 </tbody>
              </table>
              </div>
           </div>
        )}

        {/* 3. TRANSACTIONS TAB */}
        {activeTab === 'transactions' && (
           <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in">
               <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
                  <div className="min-w-0">
                    <h3 className="font-bold text-slate-800">Payment Ledger</h3>
                    <p className="text-xs text-slate-500 mt-0.5">Export uses confirmed amounts for Paid rows.</p>
                  </div>
                  <div className="flex flex-col sm:flex-row flex-wrap gap-2 w-full sm:w-auto">
                    <label className="text-xs text-slate-600 flex flex-col gap-1 flex-1 min-w-0 sm:flex-none">
                      From
                      <input type="date" value={exportFrom} onChange={(e) => setExportFrom(e.target.value)} className="w-full min-w-0 border border-slate-300 rounded-lg px-2 py-2 text-sm min-h-[40px]" />
                    </label>
                    <label className="text-xs text-slate-600 flex flex-col gap-1 flex-1 min-w-0 sm:flex-none">
                      To
                      <input type="date" value={exportTo} onChange={(e) => setExportTo(e.target.value)} className="w-full min-w-0 border border-slate-300 rounded-lg px-2 py-2 text-sm min-h-[40px]" />
                    </label>
                    <button
                      type="button"
                      onClick={handleExportLedger}
                      disabled={isExporting}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 min-h-[40px] disabled:opacity-50"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export CSV
                    </button>
                  </div>
               </div>
               {/* Mobile cards */}
               <div className="md:hidden divide-y divide-slate-100">
                 {initialPayments.map((pay) => (
                   <div key={pay.id} className="p-4 space-y-2">
                     <div className="flex justify-between gap-2">
                       <div className="min-w-0">
                         <p className="font-semibold text-slate-800 truncate">{paymentTenantName(pay)}</p>
                         <p className="text-xs text-slate-500 break-words">{formatDateMMDDYYYY(pay.date)} · {pay.type}</p>
                       </div>
                       <div className="text-right shrink-0">
                         <p className="font-bold text-slate-800 tabular-nums">${pay.amount}</p>
                         {(() => {
                           const st = paymentStatusDisplay(pay);
                           return (
                             <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${paymentStatusPillClass(st.tone)}`}>
                               {st.label}
                             </span>
                           );
                         })()}
                       </div>
                     </div>
                     <div className="flex flex-col gap-1.5">
                       <button
                         type="button"
                         onClick={() => handleDownloadPaymentPdf(pay.id, pay.status)}
                         className="w-full min-h-[40px] text-slate-700 text-xs font-medium border border-slate-200 rounded-lg"
                       >
                         Download {pay.status === 'Paid' ? 'receipt' : 'invoice'} PDF
                       </button>
                       {pay.status === 'Paid' && (
                         <button onClick={() => handleReceipt(pay.id)} className="w-full min-h-[40px] text-indigo-600 text-xs font-medium border border-indigo-200 rounded-lg">
                           Email receipt
                         </button>
                       )}
                     </div>
                   </div>
                 ))}
               </div>
               <div className="hidden md:block overflow-x-auto">
               <table className="w-full min-w-[900px] text-sm text-left">
                 <thead className="bg-white text-slate-500 border-b border-slate-100">
                    <tr>
                       <th className="px-4 py-3 font-medium">Date</th>
                       <th className="px-4 py-3 font-medium">Tenant</th>
                       <th className="px-4 py-3 font-medium">Type</th>
                       <th className="px-4 py-3 font-medium">Invoice</th>
                       <th className="px-4 py-3 font-medium">Confirmed</th>
                       <th className="px-4 py-3 font-medium">Status</th>
                       <th className="px-4 py-3 font-medium">Confirmed by</th>
                       <th className="px-4 py-3 font-medium">Receipt</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-100">
                    {initialPayments.map((pay) => (
                       <tr key={pay.id} className="hover:bg-slate-50">
                          <td className="px-4 py-4 text-slate-600 whitespace-nowrap">{formatDateMMDDYYYY(pay.date)}</td>
                          <td className="px-4 py-4 font-medium text-slate-800">{paymentTenantName(pay)}</td>
                          <td className="px-4 py-4 text-slate-600">{pay.type}</td>
                          <td className="px-4 py-4 text-slate-700 tabular-nums">${pay.amount}</td>
                          <td className="px-4 py-4 font-bold text-emerald-700 tabular-nums">
                            {pay.status === 'Paid'
                              ? `$${pay.confirmedAmount != null ? pay.confirmedAmount : pay.amount}`
                              : '—'}
                          </td>
                          <td className="px-4 py-4">
                            {(() => {
                              const st = paymentStatusDisplay(pay);
                              return (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-xs font-semibold ${paymentStatusPillClass(st.tone)}`}
                                  title={st.detail || undefined}
                                >
                                  {st.label}
                                </span>
                              );
                            })()}
                            {pay.varianceNotes ? (
                              <p className="text-[11px] text-slate-500 mt-1 max-w-[12rem] truncate" title={pay.varianceNotes}>{pay.varianceNotes}</p>
                            ) : null}
                            {pay.rejectionReason ? (
                              <p className="text-[11px] text-rose-600 mt-1 max-w-[12rem] truncate" title={pay.rejectionReason}>{pay.rejectionReason}</p>
                            ) : null}
                          </td>
                          <td className="px-4 py-4 text-xs text-slate-600">
                            {pay.confirmedByName || '—'}
                            {pay.confirmedAt ? (
                              <div className="text-slate-400">{formatDateMMDDYYYY(pay.confirmedAt)}</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-4">
                             <div className="flex flex-col items-start gap-1">
                               <button
                                 type="button"
                                 onClick={() => handleDownloadPaymentPdf(pay.id, pay.status)}
                                 className="flex items-center text-slate-700 hover:text-slate-900 hover:bg-slate-50 px-2 py-1 min-h-10 lg:min-h-0 rounded transition-colors text-xs font-medium"
                               >
                                 <Download className="w-3 h-3 mr-1" /> PDF
                               </button>
                               {pay.status === 'Paid' ? (
                                 <button onClick={() => handleReceipt(pay.id)} className="flex items-center text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 px-2 py-1 min-h-10 lg:min-h-0 rounded transition-colors text-xs font-medium">
                                    <Mail className="w-3 h-3 mr-1" /> Email
                                 </button>
                               ) : null}
                             </div>
                          </td>
                       </tr>
                    ))}
                 </tbody>
              </table>
              </div>
           </div>
        )}

        {/* 4. PENDING PROOF TAB */}
        {activeTab === 'pending-proof' && (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in">
               <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h3 className="font-bold text-slate-800">Proof queue</h3>
                    <p className="text-sm text-slate-600 mt-1">
                      Status: <span className="font-semibold text-amber-800">Under review</span> until you confirm
                      (updates balance) or reject (tenant can re-upload).
                    </p>
                  </div>
                  {pendingPaymentsWithProof.length > 0 && (
                    <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-900 self-start">
                      {pendingPaymentsWithProof.length} waiting
                    </span>
                  )}
               </div>
               {pendingPaymentsWithProof.length === 0 ? (
                 <div className="p-12 text-center text-slate-500">
                   Queue clear. New uploads from residents appear here as <strong>Under review</strong>.
                 </div>
               ) : (
               <>
              <div className="md:hidden divide-y divide-slate-100">
                {pendingPaymentsWithProof.map((pay) => {
                  const st = paymentStatusDisplay(pay);
                  return (
                  <div key={pay.id} className="p-4 space-y-3">
                    <div className="flex justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 truncate">{paymentTenantName(pay)}</p>
                        <p className="text-xs text-slate-500 break-words">
                          {pay.tenantPropertyUnit || tenantsMap[String(pay.tenantId)]?.propertyUnit || 'Unit TBD'}
                          {' · '}{formatDateMMDDYYYY(pay.date)} · {pay.method} · {pay.type}
                        </p>
                        <span className={`inline-flex mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${paymentStatusPillClass(st.tone)}`}>
                          {st.label}
                        </span>
                      </div>
                      <p className="font-bold text-slate-900 shrink-0">${pay.amount}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {pay.proofOfPaymentFiles?.map((file: any, idx: number) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => openProofPreview(pay, file)}
                          className="inline-flex items-center gap-1 text-indigo-600 bg-indigo-50 px-2.5 py-1.5 rounded text-xs font-medium min-h-[40px] max-w-full min-w-0"
                        >
                          <Eye className="w-3.5 h-3.5 flex-shrink-0" />
                          <span className="truncate">{file.filename || 'Proof'}</span>
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => openConfirmReview(pay.id)}
                        disabled={confirmingPaymentId === pay.id}
                        className="flex-1 min-w-[8rem] min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-xs font-bold disabled:opacity-50"
                      >
                        {confirmingPaymentId === pay.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                        Confirm received
                      </button>
                      <button
                        onClick={() => openRejectReview(pay.id)}
                        disabled={confirmingPaymentId === pay.id}
                        className="flex-1 min-w-[8rem] min-h-[44px] inline-flex items-center justify-center gap-1.5 bg-white border border-red-300 text-red-700 hover:bg-red-50 px-3 py-2 rounded-lg text-xs font-bold disabled:opacity-50"
                      >
                        Reject proof
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm text-left">
                 <thead className="bg-white text-slate-500 border-b border-slate-100">
                    <tr>
                       <th className="px-6 py-3 font-medium">Date</th>
                       <th className="px-6 py-3 font-medium">Tenant / unit</th>
                       <th className="px-6 py-3 font-medium">Status</th>
                       <th className="px-6 py-3 font-medium">Method</th>
                       <th className="px-6 py-3 font-medium">Type</th>
                       <th className="px-6 py-3 font-medium">Amount</th>
                       <th className="px-6 py-3 font-medium">Proof</th>
                       <th className="px-6 py-3 font-medium text-right">Action</th>
                    </tr>
                 </thead>
                 <tbody className="divide-y divide-slate-100">
                    {pendingPaymentsWithProof.map((pay) => {
                      const st = paymentStatusDisplay(pay);
                      return (
                       <tr key={pay.id} className="hover:bg-slate-50">
                          <td className="px-6 py-4 text-slate-600">{formatDateMMDDYYYY(pay.date)}</td>
                          <td className="px-6 py-4">
                            <p className="font-medium text-slate-800">{paymentTenantName(pay)}</p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {pay.tenantPropertyUnit || tenantsMap[String(pay.tenantId)]?.propertyUnit || 'Unit TBD'}
                            </p>
                          </td>
                          <td className="px-6 py-4">
                            <span className={`inline-flex px-2.5 py-1 rounded-full text-xs font-bold ${paymentStatusPillClass(st.tone)}`}>
                              {st.label}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-slate-600">{pay.method}</td>
                          <td className="px-6 py-4">
                            <span className={`text-xs font-bold px-2 py-0.5 rounded ${pay.type === 'Deposit' ? 'bg-indigo-100 text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
                              {pay.type}
                            </span>
                          </td>
                          <td className="px-6 py-4 font-bold text-slate-800">${pay.amount}</td>
                          <td className="px-6 py-4">
                             <div className="flex flex-wrap gap-2">
                               {pay.proofOfPaymentFiles?.map((file: any, idx: number) => (
                                 <div key={idx} className="flex items-center gap-1.5">
                                   <button
                                     type="button"
                                     onClick={() => openProofPreview(pay, file)}
                                     className="inline-flex items-center gap-1 text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 px-2 py-1 rounded text-xs font-medium"
                                     title="Preview"
                                   >
                                     <Eye className="w-3.5 h-3.5" />
                                     {file.filename || 'Proof'}
                                   </button>
                                   <a
                                     href={getProofUrl(file)}
                                     target="_blank"
                                     rel="noopener noreferrer"
                                     download
                                     className="text-slate-400 hover:text-slate-600 p-3 lg:p-1"
                                     title="Open / download"
                                   >
                                     <Download className="w-3.5 h-3.5" />
                                   </a>
                                 </div>
                               ))}
                             </div>
                          </td>
                          <td className="px-6 py-4 text-right space-x-2 whitespace-nowrap">
                             <button
                               onClick={() => openConfirmReview(pay.id)}
                               disabled={confirmingPaymentId === pay.id}
                               className="inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 min-h-10 lg:min-h-0 rounded text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                             >
                               {confirmingPaymentId === pay.id ? (
                                 <Loader2 className="w-3.5 h-3.5 animate-spin" />
                               ) : (
                                 <CheckCircle className="w-3.5 h-3.5" />
                               )}
                               Confirm
                             </button>
                             <button
                               onClick={() => openRejectReview(pay.id)}
                               disabled={confirmingPaymentId === pay.id}
                               className="inline-flex items-center gap-1.5 bg-white border border-red-300 text-red-700 hover:bg-red-50 px-3 py-1.5 rounded text-xs font-bold disabled:opacity-50"
                             >
                               Reject
                             </button>
                          </td>
                       </tr>
                    );})}
                 </tbody>
              </table>
              </div>
              </>
               )}
           </div>
        )}

        {/* 5. EMAIL LOGS TAB */}
        {activeTab === 'email-logs' && (
          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-fade-in">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <h3 className="font-bold text-slate-800">Outbound email log</h3>
                <p className="text-sm text-slate-600 mt-0.5">Failed sends are visible here with safe retry for invoices, receipts, reminders, and renewals.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 min-h-[40px]">
                  <input
                    type="checkbox"
                    checked={emailFailedOnly}
                    onChange={(e) => setEmailFailedOnly(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Failed only
                </label>
                <button
                  type="button"
                  onClick={() => loadEmailLogs(emailFailedOnly)}
                  className="px-3 py-2 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 min-h-[40px]"
                >
                  Refresh
                </button>
              </div>
            </div>
            {emailLogsError && <p className="p-4 text-sm text-rose-600">{emailLogsError}</p>}
            {!emailLogsError && emailLogs.length === 0 && (
              <div className="p-10 text-center text-slate-500 text-sm">No email records yet{emailFailedOnly ? ' (or no failures)' : ''}.</div>
            )}
            <div className="divide-y divide-slate-100">
              {emailLogs.map((row) => (
                <div key={row.id} className="p-4 flex flex-col sm:flex-row sm:items-start gap-3 sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        row.status === 'sent' ? 'bg-emerald-100 text-emerald-800'
                        : row.status === 'failed' ? 'bg-rose-100 text-rose-700'
                        : 'bg-amber-100 text-amber-800'
                      }`}>{row.status}</span>
                      <span className="text-xs text-slate-500">{row.created_at ? formatDateMMDDYYYY(String(row.created_at).slice(0, 10)) : ''}</span>
                    </div>
                    <p className="text-sm font-semibold text-slate-800 truncate">{row.email_type}</p>
                    <p className="text-xs text-slate-600 truncate">{row.subject || '—'}</p>
                    <p className="text-xs text-slate-500 truncate">To: {row.recipient}{row.tenant_name ? ` · ${row.tenant_name}` : ''}</p>
                    {row.error_message ? <p className="text-xs text-rose-600 break-words">{row.error_message}</p> : null}
                  </div>
                  {row.status === 'failed' && (
                    <button
                      type="button"
                      onClick={() => handleRetryEmail(row.id)}
                      disabled={retryingEmailId === String(row.id)}
                      className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-bold rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                    >
                      {retryingEmailId === String(row.id) ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                      Retry
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* --- MODALS --- */}

      {/* Create Invoice Modal */}
      {showCreateInvoice && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
           <div className="bg-white p-4 sm:p-6 rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-md h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-y-auto overscroll-contain animate-in zoom-in-95">
              <h3 className="text-lg font-bold text-slate-800 mb-4">Create Manual Invoice</h3>
              <div className="space-y-4">
                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Tenant</label>
                    <select 
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                      value={selectedTenantId}
                      onChange={(e) => setSelectedTenantId(e.target.value)}
                    >
                       <option value="">Select Tenant...</option>
                       {initialTenants.map(t => (
                          <option key={t.id} value={t.id}>{t.name} ({t.propertyUnit})</option>
                       ))}
                    </select>
                 </div>
                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Description (Period)</label>
                    <input 
                      type="text" 
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900" 
                      placeholder="e.g. June 2024 Rent"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />
                 </div>
                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Amount ($)</label>
                    <input 
                      type="number" 
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900" 
                      placeholder="0.00"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                    />
                 </div>
                 <div className="sticky bottom-0 z-10 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 bg-white border-t border-slate-100 mt-6 flex flex-wrap justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setShowCreateInvoice(false)}
                      disabled={isCreatingInvoice}
                      className="min-h-[44px] px-4 py-2 text-slate-500 hover:text-slate-700 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCreateInvoice()}
                      disabled={isCreatingInvoice || !selectedTenantId || !amount}
                      className="min-h-[44px] px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium disabled:opacity-50 inline-flex items-center justify-center gap-2"
                    >
                      {isCreatingInvoice ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                      {isCreatingInvoice ? 'Creating…' : 'Create Invoice'}
                    </button>
                 </div>
              </div>
           </div>
        </div>
        </ViewportPortal>
      )}

      {/* Record Payment Modal */}
      {showRecordPayment && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
           <div className="bg-white p-4 sm:p-6 rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-md h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-y-auto overscroll-contain animate-in zoom-in-95">
              <h3 className="text-lg font-bold text-slate-800 mb-4">Record Manual Payment</h3>
              <p className="text-sm text-slate-500 mb-4">Log cash, check, or external payments manually.</p>
              <div className="space-y-4">
                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Tenant</label>
                    <select 
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                      value={selectedTenantId}
                      onChange={(e) => setSelectedTenantId(e.target.value)}
                    >
                       <option value="">Select Tenant...</option>
                       {initialTenants.map(t => (
                          <option key={t.id} value={t.id}>{t.name} ({t.propertyUnit})</option>
                       ))}
                    </select>
                 </div>
                 <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-4">
                    <div className="min-w-0">
                       <label className="block text-sm font-medium text-slate-700 mb-1">Method</label>
                       <select
                         className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                         value={recordMethod}
                         onChange={(e) => setRecordMethod(e.target.value)}
                         disabled={isRecordingPayment}
                       >
                          <option>Check</option>
                          <option>Cash</option>
                          <option>Zelle</option>
                          <option>Money Order</option>
                          <option value="Stripe (ACH)">Bank Transfer</option>
                       </select>
                    </div>
                    <div>
                       <label className="block text-sm font-medium text-slate-700 mb-1">Amount ($)</label>
                       <input 
                          type="number" 
                          className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900" 
                          placeholder="0.00"
                          value={amount}
                          onChange={(e) => setAmount(e.target.value)}
                          disabled={isRecordingPayment}
                       />
                    </div>
                 </div>
                 <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">Reference / Check #</label>
                    <input
                      type="text"
                      className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                      placeholder="Optional"
                      value={recordReference}
                      onChange={(e) => setRecordReference(e.target.value)}
                      disabled={isRecordingPayment}
                    />
                 </div>
                 <div className="sticky bottom-0 z-10 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 bg-white border-t border-slate-100 mt-6 flex flex-wrap justify-end gap-3">
                    <button
                      type="button"
                      onClick={() => setShowRecordPayment(false)}
                      disabled={isRecordingPayment}
                      className="min-h-[44px] px-4 py-2 text-slate-500 hover:text-slate-700 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRecordPayment()}
                      disabled={isRecordingPayment || !selectedTenantId || !amount}
                      className="min-h-[44px] px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 font-medium disabled:opacity-50 inline-flex items-center justify-center gap-2"
                    >
                      {isRecordingPayment ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                      {isRecordingPayment ? 'Recording…' : 'Record Payment'}
                    </button>
                 </div>
              </div>
           </div>
        </div>
        </ViewportPortal>
      )}

      {/* Adjustment Modal */}
      {showAdjustment && (
         <ViewportPortal>
         <div 
            className="fixed inset-0 z-[200] bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm"
            style={{ position: 'fixed', inset: 0 }}
            onClick={closeAdjustmentModal}
         >
            <div 
               className="bg-white p-4 sm:p-6 rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-md h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-y-auto overscroll-contain animate-in zoom-in-95"
               onClick={(e) => e.stopPropagation()}
            >
               <div className="flex items-center justify-between gap-2 mb-4">
                  <h3 className="text-lg font-bold text-slate-800">Balance Adjustment</h3>
                  <button 
                     onClick={closeAdjustmentModal}
                     className="text-slate-400 hover:text-slate-600 transition-colors inline-flex items-center justify-center min-h-[44px] min-w-[44px] -mr-2 flex-shrink-0"
                     aria-label="Close modal"
                  >
                     <X className="w-5 h-5" />
                  </button>
               </div>
               <p className="text-sm text-slate-500 mb-4">
                  Adjust balance for <strong>{tenantsMap[selectedTenantId]?.name}</strong>.
               </p>
               <div className="space-y-4">
                   <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Adjustment Type</label>
                      <select 
                        value={adjustmentType}
                        onChange={(e) => setAdjustmentType(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900"
                      >
                         <option>Late Fee (Charge)</option>
                         <option>Maintenance Charge</option>
                         <option>Waive Fee (Credit)</option>
                         <option>Deposit Return</option>
                      </select>
                   </div>
                   <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">Amount ($)</label>
                      <input 
                        type="number" 
                        value={adjustmentAmount}
                        onChange={(e) => setAdjustmentAmount(e.target.value)}
                        className="w-full p-2 border border-slate-300 rounded-lg bg-white text-slate-900" 
                        placeholder="0.00"
                        min="0"
                        step="0.01"
                      />
                   </div>
                   <div className="grid grid-cols-1 min-[360px]:grid-cols-2 gap-3">
                      <button 
                        onClick={() => handleAddAdjustmentToList('Waive')}
                        disabled={!adjustmentAmount || parseFloat(adjustmentAmount) <= 0}
                        className="min-h-[44px] px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                         Add Credit
                      </button>
                      <button 
                        onClick={() => handleAddAdjustmentToList('Charge')}
                        disabled={!adjustmentAmount || parseFloat(adjustmentAmount) <= 0}
                        className="min-h-[44px] px-4 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                         Add Charge
                      </button>
                   </div>
                   {pendingAdjustments.length > 0 && (
                     <div className="mt-4 pt-4 border-t border-slate-200">
                       <p className="text-sm font-medium text-slate-700 mb-2">Pending ({pendingAdjustments.length})</p>
                       <ul className="space-y-2 max-h-40 overflow-y-auto">
                         {pendingAdjustments.map((item, idx) => (
                           <li key={idx} className="flex items-center justify-between gap-2 py-2 px-3 bg-slate-50 rounded-lg text-sm">
                             <span className="min-w-0 break-words">
                               {item.adjustmentType} - ${item.amount.toFixed(2)} ({item.chargeOrCredit === 'Charge' ? 'Charge' : 'Credit'})
                             </span>
                             <button
                               type="button"
                               onClick={() => handleRemovePendingAdjustment(idx)}
                               className="text-slate-400 hover:text-rose-600 p-1 inline-flex items-center justify-center min-h-[40px] min-w-[40px] flex-shrink-0"
                               aria-label="Remove"
                             >
                               <Trash2 className="w-4 h-4" />
                             </button>
                           </li>
                         ))}
                       </ul>
                       <button
                         onClick={handleApplyAllAdjustments}
                         disabled={isApplyingAdjustments}
                         className="w-full mt-3 py-3 bg-emerald-600 text-white font-bold rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                       >
                         {isApplyingAdjustments ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                         Apply All ({pendingAdjustments.length})
                       </button>
                     </div>
                   )}
               </div>
            </div>
         </div>
         </ViewportPortal>
      )}

      {/* Send Notice Modal */}
      {showSendNotice && selectedTenantId && (
        <ViewportPortal>
        <div
          className="fixed inset-0 z-[200] bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm"
          style={{ position: 'fixed', inset: 0 }}
        >
           <div className="bg-white p-4 sm:p-6 rounded-none sm:rounded-xl shadow-2xl w-full sm:max-w-md h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-y-auto overscroll-contain animate-in zoom-in-95">
              <h3 className="text-xl font-bold text-slate-800 mb-4">Send Legal Notice</h3>
              <p className="text-sm text-slate-600 mb-4">
                Send a legal notice to <strong>{tenantsMap[selectedTenantId]?.name}</strong> regarding their outstanding balance of <strong className="text-rose-600">${tenantsMap[selectedTenantId]?.balance}</strong>.
              </p>
              <div className="space-y-4">
                  <div>
                     <label className="block text-sm font-medium text-slate-700 mb-2">Notice Type</label>
                     <select 
                        value={selectedNoticeType}
                        onChange={(e) => setSelectedNoticeType(e.target.value)}
                        className="w-full p-2.5 border border-slate-300 rounded-lg bg-white text-slate-900 focus:ring-2 focus:ring-rose-500 focus:border-rose-500"
                     >
                        <option value="Notice of Late Rent">Late Fee Reminder (Friendly)</option>
                        <option value="3-Day Notice to Vacate">3-Day Notice to Vacate (Texas)</option>
                        <option value="30-Day Lease Termination">30-Day Lease Termination</option>
                        <option value="Lease Violation Notice">Lease Violation Notice</option>
                     </select>
                  </div>
                  
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
                     <p className="text-xs text-blue-800">
                        <strong>Auto-populated details:</strong> The notice will automatically include the tenant's name, property unit, balance amount, and other relevant information.
                     </p>
                  </div>
               </div>

               <div className="sticky bottom-0 z-10 -mx-4 sm:-mx-6 -mb-4 sm:-mb-6 px-4 sm:px-6 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-6 bg-white border-t border-slate-100 mt-6 flex flex-wrap gap-3">
                  <button 
                    onClick={() => { setShowSendNotice(false); resetForms(); }}
                    className="flex-1 min-h-[44px] px-4 py-2 border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-50 font-medium"
                    disabled={isSendingNotice}
                  >
                     Cancel
                  </button>
                  <button 
                    onClick={handleSendNotice}
                    disabled={isSendingNotice}
                    className="flex-1 min-h-[44px] px-4 py-2 bg-rose-600 text-white rounded-lg hover:bg-rose-700 font-medium disabled:bg-slate-400 disabled:cursor-not-allowed"
                  >
                     {isSendingNotice ? 'Sending...' : 'Send Notice'}
                  </button>
               </div>
            </div>
         </div>
         </ViewportPortal>
      )}

      {/* Proof of payment preview */}
      {proofPreview && (
        <ViewportPortal>
          <div
            className="fixed inset-0 z-[220] bg-black/60 flex items-stretch sm:items-center justify-center p-0 sm:p-6"
            style={{ position: 'fixed', inset: 0 }}
            onClick={() => setProofPreview(null)}
          >
            <div
              className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full sm:max-w-4xl h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(94dvh,920px)] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-2 sm:gap-3 px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 flex-shrink-0">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 truncate">Proof of payment</h3>
                  <p className="text-xs sm:text-sm text-slate-500 truncate">
                    {`${proofPreview.tenantName}${proofPreview.method ? ` · ${proofPreview.method}` : ''} · $${proofPreview.amount.toLocaleString()} · ${proofPreview.filename}`}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={proofPreview.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                    aria-label="Open file"
                  >
                    <Download className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Open file</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => setProofPreview(null)}
                    className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg inline-flex items-center justify-center min-h-[44px] min-w-[44px]"
                    aria-label="Close preview"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
              <div className="flex-1 min-h-0 bg-slate-100 flex items-center justify-center p-2 sm:p-4 overflow-auto overscroll-contain">
                {proofPreviewFailed ? (
                  <div className="text-center space-y-3 p-6">
                    <AlertCircle className="w-10 h-10 text-amber-500 mx-auto" />
                    <p className="text-sm text-slate-700 font-medium">Couldn’t preview this file in the app.</p>
                    <a
                      href={proofPreview.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700"
                    >
                      <Download className="w-4 h-4" /> Open in new tab
                    </a>
                  </div>
                ) : isProofImage(proofPreview.filename, proofPreview.url) ? (
                  <img
                    src={proofPreview.url}
                    alt={proofPreview.filename}
                    className="max-w-full max-h-full sm:max-h-[min(75dvh,720px)] object-contain rounded-lg shadow-sm bg-white"
                    onError={() => setProofPreviewFailed(true)}
                  />
                ) : isProofPdf(proofPreview.filename, proofPreview.url) ? (
                  proofPdfUseIframe ? (
                    <iframe
                      src={proofPreview.url}
                      title={proofPreview.filename}
                      className="w-full h-full sm:h-[min(75dvh,720px)] rounded-lg bg-white border border-slate-200"
                    />
                  ) : (
                    <PdfCanvasViewer
                      src={proofPreview.url}
                      className="w-full h-full sm:h-[min(75dvh,720px)] overflow-auto rounded-lg bg-white border border-slate-200"
                      onError={() => setProofPdfUseIframe(true)}
                    />
                  )
                ) : (
                  <div className="text-center space-y-3 p-6">
                    <FileText className="w-10 h-10 text-slate-400 mx-auto" />
                    <p className="text-sm text-slate-700">Preview isn’t available for this file type.</p>
                    <a
                      href={proofPreview.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 text-white text-sm font-semibold rounded-lg hover:bg-indigo-700"
                    >
                      <Download className="w-4 h-4" /> Open file
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>
        </ViewportPortal>
      )}

      {/* Confirm / reject proof — in-app modal (no browser URL-bar prompt) */}
      {reviewModal && (
        <ViewportPortal>
          <div
            className="fixed inset-0 z-[230] bg-black/50 flex items-stretch sm:items-center justify-center p-0 sm:p-4 backdrop-blur-sm"
            style={{ position: 'fixed', inset: 0 }}
            onClick={closeReviewModal}
          >
            <div
              className="bg-white rounded-none sm:rounded-2xl shadow-2xl w-full sm:max-w-md h-[100dvh] sm:h-auto max-h-[100dvh] sm:max-h-[min(92dvh,90vh)] overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 sm:px-5 py-3 sm:py-4 border-b border-slate-100 flex items-start justify-between gap-2 sm:gap-3 flex-shrink-0">
                <div className="min-w-0">
                  <h3 className="text-lg font-bold text-slate-900">
                    {reviewModal.mode === 'confirm' ? 'Confirm payment' : 'Reject proof'}
                  </h3>
                  <p className="text-sm text-slate-500 mt-0.5 break-words">
                    {reviewModal.tenantName}
                    {reviewModal.method ? ` · ${reviewModal.method}` : ''}
                    {reviewModal.type ? ` · ${reviewModal.type}` : ''}
                    {` · invoice $${reviewModal.invoiceAmount.toLocaleString()}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeReviewModal}
                  disabled={!!confirmingPaymentId}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg disabled:opacity-50 inline-flex items-center justify-center min-h-[44px] min-w-[44px] flex-shrink-0"
                  aria-label="Close"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 py-4 space-y-4">
                {reviewModal.mode === 'confirm' ? (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Amount received
                      </label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">$</span>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={reviewAmount}
                          onChange={(e) => setReviewAmount(e.target.value)}
                          className="w-full pl-7 pr-3 py-2.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none text-slate-900"
                          autoFocus
                        />
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500">
                        Change only if the transfer differs from the invoice amount.
                      </p>
                    </div>
                    {Math.abs(Number(reviewAmount || 0) - reviewModal.invoiceAmount) > 0.001 && (
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">
                          Why does the amount differ? <span className="text-rose-500">*</span>
                        </label>
                        <textarea
                          value={reviewNotes}
                          onChange={(e) => setReviewNotes(e.target.value)}
                          rows={3}
                          placeholder="e.g. Tenant sent $50 less; remainder expected next week"
                          className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none text-sm text-slate-900 resize-y"
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1">
                      Reason for rejection <span className="text-rose-500">*</span>
                    </label>
                    <textarea
                      value={reviewReason}
                      onChange={(e) => setReviewReason(e.target.value)}
                      rows={3}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:ring-2 focus:ring-rose-500 focus:border-rose-500 outline-none text-sm text-slate-900 resize-y"
                      autoFocus
                    />
                    <p className="mt-1.5 text-xs text-slate-500">
                      The tenant will see this reason and can upload a clearer proof.
                    </p>
                  </div>
                )}

                {reviewError && (
                  <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-800">
                    {reviewError}
                  </div>
                )}
              </div>

              <div className="px-4 sm:px-5 pt-3 sm:pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:pb-4 border-t border-slate-100 flex flex-wrap gap-3 bg-slate-50 flex-shrink-0">
                <button
                  type="button"
                  onClick={closeReviewModal}
                  disabled={!!confirmingPaymentId}
                  className="flex-1 min-h-[44px] px-4 py-2.5 border border-slate-300 text-slate-700 rounded-lg hover:bg-white font-medium disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void submitReviewModal()}
                  disabled={!!confirmingPaymentId}
                  className={`flex-1 min-h-[44px] px-4 py-2.5 text-white rounded-lg font-bold disabled:opacity-50 inline-flex items-center justify-center gap-2 ${
                    reviewModal.mode === 'confirm'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {confirmingPaymentId ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  {confirmingPaymentId
                    ? 'Saving…'
                    : reviewModal.mode === 'confirm'
                      ? 'Confirm payment'
                      : 'Reject proof'}
                </button>
              </div>
            </div>
          </div>
        </ViewportPortal>
      )}

      {/* Modal */}
      <Modal
        isOpen={modalState.isOpen}
        onClose={() => setModalState({ ...modalState, isOpen: false })}
        title={modalState.title}
        message={modalState.message}
        type={modalState.type}
      />

    </div>
  );
};

export default PaymentsView;
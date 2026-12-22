import React, { useMemo, useState } from 'react';
import { Tenant } from '../types';

type UserStatus = 'guest' | 'applicant_pending' | 'applicant_approved' | 'resident';
import {
  FileText, User, Check, FileSignature, Home, ArrowLeft, Clock, AlertCircle, CheckCircle,
  Building2, Mail, Loader2, Upload, PenLine, Phone,
} from 'lucide-react';
import { api } from '../services/api';
import {
  APPLICANT_SUPPORT_EMAIL,
  ApplicantStageInfo,
  ApplicantTimelineStep,
  resolveApplicantStage,
  timelineStepState,
} from '../utils/applicationStatus';

export interface StatusTrackerProps {
  status: UserStatus;
  leaseStatus?: string;
  /** When staff asked the applicant for more documents */
  needsMoreInfo?: boolean;
  /** Prefer passing a resolved stage when available */
  stage?: ApplicantStageInfo;
}

const TIMELINE_STEPS: {
  id: ApplicantTimelineStep;
  label: string;
  shortLabel: string;
  icon: typeof FileText;
}[] = [
  { id: 'submitted', label: 'Submitted', shortLabel: 'Submitted', icon: FileText },
  { id: 'review', label: 'Under Review', shortLabel: 'Review', icon: User },
  { id: 'approved', label: 'Approved', shortLabel: 'Approved', icon: Check },
  { id: 'sign_lease', label: 'Sign Lease', shortLabel: 'Sign', icon: PenLine },
  { id: 'complete', label: 'Move-In', shortLabel: 'Move-In', icon: FileSignature },
];

function stageFromLegacyProps(
  status: UserStatus,
  leaseStatus?: string,
  needsMoreInfo?: boolean,
): ApplicantStageInfo {
  const tenantStatus =
    status === 'resident' ? 'Active'
      : status === 'applicant_approved' ? 'Approved'
        : 'Applicant';
  return resolveApplicantStage({
    tenantStatus,
    leaseStatus,
    resubmitAllowed: needsMoreInfo,
  });
}

export const StatusTracker: React.FC<StatusTrackerProps> = ({
  status,
  leaseStatus,
  needsMoreInfo,
  stage: stageProp,
}) => {
  const stage = stageProp || stageFromLegacyProps(status, leaseStatus, needsMoreInfo);

  return (
    <div className="w-full py-4 sm:py-6">
      <div className="flex items-start justify-between gap-1 sm:gap-2 relative overflow-x-auto pb-1 -mx-1 px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="absolute left-3 right-3 top-5 sm:top-6 h-1 bg-slate-200 -z-10 rounded-full" />
        {TIMELINE_STEPS.map((step) => {
          const state = timelineStepState(step.id, stage.timelineCurrent, {
            declined: stage.id === 'declined',
            allComplete: stage.id === 'active' || stage.id === 'past',
          });
          const isCompleted = state === 'completed';
          const isCurrent = state === 'current';

          return (
            <div
              key={step.id}
              className="flex flex-col items-center bg-white/90 sm:bg-slate-50 px-1 sm:px-2 min-w-[4.25rem] sm:min-w-0 flex-1"
            >
              <div
                className={`
                w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border-2 transition-colors
                ${isCompleted ? 'bg-emerald-500 border-emerald-500 text-white' :
                  isCurrent ? 'bg-indigo-600 border-indigo-600 text-white ring-4 ring-indigo-500/20' :
                    'bg-white border-slate-300 text-slate-300'}
              `}
              >
                <step.icon className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <span
                className={`text-[10px] sm:text-xs font-medium mt-2 text-center leading-tight ${
                  isCurrent || isCompleted ? 'text-slate-800' : 'text-slate-500'
                }`}
              >
                <span className="sm:hidden">{step.shortLabel}</span>
                <span className="hidden sm:inline">{step.label}</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const toneClasses: Record<
  ApplicantStageInfo['tone'],
  { wrap: string; icon: string; title: string; body: string; next: string }
> = {
  blue: {
    wrap: 'bg-blue-50 border-blue-100',
    icon: 'text-blue-500',
    title: 'text-blue-900',
    body: 'text-blue-800',
    next: 'bg-blue-100/80 border-blue-200 text-blue-950',
  },
  amber: {
    wrap: 'bg-amber-50 border-amber-200',
    icon: 'text-amber-600',
    title: 'text-amber-950',
    body: 'text-amber-900',
    next: 'bg-amber-100/80 border-amber-200 text-amber-950',
  },
  emerald: {
    wrap: 'bg-emerald-50 border-emerald-100',
    icon: 'text-emerald-600',
    title: 'text-emerald-900',
    body: 'text-emerald-800',
    next: 'bg-emerald-100/70 border-emerald-200 text-emerald-950',
  },
  red: {
    wrap: 'bg-red-50 border-red-100',
    icon: 'text-red-500',
    title: 'text-red-900',
    body: 'text-red-800',
    next: 'bg-red-100/70 border-red-200 text-red-950',
  },
  slate: {
    wrap: 'bg-slate-50 border-slate-200',
    icon: 'text-slate-500',
    title: 'text-slate-900',
    body: 'text-slate-700',
    next: 'bg-slate-100 border-slate-200 text-slate-900',
  },
};

export interface ApplicantStatusCardProps {
  stage: ApplicantStageInfo;
  propertyUnit?: string;
  /** Optional primary CTA (e.g. Sign Lease on logged-in portal) */
  primaryAction?: React.ReactNode;
  className?: string;
}

export const ApplicantStatusCard: React.FC<ApplicantStatusCardProps> = ({
  stage,
  propertyUnit,
  primaryAction,
  className = '',
}) => {
  const colors = toneClasses[stage.tone];
  const Icon =
    stage.id === 'declined' ? AlertCircle
      : stage.id === 'needs_info' ? Upload
        : stage.id === 'under_review' ? Clock
          : stage.id === 'lease_ready_to_sign' ? PenLine
            : stage.id === 'active' || stage.id === 'lease_signed_pending_move_in' ? CheckCircle
              : CheckCircle;

  return (
    <div className={`rounded-xl border p-4 min-[360px]:p-5 sm:p-8 ${colors.wrap} ${className}`}>
      <div className="flex flex-col items-center text-center">
        <Icon className={`w-12 h-12 mb-4 ${colors.icon}`} />
        <h3 className={`text-xl sm:text-2xl font-bold mb-2 ${colors.title}`}>{stage.headline}</h3>
        <p className={`max-w-lg text-sm sm:text-base whitespace-pre-wrap ${colors.body}`}>{stage.summary}</p>
      </div>

      <div className={`mt-5 rounded-lg border px-4 py-3 text-left text-sm ${colors.next}`}>
        <p className="text-[11px] font-bold uppercase tracking-wide opacity-70 mb-1">What to do next</p>
        <p className="font-medium leading-relaxed">{stage.nextStep}</p>
      </div>

      {propertyUnit && (
        <div className={`mt-4 flex items-center justify-center gap-2 text-sm ${colors.body}`}>
          <Building2 className="w-4 h-4 flex-shrink-0" />
          <span>Unit: {propertyUnit}</span>
        </div>
      )}

      {primaryAction && <div className="mt-5 flex justify-center w-full">{primaryAction}</div>}

      {stage.showContact && (
        <div className={`mt-5 flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-4 text-sm ${colors.body}`}>
          <a
            href={`mailto:${APPLICANT_SUPPORT_EMAIL}`}
            className="inline-flex items-center gap-2 font-semibold underline-offset-2 hover:underline"
          >
            <Mail className="w-4 h-4" />
            {APPLICANT_SUPPORT_EMAIL}
          </a>
        </div>
      )}
    </div>
  );
};

/** Logged-in applicant dashboard status (timeline + next step + optional CTAs). */
export interface ApplicantPortalStatusProps {
  userStatus: UserStatus;
  currentTenant?: Tenant | null;
  tempTenant?: Tenant | null;
  leaseDocumentStatus?: string;
  hasLeaseDocument?: boolean;
  onSignLease?: () => void;
  onUpdateApplication?: () => void;
}

export const ApplicantPortalStatus: React.FC<ApplicantPortalStatusProps> = ({
  userStatus,
  currentTenant,
  tempTenant,
  leaseDocumentStatus,
  hasLeaseDocument,
  onSignLease,
  onUpdateApplication,
}) => {
  const tenant = currentTenant || tempTenant;
  const stage = useMemo(
    () =>
      resolveApplicantStage({
        tenantStatus:
          userStatus === 'applicant_approved' ? 'Approved'
            : userStatus === 'resident' ? 'Active'
              : tenant?.status || 'Applicant',
        leaseStatus: leaseDocumentStatus || tenant?.leaseStatus,
        resubmitAllowed:
          currentTenant?.applicationData?.resubmitAllowed
          || tempTenant?.applicationData?.resubmitAllowed,
        resubmittedAt:
          currentTenant?.applicationData?.resubmittedAt
          || tempTenant?.applicationData?.resubmittedAt,
        requestResubmitMessage:
          currentTenant?.applicationData?.requestResubmitMessage
          || tempTenant?.applicationData?.requestResubmitMessage,
      }),
    [userStatus, currentTenant, tempTenant, leaseDocumentStatus, tenant?.status, tenant?.leaseStatus],
  );

  const primaryAction = stage.canSignLease && hasLeaseDocument && onSignLease ? (
    <button
      type="button"
      onClick={onSignLease}
      className="inline-flex w-full sm:w-auto justify-center items-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-500/30"
    >
      <PenLine className="w-5 h-5" />
      Sign your lease
    </button>
  ) : stage.id === 'approved_preparing_lease' ? (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        disabled
        className="inline-flex w-full sm:w-auto justify-center items-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-emerald-400 text-white font-bold cursor-not-allowed"
      >
        <Loader2 className="w-5 h-5 animate-spin" />
        Lease being prepared
      </button>
    </div>
  ) : stage.showResubmitForm && onUpdateApplication ? (
    <button
      type="button"
      onClick={onUpdateApplication}
      className="inline-flex w-full sm:w-auto justify-center items-center gap-2 min-h-[48px] px-6 py-3 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-700 focus:outline-none focus:ring-4 focus:ring-amber-500/30"
    >
      <Upload className="w-5 h-5" />
      Update application
    </button>
  ) : null;

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="bg-white p-5 sm:p-8 rounded-2xl shadow-lg border border-gray-100">
        <h3 className="text-base sm:text-lg font-semibold text-gray-900 mb-2 sm:mb-4">Application Timeline</h3>
        <StatusTracker
          status={userStatus}
          leaseStatus={leaseDocumentStatus || tenant?.leaseStatus}
          needsMoreInfo={stage.id === 'needs_info'}
          stage={stage}
        />
      </div>
      <ApplicantStatusCard
        stage={stage}
        propertyUnit={tenant?.propertyUnit}
        primaryAction={primaryAction}
      />
    </div>
  );
};

interface StatusTrackerViewProps {
  tempTenant: Tenant;
  setView: (view: string) => void;
}

export const StatusTrackerView: React.FC<StatusTrackerViewProps> = ({ tempTenant, setView }) => {
  const [tenant, setTenant] = useState(tempTenant);
  const [monthlyIncome, setMonthlyIncome] = useState(
    String(tempTenant.applicationData?.monthlyIncome || tempTenant.applicationData?.employment?.monthlyIncome || ''),
  );
  const [employer, setEmployer] = useState(String(tempTenant.applicationData?.currentEmployer || ''));
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const stage = useMemo(
    () =>
      resolveApplicantStage({
        tenantStatus: tenant.status,
        leaseStatus: tenant.leaseStatus,
        resubmitAllowed: tenant.applicationData?.resubmitAllowed,
        resubmittedAt: tenant.applicationData?.resubmittedAt,
        requestResubmitMessage: tenant.applicationData?.requestResubmitMessage,
      }),
    [tenant],
  );

  const mapTenantStatusToUserStatus = (tenantStatus: unknown): UserStatus => {
    if (tenantStatus === 'Active' || tenantStatus === 'Resident' || tenantStatus === 'Past') return 'resident';
    if (tenantStatus === 'Approved') return 'applicant_approved';
    return 'applicant_pending';
  };

  const handleResubmit = async () => {
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await api.resubmitApplication({
        tenantId: String(tenant.id),
        email: tenant.email,
        phone: tenant.phone,
        monthlyIncome: monthlyIncome || undefined,
        currentEmployer: employer || undefined,
        additionalIncomeNote: note || undefined,
        incomeFiles: files,
      });
      setSuccess(result.message || 'Updates received. We will review them shortly.');
      setTenant({
        ...tenant,
        applicationData: {
          ...(tenant.applicationData || { submissionDate: '' }),
          resubmitAllowed: false,
          resubmittedAt: new Date().toISOString(),
          monthlyIncome: monthlyIncome
            ? parseFloat(String(monthlyIncome).replace(/[^0-9.]/g, ''))
            : tenant.applicationData?.monthlyIncome,
          currentEmployer: employer || tenant.applicationData?.currentEmployer,
          additionalIncomeNote: note || tenant.applicationData?.additionalIncomeNote,
          incomeBelow3xRent: result.incomeBelow3xRent,
        },
      });
      setFiles([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update application');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-[100dvh] bg-slate-50">
      <div className="max-w-4xl mx-auto px-2 min-[360px]:px-4 md:px-8 py-4 sm:py-12">
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 sm:gap-4 min-w-0">
              <button
                type="button"
                onClick={() => setView('check_status')}
                aria-label="Back to check status"
                className="flex items-center justify-center w-11 h-11 sm:w-auto sm:h-auto sm:py-2 sm:px-0 text-slate-500 hover:text-slate-700 hover:bg-slate-100 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus-visible:ring-2 transition-colors duration-200 flex-shrink-0"
              >
                <ArrowLeft className="w-5 h-5" aria-hidden />
              </button>
              <h2 className="text-lg sm:text-xl font-bold text-slate-800 truncate">Application Status</h2>
            </div>
            <button
              type="button"
              onClick={() => setView('listings')}
              aria-label="Back to Home"
              className="flex items-center gap-2 py-2.5 sm:py-3 px-4 sm:px-5 border-2 border-slate-200 rounded-xl text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-300 focus:outline-none focus:ring-4 focus:ring-indigo-500/30 focus-visible:ring-4 transition-all duration-200 group transform hover:-translate-y-0.5"
            >
              <Home className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" aria-hidden />
              <span>Back to Home</span>
            </button>
          </div>

          <div className="p-3 min-[360px]:p-5 sm:p-8 space-y-6 sm:space-y-8">
            <div className="bg-slate-50 rounded-lg p-4 sm:p-6">
              <h3 className="text-base sm:text-lg font-semibold text-slate-800 mb-4">Applicant Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <p className="text-sm text-slate-500">Name</p>
                  <p className="font-medium text-slate-800 break-words">{tenant.name}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-500">Email</p>
                  <p className="font-medium text-slate-800 break-all">{tenant.email}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-500">Phone</p>
                  <p className="font-medium text-slate-800">{tenant.phone}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-500">Status</p>
                  <span
                    className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-medium ${
                      stage.tone === 'emerald' ? 'bg-emerald-100 text-emerald-800' :
                        stage.tone === 'amber' ? 'bg-amber-100 text-amber-900' :
                          stage.tone === 'red' ? 'bg-red-100 text-red-800' :
                            stage.tone === 'blue' ? 'bg-blue-100 text-blue-800' :
                              'bg-slate-100 text-slate-800'
                    }`}
                  >
                    {stage.badgeLabel}
                  </span>
                </div>
                {tenant.propertyUnit && (
                  <div className="md:col-span-2">
                    <p className="text-sm text-slate-500">Unit applied for</p>
                    <p className="font-medium text-slate-800 break-words">{tenant.propertyUnit}</p>
                  </div>
                )}
              </div>
            </div>

            <div className="bg-white p-4 sm:p-8 rounded-xl shadow-sm border border-slate-200">
              <h3 className="text-base sm:text-lg font-semibold text-slate-800 mb-2 sm:mb-4">Application Timeline</h3>
              <StatusTracker
                status={mapTenantStatusToUserStatus(tenant.status)}
                leaseStatus={tenant.leaseStatus}
                needsMoreInfo={Boolean(tenant.applicationData?.resubmitAllowed)}
                stage={stage}
              />
            </div>

            <ApplicantStatusCard
              stage={stage}
              propertyUnit={stage.id === 'active' || stage.id === 'past' ? tenant.propertyUnit : undefined}
            />

            {stage.showResubmitForm && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 min-[360px]:p-5 sm:p-8 space-y-4 text-left">
                <div className="text-center sm:text-left">
                  <h3 className="text-lg font-bold text-amber-950 mb-1">Upload updates</h3>
                  <p className="text-sm text-amber-900">
                    Add the details below. Only what you send here is shared with our team for this request.
                  </p>
                </div>
                <div className="space-y-3 bg-white border border-amber-100 rounded-lg p-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Monthly income (pre-tax)</label>
                    <input
                      type="text"
                      value={monthlyIncome}
                      onChange={(e) => setMonthlyIncome(e.target.value)}
                      className="w-full min-h-[44px] border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      placeholder="e.g. 5000"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Employer</label>
                    <input
                      type="text"
                      value={employer}
                      onChange={(e) => setEmployer(e.target.value)}
                      className="w-full min-h-[44px] border border-slate-300 rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Note (optional)</label>
                    <textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      rows={2}
                      className="w-full min-h-[44px] border border-slate-300 rounded-lg px-3 py-2 text-sm"
                      placeholder="e.g. Adding co-applicant paycheck from…"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-600 uppercase mb-1">Additional pay stubs / statements</label>
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      multiple
                      onChange={(e) => setFiles(Array.from(e.target.files || []))}
                      className="block w-full text-sm text-slate-600"
                    />
                    {files.length > 0 && <p className="text-xs text-slate-500 mt-1">{files.length} file(s) selected</p>}
                  </div>
                  {error && <p className="text-sm text-rose-600">{error}</p>}
                  {success && <p className="text-sm text-emerald-700">{success}</p>}
                  <button
                    type="button"
                    onClick={handleResubmit}
                    disabled={saving}
                    className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] py-2.5 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                    Submit updates
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-col sm:flex-row justify-center items-stretch sm:items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setView('listings')}
                aria-label="Back to Home"
                className="flex items-center justify-center gap-2 py-3 sm:py-3.5 px-5 sm:px-6 border-2 border-slate-200 rounded-xl text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-300 focus:outline-none focus:ring-4 focus:ring-indigo-500/30 focus-visible:ring-4 transition-all duration-200"
              >
                <Home className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" aria-hidden />
                <span>Back to Home</span>
              </button>
              <a
                href={`mailto:${APPLICANT_SUPPORT_EMAIL}`}
                className="flex items-center justify-center gap-2 py-3 sm:py-3.5 px-5 sm:px-6 border-2 border-slate-200 rounded-xl text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-300 focus:outline-none focus:ring-4 focus:ring-indigo-500/30 focus-visible:ring-4 transition-all duration-200"
              >
                <Phone className="w-4 h-4 flex-shrink-0" aria-hidden />
                <span>Contact support</span>
              </a>
              <button
                type="button"
                onClick={() => setView('check_status')}
                aria-label="Check another application"
                className="flex items-center justify-center gap-2 py-3 sm:py-3.5 px-5 sm:px-6 border-2 border-slate-200 rounded-xl text-sm font-bold text-slate-700 bg-white hover:bg-slate-50 hover:border-slate-300 focus:outline-none focus:ring-4 focus:ring-indigo-500/30 focus-visible:ring-4 transition-all duration-200"
              >
                Check Another Application
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/** Applicant-facing stage copy — keep free of staff notes / screening internals. */

export const APPLICANT_SUPPORT_EMAIL = 'support@neelacapital.com';

export type ApplicantTimelineStep =
  | 'submitted'
  | 'review'
  | 'approved'
  | 'sign_lease'
  | 'complete';

export type ApplicantStageId =
  | 'declined'
  | 'needs_info'
  | 'under_review'
  | 'approved_preparing_lease'
  | 'lease_ready_to_sign'
  | 'awaiting_landlord'
  | 'lease_signed_pending_move_in'
  | 'active'
  | 'past';

export type ApplicantStageTone = 'blue' | 'amber' | 'emerald' | 'red' | 'slate';

export interface ApplicantStageInfo {
  id: ApplicantStageId;
  badgeLabel: string;
  headline: string;
  /** One sentence: where they are now */
  summary: string;
  /** One sentence: what they should do next */
  nextStep: string;
  tone: ApplicantStageTone;
  /** Furthest completed / current milestone on the public timeline */
  timelineCurrent: ApplicantTimelineStep;
  showResubmitForm: boolean;
  canSignLease: boolean;
  showContact: boolean;
}

const SIGNABLE = new Set(['Sent', 'AwaitingOccupant']);

export function normalizeLeaseStatus(leaseStatus?: string | null): string {
  return String(leaseStatus || '').trim();
}

export function resolveApplicantStage(input: {
  tenantStatus?: string | null;
  leaseStatus?: string | null;
  resubmitAllowed?: boolean;
  resubmittedAt?: string | null;
  requestResubmitMessage?: string | null;
}): ApplicantStageInfo {
  const status = String(input.tenantStatus || '').trim();
  const lease = normalizeLeaseStatus(input.leaseStatus);
  const needsInfo = Boolean(input.resubmitAllowed);
  const staffMessage = String(input.requestResubmitMessage || '').trim();

  if (status === 'Declined') {
    return {
      id: 'declined',
      badgeLabel: 'Not approved',
      headline: 'Application not approved',
      summary: 'We are not able to approve this application at this time.',
      nextStep: `You are welcome to apply again later for another unit. Questions? Email ${APPLICANT_SUPPORT_EMAIL}.`,
      tone: 'red',
      timelineCurrent: 'submitted',
      showResubmitForm: false,
      canSignLease: false,
      showContact: true,
    };
  }

  if (status === 'Active' || status === 'Resident') {
    return {
      id: 'active',
      badgeLabel: 'Active resident',
      headline: "You're all set",
      summary: 'Your move-in is complete and your resident portal is ready.',
      nextStep: 'Sign in to pay rent, request maintenance, and view documents anytime.',
      tone: 'emerald',
      timelineCurrent: 'complete',
      showResubmitForm: false,
      canSignLease: false,
      showContact: false,
    };
  }

  if (status === 'Past') {
    return {
      id: 'past',
      badgeLabel: 'Former resident',
      headline: 'Former resident',
      summary: 'This account was previously an active residency with Neela Capital.',
      nextStep: `If you need records or have a question, email ${APPLICANT_SUPPORT_EMAIL}.`,
      tone: 'slate',
      timelineCurrent: 'complete',
      showResubmitForm: false,
      canSignLease: false,
      showContact: true,
    };
  }

  if (status === 'Approved') {
    if (lease === 'Signed') {
      return {
        id: 'lease_signed_pending_move_in',
        badgeLabel: 'Lease signed',
        headline: 'Lease signed — move-in coming up',
        summary: 'You have signed your lease. Our team is finishing move-in setup.',
        nextStep: 'No action needed from you right now. We will confirm when your resident portal is fully unlocked.',
        tone: 'emerald',
        timelineCurrent: 'complete',
        showResubmitForm: false,
        canSignLease: false,
        showContact: false,
      };
    }

    if (lease === 'AwaitingLandlord') {
      return {
        id: 'awaiting_landlord',
        badgeLabel: 'Awaiting landlord',
        headline: 'Waiting on landlord signature',
        summary: 'Your signature is on file. The landlord still needs to sign to finish the lease.',
        nextStep: 'Nothing else is required from you — we will email you when the fully signed lease is ready.',
        tone: 'emerald',
        timelineCurrent: 'sign_lease',
        showResubmitForm: false,
        canSignLease: false,
        showContact: false,
      };
    }

    if (SIGNABLE.has(lease)) {
      return {
        id: 'lease_ready_to_sign',
        badgeLabel: 'Ready to sign',
        headline: 'Your lease is ready to sign',
        summary: 'You are approved and your lease document is waiting for your review.',
        nextStep: 'Open the lease from your email, or sign in to the portal and choose Sign Lease. Sign promptly so we can finish move-in.',
        tone: 'emerald',
        timelineCurrent: 'sign_lease',
        showResubmitForm: false,
        canSignLease: true,
        showContact: false,
      };
    }

    // Draft, Voided, or no lease yet
    return {
      id: 'approved_preparing_lease',
      badgeLabel: 'Approved',
      headline: 'Application approved',
      summary: 'Congratulations — you are approved. Your lease is being prepared.',
      nextStep: 'Watch your email for the lease. Once it arrives, review and sign it here or from the link we send.',
      tone: 'emerald',
      timelineCurrent: 'approved',
      showResubmitForm: false,
      canSignLease: false,
      showContact: false,
    };
  }

  // Applicant / pending
  if (needsInfo) {
    return {
      id: 'needs_info',
      badgeLabel: 'Action needed',
      headline: 'We need a little more from you',
      summary: staffMessage
        || 'Please update your income details or upload additional pay stubs / bank statements so we can finish review.',
      nextStep: 'Submit the requested updates below. We will continue reviewing as soon as they arrive.',
      tone: 'amber',
      timelineCurrent: 'review',
      showResubmitForm: true,
      canSignLease: false,
      showContact: false,
    };
  }

  const justResubmitted = Boolean(input.resubmittedAt);
  return {
    id: 'under_review',
    badgeLabel: 'Under review',
    headline: 'Application under review',
    summary: justResubmitted
      ? 'Thanks — we received your latest updates and are reviewing them now.'
      : 'We have your application and are reviewing it. Typical review time is 1–2 business days.',
    nextStep: justResubmitted
      ? 'No further action needed unless we email you again.'
      : 'You do not need to do anything right now. If we need more documents, we will email you — then use Check Application Status with the same email and phone to upload them.',
    tone: 'blue',
    timelineCurrent: 'review',
    showResubmitForm: false,
    canSignLease: false,
    showContact: false,
  };
}

export function timelineStepState(
  step: ApplicantTimelineStep,
  current: ApplicantTimelineStep,
  options?: { declined?: boolean; allComplete?: boolean },
): 'completed' | 'current' | 'pending' {
  if (options?.declined) {
    if (step === 'submitted') return 'completed';
    return 'pending';
  }

  if (options?.allComplete) return 'completed';

  const order: ApplicantTimelineStep[] = [
    'submitted',
    'review',
    'approved',
    'sign_lease',
    'complete',
  ];
  const cur = order.indexOf(current);
  const idx = order.indexOf(step);

  if (idx < cur) return 'completed';
  if (idx === cur) return 'current';
  return 'pending';
}

import type { Payment } from '../types';

export type PaymentStatusTone = 'paid' | 'review' | 'rejected' | 'overdue' | 'pending' | 'neutral';

/** Human-readable payment / proof status for staff and tenants. */
export function paymentStatusDisplay(payment: Pick<
  Payment,
  'status' | 'reviewLabel' | 'hasProof' | 'proofOfPaymentFiles' | 'rejectionReason'
>): { label: string; tone: PaymentStatusTone; detail?: string } {
  const status = String(payment.status || '');
  const label = String(payment.reviewLabel || '').toLowerCase();
  const hasProof =
    Boolean(payment.hasProof)
    || (payment.proofOfPaymentFiles?.length ?? 0) > 0
    || label === 'under_review';

  if (status === 'Paid' || label === 'confirmed') {
    return { label: 'Confirmed', tone: 'paid' };
  }
  if (label === 'rejected' || status === 'Failed') {
    return {
      label: 'Proof rejected',
      tone: 'rejected',
      detail: (payment.rejectionReason || '').trim() || undefined,
    };
  }
  if (label === 'cleared') {
    return { label: 'Cleared', tone: 'neutral' };
  }
  if (hasProof && (status === 'Pending' || status === 'Overdue' || label === 'under_review')) {
    return { label: 'Under review', tone: 'review' };
  }
  if (status === 'Overdue') {
    return { label: 'Past due', tone: 'overdue' };
  }
  if (status === 'Pending') {
    return { label: 'Awaiting payment', tone: 'pending' };
  }
  return { label: status || 'Unknown', tone: 'neutral' };
}

export function paymentStatusPillClass(tone: PaymentStatusTone): string {
  switch (tone) {
    case 'paid':
      return 'bg-emerald-100 text-emerald-800';
    case 'review':
      return 'bg-amber-100 text-amber-900';
    case 'rejected':
      return 'bg-rose-100 text-rose-800';
    case 'overdue':
      return 'bg-rose-100 text-rose-700';
    case 'pending':
      return 'bg-slate-100 text-slate-700';
    default:
      return 'bg-slate-100 text-slate-600';
  }
}

export function isPaymentAwaitingProofReview(payment: Payment): boolean {
  if (payment.status !== 'Pending' && payment.status !== 'Overdue') return false;
  return Boolean(
    payment.hasProof
    || (payment.proofOfPaymentFiles && payment.proofOfPaymentFiles.length > 0)
    || payment.reviewLabel === 'under_review',
  );
}

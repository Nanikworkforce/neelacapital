import { describe, expect, it } from 'vitest';
import {
  isPaymentAwaitingProofReview,
  paymentStatusDisplay,
} from './paymentStatus';

describe('paymentStatusDisplay', () => {
  it('marks confirmed paid payments', () => {
    expect(paymentStatusDisplay({ status: 'Paid', reviewLabel: 'confirmed' }).tone).toBe('paid');
  });

  it('marks proof under review', () => {
    const result = paymentStatusDisplay({
      status: 'Pending',
      reviewLabel: 'under_review',
      hasProof: true,
    });
    expect(result.label).toBe('Under review');
    expect(result.tone).toBe('review');
  });

  it('marks overdue without proof as past due', () => {
    const result = paymentStatusDisplay({ status: 'Overdue' });
    expect(result.label).toBe('Past due');
    expect(result.tone).toBe('overdue');
  });
});

describe('isPaymentAwaitingProofReview', () => {
  it('is true when pending/overdue has proof', () => {
    expect(
      isPaymentAwaitingProofReview({
        id: '1',
        status: 'Pending',
        hasProof: true,
      } as never),
    ).toBe(true);
  });

  it('is false when paid', () => {
    expect(
      isPaymentAwaitingProofReview({
        id: '1',
        status: 'Paid',
        hasProof: true,
      } as never),
    ).toBe(false);
  });
});

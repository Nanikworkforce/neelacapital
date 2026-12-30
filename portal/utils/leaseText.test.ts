import { describe, expect, it } from 'vitest';
import { splitAtSignatures } from './leaseText';

const NCI = [
  'PART 2: RESIDENTIAL RENTAL APPLICATION',
  'Applicant Signature: ____  |  Date: ____',
  'PART 3: RESIDENTIAL LEASE AGREEMENT (MONTH-TO-MONTH)',
  'Monthly Rent: $1,500.00',
  'Tenant 1 Signature: ____  |  Printed Name / Date: ____',
].join('\n\n');

describe('splitAtSignatures', () => {
  it('shows the whole NCI lease, not just the application part', () => {
    const { body } = splitAtSignatures(NCI);
    expect(body).toContain('Monthly Rent: $1,500.00');
    expect(body).not.toContain('Tenant 1 Signature');
  });

  it('keeps the addendum in view', () => {
    const { body } = splitAtSignatures(`${NCI}\n\nADDENDUM TO RESIDENTIAL LEASE AGREEMENT\n\nSpecial Terms: Free parking`);
    expect(body).toContain('Free parking');
  });

  it('still cuts older leases at their signatures', () => {
    expect(splitAtSignatures("Terms\n\nSIGNATURES\nPrint Name: Jo").body).toBe('Terms');
  });
});

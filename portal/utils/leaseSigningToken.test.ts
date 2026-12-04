import { describe, expect, it } from 'vitest';
import { resolveLeaseSigningToken } from './leaseSigningToken';

describe('resolveLeaseSigningToken', () => {
  it('prefers path token over query', () => {
    expect(resolveLeaseSigningToken('path-uuid', '?token=query-uuid')).toBe('path-uuid');
  });

  it('falls back to query token', () => {
    expect(resolveLeaseSigningToken(null, '?token=query-uuid')).toBe('query-uuid');
  });

  it('returns null when neither is present', () => {
    expect(resolveLeaseSigningToken('', '')).toBeNull();
    expect(resolveLeaseSigningToken(undefined, '?other=1')).toBeNull();
  });
});

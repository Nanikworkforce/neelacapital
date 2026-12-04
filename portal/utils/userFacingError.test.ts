import { describe, expect, it } from 'vitest';
import {
  SERVER_UNREACHABLE,
  isNetworkFailure,
  softenMessage,
  userFacingError,
} from './userFacingError';

describe('userFacingError', () => {
  it('softens raw network failures', () => {
    expect(softenMessage('Failed to fetch')).toBe(SERVER_UNREACHABLE);
    expect(userFacingError(new TypeError('Failed to fetch'), 'fallback')).toBe(SERVER_UNREACHABLE);
    expect(isNetworkFailure(new TypeError('NetworkError when attempting to fetch'))).toBe(true);
  });

  it('keeps useful server messages', () => {
    expect(userFacingError(new Error('Please complete all required fields'), 'fallback')).toBe(
      'Please complete all required fields',
    );
  });

  it('uses fallback when error has no message', () => {
    expect(userFacingError({}, 'Could not load the lease PDF')).toBe('Could not load the lease PDF');
  });
});

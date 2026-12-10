/** Shown instead of browser/network errors such as "Failed to fetch". */
export const SERVER_UNREACHABLE =
  'This is taking longer than usual. Please try again in a moment.';

const NETWORK_TEXT =
  /failed to fetch|networkerror|network error|load failed|err_connection|network request failed|timed out|timeout|failed to load/i;

export function isNetworkFailure(error: unknown): boolean {
  if (error instanceof Error && error.name === 'NetworkError') return true;
  if (!(error instanceof Error)) return false;
  return error.name === 'TypeError' || NETWORK_TEXT.test(error.message || '');
}

export function softenMessage(message: string): string {
  const text = message.trim();
  if (!text || NETWORK_TEXT.test(text)) return SERVER_UNREACHABLE;
  return text;
}

export function userFacingError(error: unknown, fallback: string): string {
  if (typeof error === 'string') return softenMessage(error || fallback);
  if (isNetworkFailure(error)) return SERVER_UNREACHABLE;
  if (error instanceof Error && error.message.trim()) return softenMessage(error.message);
  return fallback;
}

function networkError(): Error {
  const err = new Error(SERVER_UNREACHABLE);
  err.name = 'NetworkError';
  return err;
}

const REQUEST_TIMEOUT_MS = 20_000;

/** fetch() that gives up after 20s (or timeoutMs) and throws a plain message instead of "Failed to fetch". */
export async function browserFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const callerSignal = init?.signal;
  const timeoutSignal =
    typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(timeoutMs)
      : undefined;
  const signal =
    callerSignal && timeoutSignal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([callerSignal, timeoutSignal])
      : timeoutSignal ?? callerSignal;

  try {
    return await fetch(input, { ...init, signal });
  } catch (error) {
    if (callerSignal?.aborted) throw error;
    const name = error instanceof Error ? error.name : '';
    if (isNetworkFailure(error) || name === 'TimeoutError' || name === 'AbortError') {
      throw networkError();
    }
    throw error;
  }
}

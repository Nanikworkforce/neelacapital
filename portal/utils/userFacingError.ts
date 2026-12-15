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

/**
 * How long to wait for the server to start answering. The backend can need most of a minute to
 * wake from idle, so anything shorter turns a slow first load into an error.
 */
const REQUEST_TIMEOUT_MS = 60_000;

/**
 * fetch() that gives up if the server has not started answering after 60s (or timeoutMs) and throws a
 * plain message instead of "Failed to fetch". The limit covers waiting for the response to start, not
 * downloading its body, so a large PDF on a slow phone connection is not cut off half way.
 */
export async function browserFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs: number = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const callerSignal = init?.signal;
  // Our own controller, so the wait-for-headers timer can be stopped once the response starts.
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCallerAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (error) {
    if (callerSignal?.aborted) throw error;
    const name = error instanceof Error ? error.name : '';
    if (timedOut || isNetworkFailure(error) || name === 'TimeoutError' || name === 'AbortError') {
      const err = networkError();
      if (timedOut) (err as Error & { timedOut?: boolean }).timedOut = true;
      throw err;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** True when browserFetch gave up waiting (as opposed to the connection failing outright). */
export function isRequestTimeout(error: unknown): boolean {
  return Boolean(error && (error as { timedOut?: boolean }).timedOut);
}

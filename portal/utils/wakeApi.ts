import { getApiOrigin } from './apiOrigin';
import { browserFetch } from './userFacingError';

/** Quietly wake a sleeping API so the first real request is less likely to fail. */
const WAKE_TIMEOUT_MS = 75_000;
const WAKE_COOLDOWN_MS = 2 * 60_000;

let wakePromise: Promise<void> | null = null;
let lastWakeAt = 0;

/**
 * Fire-and-forget (or awaitable) ping. Safe to call often — deduped + cooldown.
 * Never throws.
 */
export function wakeApi(): Promise<void> {
  const now = Date.now();
  if (wakePromise) return wakePromise;
  if (now - lastWakeAt < WAKE_COOLDOWN_MS) return Promise.resolve();

  const origin = getApiOrigin();
  // Small reply that still touches the database; the listings themselves load separately.
  const url = `${origin}/api/health/`;

  wakePromise = (async () => {
    try {
      await browserFetch(url, { method: 'GET', cache: 'no-store', headers: { Accept: 'application/json' } }, WAKE_TIMEOUT_MS);
      lastWakeAt = Date.now();
    } catch {
      // Ignore — caller will still try the real request.
    } finally {
      wakePromise = null;
    }
  })();

  return wakePromise;
}

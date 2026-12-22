import type { Property } from '../types';

/**
 * Public listings from the last visit, kept on the device so they appear at once
 * while a slow server is still answering. The fresh copy always replaces them.
 */
const KEY = 'neela_public_listings_v2';
const FRESH_MS = 5 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export interface SavedListings {
  data: Property[];
  /** True when recent enough to skip asking the server again. */
  fresh: boolean;
}

export function readSavedListings(now = Date.now()): SavedListings | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data: Property[]; ts: number };
    const age = now - parsed.ts;
    if (!Array.isArray(parsed.data) || !(age >= 0 && age < KEEP_MS)) return null;
    return { data: parsed.data, fresh: age < FRESH_MS };
  } catch {
    return null;
  }
}

export function saveListings(data: Property[], now = Date.now()): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ data, ts: now }));
  } catch {
    /* storage full or blocked: the page still works, just without the head start */
  }
}

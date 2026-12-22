import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readSavedListings, saveListings } from './listingsCache';
import { fitWithin } from './shrinkPhoto';

const MINUTE = 60_000;

describe('saved listings', () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
    });
  });

  it('is fresh, then old but usable, then gone', () => {
    const rows = [{ id: '1' }] as any;
    saveListings(rows, 0);
    expect(readSavedListings(MINUTE)).toEqual({ data: rows, fresh: true });
    expect(readSavedListings(60 * MINUTE)?.fresh).toBe(false);
    expect(readSavedListings(8 * 24 * 60 * MINUTE)).toBeNull();
  });

  it('survives damaged or blocked storage', () => {
    store.set('neela_public_listings_v2', '{oops');
    expect(readSavedListings()).toBeNull();
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); } });
    expect(readSavedListings()).toBeNull();
    expect(() => saveListings([])).not.toThrow();
  });
});

describe('photo size', () => {
  it('shrinks big photos, keeps the shape, never enlarges', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

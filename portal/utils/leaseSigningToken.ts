/**
 * Resolve a lease-signing token from a path param and/or ?token= query.
 * Path tokens are preferred — email Safe Links often strip query strings.
 */
export function resolveLeaseSigningToken(
  pathToken?: string | null,
  search: string = typeof window !== 'undefined' ? window.location.search : '',
): string | null {
  const fromPath = (pathToken || '').trim();
  if (fromPath) return fromPath;
  try {
    const fromQuery = new URLSearchParams(search).get('token');
    const trimmed = (fromQuery || '').trim();
    return trimmed || null;
  } catch {
    return null;
  }
}

/** Frontend-only preview — no Supabase required when enabled */
export function isDemoMode(): boolean {
  if (process.env.NEXT_PUBLIC_DEMO_MODE === 'true') return true
  if (typeof window !== 'undefined' && window.location.search.includes('demo=true')) return true
  return !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
}

export function isDemoReservationId(id: string): boolean {
  return id === '00000000-0000-0000-0000-000000000001' || id.startsWith('demo-')
}

import type { GuestSessionPayload } from './neela-api'

const SESSION_KEY = 'neela_guest_sessions'

type SessionStore = Record<string, GuestSessionPayload>

function readStore(): SessionStore {
  if (typeof window === 'undefined') return {}
  try {
    return JSON.parse(sessionStorage.getItem(SESSION_KEY) || '{}') as SessionStore
  } catch {
    return {}
  }
}

export function storeGuestSession(reservationId: string, payload: GuestSessionPayload) {
  if (typeof window === 'undefined') return
  const store = readStore()
  store[reservationId] = payload
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(store))
}

export function getStoredGuestSession(reservationId: string): GuestSessionPayload | null {
  return readStore()[reservationId] || null
}

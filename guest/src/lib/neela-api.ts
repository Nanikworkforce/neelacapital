import type { Property, Reservation } from './supabase'

const API_BASE = (process.env.NEXT_PUBLIC_NEELA_API_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')

export interface GuestSessionPayload {
  source: 'django'
  reservation: Reservation
  property: Property
}

export async function validatePinWithNeelaApi(pin: string): Promise<GuestSessionPayload> {
  const params = new URLSearchParams({ pin })
  const response = await fetch(`${API_BASE}/api/short-stay-bookings/validate-pin/?${params}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    const err = await response.json().catch(() => ({}))
    throw new Error((err as { error?: string }).error || 'Invalid code')
  }
  return response.json()
}

export async function fetchGuestSession(reservationId: string): Promise<GuestSessionPayload> {
  const params = new URLSearchParams({ reservation_id: reservationId })
  const response = await fetch(`${API_BASE}/api/short-stay-bookings/guest-session/?${params}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  })
  if (!response.ok) {
    throw new Error('Session not found')
  }
  return response.json()
}

export function isDjangoReservationId(id: string | null): boolean {
  return !!id && id.startsWith('ss-')
}

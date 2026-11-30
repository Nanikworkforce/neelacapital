import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { isDemoMode, isDemoReservationId } from './demo-mode'
import { DEMO_RESERVATION_ID, mockProperty, mockReservation } from './mock-data'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ''

export const demoMode = isDemoMode()

/** Safe client — null in demo mode (never throws on import) */
export const supabase: SupabaseClient | null =
  !demoMode && supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null

export interface Property {
  id: string
  name: string
  address: string
  latitude?: number | null
  longitude?: number | null
  wifi_name: string
  wifi_password: string
  house_rules: string[]
  contact_phone: string
  check_in_time: string
  check_out_time: string
  emergency_contacts: {
    name: string
    phone: string
    type: 'host' | 'emergency' | 'local'
  }[]
  created_at: string
  updated_at: string
}

export interface LocalGuide {
  id: string
  property_id: string
  category: 'dining' | 'attractions' | 'fitness' | 'groceries' | 'transportation'
  name: string
  description: string
  address: string
  phone?: string
  website?: string
  image_url?: string
  rating?: number
  price_range?: '$' | '$$' | '$$$' | '$$$$'
  delivery_available?: boolean
  delivery_platforms?: string[]
  hours?: { [key: string]: string }
  created_at: string
  updated_at: string
}

export interface GuestLog {
  id: string
  property_id: string
  guest_name?: string
  reservation_id?: string
  category: 'plumbing' | 'wifi' | 'appliance' | 'other'
  message: string
  status: 'pending' | 'in_progress' | 'resolved'
  priority: 'low' | 'medium' | 'high'
  created_at: string
  updated_at: string
  resolved_at?: string
}

export interface ContentManagement {
  id: string
  property_id: string
  section: 'welcome' | 'house_rules' | 'local_guide' | 'checkout'
  content: unknown
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface Reservation {
  id: string
  property_id: string
  guest_name: string
  pin_code: string
  start_date: string
  end_date: string
  guest_count: number
  bedrooms: number
  beds: number
  created_at: string
  updated_at: string
}

function requireClient(): SupabaseClient {
  if (!supabase) throw new Error('Supabase is not configured')
  return supabase
}

export const getProperty = async (propertyId: string) => {
  if (demoMode) return mockProperty
  const { data, error } = await requireClient()
    .from('properties')
    .select('*')
    .eq('id', propertyId)
    .single()
  if (error) throw error
  return data as Property
}

export const getLocalGuides = async (propertyId: string, category?: string) => {
  if (demoMode) return []
  let query = requireClient().from('local_guides').select('*').eq('property_id', propertyId)
  if (category) query = query.eq('category', category)
  const { data, error } = await query.order('name')
  if (error) throw error
  return data as LocalGuide[]
}

export const createGuestLog = async (
  logData: Omit<GuestLog, 'id' | 'created_at' | 'updated_at' | 'resolved_at'>
) => {
  if (demoMode) {
    return {
      ...logData,
      id: 'demo-log',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    } as GuestLog
  }
  const { data, error } = await requireClient()
    .from('guest_logs')
    .insert(logData)
    .select()
    .single()
  if (error) throw error
  return data as GuestLog
}

export const getContentManagement = async (propertyId: string, section: string) => {
  if (demoMode) throw new Error('No content in demo mode')
  const { data, error } = await requireClient()
    .from('content_management')
    .select('*')
    .eq('property_id', propertyId)
    .eq('section', section)
    .eq('is_active', true)
    .single()
  if (error) throw error
  return data as ContentManagement
}

export const getReservationByPin = async (pin: string) => {
  if (demoMode) {
    if (pin.length === 4) return { ...mockReservation, pin_code: pin }
    throw new Error('Invalid PIN')
  }
  const { data, error } = await requireClient()
    .from('reservations')
    .select('*')
    .eq('pin_code', pin)
    .single()
  if (error) throw error
  return data as Reservation
}

export const getReservationById = async (reservationId: string) => {
  if (demoMode || isDemoReservationId(reservationId)) return mockReservation
  const { data, error } = await requireClient()
    .from('reservations')
    .select('*')
    .eq('id', reservationId)
    .single()
  if (error) throw error
  return data as Reservation
}

export async function getPropertyImagesByType(
  _propertyId: string,
  _imageType: string
): Promise<string | null> {
  if (demoMode) return null
  const { data, error } = await requireClient()
    .from('property_images')
    .select('url')
    .eq('property_id', _propertyId)
    .eq('image_type', _imageType)
    .order('is_main', { ascending: false })
    .order('order_index', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error('Error fetching image', error)
    return null
  }
  return data?.url ?? null
}

export async function getPropertyImages(propertyId: string, imageType?: string): Promise<unknown[]> {
  if (demoMode) return []
  let query = requireClient()
    .from('property_images')
    .select('*')
    .eq('property_id', propertyId)
    .order('order_index')
  if (imageType) query = query.eq('image_type', imageType)
  const { data, error } = await query
  if (error) {
    console.error('Error fetching property images:', error)
    return []
  }
  return data || []
}

export { DEMO_RESERVATION_ID }

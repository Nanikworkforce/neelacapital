// Auto-generated types will go here when you run: npm run db:generate-types
// For now, we'll use the manual types from supabase.ts

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export interface Database {
  public: {
    Tables: {
      properties: {
        Row: {
          id: string
          name: string
          address: string
          latitude: number | null
          longitude: number | null
          wifi_name: string | null
          wifi_password: string | null
          house_rules: Json
          contact_phone: string | null
          check_in_time: string
          check_out_time: string
          emergency_contacts: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          name: string
          address: string
          latitude?: number | null
          longitude?: number | null
          wifi_name?: string | null
          wifi_password?: string | null
          house_rules?: Json
          contact_phone?: string | null
          check_in_time?: string
          check_out_time?: string
          emergency_contacts?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          name?: string
          address?: string
          latitude?: number | null
          longitude?: number | null
          wifi_name?: string | null
          wifi_password?: string | null
          house_rules?: Json
          contact_phone?: string | null
          check_in_time?: string
          check_out_time?: string
          emergency_contacts?: Json
          created_at?: string
          updated_at?: string
        }
      }
      local_guides: {
        Row: {
          id: string
          property_id: string
          category: 'dining' | 'attractions' | 'fitness' | 'groceries' | 'transportation'
          name: string
          description: string | null
          address: string | null
          phone: string | null
          website: string | null
          image_url: string | null
          rating: number | null
          price_range: '$' | '$$' | '$$$' | '$$$$' | null
          delivery_available: boolean | null
          hours: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          property_id: string
          category: 'dining' | 'attractions' | 'fitness' | 'groceries' | 'transportation'
          name: string
          description?: string | null
          address?: string | null
          phone?: string | null
          website?: string | null
          image_url?: string | null
          rating?: number | null
          price_range?: '$' | '$$' | '$$$' | '$$$$' | null
          delivery_available?: boolean | null
          hours?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          property_id?: string
          category?: 'dining' | 'attractions' | 'fitness' | 'groceries' | 'transportation'
          name?: string
          description?: string | null
          address?: string | null
          phone?: string | null
          website?: string | null
          image_url?: string | null
          rating?: number | null
          price_range?: '$' | '$$' | '$$$' | '$$$$' | null
          delivery_available?: boolean | null
          hours?: Json
          created_at?: string
          updated_at?: string
        }
      }
      guest_logs: {
        Row: {
          id: string
          property_id: string
          guest_name: string | null
          reservation_id: string | null
          category: 'plumbing' | 'wifi' | 'appliance' | 'other'
          message: string
          status: 'pending' | 'in_progress' | 'resolved'
          priority: 'low' | 'medium' | 'high'
          created_at: string
          updated_at: string
          resolved_at: string | null
        }
        Insert: {
          id?: string
          property_id: string
          guest_name?: string | null
          reservation_id?: string | null
          category: 'plumbing' | 'wifi' | 'appliance' | 'other'
          message: string
          status?: 'pending' | 'in_progress' | 'resolved'
          priority?: 'low' | 'medium' | 'high'
          created_at?: string
          updated_at?: string
          resolved_at?: string | null
        }
        Update: {
          id?: string
          property_id?: string
          guest_name?: string | null
          reservation_id?: string | null
          category?: 'plumbing' | 'wifi' | 'appliance' | 'other'
          message?: string
          status?: 'pending' | 'in_progress' | 'resolved'
          priority?: 'low' | 'medium' | 'high'
          created_at?: string
          updated_at?: string
          resolved_at?: string | null
        }
      }
      content_management: {
        Row: {
          id: string
          property_id: string
          section: 'welcome' | 'house_rules' | 'local_guide' | 'checkout'
          content: Json
          is_active: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          property_id: string
          section: 'welcome' | 'house_rules' | 'local_guide' | 'checkout'
          content: Json
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          property_id?: string
          section?: 'welcome' | 'house_rules' | 'local_guide' | 'checkout'
          content?: Json
          is_active?: boolean
          created_at?: string
          updated_at?: string
        }
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

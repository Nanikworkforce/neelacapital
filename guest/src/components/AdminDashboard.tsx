'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { 
  Calendar, 
  MessageSquare, 
  Home, 
  Settings,
  LogOut,
  Plus,
  Edit,
  Trash2,
  Eye,
  Clock,
  CheckCircle,
  AlertCircle
} from 'lucide-react'
import { supabase, Reservation, GuestLog, Property, demoMode } from '@/lib/supabase'
import { mockProperty, mockReservation } from '@/lib/mock-data'
import PropertyManagement from './PropertyManagement'

type TabType = 'reservations' | 'requests' | 'properties' | 'settings'

export default function AdminDashboard() {
  const [activeTab, setActiveTab] = useState<TabType>('reservations')
  const [reservations, setReservations] = useState<Reservation[]>([])
  const [guestLogs, setGuestLogs] = useState<GuestLog[]>([])
  const [properties, setProperties] = useState<Property[]>([])
  const [loading, setLoading] = useState(true)
  const router = useRouter()

  const [showCreateReservation, setShowCreateReservation] = useState(false)
  const [editingReservation, setEditingReservation] = useState<Reservation | null>(null)

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    try {
      setLoading(true)

      if (demoMode) {
        setReservations([mockReservation as Reservation])
        setGuestLogs([])
        setProperties([mockProperty as Property])
        return
      }

      const [reservationsData, logsData, propertiesData] = await Promise.all([
        supabase!.from('reservations').select('*').order('start_date', { ascending: false }),
        supabase!.from('guest_logs').select('*').order('created_at', { ascending: false }),
        supabase!.from('properties').select('*').order('name')
      ])

      if (reservationsData.error) throw reservationsData.error
      if (logsData.error) throw logsData.error
      if (propertiesData.error) throw propertiesData.error

      setReservations(reservationsData.data || [])
      setGuestLogs(logsData.data || [])
      setProperties(propertiesData.data || [])
    } catch (error) {
      console.error('Error fetching data:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleLogout = () => {
    sessionStorage.removeItem('admin_authenticated')
    router.push('/admin')
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending': return 'text-yellow-600 bg-yellow-100'
      case 'in_progress': return 'text-blue-600 bg-blue-100'
      case 'resolved': return 'text-green-600 bg-green-100'
      default: return 'text-gray-600 bg-gray-100'
    }
  }

  const getPriorityIcon = (priority: string) => {
    switch (priority) {
      case 'high': return <AlertCircle className="w-4 h-4 text-red-500" />
      case 'medium': return <Clock className="w-4 h-4 text-yellow-500" />
      case 'low': return <CheckCircle className="w-4 h-4 text-green-500" />
      default: return <Clock className="w-4 h-4 text-gray-500" />
    }
  }

  const updateLogStatus = async (logId: string, newStatus: 'pending' | 'in_progress' | 'resolved') => {
    if (demoMode) return
    try {
      const { error } = await supabase!
        .from('guest_logs')
        .update({ 
          status: newStatus,
          resolved_at: newStatus === 'resolved' ? new Date().toISOString() : null
        })
        .eq('id', logId)

      if (error) throw error
      
      // Refresh data
      fetchData()
    } catch (error) {
      console.error('Error updating log status:', error)
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center gradient-mesh">
        <div className="h-12 w-12 animate-spin rounded-full border-[3px] border-neela-teal/20 border-t-neela-teal" />
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-neela-cream">
      {/* Header */}
      <div className="border-b border-neela-teal/10 bg-white/80 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-neela-teal to-neela-deep shadow-glow-teal">
                <span className="font-display text-[10px] font-semibold text-white">NCI</span>
              </div>
              <div>
                <h1 className="font-display text-lg font-medium text-neela-ink">Admin Panel</h1>
                <p className="text-xs text-neela-ink/40">Neela Capital Investments</p>
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="btn-glass text-sm"
            >
              <LogOut className="h-4 w-4" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {/* Navigation Tabs */}
        <div className="glass-card mb-8 flex gap-1 overflow-x-auto rounded-2xl p-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button
            onClick={() => setActiveTab('reservations')}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-300 sm:px-6 sm:py-3 sm:text-base ${
              activeTab === 'reservations'
                ? 'bg-gradient-to-r from-neela-teal to-neela-deep text-white shadow-glow-teal'
                : 'text-neela-ink/60 hover:bg-white/80 hover:text-neela-ink'
            }`}
          >
            <Calendar className="w-5 h-5 shrink-0" />
            <span className="hidden sm:inline">Reservations</span>
            <span className="sm:hidden">Stays</span>
            <span className="bg-white/20 text-xs px-2 py-1 rounded-full">{reservations.length}</span>
          </button>
          
          <button
            onClick={() => setActiveTab('requests')}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-300 sm:px-6 sm:py-3 sm:text-base ${
              activeTab === 'requests'
                ? 'bg-gradient-to-r from-neela-teal to-neela-deep text-white shadow-glow-teal'
                : 'text-neela-ink/60 hover:bg-white/80 hover:text-neela-ink'
            }`}
          >
            <MessageSquare className="w-5 h-5 shrink-0" />
            <span className="hidden sm:inline">Guest Requests</span>
            <span className="sm:hidden">Requests</span>
            <span className="bg-white/20 text-xs px-2 py-1 rounded-full">
              {guestLogs.filter(log => log.status === 'pending').length}
            </span>
          </button>
          
          <button
            onClick={() => setActiveTab('properties')}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-300 sm:px-6 sm:py-3 sm:text-base ${
              activeTab === 'properties'
                ? 'bg-gradient-to-r from-neela-teal to-neela-deep text-white shadow-glow-teal'
                : 'text-neela-ink/60 hover:bg-white/80 hover:text-neela-ink'
            }`}
          >
            <Home className="w-5 h-5 shrink-0" />
            <span>Properties</span>
            <span className="bg-white/20 text-xs px-2 py-1 rounded-full">{properties.length}</span>
          </button>
        </div>

        {/* Tab Content */}
        {activeTab === 'reservations' && (
          <div className="space-y-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-xl font-bold text-gray-900 sm:text-2xl">Reservations</h2>
              <button
                onClick={() => setShowCreateReservation(true)}
                className="bg-neela-teal hover:bg-neela-teal/90 text-white px-4 py-2 rounded-lg flex items-center justify-center space-x-2 font-medium transition-colors w-full sm:w-auto"
              >
                <Plus className="w-4 h-4" />
                <span>New Reservation</span>
              </button>
            </div>

            {/* Mobile cards */}
            <div className="space-y-3 md:hidden">
              {reservations.map((reservation) => {
                const property = properties.find(p => p.id === reservation.property_id)
                return (
                  <div key={reservation.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold text-gray-900 truncate">{reservation.guest_name}</p>
                        <p className="text-sm text-gray-600 truncate">{property?.name || 'Unknown Property'}</p>
                        <p className="mt-1 text-xs text-gray-500">
                          {new Date(reservation.start_date).toLocaleDateString()} – {new Date(reservation.end_date).toLocaleDateString()}
                        </p>
                        <p className="text-xs text-gray-500">{reservation.guest_count} guests · PIN {reservation.pin_code}</p>
                      </div>
                      <button
                        onClick={() => setEditingReservation(reservation)}
                        className="shrink-0 rounded-lg p-2 text-neela-teal hover:bg-teal-50"
                        aria-label="Edit reservation"
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>

            <div className="hidden md:block bg-white rounded-lg shadow overflow-hidden overflow-x-auto">
              <table className="min-w-full">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Guest</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">PIN</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Dates</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Property</th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Guests</th>
                    <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="bg-white divide-y divide-gray-200">
                  {reservations.map((reservation) => {
                    const property = properties.find(p => p.id === reservation.property_id)
                    return (
                      <tr key={reservation.id} className="hover:bg-gray-50">
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">{reservation.guest_name}</div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span className="bg-gray-100 text-gray-800 text-xs font-mono px-2 py-1 rounded">
                            {reservation.pin_code}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                          {new Date(reservation.start_date).toLocaleDateString()} - {new Date(reservation.end_date).toLocaleDateString()}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                          {property?.name || 'Unknown Property'}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-900">
                          {reservation.guest_count} guests
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                          <div className="flex items-center justify-end space-x-2">
                            <button
                              onClick={() => setEditingReservation(reservation)}
                              className="text-neela-teal hover:text-neela-teal/80 p-1"
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'requests' && (
          <div className="space-y-6">
            <h2 className="text-2xl font-bold text-gray-900">Guest Assistance Requests</h2>
            
            <div className="grid gap-4">
              {guestLogs.map((log) => {
                const property = properties.find(p => p.id === log.property_id)
                return (
                  <div key={log.id} className="bg-white rounded-lg shadow p-6">
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="flex items-center space-x-3 mb-2">
                          {getPriorityIcon(log.priority)}
                          <h3 className="text-lg font-medium text-gray-900">
                            {log.guest_name || 'Anonymous Guest'}
                          </h3>
                          <span className={`px-2 py-1 text-xs font-medium rounded-full ${getStatusColor(log.status)}`}>
                            {log.status.charAt(0).toUpperCase() + log.status.slice(1)}
                          </span>
                        </div>
                        <p className="text-gray-600 mb-2">{log.message}</p>
                        <div className="text-sm text-gray-500">
                          <p>Category: <span className="font-medium">{log.category}</span></p>
                          <p>Property: <span className="font-medium">{property?.name || 'Unknown'}</span></p>
                          <p>Submitted: <span className="font-medium">{new Date(log.created_at).toLocaleString()}</span></p>
                          {log.resolved_at && (
                            <p>Resolved: <span className="font-medium">{new Date(log.resolved_at).toLocaleString()}</span></p>
                          )}
                        </div>
                      </div>
                      <div className="flex space-x-2 ml-4">
                        {log.status === 'pending' && (
                          <button
                            onClick={() => updateLogStatus(log.id, 'in_progress')}
                            className="bg-blue-100 text-blue-800 px-3 py-1 rounded text-sm font-medium hover:bg-blue-200 transition-colors"
                          >
                            Start Working
                          </button>
                        )}
                        {log.status === 'in_progress' && (
                          <button
                            onClick={() => updateLogStatus(log.id, 'resolved')}
                            className="bg-green-100 text-green-800 px-3 py-1 rounded text-sm font-medium hover:bg-green-200 transition-colors"
                          >
                            Mark Resolved
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
              {guestLogs.length === 0 && (
                <div className="text-center py-12 text-gray-500">
                  <MessageSquare className="w-12 h-12 mx-auto mb-4 text-gray-400" />
                  <p>No guest requests yet</p>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'properties' && (
          <PropertyManagement 
            properties={properties} 
            onPropertyChange={fetchData}
          />
        )}
      </div>

      {/* Create/Edit Reservation Modal would go here */}
      {(showCreateReservation || editingReservation) && (
        <ReservationModal
          reservation={editingReservation}
          properties={properties}
          onClose={() => {
            setShowCreateReservation(false)
            setEditingReservation(null)
          }}
          onSave={() => {
            fetchData()
            setShowCreateReservation(false)
            setEditingReservation(null)
          }}
        />
      )}
    </div>
  )
}

// Reservation Modal Component
function ReservationModal({ 
  reservation, 
  properties, 
  onClose, 
  onSave 
}: {
  reservation: Reservation | null
  properties: Property[]
  onClose: () => void
  onSave: () => void
}) {
  const [formData, setFormData] = useState({
    property_id: reservation?.property_id || properties[0]?.id || '',
    guest_name: reservation?.guest_name || '',
    pin_code: reservation?.pin_code || '',
    start_date: reservation?.start_date || '',
    end_date: reservation?.end_date || '',
    guest_count: reservation?.guest_count || 2,
    bedrooms: reservation?.bedrooms || 1,
    beds: reservation?.beds || 1
  })
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)

    try {
      if (demoMode) {
        onSave()
        return
      }
      if (reservation) {
        const { error } = await supabase!
          .from('reservations')
          .update(formData)
          .eq('id', reservation.id)
        
        if (error) throw error
      } else {
        const { error } = await supabase!
          .from('reservations')
          .insert([formData])
        
        if (error) throw error
      }
      
      onSave()
    } catch (error) {
      console.error('Error saving reservation:', error)
      alert('Error saving reservation. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-lg sm:p-6">
        <h3 className="text-lg font-medium text-gray-900 mb-4">
          {reservation ? 'Edit Reservation' : 'Create New Reservation'}
        </h3>
        
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Property</label>
            <select
              value={formData.property_id}
              onChange={(e) => setFormData({ ...formData, property_id: e.target.value })}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
              required
            >
              {properties.map((property) => (
                <option key={property.id} value={property.id}>
                  {property.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Guest Name</label>
            <input
              type="text"
              value={formData.guest_name}
              onChange={(e) => setFormData({ ...formData, guest_name: e.target.value })}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">PIN Code</label>
            <input
              type="text"
              value={formData.pin_code}
              onChange={(e) => setFormData({ ...formData, pin_code: e.target.value })}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
              maxLength={10}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Start Date</label>
              <input
                type="date"
                value={formData.start_date}
                onChange={(e) => setFormData({ ...formData, start_date: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">End Date</label>
              <input
                type="date"
                value={formData.end_date}
                onChange={(e) => setFormData({ ...formData, end_date: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Guests</label>
              <input
                type="number"
                min="1"
                value={formData.guest_count}
                onChange={(e) => setFormData({ ...formData, guest_count: parseInt(e.target.value) })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Bedrooms</label>
              <input
                type="number"
                min="1"
                value={formData.bedrooms}
                onChange={(e) => setFormData({ ...formData, bedrooms: parseInt(e.target.value) })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Beds</label>
              <input
                type="number"
                min="1"
                value={formData.beds}
                onChange={(e) => setFormData({ ...formData, beds: parseInt(e.target.value) })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                required
              />
            </div>
          </div>

          <div className="flex space-x-3 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-gray-200 text-gray-800 py-2 rounded-lg font-medium hover:bg-gray-300 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 bg-neela-teal hover:bg-neela-teal/90 disabled:bg-gray-400 text-white py-2 rounded-lg font-medium transition-colors"
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

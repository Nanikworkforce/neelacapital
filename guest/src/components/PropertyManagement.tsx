'use client'

import { useState, useEffect } from 'react'
import { 
  Plus, 
  Edit, 
  Trash2, 
  Save, 
  X, 
  MapPin, 
  Wifi, 
  Phone, 
  Clock, 
  Users, 
  Upload,
  Image as ImageIcon,
  Copy,
  Settings,
  Home,
  FileText,
  AlertTriangle
} from 'lucide-react'
import { supabase, Property } from '@/lib/supabase'
import { geocodeAddress } from '@/lib/places'

// Geocode status types
type GeoStatus = 'idle' | 'loading' | 'success' | 'error'
import { propertyTemplates, getTemplateById, getDefaultTemplate, PropertyTemplate } from '@/lib/property-templates'
import { seedPropertyWithDefaultImages } from '@/lib/seed-property-images'
import PropertyImageManager from './PropertyImageManager'
import PropertyContentManager from './PropertyContentManager'
import ImageSeeder from './ImageSeeder'

interface PropertyManagementProps {
  properties: Property[]
  onPropertyChange: () => void
}

interface PropertyFormData {
  name: string
  address: string
  latitude?: number
  longitude?: number
  wifi_name: string
  wifi_password: string
  house_rules: string[]
  contact_phone: string
  check_in_time: string
  check_out_time: string
  emergency_contacts: Array<{
    name: string
    phone: string
    type: 'host' | 'emergency' | 'local' | 'maintenance'
  }>
}

export default function PropertyManagement({ properties, onPropertyChange }: PropertyManagementProps) {
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [editingProperty, setEditingProperty] = useState<Property | null>(null)
  const [selectedTemplate, setSelectedTemplate] = useState<string>('')
  const [propertyForm, setPropertyForm] = useState<PropertyFormData>({
    name: '',
    address: '',
    wifi_name: '',
    wifi_password: '',
    house_rules: [],
    contact_phone: '',
    check_in_time: '15:00',
    check_out_time: '11:00',
    emergency_contacts: []
  })
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<'basic' | 'rules' | 'contacts' | 'images' | 'content'>('basic')
  const [propertyImages, setPropertyImages] = useState<any[]>([])
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)

  // Geocode feedback state
  const [geoStatus, setGeoStatus] = useState<GeoStatus>('idle')
  const [geoCoords, setGeoCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [geoMessage, setGeoMessage] = useState<string>('')

  const resetForm = () => {
    setPropertyForm({
      name: '',
      address: '',
      wifi_name: '',
      wifi_password: '',
      house_rules: [],
      contact_phone: '',
      check_in_time: '15:00',
      check_out_time: '11:00',
      emergency_contacts: []
    })
    setSelectedTemplate('')
    setActiveTab('basic')
  }

  const handleCreateNew = () => {
    resetForm()
    setEditingProperty(null)
    setShowCreateModal(true)
  }

  const handleEdit = async (property: Property) => {
    setPropertyForm({
      name: property.name,
      address: property.address,
      latitude: property.latitude || undefined,
      longitude: property.longitude || undefined,
      wifi_name: property.wifi_name || '',
      wifi_password: property.wifi_password || '',
      house_rules: Array.isArray(property.house_rules) ? property.house_rules : [],
      contact_phone: property.contact_phone || '',
      check_in_time: property.check_in_time,
      check_out_time: property.check_out_time,
      emergency_contacts: Array.isArray(property.emergency_contacts) ? property.emergency_contacts : []
    })
    setEditingProperty(property)
    
    // Fetch property images
    await fetchPropertyImages(property.id)
    
    setShowCreateModal(true)
  }

  const fetchPropertyImages = async (propertyId: string) => {
    try {
      const { data, error } = await supabase
        .from('property_images')
        .select('*')
        .eq('property_id', propertyId)
        .order('order_index', { ascending: true })
      
      if (error) throw error
      setPropertyImages(data || [])
    } catch (error) {
      console.error('Error fetching property images:', error)
      setPropertyImages([])
    }
  }

  const handleTemplateSelect = (templateId: string) => {
    const template = getTemplateById(templateId)
    if (template) {
      setSelectedTemplate(templateId)
      setPropertyForm({
        name: template.defaults.name,
        address: template.defaults.address,
        wifi_name: template.defaults.wifi_name,
        wifi_password: template.defaults.wifi_password,
        house_rules: template.defaults.house_rules,
        contact_phone: template.defaults.contact_phone,
        check_in_time: template.defaults.check_in_time,
        check_out_time: template.defaults.check_out_time,
        emergency_contacts: template.defaults.emergency_contacts
      })
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      // Auto-geocode coordinates if missing
      let latitude = propertyForm.latitude
      let longitude = propertyForm.longitude

      if ((latitude === undefined || longitude === undefined) && propertyForm.address) {
        try {
          const coords = await geocodeAddress(propertyForm.address)
          if (coords) {
            latitude = coords.lat
            longitude = coords.lng
          }
        } catch (err) {
          console.warn('Geocoding failed, continuing without coordinates', err)
        }
      }

      const propertyData = {
        ...propertyForm,
        latitude,
        longitude,
        house_rules: propertyForm.house_rules,
        emergency_contacts: propertyForm.emergency_contacts
      }

      if (editingProperty) {
        // Update existing property
        const { error } = await supabase
          .from('properties')
          .update(propertyData)
          .eq('id', editingProperty.id)
        
        if (error) throw error
      } else {
        // Create new property
        const { data: newProperty, error } = await supabase
          .from('properties')
          .insert([propertyData])
          .select()
          .single()
        
        if (error) throw error

        // Seed the new property with default images
        if (newProperty) {
          await seedPropertyWithDefaultImages(newProperty.id)
        }

        // If using a template, create default content management entries
        if (selectedTemplate && newProperty) {
          const template = getTemplateById(selectedTemplate)
          if (template) {
            await createDefaultContent(newProperty.id, template)
          }
        }
      }

      onPropertyChange()
      setShowCreateModal(false)
      resetForm()
    } catch (error) {
      console.error('Error saving property:', error)
      alert('Error saving property. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const createDefaultContent = async (propertyId: string, template: PropertyTemplate) => {
    try {
      // Create welcome content
      await supabase.from('content_management').insert([
        {
          property_id: propertyId,
          section: 'welcome',
          content: template.defaults.welcome_content
        }
      ])

      // Create checkout content
      await supabase.from('content_management').insert([
        {
          property_id: propertyId,
          section: 'checkout',
          content: template.defaults.checkout_content
        }
      ])
    } catch (error) {
      console.error('Error creating default content:', error)
    }
  }

  const handleDelete = async (propertyId: string) => {
    try {
      const { error } = await supabase
        .from('properties')
        .delete()
        .eq('id', propertyId)
      
      if (error) throw error
      
      onPropertyChange()
      setDeleteConfirm(null)
    } catch (error) {
      console.error('Error deleting property:', error)
      alert('Error deleting property. Please try again.')
    }
  }

  const addHouseRule = () => {
    setPropertyForm({
      ...propertyForm,
      house_rules: [...propertyForm.house_rules, '']
    })
  }

  const updateHouseRule = (index: number, value: string) => {
    const newRules = [...propertyForm.house_rules]
    newRules[index] = value
    setPropertyForm({ ...propertyForm, house_rules: newRules })
  }

  const removeHouseRule = (index: number) => {
    const newRules = propertyForm.house_rules.filter((_, i) => i !== index)
    setPropertyForm({ ...propertyForm, house_rules: newRules })
  }

  const addEmergencyContact = () => {
    setPropertyForm({
      ...propertyForm,
      emergency_contacts: [
        ...propertyForm.emergency_contacts,
        { name: '', phone: '', type: 'local' }
      ]
    })
  }

  const updateEmergencyContact = (index: number, field: string, value: string) => {
    const newContacts = [...propertyForm.emergency_contacts]
    newContacts[index] = { ...newContacts[index], [field]: value }
    setPropertyForm({ ...propertyForm, emergency_contacts: newContacts })
  }

  const removeEmergencyContact = (index: number) => {
    const newContacts = propertyForm.emergency_contacts.filter((_, i) => i !== index)
    setPropertyForm({ ...propertyForm, emergency_contacts: newContacts })
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold text-gray-900">Property Management</h2>
          <p className="text-gray-600">Manage your properties, templates, and configurations</p>
        </div>
        <button
          onClick={handleCreateNew}
          className="bg-neela-teal hover:bg-neela-teal/90 text-white px-4 py-2 rounded-lg flex items-center space-x-2 font-medium transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>Add Property</span>
        </button>
      </div>

      {/* Image Seeder Utility */}
      <ImageSeeder />

      {/* Properties Grid */}
      <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
        {properties.map((property) => (
          <div key={property.id} className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">{property.name}</h3>
                <p className="text-sm text-gray-600 flex items-center mt-1">
                  <MapPin className="w-4 h-4 mr-1" />
                  {property.address}
                </p>
              </div>
              <div className="flex space-x-1">
                <button
                  onClick={() => handleEdit(property)}
                  className="text-neela-teal hover:text-neela-teal/80 p-1 rounded"
                  title="Edit Property"
                >
                  <Edit className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setDeleteConfirm(property.id)}
                  className="text-red-600 hover:text-red-800 p-1 rounded"
                  title="Delete Property"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex items-center text-gray-600">
                <Wifi className="w-4 h-4 mr-2" />
                <span>{property.wifi_name || 'No WiFi configured'}</span>
              </div>
              <div className="flex items-center text-gray-600">
                <Phone className="w-4 h-4 mr-2" />
                <span>{property.contact_phone || 'No contact phone'}</span>
              </div>
              <div className="flex items-center text-gray-600">
                <Clock className="w-4 h-4 mr-2" />
                <span>Check-in: {property.check_in_time}, Check-out: {property.check_out_time}</span>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-gray-100">
              <div className="flex justify-between text-xs text-gray-500">
                <span>House Rules: {Array.isArray(property.house_rules) ? property.house_rules.length : 0}</span>
                <span>Emergency Contacts: {Array.isArray(property.emergency_contacts) ? property.emergency_contacts.length : 0}</span>
              </div>
            </div>
          </div>
        ))}

        {properties.length === 0 && (
          <div className="col-span-full text-center py-12 text-gray-500">
            <Home className="w-12 h-12 mx-auto mb-4 text-gray-400" />
            <p className="text-lg font-medium">No properties yet</p>
            <p>Create your first property to get started</p>
          </div>
        )}
      </div>

      {/* Create/Edit Property Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="p-6 border-b border-gray-200">
              <div className="flex justify-between items-center">
                <h3 className="text-xl font-semibold text-gray-900">
                  {editingProperty ? 'Edit Property' : 'Create New Property'}
                </h3>
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>
            </div>

            <div className="p-6">
              {/* Template Selection (only for new properties) */}
              {!editingProperty && (
                <div className="mb-6">
                  <label className="block text-sm font-medium text-gray-700 mb-3">
                    Choose a Template (Optional)
                  </label>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {propertyTemplates.map((template) => (
                      <button
                        key={template.id}
                        onClick={() => handleTemplateSelect(template.id)}
                        className={`p-3 rounded-lg border text-left transition-colors ${
                          selectedTemplate === template.id
                            ? 'border-neela-teal bg-neela-teal/5'
                            : 'border-gray-200 hover:border-gray-300'
                        }`}
                      >
                        <div className="font-medium text-sm">{template.name}</div>
                        <div className="text-xs text-gray-600 mt-1">{template.description}</div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Tab Navigation */}
              <div className="flex space-x-1 bg-gray-100 rounded-lg p-1 mb-6">
                <button
                  onClick={() => setActiveTab('basic')}
                  className={`flex items-center space-x-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                    activeTab === 'basic'
                      ? 'bg-white text-neela-teal shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Home className="w-4 h-4" />
                  <span>Basic Info</span>
                </button>
                <button
                  onClick={() => setActiveTab('rules')}
                  className={`flex items-center space-x-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                    activeTab === 'rules'
                      ? 'bg-white text-neela-teal shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  <span>House Rules</span>
                </button>
                <button
                  onClick={() => setActiveTab('contacts')}
                  className={`flex items-center space-x-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                    activeTab === 'contacts'
                      ? 'bg-white text-neela-teal shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <Phone className="w-4 h-4" />
                  <span>Contacts</span>
                </button>
                {editingProperty && (
                  <>
                    <button
                      onClick={() => setActiveTab('images')}
                      className={`flex items-center space-x-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                        activeTab === 'images'
                          ? 'bg-white text-neela-teal shadow-sm'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      <ImageIcon className="w-4 h-4" />
                      <span>Images</span>
                    </button>
                    <button
                      onClick={() => setActiveTab('content')}
                      className={`flex items-center space-x-2 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                        activeTab === 'content'
                          ? 'bg-white text-neela-teal shadow-sm'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      <Settings className="w-4 h-4" />
                      <span>Content</span>
                    </button>
                  </>
                )}
              </div>

              {/* Tab Content */}
              {activeTab === 'basic' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Property Name</label>
                      <input
                        type="text"
                        value={propertyForm.name}
                        onChange={(e) => setPropertyForm({ ...propertyForm, name: e.target.value })}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                        placeholder="Enter property name"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Contact Phone</label>
                      <input
                        type="tel"
                        value={propertyForm.contact_phone}
                        onChange={(e) => setPropertyForm({ ...propertyForm, contact_phone: e.target.value })}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                        placeholder="Enter contact phone"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-sm font-medium text-gray-700">Address</label>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!propertyForm.address) return
                          setGeoStatus('loading')
                          setGeoMessage('Validating…')
                          const coords = await geocodeAddress(propertyForm.address)
                          if (coords) {
                            setGeoStatus('success')
                            setGeoCoords(coords)
                            setGeoMessage(`Found coordinates: ${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}`)
                            setPropertyForm({ ...propertyForm, latitude: coords.lat, longitude: coords.lng })
                          } else {
                            setGeoStatus('error')
                            setGeoCoords(null)
                            setGeoMessage('Address could not be geocoded')
                          }
                        }}
                        className="text-xs text-neela-teal hover:underline"
                      >
                        Validate Address
                      </button>
                    </div>
                    <textarea
                      value={propertyForm.address}
                      onChange={(e) => {
                        setPropertyForm({ ...propertyForm, address: e.target.value })
                        setGeoStatus('idle')
                        setGeoMessage('')
                      }}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      rows={2}
                      placeholder="Enter full address or neighborhood, city"
                      required
                    />
                    {geoStatus !== 'idle' && (
                      <p className={`text-xs mt-1 ${
                        geoStatus === 'success' ? 'text-green-600' : geoStatus === 'error' ? 'text-red-600' : 'text-gray-600'
                      }`}>{geoMessage}</p>
                    )}
                  </div>

                  {/* Coordinates will be filled automatically from the address using Google Maps Geocoding */}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">WiFi Network Name</label>
                      <input
                        type="text"
                        value={propertyForm.wifi_name}
                        onChange={(e) => setPropertyForm({ ...propertyForm, wifi_name: e.target.value })}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                        placeholder="Enter WiFi network name"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">WiFi Password</label>
                      <input
                        type="text"
                        value={propertyForm.wifi_password}
                        onChange={(e) => setPropertyForm({ ...propertyForm, wifi_password: e.target.value })}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                        placeholder="Enter WiFi password"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Check-in Time</label>
                      <input
                        type="time"
                        value={propertyForm.check_in_time}
                        onChange={(e) => setPropertyForm({ ...propertyForm, check_in_time: e.target.value })}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Check-out Time</label>
                      <input
                        type="time"
                        value={propertyForm.check_out_time}
                        onChange={(e) => setPropertyForm({ ...propertyForm, check_out_time: e.target.value })}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'rules' && (
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <label className="block text-sm font-medium text-gray-700">House Rules</label>
                    <button
                      onClick={addHouseRule}
                      className="bg-neela-teal hover:bg-neela-teal/90 text-white px-3 py-1 rounded text-sm flex items-center space-x-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Rule</span>
                    </button>
                  </div>
                  <div className="space-y-2">
                    {propertyForm.house_rules.map((rule, index) => (
                      <div key={index} className="flex items-center space-x-2">
                        <input
                          type="text"
                          value={rule}
                          onChange={(e) => updateHouseRule(index, e.target.value)}
                          className="flex-1 border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                          placeholder="Enter house rule"
                        />
                        <button
                          onClick={() => removeHouseRule(index)}
                          className="text-red-600 hover:text-red-800 p-1"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                    {propertyForm.house_rules.length === 0 && (
                      <p className="text-gray-500 text-sm text-center py-4">No house rules added yet</p>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'contacts' && (
                <div className="space-y-4">
                  <div className="flex justify-between items-center">
                    <label className="block text-sm font-medium text-gray-700">Emergency Contacts</label>
                    <button
                      onClick={addEmergencyContact}
                      className="bg-neela-teal hover:bg-neela-teal/90 text-white px-3 py-1 rounded text-sm flex items-center space-x-1"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add Contact</span>
                    </button>
                  </div>
                  <div className="space-y-3">
                    {propertyForm.emergency_contacts.map((contact, index) => (
                      <div key={index} className="p-3 border border-gray-200 rounded-lg">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <input
                            type="text"
                            value={contact.name}
                            onChange={(e) => updateEmergencyContact(index, 'name', e.target.value)}
                            className="border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                            placeholder="Contact name"
                          />
                          <input
                            type="tel"
                            value={contact.phone}
                            onChange={(e) => updateEmergencyContact(index, 'phone', e.target.value)}
                            className="border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                            placeholder="Phone number"
                          />
                          <div className="flex space-x-2">
                            <select
                              value={contact.type}
                              onChange={(e) => updateEmergencyContact(index, 'type', e.target.value)}
                              className="flex-1 border border-gray-300 rounded px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                            >
                              <option value="host">Host</option>
                              <option value="emergency">Emergency</option>
                              <option value="local">Local</option>
                              <option value="maintenance">Maintenance</option>
                            </select>
                            <button
                              onClick={() => removeEmergencyContact(index)}
                              className="text-red-600 hover:text-red-800 p-1"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                    {propertyForm.emergency_contacts.length === 0 && (
                      <p className="text-gray-500 text-sm text-center py-4">No emergency contacts added yet</p>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'images' && editingProperty && (
                <div className="space-y-4">
                  <PropertyImageManager
                    propertyId={editingProperty.id}
                    images={propertyImages.map(img => ({
                      id: img.id,
                      url: img.url,
                      title: img.title,
                      description: img.description,
                      imageType: img.image_type || 'gallery',
                      isMain: img.is_main,
                      order: img.order_index
                    }))}
                    onImagesChange={() => fetchPropertyImages(editingProperty.id)}
                  />
                </div>
              )}

              {activeTab === 'content' && editingProperty && (
                <div className="space-y-4">
                  <PropertyContentManager
                    propertyId={editingProperty.id}
                    onContentChange={onPropertyChange}
                  />
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex space-x-3 pt-6 border-t border-gray-200">
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="flex-1 bg-gray-200 text-gray-800 py-3 rounded-lg font-medium hover:bg-gray-300 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSave}
                  disabled={saving || !propertyForm.name || !propertyForm.address}
                  className="flex-1 bg-neela-teal hover:bg-neela-teal/90 disabled:bg-gray-400 text-white py-3 rounded-lg font-medium transition-colors flex items-center justify-center space-x-2"
                >
                  <Save className="w-4 h-4" />
                  <span>{saving ? 'Saving...' : 'Save Property'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg p-6 w-full max-w-md">
            <div className="flex items-center space-x-3 mb-4">
              <AlertTriangle className="w-6 h-6 text-red-600" />
              <h3 className="text-lg font-semibold text-gray-900">Delete Property</h3>
            </div>
            <p className="text-gray-600 mb-6">
              Are you sure you want to delete this property? This action cannot be undone and will also delete all associated reservations, guest logs, and content.
            </p>
            <div className="flex space-x-3">
              <button
                onClick={() => setDeleteConfirm(null)}
                className="flex-1 bg-gray-200 text-gray-800 py-2 rounded-lg font-medium hover:bg-gray-300 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={() => handleDelete(deleteConfirm)}
                className="flex-1 bg-red-600 hover:bg-red-700 text-white py-2 rounded-lg font-medium transition-colors"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

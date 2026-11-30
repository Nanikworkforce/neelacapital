'use client'

import { useState, useEffect } from 'react'
import { Save, Edit, Plus, X, FileText, CheckCircle } from 'lucide-react'
import { supabase } from '@/lib/supabase'

interface ContentSection {
  id: string
  section: 'welcome' | 'house_rules' | 'local_guide' | 'checkout'
  content: any
  is_active: boolean
}

interface PropertyContentManagerProps {
  propertyId: string
  onContentChange?: () => void
}

export default function PropertyContentManager({ propertyId, onContentChange }: PropertyContentManagerProps) {
  const [contentSections, setContentSections] = useState<ContentSection[]>([])
  const [loading, setLoading] = useState(true)
  const [editingSection, setEditingSection] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState<any>({})
  const [saving, setSaving] = useState(false)

  const sectionTemplates = {
    welcome: {
      title: 'Welcome Message',
      description: 'Customize the welcome message guests see when they check in',
      defaultContent: {
        guest_name: '[Guest Name]',
        reservation_dates: '[Check-in Date] - [Check-out Date]',
        guest_count: '[Guest Count]',
        bedroom_count: '[Bedroom Count]',
        bed_count: '[Bed Count]',
        welcome_message: 'Welcome to your home away from home! We hope you have a wonderful stay.',
        additional_info: 'Please take a moment to review the house rules and local guide for the best experience.'
      }
    },
    house_rules: {
      title: 'House Rules',
      description: 'Define specific rules and guidelines for this property',
      defaultContent: {
        rules: [],
        important_notes: '',
        quiet_hours: '10:00 PM - 8:00 AM',
        smoking_policy: 'No smoking anywhere on the property',
        pet_policy: 'No pets allowed',
        party_policy: 'No parties or events'
      }
    },
    checkout: {
      title: 'Checkout Instructions',
      description: 'Provide checkout instructions and checklist for guests',
      defaultContent: {
        checklist: [
          'Turn off all lights and electronics',
          'Close and lock all windows',
          'Take out trash to designated area',
          'Leave keys as instructed',
          'Set thermostat to 72°F',
          'Check that all personal items are packed'
        ],
        key_return: 'Leave keys on the kitchen counter',
        cleaning_expectations: 'Please leave the space tidy - dishes cleaned and beds unmade for fresh linens',
        review_reminder: 'We would appreciate a review of your stay!',
        departure_time: 'Please check out by [Check-out Time]'
      }
    },
    local_guide: {
      title: 'Local Guide Settings',
      description: 'Configure which local guide categories to show for this property',
      defaultContent: {
        show_dining: true,
        show_attractions: true,
        show_fitness: true,
        show_groceries: true,
        show_transportation: true,
        custom_recommendations: '',
        featured_locations: []
      }
    }
  }

  useEffect(() => {
    fetchContent()
  }, [propertyId])

  const fetchContent = async () => {
    try {
      setLoading(true)
      const { data, error } = await supabase
        .from('content_management')
        .select('*')
        .eq('property_id', propertyId)
        .eq('is_active', true)

      if (error) throw error
      setContentSections(data || [])
    } catch (error) {
      console.error('Error fetching content:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleEdit = (section: ContentSection) => {
    setEditingSection(section.section)
    setEditingContent(section.content || sectionTemplates[section.section].defaultContent)
  }

  const handleSave = async () => {
    if (!editingSection) return

    setSaving(true)
    try {
      // Use API route with service role key
      const response = await fetch('/api/admin/content', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          property_id: propertyId,
          section: editingSection,
          content: editingContent
        })
      })

      const result = await response.json()
      
      if (result.error) throw new Error(result.error)

      await fetchContent()
      setEditingSection(null)
      setEditingContent({})
      onContentChange?.()
    } catch (error: any) {
      console.error('Error saving content:', error)
      alert(error.message || 'Error saving content. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateSection = (sectionType: keyof typeof sectionTemplates) => {
    setEditingSection(sectionType)
    setEditingContent(sectionTemplates[sectionType].defaultContent)
  }

  const renderContentPreview = (section: ContentSection) => {
    const template = sectionTemplates[section.section as keyof typeof sectionTemplates]
    
    return (
      <div className="border border-gray-200 rounded-lg p-4">
        <div className="flex justify-between items-start mb-3">
          <div>
            <h3 className="font-medium text-gray-900">{template.title}</h3>
            <p className="text-sm text-gray-600">{template.description}</p>
          </div>
          <button
            onClick={() => handleEdit(section)}
            className="text-neela-teal hover:text-neela-teal/80 p-1"
          >
            <Edit className="w-4 h-4" />
          </button>
        </div>
        
        <div className="text-sm text-gray-700">
          {section.section === 'welcome' && (
            <div>
              <p className="font-medium">{section.content.welcome_message}</p>
              {section.content.additional_info && (
                <p className="mt-2">{section.content.additional_info}</p>
              )}
            </div>
          )}
          
          {section.section === 'house_rules' && (
            <div>
              <p><strong>Quiet Hours:</strong> {section.content.quiet_hours}</p>
              <p><strong>Smoking:</strong> {section.content.smoking_policy}</p>
              <p><strong>Pets:</strong> {section.content.pet_policy}</p>
              {section.content.rules && section.content.rules.length > 0 && (
                <div className="mt-2">
                  <strong>Additional Rules:</strong>
                  <ul className="list-disc list-inside ml-4">
                    {section.content.rules.slice(0, 3).map((rule: string, index: number) => (
                      <li key={index}>{rule}</li>
                    ))}
                    {section.content.rules.length > 3 && <li>... and {section.content.rules.length - 3} more</li>}
                  </ul>
                </div>
              )}
            </div>
          )}
          
          {section.section === 'checkout' && (
            <div>
              <p><strong>Key Return:</strong> {section.content.key_return}</p>
              <p><strong>Departure:</strong> {section.content.departure_time}</p>
              <div className="mt-2">
                <strong>Checklist Items:</strong> {section.content.checklist?.length || 0} items
              </div>
            </div>
          )}
          
          {section.section === 'local_guide' && (
            <div>
              <p>Active categories: {Object.entries(section.content)
                .filter(([key, value]) => key.startsWith('show_') && value)
                .map(([key]) => key.replace('show_', '').replace('_', ' '))
                .join(', ')}</p>
            </div>
          )}
        </div>
      </div>
    )
  }

  const renderContentForm = () => {
    if (!editingSection) return null

    const template = sectionTemplates[editingSection as keyof typeof sectionTemplates]

    return (
      <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
        <div className="bg-white rounded-lg w-full max-w-2xl max-h-[90vh] overflow-y-auto">
          <div className="p-6 border-b border-gray-200">
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-semibold text-gray-900">{template.title}</h3>
              <button
                onClick={() => setEditingSection(null)}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-6 h-6" />
              </button>
            </div>
            <p className="text-gray-600 mt-1">{template.description}</p>
          </div>

          <div className="p-6 space-y-4">
            {editingSection === 'welcome' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Welcome Message</label>
                  <textarea
                    value={editingContent.welcome_message || ''}
                    onChange={(e) => setEditingContent({ ...editingContent, welcome_message: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    rows={3}
                    placeholder="Enter welcome message"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Additional Information</label>
                  <textarea
                    value={editingContent.additional_info || ''}
                    onChange={(e) => setEditingContent({ ...editingContent, additional_info: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    rows={2}
                    placeholder="Enter additional information"
                  />
                </div>
              </>
            )}

            {editingSection === 'house_rules' && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Quiet Hours</label>
                    <input
                      type="text"
                      value={editingContent.quiet_hours || ''}
                      onChange={(e) => setEditingContent({ ...editingContent, quiet_hours: e.target.value })}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      placeholder="e.g., 10:00 PM - 8:00 AM"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Smoking Policy</label>
                    <input
                      type="text"
                      value={editingContent.smoking_policy || ''}
                      onChange={(e) => setEditingContent({ ...editingContent, smoking_policy: e.target.value })}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      placeholder="e.g., No smoking anywhere"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Pet Policy</label>
                    <input
                      type="text"
                      value={editingContent.pet_policy || ''}
                      onChange={(e) => setEditingContent({ ...editingContent, pet_policy: e.target.value })}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      placeholder="e.g., No pets allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Party Policy</label>
                    <input
                      type="text"
                      value={editingContent.party_policy || ''}
                      onChange={(e) => setEditingContent({ ...editingContent, party_policy: e.target.value })}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                      placeholder="e.g., No parties or events"
                    />
                  </div>
                </div>
              </>
            )}

            {editingSection === 'checkout' && (
              <>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Key Return Instructions</label>
                  <input
                    type="text"
                    value={editingContent.key_return || ''}
                    onChange={(e) => setEditingContent({ ...editingContent, key_return: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    placeholder="e.g., Leave keys on kitchen counter"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Cleaning Expectations</label>
                  <textarea
                    value={editingContent.cleaning_expectations || ''}
                    onChange={(e) => setEditingContent({ ...editingContent, cleaning_expectations: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    rows={2}
                    placeholder="Describe cleaning expectations"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Review Reminder</label>
                  <input
                    type="text"
                    value={editingContent.review_reminder || ''}
                    onChange={(e) => setEditingContent({ ...editingContent, review_reminder: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    placeholder="e.g., We would appreciate a review!"
                  />
                </div>
              </>
            )}

            {editingSection === 'local_guide' && (
              <div className="space-y-3">
                <p className="text-sm text-gray-600">Select which categories to show in the local guide for this property:</p>
                {Object.entries({
                  show_dining: 'Dining & Restaurants',
                  show_attractions: 'Attractions & Entertainment',
                  show_fitness: 'Fitness & Recreation',
                  show_groceries: 'Groceries & Shopping',
                  show_transportation: 'Transportation'
                }).map(([key, label]) => (
                  <label key={key} className="flex items-center space-x-2">
                    <input
                      type="checkbox"
                      checked={editingContent[key] || false}
                      onChange={(e) => setEditingContent({ ...editingContent, [key]: e.target.checked })}
                      className="rounded border-gray-300 text-neela-teal focus:ring-neela-teal"
                    />
                    <span className="text-sm text-gray-700">{label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="p-6 border-t border-gray-200 flex space-x-3">
            <button
              onClick={() => setEditingSection(null)}
              className="flex-1 bg-gray-200 text-gray-800 py-2 rounded-lg font-medium hover:bg-gray-300 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex-1 bg-neela-teal hover:bg-neela-teal/90 disabled:bg-gray-400 text-white py-2 rounded-lg font-medium transition-colors flex items-center justify-center space-x-2"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save'}</span>
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-neela-teal"></div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h3 className="text-lg font-semibold text-gray-900">Property Content</h3>
          <p className="text-gray-600">Customize welcome messages, house rules, and checkout instructions</p>
        </div>
      </div>

      {/* Existing Content Sections */}
      <div className="space-y-4">
        {contentSections.map((section) => (
          <div key={section.id}>
            {renderContentPreview(section)}
          </div>
        ))}
      </div>

      {/* Create New Section Buttons */}
      <div className="border-t border-gray-200 pt-6">
        <h4 className="text-md font-medium text-gray-900 mb-4">Add Content Sections</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {Object.entries(sectionTemplates).map(([sectionType, template]) => {
            const exists = contentSections.some(s => s.section === sectionType)
            return (
              <button
                key={sectionType}
                onClick={() => !exists && handleCreateSection(sectionType as keyof typeof sectionTemplates)}
                disabled={exists}
                className={`p-3 rounded-lg border text-left transition-colors ${
                  exists
                    ? 'border-green-200 bg-green-50 text-green-700'
                    : 'border-gray-200 hover:border-neela-teal hover:bg-neela-teal/5'
                }`}
              >
                <div className="flex items-center space-x-2 mb-1">
                  {exists ? (
                    <CheckCircle className="w-4 h-4 text-green-600" />
                  ) : (
                    <Plus className="w-4 h-4 text-gray-400" />
                  )}
                  <span className="font-medium text-sm">{template.title}</span>
                </div>
                <p className="text-xs text-gray-600">{template.description}</p>
                {exists && (
                  <p className="text-xs text-green-600 mt-1">Already configured</p>
                )}
              </button>
            )
          })}
        </div>
      </div>

      {renderContentForm()}
    </div>
  )
}

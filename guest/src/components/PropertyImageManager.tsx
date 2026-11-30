'use client'

import { useState, useRef } from 'react'
import { Upload, X, Image as ImageIcon, Trash2, Eye, Edit } from 'lucide-react'
import { supabase } from '@/lib/supabase'

interface PropertyImage {
  id: string
  url: string
  title: string
  description?: string
  imageType: string
  isMain: boolean
  order: number
}

interface PropertyImageManagerProps {
  propertyId: string
  images: PropertyImage[]
  onImagesChange: () => void
}

const IMAGE_TYPES = {
  // Property Gallery
  gallery: 'General Gallery',
  main_exterior: 'Main Exterior Shot',
  main_interior: 'Main Interior Shot',
  bedroom: 'Bedroom',
  bathroom: 'Bathroom',
  kitchen: 'Kitchen', 
  living_area: 'Living Area',
  amenities: 'Amenities',
  exterior: 'Additional Exterior',
  
  // Dashboard Sections
  house_rules_visual: 'House Rules Background',
  wifi_visual: 'WiFi Info Background',
  assistance_visual: 'Guest Assistance Background', 
  welcome_visual: 'Main Dashboard Hero',
  
  // Marketing
  hero_image: 'Landing Page Hero',
  promotional: 'Promotional Material'
}

export default function PropertyImageManager({ propertyId, images, onImagesChange }: PropertyImageManagerProps) {
  const [uploading, setUploading] = useState(false)
  const [editingImage, setEditingImage] = useState<PropertyImage | null>(null)
  const [selectedImageType, setSelectedImageType] = useState<string>('gallery')
  const [replacingImage, setReplacingImage] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const replaceInputRef = useRef<HTMLInputElement>(null)

  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files
    if (!files || files.length === 0) return

    setUploading(true)
    try {
      for (const file of Array.from(files)) {
        // Validate file type
        if (!file.type.startsWith('image/')) {
          alert('Please select image files only')
          continue
        }

        // Validate file size (max 5MB)
        if (file.size > 5 * 1024 * 1024) {
          alert('Image size should be less than 5MB')
          continue
        }

        // Create unique filename
        const fileExt = file.name.split('.').pop()
        const fileName = `${propertyId}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`

        // Upload to Supabase Storage
        const { data: uploadData, error: uploadError } = await supabase.storage
          .from('property-images')
          .upload(fileName, file)

        if (uploadError) {
          console.error('Upload error:', uploadError)
          alert('Error uploading image')
          continue
        }

        // Get public URL
        const { data: { publicUrl } } = supabase.storage
          .from('property-images')
          .getPublicUrl(fileName)

        // Save image metadata to database
        const imageData = {
          property_id: propertyId,
          url: publicUrl,
          title: file.name.split('.')[0],
          description: '',
          image_type: selectedImageType,
          is_main: images.length === 0, // First image is main by default
          order_index: images.length
        }

        const { error: dbError } = await supabase
          .from('property_images')
          .insert([imageData])

        if (dbError) {
          console.error('Database error:', dbError)
          // Clean up uploaded file
          await supabase.storage.from('property-images').remove([fileName])
          alert('Error saving image metadata')
        }
      }

      onImagesChange()
    } catch (error) {
      console.error('Error uploading images:', error)
      alert('Error uploading images')
    } finally {
      setUploading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const handleDeleteImage = async (imageId: string, imageUrl: string) => {
    if (!confirm('Are you sure you want to delete this image?')) return

    try {
      // Extract filename from URL
      const urlParts = imageUrl.split('/')
      const fileName = urlParts[urlParts.length - 1]
      const fullPath = `${propertyId}/${fileName}`

      // Delete from database
      const { error: dbError } = await supabase
        .from('property_images')
        .delete()
        .eq('id', imageId)

      if (dbError) throw dbError

      // Delete from storage
      await supabase.storage
        .from('property-images')
        .remove([fullPath])

      onImagesChange()
    } catch (error) {
      console.error('Error deleting image:', error)
      alert('Error deleting image')
    }
  }

  const handleSetMainImage = async (imageId: string) => {
    try {
      // Set all images as not main
      await supabase
        .from('property_images')
        .update({ is_main: false })
        .eq('property_id', propertyId)

      // Set selected image as main
      const { error } = await supabase
        .from('property_images')
        .update({ is_main: true })
        .eq('id', imageId)

      if (error) throw error

      onImagesChange()
    } catch (error) {
      console.error('Error setting main image:', error)
      alert('Error setting main image')
    }
  }

  const handleUpdateImage = async (imageId: string, updates: { title?: string; description?: string; image_type?: string }) => {
    try {
      const { error } = await supabase
        .from('property_images')
        .update(updates)
        .eq('id', imageId)

      if (error) throw error

      setEditingImage(null)
      onImagesChange()
    } catch (error) {
      console.error('Error updating image:', error)
      alert('Error updating image')
    }
  }

  const handleReplaceImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!editingImage) return
    
    const file = event.target.files?.[0]
    if (!file) return

    setReplacingImage(true)
    try {
      // Validate file
      if (!file.type.startsWith('image/')) {
        alert('Please select an image file')
        return
      }
      if (file.size > 5 * 1024 * 1024) {
        alert('Image size should be less than 5MB')
        return
      }

      // Delete old image from storage (if it's not a public path)
      if (editingImage.url.includes('property-images')) {
        const oldPath = editingImage.url.split('/property-images/')[1]
        if (oldPath) {
          await supabase.storage.from('property-images').remove([oldPath])
        }
      }

      // Upload new image
      const fileExt = file.name.split('.').pop()
      const fileName = `${propertyId}/${Date.now()}-${Math.random().toString(36).substring(7)}.${fileExt}`

      const { error: uploadError } = await supabase.storage
        .from('property-images')
        .upload(fileName, file)

      if (uploadError) throw uploadError

      // Get new public URL with cache-busting timestamp
      const { data: { publicUrl } } = supabase.storage
        .from('property-images')
        .getPublicUrl(fileName)
      
      const cacheBustedUrl = `${publicUrl}?t=${Date.now()}`

      // Update database with new URL
      const { error: dbError } = await supabase
        .from('property_images')
        .update({ url: publicUrl })
        .eq('id', editingImage.id)

      if (dbError) throw dbError

      // Update local state with cache-busted URL for immediate display
      setEditingImage({ ...editingImage, url: cacheBustedUrl })
      onImagesChange()
      
      alert('Image replaced successfully!')
    } catch (error) {
      console.error('Error replacing image:', error)
      alert('Error replacing image')
    } finally {
      setReplacingImage(false)
      if (replaceInputRef.current) {
        replaceInputRef.current.value = ''
      }
    }
  }

  return (
    <div className="space-y-4">
      {/* Upload Section */}
      <div className="border-2 border-dashed border-gray-300 rounded-lg p-6">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*"
          onChange={handleImageUpload}
          className="hidden"
        />
        
        {!uploading ? (
          <div>
            <div className="text-center mb-6">
              <ImageIcon className="w-12 h-12 text-gray-400 mx-auto mb-4" />
              <p className="text-lg font-medium text-gray-900 mb-2">Upload Property Images</p>
              <p className="text-gray-600 mb-4">Drag and drop images here, or click to select files</p>
            </div>
            
            {/* Image Type Selector */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-gray-700 mb-2">Select Image Use Case</label>
              <select
                value={selectedImageType}
                onChange={(e) => setSelectedImageType(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
              >
                <optgroup label="Property Gallery">
                  {Object.entries(IMAGE_TYPES).filter(([key]) => 
                    ['gallery', 'main_exterior', 'main_interior', 'bedroom', 'bathroom', 'kitchen', 'living_area', 'amenities', 'exterior'].includes(key)
                  ).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </optgroup>
                <optgroup label="Dashboard Sections">
                  {Object.entries(IMAGE_TYPES).filter(([key]) => 
                    ['house_rules_visual', 'wifi_visual', 'assistance_visual', 'welcome_visual'].includes(key)
                  ).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </optgroup>
                <optgroup label="Marketing">
                  {Object.entries(IMAGE_TYPES).filter(([key]) => 
                    ['hero_image', 'promotional'].includes(key)
                  ).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </optgroup>
              </select>
              <p className="text-xs text-gray-500 mt-1">
                Choose how this image will be used in your property listing
              </p>
            </div>
            
            <div className="text-center">
              <button
                onClick={() => fileInputRef.current?.click()}
                className="bg-neela-teal hover:bg-neela-teal/90 text-white px-4 py-2 rounded-lg flex items-center space-x-2 mx-auto transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Choose Images</span>
              </button>
              <p className="text-xs text-gray-500 mt-2">Maximum file size: 5MB. Supported formats: JPG, PNG, GIF</p>
            </div>
          </div>
        ) : (
          <div className="text-center">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-neela-teal mx-auto mb-4"></div>
            <p className="text-gray-600">Uploading images...</p>
          </div>
        )}
      </div>

      {/* Images Grid */}
      {images.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {images.map((image) => (
            <div key={image.id} className="relative group">
              <div className="aspect-square bg-gray-100 rounded-lg overflow-hidden">
                <img
                  src={image.url}
                  alt={image.title}
                  className="w-full h-full object-cover"
                  key={`${image.id}-${image.url}`}
                />
                
                {/* Main Image Badge */}
                {image.isMain && (
                  <div className="absolute top-2 left-2 bg-neela-teal text-white text-xs px-2 py-1 rounded">
                    Main
                  </div>
                )}

                {/* Action Overlay */}
                <div className="absolute inset-0 bg-black bg-opacity-50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center space-x-2">
                  <button
                    onClick={() => setEditingImage(image)}
                    className="bg-white bg-opacity-90 hover:bg-opacity-100 text-gray-800 p-2 rounded-full transition-colors"
                    title="Edit Image"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  
                  {!image.isMain && (
                    <button
                      onClick={() => handleSetMainImage(image.id)}
                      className="bg-white bg-opacity-90 hover:bg-opacity-100 text-gray-800 p-2 rounded-full transition-colors"
                      title="Set as Main Image"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                  )}
                  
                  <button
                    onClick={() => handleDeleteImage(image.id, image.url)}
                    className="bg-red-600 bg-opacity-90 hover:bg-opacity-100 text-white p-2 rounded-full transition-colors"
                    title="Delete Image"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Image Info */}
              <div className="mt-2">
                <p className="text-sm font-medium text-gray-900 truncate">{image.title}</p>
                <p className="text-xs text-neela-teal font-medium">{IMAGE_TYPES[image.imageType as keyof typeof IMAGE_TYPES] || image.imageType}</p>
                {image.description && (
                  <p className="text-xs text-gray-600 truncate">{image.description}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {images.length === 0 && (
        <div className="text-center py-8 text-gray-500">
          <ImageIcon className="w-12 h-12 mx-auto mb-4 text-gray-400" />
          <p>No images uploaded yet</p>
          <p className="text-sm">Upload some images to showcase your property</p>
        </div>
      )}

      {/* Edit Image Modal */}
      {editingImage && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg w-full max-w-md">
            <div className="p-6">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-semibold text-gray-900">Edit Image</h3>
                <button
                  onClick={() => setEditingImage(null)}
                  className="text-gray-400 hover:text-gray-600"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>

              <div className="space-y-4">
                <div className="relative">
                  <img
                    src={editingImage.url}
                    alt={editingImage.title}
                    className="w-full h-48 object-cover rounded-lg"
                  />
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleReplaceImage}
                    className="hidden"
                  />
                  <button
                    onClick={() => replaceInputRef.current?.click()}
                    disabled={replacingImage}
                    className="absolute bottom-2 right-2 bg-white/90 hover:bg-white text-gray-800 px-3 py-1.5 rounded-lg text-sm font-medium shadow-lg transition-colors flex items-center space-x-1 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{replacingImage ? 'Replacing...' : 'Replace Image'}</span>
                  </button>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Title</label>
                  <input
                    type="text"
                    defaultValue={editingImage.title}
                    onChange={(e) => setEditingImage({ ...editingImage, title: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    placeholder="Enter image title"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                  <textarea
                    defaultValue={editingImage.description}
                    onChange={(e) => setEditingImage({ ...editingImage, description: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                    rows={3}
                    placeholder="Enter image description"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Image Use Case</label>
                  <select
                    value={editingImage.imageType}
                    onChange={(e) => setEditingImage({ ...editingImage, imageType: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-neela-teal"
                  >
                    <optgroup label="Property Gallery">
                      {Object.entries(IMAGE_TYPES).filter(([key]) => 
                        ['gallery', 'main_exterior', 'main_interior', 'bedroom', 'bathroom', 'kitchen', 'living_area', 'amenities', 'exterior'].includes(key)
                      ).map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="Dashboard Sections">
                      {Object.entries(IMAGE_TYPES).filter(([key]) => 
                        ['house_rules_visual', 'wifi_visual', 'assistance_visual', 'welcome_visual'].includes(key)
                      ).map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </optgroup>
                    <optgroup label="Marketing">
                      {Object.entries(IMAGE_TYPES).filter(([key]) => 
                        ['hero_image', 'promotional'].includes(key)
                      ).map(([key, label]) => (
                        <option key={key} value={key}>{label}</option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                <div className="flex space-x-3 pt-4">
                  <button
                    onClick={() => setEditingImage(null)}
                    className="flex-1 bg-gray-200 text-gray-800 py-2 rounded-lg font-medium hover:bg-gray-300 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => handleUpdateImage(editingImage.id, {
                      title: editingImage.title,
                      description: editingImage.description,
                      image_type: editingImage.imageType
                    })}
                    className="flex-1 bg-neela-teal hover:bg-neela-teal/90 text-white py-2 rounded-lg font-medium transition-colors"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

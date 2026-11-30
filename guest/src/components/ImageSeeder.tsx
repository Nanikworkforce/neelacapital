'use client'

import { useState } from 'react'
import { Image as ImageIcon, RefreshCw, CheckCircle, AlertCircle } from 'lucide-react'
import { seedAllPropertiesWithoutImages, ensureRequiredImages } from '@/lib/seed-property-images'
import { DEFAULT_PROPERTY_IMAGES } from '@/lib/default-images'
import { supabase } from '@/lib/supabase'

export default function ImageSeeder() {
  const [seeding, setSeeding] = useState(false)
  const [fixingImages, setFixingImages] = useState(false)
  const [result, setResult] = useState<{ success: boolean; count: number; message: string } | null>(null)
  const [fixResult, setFixResult] = useState<{ success: boolean; message: string } | null>(null)

  const handleSeedImages = async () => {
    setSeeding(true)
    setResult(null)

    try {
      const seededCount = await seedAllPropertiesWithoutImages()
      
      setResult({
        success: true,
        count: seededCount,
        message: seededCount > 0
          ? `Successfully seeded ${seededCount} ${seededCount === 1 ? 'property' : 'properties'} with default images.`
          : 'All properties already have images assigned.'
      })
    } catch (error) {
      console.error('Error seeding images:', error)
      setResult({
        success: false,
        count: 0,
        message: 'An error occurred while seeding images. Please try again.'
      })
    } finally {
      setSeeding(false)
    }
  }

  const handleFixMissingImages = async () => {
    setFixingImages(true)
    setFixResult(null)

    try {
      // Get all properties and ensure they have required images
      const { data: properties, error } = await supabase
        .from('properties')
        .select('id')

      if (error) throw error

      let fixedCount = 0
      for (const property of properties || []) {
        const success = await ensureRequiredImages(property.id)
        if (success) {
          fixedCount++
        }
      }

      setFixResult({
        success: true,
        message: `Successfully checked and fixed missing images for ${fixedCount} ${fixedCount === 1 ? 'property' : 'properties'}.`
      })
    } catch (error) {
      console.error('Error fixing missing images:', error)
      setFixResult({
        success: false,
        message: 'An error occurred while fixing missing images. Please try again.'
      })
    } finally {
      setFixingImages(false)
    }
  }

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200 p-6">
      <div className="flex items-start space-x-4">
        <div className="flex-shrink-0">
          <div className="w-12 h-12 bg-neela-teal/10 rounded-lg flex items-center justify-center">
            <ImageIcon className="w-6 h-6 text-neela-teal" />
          </div>
        </div>
        
        <div className="flex-1 min-w-0">
          <h3 className="text-lg font-semibold text-gray-900 mb-2">
            Default Property Images
          </h3>
          <p className="text-sm text-gray-600 mb-4">
            Automatically assign default images to properties that don't have any images yet. 
            New properties will automatically receive these images on creation.
          </p>
          
          {/* Default Images Preview */}
          <div className="mb-4">
            <p className="text-sm font-medium text-gray-700 mb-2">
              Default images that will be assigned ({DEFAULT_PROPERTY_IMAGES.length}):
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
              {DEFAULT_PROPERTY_IMAGES.map((img, index) => (
                <div key={index} className="group relative">
                  <div className="aspect-square bg-gray-100 rounded overflow-hidden">
                    <img
                      src={img.path}
                      alt={img.title}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="absolute inset-0 bg-black bg-opacity-0 group-hover:bg-opacity-75 transition-opacity rounded flex items-center justify-center">
                    <p className="text-white text-xs text-center px-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      {img.title}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row gap-3">
            <button
              onClick={handleSeedImages}
              disabled={seeding || fixingImages}
              className="bg-neela-teal hover:bg-neela-teal/90 disabled:bg-gray-400 text-white px-4 py-2 rounded-lg flex items-center space-x-2 font-medium transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${seeding ? 'animate-spin' : ''}`} />
              <span>{seeding ? 'Seeding Images...' : 'Seed Properties Without Images'}</span>
            </button>
            
            <button
              onClick={handleFixMissingImages}
              disabled={seeding || fixingImages}
              className="bg-orange-600 hover:bg-orange-700 disabled:bg-gray-400 text-white px-4 py-2 rounded-lg flex items-center space-x-2 font-medium transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${fixingImages ? 'animate-spin' : ''}`} />
              <span>{fixingImages ? 'Fixing Images...' : 'Fix Missing Required Images'}</span>
            </button>
          </div>

          {/* Result Messages */}
          {result && (
            <div className={`mt-4 p-3 rounded-lg flex items-start space-x-2 ${
              result.success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'
            }`}>
              {result.success ? (
                <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
              )}
              <div className="flex-1">
                <p className={`text-sm font-medium ${
                  result.success ? 'text-green-800' : 'text-red-800'
                }`}>
                  {result.message}
                </p>
                {result.success && result.count > 0 && (
                  <p className="text-xs text-green-700 mt-1">
                    You can now edit or change these images from each property's "Images" tab.
                  </p>
                )}
              </div>
            </div>
          )}

          {fixResult && (
            <div className={`mt-4 p-3 rounded-lg flex items-start space-x-2 ${
              fixResult.success ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'
            }`}>
              {fixResult.success ? (
                <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
              )}
              <div className="flex-1">
                <p className={`text-sm font-medium ${
                  fixResult.success ? 'text-green-800' : 'text-red-800'
                }`}>
                  {fixResult.message}
                </p>
                {fixResult.success && (
                  <p className="text-xs text-green-700 mt-1">
                    All properties now have the required dashboard images (WiFi, Welcome, House Rules, Assistance).
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Info Box */}
          <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
            <p className="text-xs text-blue-800 mb-2">
              <strong>Seed Properties:</strong> Only affects properties that currently have no images. 
              Properties with existing images will not be modified.
            </p>
            <p className="text-xs text-blue-800">
              <strong>Fix Missing Images:</strong> Ensures all properties have the required dashboard images 
              (WiFi, Welcome, House Rules, Assistance). This will add missing image types without affecting existing ones.
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}



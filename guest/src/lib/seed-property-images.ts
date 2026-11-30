/**
 * Utility functions to seed property images from default images
 */

import { supabase } from './supabase'
import { DEFAULT_PROPERTY_IMAGES, DefaultImageMapping } from './default-images'

/**
 * Seeds a property with default images
 * This creates property_images records pointing to the public images
 */
export async function seedPropertyWithDefaultImages(propertyId: string): Promise<boolean> {
  try {
    // Map default images to database format
    const imageRecords = DEFAULT_PROPERTY_IMAGES.map((img) => ({
      property_id: propertyId,
      url: img.path, // Use the public path directly
      title: img.title,
      description: img.description,
      image_type: img.imageType,
      is_main: img.isMain || false,
      order_index: img.orderIndex
    }))

    // Insert all image records
    const { error } = await supabase
      .from('property_images')
      .insert(imageRecords)

    if (error) {
      console.error('Error seeding property images:', error)
      return false
    }

    console.log(`Successfully seeded ${imageRecords.length} images for property ${propertyId}`)
    return true
  } catch (error) {
    console.error('Error in seedPropertyWithDefaultImages:', error)
    return false
  }
}

/**
 * Checks if a property has any images
 */
export async function propertyHasImages(propertyId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from('property_images')
      .select('id')
      .eq('property_id', propertyId)
      .limit(1)

    if (error) {
      console.error('Error checking property images:', error)
      return false
    }

    return (data?.length || 0) > 0
  } catch (error) {
    console.error('Error in propertyHasImages:', error)
    return false
  }
}

/**
 * Seeds all properties that don't have images yet
 */
export async function seedAllPropertiesWithoutImages(): Promise<number> {
  try {
    // Get all properties
    const { data: properties, error: propertiesError } = await supabase
      .from('properties')
      .select('id')

    if (propertiesError) {
      console.error('Error fetching properties:', propertiesError)
      return 0
    }

    let seededCount = 0

    for (const property of properties || []) {
      const hasImages = await propertyHasImages(property.id)
      
      if (!hasImages) {
        const success = await seedPropertyWithDefaultImages(property.id)
        if (success) {
          seededCount++
        }
      }
    }

    return seededCount
  } catch (error) {
    console.error('Error in seedAllPropertiesWithoutImages:', error)
    return 0
  }
}

/**
 * Ensures a property has all required image types (wifi_visual, welcome_visual, etc.)
 */
export async function ensureRequiredImages(propertyId: string): Promise<boolean> {
  try {
    const requiredImageTypes = ['wifi_visual', 'welcome_visual', 'house_rules_visual', 'assistance_visual']
    
    for (const imageType of requiredImageTypes) {
      // Check if this image type exists for the property
      const { data: existingImage } = await supabase
        .from('property_images')
        .select('id')
        .eq('property_id', propertyId)
        .eq('image_type', imageType)
        .limit(1)

      if (!existingImage || existingImage.length === 0) {
        // Find the default image for this type
        const defaultImage = DEFAULT_PROPERTY_IMAGES.find(img => img.imageType === imageType)
        
        if (defaultImage) {
          const { error } = await supabase
            .from('property_images')
            .insert({
              property_id: propertyId,
              url: defaultImage.path,
              title: defaultImage.title,
              description: defaultImage.description,
              image_type: defaultImage.imageType,
              is_main: defaultImage.isMain || false,
              order_index: defaultImage.orderIndex
            })

          if (error) {
            console.error(`Error adding ${imageType} image:`, error)
            return false
          }
          
          console.log(`Added missing ${imageType} image for property ${propertyId}`)
        }
      }
    }

    return true
  } catch (error) {
    console.error('Error in ensureRequiredImages:', error)
    return false
  }
}

/**
 * Updates an existing image with new metadata
 */
export async function updatePropertyImage(
  imageId: string,
  updates: {
    title?: string
    description?: string
    image_type?: string
    url?: string
  }
): Promise<boolean> {
  try {
    const { error } = await supabase
      .from('property_images')
      .update(updates)
      .eq('id', imageId)

    if (error) {
      console.error('Error updating property image:', error)
      return false
    }

    return true
  } catch (error) {
    console.error('Error in updatePropertyImage:', error)
    return false
  }
}



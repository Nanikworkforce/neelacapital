/**
 * Default Property Images Configuration
 * Maps public images to their contextual use cases for new properties
 */

export interface DefaultImageMapping {
  filename: string
  path: string
  imageType: string
  title: string
  description: string
  isMain?: boolean
  orderIndex: number
}

/**
 * Contextually categorized images based on their content and purpose
 */
export const DEFAULT_PROPERTY_IMAGES: DefaultImageMapping[] = [
  {
    filename: 'victorian-houses.jpg',
    path: '/images/victorian-houses.jpg',
    imageType: 'main_exterior',
    title: 'Property Exterior',
    description: 'Beautiful exterior view of the property',
    isMain: true,
    orderIndex: 0
  },
  {
    filename: 'dashboardimage.jpg',
    path: '/images/dashboardimage.jpg',
    imageType: 'welcome_visual',
    title: 'Welcome Dashboard Hero',
    description: 'Main hero image for guest dashboard',
    orderIndex: 1
  },
  {
    filename: 'houserules.png',
    path: '/images/houserules.png',
    imageType: 'house_rules_visual',
    title: 'House Rules Background',
    description: 'Background image for house rules section',
    orderIndex: 2
  },
  {
    filename: 'wifi.png',
    path: '/images/wifi.png',
    imageType: 'wifi_visual',
    title: 'WiFi Information Background',
    description: 'Background image for WiFi information section',
    orderIndex: 3
  },
  {
    filename: 'assistance.png',
    path: '/images/assistance.png',
    imageType: 'assistance_visual',
    title: 'Guest Assistance Background',
    description: 'Background image for guest assistance section',
    orderIndex: 4
  }
]

/**
 * Get all default images for a new property
 */
export function getDefaultPropertyImages(): DefaultImageMapping[] {
  return DEFAULT_PROPERTY_IMAGES
}

/**
 * Get default image for a specific type
 */
export function getDefaultImageByType(imageType: string): DefaultImageMapping | undefined {
  return DEFAULT_PROPERTY_IMAGES.find(img => img.imageType === imageType)
}

/**
 * Get all available image types with their descriptions
 */
export const IMAGE_TYPE_DESCRIPTIONS = {
  // Property Gallery
  gallery: {
    label: 'General Gallery',
    description: 'Standard property photos for gallery display'
  },
  main_exterior: {
    label: 'Main Exterior Shot',
    description: 'Primary exterior view of the property'
  },
  main_interior: {
    label: 'Main Interior Shot',
    description: 'Primary interior view of the property'
  },
  bedroom: {
    label: 'Bedroom',
    description: 'Bedroom photos'
  },
  bathroom: {
    label: 'Bathroom',
    description: 'Bathroom photos'
  },
  kitchen: {
    label: 'Kitchen',
    description: 'Kitchen photos'
  },
  living_area: {
    label: 'Living Area',
    description: 'Living room and common area photos'
  },
  amenities: {
    label: 'Amenities',
    description: 'Pool, gym, and special features'
  },
  exterior: {
    label: 'Additional Exterior',
    description: 'Extra exterior shots'
  },
  
  // Dashboard Sections
  house_rules_visual: {
    label: 'House Rules Background',
    description: 'Background image for house rules section'
  },
  wifi_visual: {
    label: 'WiFi Info Background',
    description: 'Background image for WiFi information'
  },
  assistance_visual: {
    label: 'Guest Assistance Background',
    description: 'Background image for assistance requests'
  },
  welcome_visual: {
    label: 'Main Dashboard Hero',
    description: 'Large welcome image on main dashboard'
  },
  
  // Marketing
  hero_image: {
    label: 'Landing Page Hero',
    description: 'Main image on landing page'
  },
  promotional: {
    label: 'Promotional Material',
    description: 'Additional marketing images'
  }
}



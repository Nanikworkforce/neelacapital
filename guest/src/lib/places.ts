import axios from 'axios'

// Types for Google Places API
export interface PlacePhoto {
  photo_reference: string
  height: number
  width: number
}

export interface PlaceGeometry {
  location: {
    lat: number
    lng: number
  }
}

export interface PlaceResult {
  place_id: string
  name: string
  vicinity?: string
  formatted_address?: string
  rating?: number
  price_level?: number
  photos?: PlacePhoto[]
  geometry: PlaceGeometry
  types: string[]
  opening_hours?: {
    open_now: boolean
  }
  business_status?: string
}

export interface NearbySearchResponse {
  results: PlaceResult[]
  status: string
  next_page_token?: string
}

export interface PlaceDetailsResponse {
  result: {
    place_id: string
    name: string
    formatted_address: string
    formatted_phone_number?: string
    website?: string
    rating?: number
    price_level?: number
    photos?: PlacePhoto[]
    opening_hours?: {
      open_now: boolean
      weekday_text: string[]
    }
    types: string[]
    delivery?: boolean
    takeout?: boolean
  }
  status: string
}

// Enhanced place interface for our app
export interface EnhancedPlace {
  id: string
  name: string
  description?: string
  address: string
  phone?: string
  website?: string
  image_url?: string
  rating?: number
  price_range?: '$' | '$$' | '$$$' | '$$$$'
  delivery_available?: boolean
  delivery_platforms?: string[]
  distance_miles?: number
  open_now?: boolean
  maps_url?: string
  hours?: {
    [key: string]: string
  }
  category: 'dining' | 'coffee' | 'attractions' | 'fitness' | 'groceries' | 'transportation'
}

function distanceMiles(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const R = 3958.8
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function getMapsUrl(lat: number, lng: number, label?: string): string {
  const name = label ? encodeURIComponent(label) : ''
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}${name ? `&query_place_id=${name}` : ''}`
}

export function getDirectionsUrl(
  originLat: number,
  originLng: number,
  destLat: number,
  destLng: number
): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${originLat},${originLng}&destination=${destLat},${destLng}&travelmode=driving`
}

// Google Places API service
class PlacesService {
  private apiKey: string
  private baseUrl = '/api/places' // Use our Next.js API routes

  constructor() {
    this.apiKey = process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY || ''
    if (!this.apiKey) {
      console.warn('Google Places API key not found. Dynamic place fetching will be disabled.')
    }
  }

  // Convert Google price level to our price range format
  private convertPriceLevel(priceLevel?: number): '$' | '$$' | '$$$' | '$$$$' | undefined {
    if (!priceLevel) return undefined
    switch (priceLevel) {
      case 1: return '$'
      case 2: return '$$'
      case 3: return '$$$'
      case 4: return '$$$$'
      default: return undefined
    }
  }

  // Determine category based on Google place types
  private determineCategory(types: string[]): 'dining' | 'attractions' | 'fitness' | 'groceries' | 'transportation' {
    // Check for dining
    if (types.some(type => ['restaurant', 'food', 'meal_takeaway', 'meal_delivery', 'cafe', 'bar'].includes(type))) {
      return 'dining'
    }
    
    // Check for fitness
    if (types.some(type => ['gym', 'spa', 'fitness', 'health'].includes(type))) {
      return 'fitness'
    }
    
    // Check for groceries
    if (types.some(type => ['grocery_or_supermarket', 'supermarket', 'convenience_store', 'store'].includes(type))) {
      return 'groceries'
    }
    
    // Check for transportation
    if (types.some(type => ['transit_station', 'subway_station', 'bus_station', 'taxi_stand'].includes(type))) {
      return 'transportation'
    }
    
    // Default to attractions for everything else
    return 'attractions'
  }

  // Get photo URL from photo reference
  async getPhotoUrl(photoReference: string, maxWidth: number = 400): Promise<string> {
    try {
      const response = await axios.get(`/api/places/photo?photo_reference=${photoReference}&maxwidth=${maxWidth}`)
      return response.data.photoUrl || ''
    } catch (error) {
      console.error('Error getting photo URL:', error)
      return ''
    }
  }

  // Search for nearby places
  async searchNearbyPlaces(
    latitude: number,
    longitude: number,
    radius: number = 2000,
    type?: string
  ): Promise<PlaceResult[]> {
    if (!this.apiKey) {
      console.warn('Google Places API key not available')
      return []
    }

    try {
      const params = new URLSearchParams({
        latitude: latitude.toString(),
        longitude: longitude.toString(),
        radius: radius.toString()
      })

      if (type) {
        params.append('type', type)
      }

      const response = await axios.get<NearbySearchResponse>(
        `${this.baseUrl}/nearby?${params.toString()}`
      )

      if (response.data.status === 'OK') {
        return response.data.results
      } else {
        console.error('Places API error:', response.data.status)
        return []
      }
    } catch (error) {
      console.error('Error fetching nearby places:', error)
      return []
    }
  }

  // Get detailed information about a place
  async getPlaceDetails(placeId: string): Promise<PlaceDetailsResponse['result'] | null> {
    if (!this.apiKey) return null

    try {
      const params = new URLSearchParams({
        place_id: placeId
      })

      const response = await axios.get<PlaceDetailsResponse>(
        `${this.baseUrl}/details?${params.toString()}`
      )

      if (response.data.status === 'OK') {
        return response.data.result
      } else {
        console.error('Place details API error:', response.data.status)
        return null
      }
    } catch (error) {
      console.error('Error fetching place details:', error)
      return null
    }
  }

  // Check if a restaurant is available on delivery platforms
  async checkDeliveryAvailability(placeName: string, address: string): Promise<{
    available: boolean
    platforms: string[]
  }> {
    // This would typically involve checking with delivery platform APIs
    // For now, we'll simulate based on common patterns
    const deliveryPlatforms: string[] = []
    
    // Common delivery indicators in restaurant names/types
    const deliveryKeywords = ['pizza', 'chinese', 'thai', 'indian', 'mexican', 'fast food', 'chain']
    const nameKeywords = placeName.toLowerCase()
    
    // Simulate delivery availability based on restaurant type
    const hasDeliveryKeywords = deliveryKeywords.some(keyword => nameKeywords.includes(keyword))
    
    if (hasDeliveryKeywords) {
      // Simulate which platforms might be available
      if (Math.random() > 0.3) deliveryPlatforms.push('UberEats')
      if (Math.random() > 0.4) deliveryPlatforms.push('DoorDash')
      if (Math.random() > 0.6) deliveryPlatforms.push('Grubhub')
    }

    return {
      available: deliveryPlatforms.length > 0,
      platforms: deliveryPlatforms
    }
  }

  // Convert Google Places result to our enhanced place format
  async convertToEnhancedPlace(
    place: PlaceResult,
    originLat: number,
    originLng: number,
    includeDetails: boolean = false
  ): Promise<EnhancedPlace> {
    let details = null
    if (includeDetails) {
      details = await this.getPlaceDetails(place.place_id)
    }

    const category = this.determineCategory(place.types)
    const destLat = place.geometry.location.lat
    const destLng = place.geometry.location.lng

    let imageUrl: string | undefined
    if (place.photos && place.photos.length > 0) {
      imageUrl = await this.getPhotoUrl(place.photos[0].photo_reference, 400)
    }

    let hours: { [key: string]: string } = {}
    if (details?.opening_hours?.weekday_text) {
      details.opening_hours.weekday_text.forEach((hourText, index) => {
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
        hours[dayNames[index]] = hourText.split(': ')[1] || 'Closed'
      })
    }

    return {
      id: place.place_id,
      name: place.name,
      address: details?.formatted_address || place.vicinity || place.formatted_address || '',
      phone: details?.formatted_phone_number,
      website: details?.website,
      image_url: imageUrl,
      rating: place.rating,
      price_range: this.convertPriceLevel(place.price_level ?? details?.price_level),
      delivery_available: details?.delivery ?? details?.takeout ?? false,
      delivery_platforms: [],
      distance_miles: distanceMiles(originLat, originLng, destLat, destLng),
      open_now: place.opening_hours?.open_now ?? details?.opening_hours?.open_now,
      maps_url: getDirectionsUrl(originLat, originLng, destLat, destLng),
      hours,
      category
    }
  }

  // Get enhanced places by category
  async getPlacesByCategory(
    latitude: number,
    longitude: number,
    category: 'dining' | 'coffee' | 'attractions' | 'fitness' | 'groceries' | 'transportation',
    radius: number = 5000,
    limit: number = 12
  ): Promise<EnhancedPlace[]> {
    const typeMapping: { [key: string]: string[] } = {
      dining: ['restaurant'],
      coffee: ['cafe', 'bakery'],
      attractions: ['tourist_attraction', 'park', 'museum'],
      fitness: ['gym', 'spa'],
      groceries: ['grocery_or_supermarket', 'supermarket', 'convenience_store'],
      transportation: ['transit_station', 'subway_station', 'bus_station']
    }

    let allPlaces: PlaceResult[] = []
    const searchTypes = typeMapping[category] || ['restaurant']

    for (const type of searchTypes) {
      if (allPlaces.length >= limit) break
      const places = await this.searchNearbyPlaces(latitude, longitude, radius, type)
      const newPlaces = places.filter(
        (place) => !allPlaces.some((existing) => existing.place_id === place.place_id)
      )
      allPlaces.push(...newPlaces)
    }

    if (allPlaces.length === 0 && category === 'dining') {
      allPlaces = await this.searchNearbyPlaces(latitude, longitude, radius, 'food')
      allPlaces = allPlaces.filter((place) =>
        place.types.some((t) => ['restaurant', 'meal_takeaway', 'food', 'cafe'].includes(t))
      )
    }

    const limitedPlaces = allPlaces
      .slice(0, limit)
      .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))

    const enhancedPlaces = await Promise.all(
      limitedPlaces.map((place) => this.convertToEnhancedPlace(place, latitude, longitude, false))
    )

    return enhancedPlaces.sort(
      (a, b) => (a.distance_miles ?? 99) - (b.distance_miles ?? 99)
    )
  }
}

// Create and export a singleton instance
export const placesService = new PlacesService()

// Geocoding service to get coordinates from address
export async function geocodeAddress(address: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const params = new URLSearchParams({ address })
    const response = await axios.get(`/api/places/geocode?${params.toString()}`)

    if (response.data.status === 'OK' && response.data.results.length > 0) {
      const location = response.data.results[0].geometry.location
      return { lat: location.lat, lng: location.lng }
    }

    return null
  } catch (error) {
    console.error('Error geocoding address:', error)
    return null
  }
}

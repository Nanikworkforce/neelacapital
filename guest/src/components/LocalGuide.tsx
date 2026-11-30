'use client'

import { useState, useEffect } from 'react'
import { Star, Phone, Globe, MapPin, Navigation, RefreshCw, UtensilsCrossed, Coffee, ShoppingBag, Compass } from 'lucide-react'
import { Property, demoMode } from '@/lib/supabase'
import { mockPlaces } from '@/lib/mock-data'
import { placesService, geocodeAddress, EnhancedPlace } from '@/lib/places'
import { cn } from '@/lib/utils'
import Image from 'next/image'

interface LocalGuideProps {
  property: Property
}

type GuideCategory = 'dining' | 'coffee' | 'groceries' | 'attractions'

const CATEGORIES: {
  id: GuideCategory
  label: string
  icon: React.ReactNode
}[] = [
  { id: 'dining', label: 'Restaurants', icon: <UtensilsCrossed className="h-4 w-4" /> },
  { id: 'coffee', label: 'Coffee & Cafés', icon: <Coffee className="h-4 w-4" /> },
  { id: 'groceries', label: 'Groceries', icon: <ShoppingBag className="h-4 w-4" /> },
  { id: 'attractions', label: 'Things to do', icon: <Compass className="h-4 w-4" /> },
]

export default function LocalGuide({ property }: LocalGuideProps) {
  const [selectedCategory, setSelectedCategory] = useState<GuideCategory>('dining')
  const [places, setPlaces] = useState<EnhancedPlace[]>([])
  const [loading, setLoading] = useState(false)
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)

  useEffect(() => {
    const resolveCoords = async () => {
      if (property.latitude && property.longitude) {
        setCoords({ lat: property.latitude, lng: property.longitude })
        return
      }
      if (!property.address) {
        setGeoError('No address on file for this property.')
        return
      }
      const geocoded = await geocodeAddress(property.address)
      if (geocoded) {
        setCoords(geocoded)
      } else {
        setGeoError('Could not locate this property on the map.')
      }
    }
    resolveCoords()
  }, [property.latitude, property.longitude, property.address])

  const fetchPlaces = async () => {
    if (demoMode) {
      setLoading(true)
      const cat = selectedCategory === 'coffee' ? 'dining' : selectedCategory
      setPlaces(
        mockPlaces
          .filter((p) => p.category === cat || (selectedCategory === 'coffee' && p.category === 'dining'))
          .map((p, i) => ({ ...p, distance_miles: 0.3 + i * 0.4, open_now: true, maps_url: '#' })) as EnhancedPlace[]
      )
      setLoading(false)
      return
    }

    if (!coords) return

    try {
      setLoading(true)
      setGeoError(null)
      const results = await placesService.getPlacesByCategory(
        coords.lat,
        coords.lng,
        selectedCategory,
        8000,
        selectedCategory === 'dining' ? 15 : 10
      )
      setPlaces(results)
    } catch (error) {
      console.error('Error fetching places:', error)
      setGeoError('Failed to load nearby places. Try again.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (demoMode || coords) {
      fetchPlaces()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCategory, coords?.lat, coords?.lng])

  const formatDistance = (miles?: number) => {
    if (miles == null) return null
    if (miles < 0.1) return '< 0.1 mi'
    return `${miles.toFixed(1)} mi`
  }

  const renderPlace = (place: EnhancedPlace) => (
    <div
      key={place.id}
      className="overflow-hidden rounded-xl border border-slate-200 bg-white transition-shadow hover:shadow-md"
    >
      <div className="flex gap-0 sm:gap-0">
        {place.image_url ? (
          <div className="relative hidden w-28 shrink-0 self-stretch overflow-hidden sm:block sm:w-32">
            <Image
              src={place.image_url}
              alt={place.name}
              fill
              className="object-cover"
              sizes="128px"
            />
          </div>
        ) : (
          <div className="hidden w-28 shrink-0 items-center justify-center self-stretch bg-indigo-50 sm:flex sm:w-32">
            <UtensilsCrossed className="h-8 w-8 text-indigo-300" />
          </div>
        )}

        <div className="min-w-0 flex-1 p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="truncate font-semibold text-slate-900">{place.name}</h4>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                {place.rating != null && (
                  <span className="flex items-center gap-1 text-slate-600">
                    <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                    {place.rating.toFixed(1)}
                  </span>
                )}
                {place.price_range && (
                  <span className="text-slate-500">{place.price_range}</span>
                )}
                {place.distance_miles != null && (
                  <span className="text-slate-500">{formatDistance(place.distance_miles)} away</span>
                )}
                {place.open_now != null && (
                  <span className={cn(
                    'rounded-full px-2 py-0.5 text-xs font-medium',
                    place.open_now ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                  )}>
                    {place.open_now ? 'Open now' : 'Closed'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {place.address && (
            <p className="mt-2 line-clamp-2 text-sm text-slate-500">{place.address}</p>
          )}

          <div className="mt-3 flex flex-wrap gap-3">
            {place.maps_url && place.maps_url !== '#' && (
              <a
                href={place.maps_url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline"
              >
                <Navigation className="h-3.5 w-3.5" /> Directions
              </a>
            )}
            {place.phone && (
              <a href={`tel:${place.phone}`} className="flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline">
                <Phone className="h-3.5 w-3.5" /> Call
              </a>
            )}
            {place.website && (
              <a href={place.website} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-sm font-medium text-indigo-600 hover:underline">
                <Globe className="h-3.5 w-3.5" /> Website
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  return (
    <div className="content-card flex flex-col">
      <div className="mb-4">
        <p className="text-sm text-slate-600">
          Restaurants and spots near <span className="font-medium text-slate-900">{property.name}</span>
          {property.address && (
            <span className="block mt-1 text-xs text-slate-500">{property.address}</span>
          )}
        </p>
      </div>

      <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
        {CATEGORIES.map(({ id, label, icon }) => (
          <button
            key={id}
            onClick={() => setSelectedCategory(id)}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-all',
              selectedCategory === id
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-600 hover:border-indigo-200 hover:bg-indigo-50'
            )}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      <div>
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-indigo-100 border-t-indigo-600" />
          </div>
        ) : geoError ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <MapPin className="mb-3 h-10 w-10 text-slate-300" />
            <p className="text-slate-500">{geoError}</p>
          </div>
        ) : places.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <UtensilsCrossed className="mb-3 h-10 w-10 text-slate-300" />
            <p className="text-slate-500">No {CATEGORIES.find(c => c.id === selectedCategory)?.label.toLowerCase()} found nearby.</p>
            <button onClick={fetchPlaces} className="mt-3 flex items-center gap-2 text-sm font-medium text-indigo-600 hover:underline">
              <RefreshCw className="h-4 w-4" /> Try again
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {places.map(renderPlace)}
          </div>
        )}
      </div>
    </div>
  )
}

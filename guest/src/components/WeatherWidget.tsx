"use client"

import { useState, useEffect } from 'react'
import { MapPin } from 'lucide-react'
import { cn } from '@/lib/utils'

interface WeatherData {
  temperature: number
  city: string
  state: string
}

interface LocationData {
  latitude: number
  longitude: number
  city: string
  state: string
}

interface WeatherWidgetProps {
  variant?: 'light' | 'dark'
}

export default function WeatherWidget({ variant = 'light' }: WeatherWidgetProps) {
  const [weather, setWeather] = useState<WeatherData>({
    temperature: 72,
    city: 'Malibu',
    state: 'CA',
  })
  const [loading, setLoading] = useState(true)
  const isDark = variant === 'dark'

  const getCurrentLocation = (): Promise<LocationData> => {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('Geolocation is not supported'))
        return
      }
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          const { latitude, longitude } = position.coords
          try {
            const response = await fetch(
              `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`
            )
            if (!response.ok) throw new Error('Failed')
            const data = await response.json()
            resolve({
              latitude,
              longitude,
              city: data.city || data.locality || 'Here',
              state: data.principalSubdivision || '',
            })
          } catch {
            resolve({ latitude, longitude, city: 'Here', state: '' })
          }
        },
        reject,
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 }
      )
    })
  }

  const fetchWeather = async (locationData?: LocationData) => {
    try {
      const lat = locationData?.latitude ?? 34.0259
      const lng = locationData?.longitude ?? -118.7798
      const city = locationData?.city ?? 'Malibu'
      const state = locationData?.state ?? 'CA'

      const response = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m&temperature_unit=fahrenheit&timezone=auto`
      )
      if (!response.ok) throw new Error('Failed')
      const data = await response.json()
      setWeather({
        temperature: Math.round(data.current.temperature_2m),
        city,
        state,
      })
    } catch {
      /* keep defaults */
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    getCurrentLocation()
      .then(fetchWeather)
      .catch(() => fetchWeather())
  }, [])

  if (loading) {
    return (
      <div
        className={cn(
          'h-9 w-20 animate-pulse rounded-full',
          isDark ? 'bg-white/10' : 'bg-neela-sand'
        )}
      />
    )
  }

  return (
    <div
      className={cn(
        'flex items-center gap-2.5 rounded-full px-3.5 py-2',
        isDark
          ? 'border border-white/10 bg-white/10 text-white backdrop-blur-md'
          : 'border border-neela-ink/[0.06] bg-white shadow-soft'
      )}
    >
      <span className={cn('font-display text-xl font-medium', isDark ? 'text-white' : 'text-neela-ink')}>
        {weather.temperature}°
      </span>
      <div className={cn('text-[11px] leading-tight', isDark ? 'text-white/55' : 'text-neela-muted')}>
        <div className="flex items-center gap-1">
          <MapPin className="h-3 w-3 shrink-0" />
          <span className="max-w-[80px] truncate sm:max-w-none">
            {weather.city}{weather.state && `, ${weather.state}`}
          </span>
        </div>
      </div>
    </div>
  )
}

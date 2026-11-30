import { NextRequest, NextResponse } from 'next/server'
import axios from 'axios'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const latitude = searchParams.get('latitude')
    const longitude = searchParams.get('longitude')
    const radius = searchParams.get('radius') || '2000'
    const type = searchParams.get('type')

    if (!latitude || !longitude) {
      return NextResponse.json(
        { error: 'Latitude and longitude are required' },
        { status: 400 }
      )
    }

    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Google Places API key not configured' },
        { status: 500 }
      )
    }

    const params = new URLSearchParams({
      location: `${latitude},${longitude}`,
      radius,
      key: apiKey
    })

    if (type) {
      params.append('type', type)
    }

    const response = await axios.get(
      `https://maps.googleapis.com/maps/api/place/nearbysearch/json?${params.toString()}`
    )

    return NextResponse.json(response.data)
  } catch (error) {
    console.error('Error fetching nearby places:', error)
    return NextResponse.json(
      { error: 'Failed to fetch nearby places' },
      { status: 500 }
    )
  }
}

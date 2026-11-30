import { NextRequest, NextResponse } from 'next/server'
import axios from 'axios'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const photoReference = searchParams.get('photo_reference')
    const maxWidth = searchParams.get('maxwidth') || '400'

    if (!photoReference) {
      return NextResponse.json(
        { error: 'Photo reference is required' },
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
      photoreference: photoReference,
      maxwidth: maxWidth,
      key: apiKey
    })

    const photoUrl = `https://maps.googleapis.com/maps/api/place/photo?${params.toString()}`
    
    // Return the photo URL instead of trying to proxy the image
    return NextResponse.json({ photoUrl })
  } catch (error) {
    console.error('Error getting photo URL:', error)
    return NextResponse.json(
      { error: 'Failed to get photo URL' },
      { status: 500 }
    )
  }
}

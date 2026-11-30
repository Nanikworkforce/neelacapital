import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

// Server-side Supabase client with service role
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  }
)

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const { property_id, section, content } = body

    const { data, error } = await supabase
      .from('content_management')
      .upsert({
        property_id,
        section,
        content,
        is_active: true
      }, {
        onConflict: 'property_id,section,is_active'
      })
      .select()
      .single()

    if (error) throw error

    return NextResponse.json({ data, error: null })
  } catch (error: any) {
    console.error('Error saving content:', error)
    return NextResponse.json(
      { data: null, error: error.message || 'Failed to save content' },
      { status: 500 }
    )
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const property_id = searchParams.get('property_id')
    const section = searchParams.get('section')

    if (!property_id || !section) {
      return NextResponse.json(
        { data: null, error: 'Missing property_id or section' },
        { status: 400 }
      )
    }

    const { data, error } = await supabase
      .from('content_management')
      .select('*')
      .eq('property_id', property_id)
      .eq('section', section)
      .eq('is_active', true)
      .maybeSingle()

    if (error) throw error

    return NextResponse.json({ data, error: null })
  } catch (error: any) {
    console.error('Error fetching content:', error)
    return NextResponse.json(
      { data: null, error: error.message || 'Failed to fetch content' },
      { status: 500 }
    )
  }
}


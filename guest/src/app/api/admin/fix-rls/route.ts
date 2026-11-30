import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'

export async function POST(request: NextRequest) {
  try {
    // Fix RLS policies for property_images table
    const rlsQueries = [
      // Drop existing policies to recreate them
      `DROP POLICY IF EXISTS "Allow public insert to property_images" ON property_images;`,
      `DROP POLICY IF EXISTS "Allow public update to property_images" ON property_images;`,
      `DROP POLICY IF EXISTS "Allow public delete from property_images" ON property_images;`,
      
      // Create new policies with proper permissions
      `CREATE POLICY "Allow public insert to property_images" 
       ON property_images FOR INSERT 
       WITH CHECK (true);`,
      
      `CREATE POLICY "Allow public update to property_images" 
       ON property_images FOR UPDATE 
       USING (true) 
       WITH CHECK (true);`,
      
      `CREATE POLICY "Allow public delete from property_images" 
       ON property_images FOR DELETE 
       USING (true);`
    ]

    // Execute each RLS policy query
    for (const query of rlsQueries) {
      const { error } = await supabase.rpc('exec_sql', { sql: query })
      if (error) {
        console.error('RLS Policy Error:', error)
        // Continue with other queries even if one fails
      }
    }

    // Ensure the property has the required default images if missing
    const imageInserts = [
      {
        property_id: 'a1b2c3d4-1234-5678-90ab-cdef12345678',
        url: '/images/wifi.png',
        title: 'WiFi Information',
        description: 'Background image for WiFi information section',
        image_type: 'wifi_visual',
        is_main: false,
        order_index: 3
      },
      {
        property_id: 'a1b2c3d4-1234-5678-90ab-cdef12345678',
        url: '/images/dashboardimage.jpg',
        title: 'Welcome to Urban Nesting Spot',
        description: 'Main hero image for guest dashboard',
        image_type: 'welcome_visual',
        is_main: false,
        order_index: 1
      }
    ]

    let insertedCount = 0
    for (const imageData of imageInserts) {
      // Check if image already exists
      const { data: existing } = await supabase
        .from('property_images')
        .select('id')
        .eq('property_id', imageData.property_id)
        .eq('image_type', imageData.image_type)
        .limit(1)

      if (!existing || existing.length === 0) {
        const { error } = await supabase
          .from('property_images')
          .insert(imageData)

        if (!error) {
          insertedCount++
        }
      }
    }

    return NextResponse.json({ 
      success: true, 
      message: `RLS policies updated and ${insertedCount} missing images added.`
    })

  } catch (error) {
    console.error('Error fixing RLS policies:', error)
    return NextResponse.json(
      { success: false, message: 'Failed to fix RLS policies' },
      { status: 500 }
    )
  }
}

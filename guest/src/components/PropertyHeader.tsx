'use client'

import { ArrowLeft, Phone } from 'lucide-react'

interface PropertyHeaderProps {
  title: string
  address: string
  onBack?: () => void
  onContactHost?: () => void
}

export default function PropertyHeader({ 
  title, 
  address, 
  onBack, 
  onContactHost 
}: PropertyHeaderProps) {
  return (
    <div className="flex items-center justify-between w-full p-4 bg-white">
      {/* Left side - Back button and property info */}
      <div className="flex items-center space-x-4">
        {/* Back button */}
        <button 
          onClick={onBack}
          className="p-2 text-gray-600 hover:text-gray-800 transition-colors"
          aria-label="Go back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        
        {/* Property title and address */}
        <div className="flex flex-col">
          <h1 className="text-2xl font-bold text-gray-800">{title}</h1>
          <p className="text-sm text-gray-500">{address}</p>
        </div>
      </div>
      
      {/* Right side - Contact Host button */}
      <button
        onClick={onContactHost}
        className="bg-teal-500 hover:bg-teal-600 text-white px-4 py-2 rounded-lg flex items-center space-x-2 transition-colors"
        aria-label="Contact host"
      >
        <Phone className="w-4 h-4" />
        <span>Contact Host</span>
      </button>
    </div>
  )
}

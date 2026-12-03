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
    <div className="flex w-full flex-col gap-3 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3 sm:items-center sm:space-x-4 sm:gap-0">
        <button 
          onClick={onBack}
          className="shrink-0 p-2 text-gray-600 hover:text-gray-800 transition-colors"
          aria-label="Go back"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>
        
        <div className="flex min-w-0 flex-col">
          <h1 className="truncate text-lg font-bold text-gray-800 sm:text-2xl">{title}</h1>
          <p className="truncate text-sm text-gray-500">{address}</p>
        </div>
      </div>
      
      <button
        onClick={onContactHost}
        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-500 px-4 py-2 text-white transition-colors hover:bg-teal-600 sm:w-auto"
        aria-label="Contact host"
      >
        <Phone className="w-4 h-4 shrink-0" />
        <span>Contact Host</span>
      </button>
    </div>
  )
}

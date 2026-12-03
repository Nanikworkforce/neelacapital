'use client'

import { useState, useEffect } from 'react'
import { X, Wifi, Home, MessageCircle, Phone } from 'lucide-react'

type ModalContent = 'wifi' | 'house-rules' | 'assistance' | null

interface SlidingModalProps {
  isOpen: boolean
  onClose: () => void
  selectedContent: ModalContent
}

export default function SlidingModal({ isOpen, onClose, selectedContent }: SlidingModalProps) {
  const [isAnimating, setIsAnimating] = useState(false)

  useEffect(() => {
    if (isOpen) {
      setIsAnimating(true)
    }
  }, [isOpen])

  const handleClose = () => {
    setIsAnimating(false)
    setTimeout(() => {
      onClose()
    }, 300) // Match transition duration
  }

  const handleBackdropClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      handleClose()
    }
  }

  const getContent = () => {
    switch (selectedContent) {
      case 'wifi':
        return {
          title: 'WiFi Information',
          icon: <Wifi className="w-8 h-8 text-neela-teal" />,
          content: (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-6 border border-neela-teal/20">
                <h3 className="text-xl font-semibold text-gray-900 mb-3">Network Details</h3>
                <div className="space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-gray-600">Network Name:</span>
                    <span className="font-mono font-medium text-gray-900">GrandRegency_WiFi</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-600">Password:</span>
                    <span className="font-mono font-medium text-gray-900">Welcome2024!</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-600">Speed:</span>
                    <span className="font-medium text-gray-900">Up to 100 Mbps</span>
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-2xl p-6 border border-neela-teal/20">
                <h3 className="text-xl font-semibold text-gray-900 mb-3">Connection Tips</h3>
                <ul className="space-y-2 text-gray-700">
                  <li>• WiFi is available throughout the entire property</li>
                  <li>• Signal is strongest in the living room and bedroom</li>
                  <li>• Contact host if you experience connection issues</li>
                </ul>
              </div>
            </div>
          )
        }
      case 'house-rules':
        return {
          title: 'House Rules',
          icon: <Home className="w-8 h-8 text-neela-teal" />,
          content: (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-6 border border-neela-teal/20">
                <h3 className="text-xl font-semibold text-gray-900 mb-3">General Guidelines</h3>
                <ul className="space-y-2 text-gray-700">
                  <li>• Check-in: 3:00 PM | Check-out: 11:00 AM</li>
                  <li>• No smoking inside the property</li>
                  <li>• Quiet hours: 10:00 PM - 8:00 AM</li>
                  <li>• Maximum 2 guests allowed</li>
                </ul>
              </div>
              <div className="bg-white rounded-2xl p-6 border border-neela-teal/20">
                <h3 className="text-xl font-semibold text-gray-900 mb-3">Amenities</h3>
                <ul className="space-y-2 text-gray-700">
                  <li>• Kitchen fully equipped with essentials</li>
                  <li>• Towels and linens provided</li>
                  <li>• Parking available on street</li>
                  <li>• No pets allowed</li>
                </ul>
              </div>
            </div>
          )
        }
      case 'assistance':
        return {
          title: 'Request Assistance',
          icon: <MessageCircle className="w-8 h-8 text-neela-teal" />,
          content: (
            <div className="space-y-4">
              <div className="bg-white rounded-2xl p-6 border border-neela-teal/20">
                <h3 className="text-xl font-semibold text-gray-900 mb-3">Contact Information</h3>
                <div className="space-y-3">
                  <div className="flex items-center space-x-3">
                    <Phone className="w-5 h-5 text-neela-teal" />
                    <span className="text-gray-700">+1 (555) 123-4567</span>
                  </div>
                  <div className="flex items-center space-x-3">
                    <MessageCircle className="w-5 h-5 text-neela-teal" />
                    <span className="text-gray-700">host@grandregency.com</span>
                  </div>
                </div>
              </div>
              <div className="bg-white rounded-2xl p-6 border border-neela-teal/20">
                <h3 className="text-xl font-semibold text-gray-900 mb-3">Common Requests</h3>
                <div className="grid grid-cols-2 gap-3">
                  <button className="bg-neela-teal/10 text-neela-teal px-4 py-2 rounded-lg text-sm font-medium hover:bg-neela-teal/20 transition-colors">
                    Extra Towels
                  </button>
                  <button className="bg-neela-teal/10 text-neela-teal px-4 py-2 rounded-lg text-sm font-medium hover:bg-neela-teal/20 transition-colors">
                    Maintenance
                  </button>
                  <button className="bg-neela-teal/10 text-neela-teal px-4 py-2 rounded-lg text-sm font-medium hover:bg-neela-teal/20 transition-colors">
                    Late Check-out
                  </button>
                  <button className="bg-neela-teal/10 text-neela-teal px-4 py-2 rounded-lg text-sm font-medium hover:bg-neela-teal/20 transition-colors">
                    Other
                  </button>
                </div>
              </div>
            </div>
          )
        }
      default:
        return null
    }
  }

  const content = getContent()

  if (!content) return null

  return (
    <>
      {/* Backdrop */}
      <div 
        className={`fixed inset-0 z-40 bg-black/20 transition-opacity duration-300 pt-[env(safe-area-inset-top)] ${
          isOpen ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={handleBackdropClick}
      />
      
      {/* Modal */}
      <div 
        className={`fixed inset-x-0 bottom-0 top-16 z-50 mt-2 transition-transform duration-300 ease-out sm:top-20 ${
          isOpen && isAnimating ? 'translate-y-0' : 'translate-y-full'
        }`}
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="absolute inset-0 flex flex-col rounded-t-[28px] shadow-2xl sm:rounded-t-[40px]" style={{ backgroundColor: '#E6F7F9' }}>
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-gray-200 p-4 sm:p-6">
            <div className="flex min-w-0 items-center space-x-3">
              {content.icon}
              <h2 className="truncate text-xl font-semibold text-gray-900 sm:text-2xl">{content.title}</h2>
            </div>
            <button
              onClick={handleClose}
              className="shrink-0 p-2 hover:bg-gray-100 rounded-lg transition-colors"
            >
              <X className="w-6 h-6 text-gray-600" />
            </button>
          </div>
          
          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-h-[min(80dvh,calc(100dvh-5rem))]">
            {content.content}
          </div>
        </div>
      </div>
    </>
  )
}

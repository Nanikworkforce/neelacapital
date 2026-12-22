"use client"

import { useState, useEffect, ReactNode } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { useSearchParams } from 'next/navigation'
import {
  Phone, Wifi, Home, MessageCircle, ArrowLeft, Trash2, CigaretteOff,
  PartyPopper, PawPrint, Clock, Lock, Flame, ChevronDown, MapPin,
  CheckSquare, CheckCircle, Users, BedDouble, CalendarDays, Compass, X
} from 'lucide-react'
import { supabase, Property, createGuestLog, getReservationById, Reservation, getPropertyImagesByType, demoMode } from '@/lib/supabase'
import { mockProperty, mockReservation } from '@/lib/mock-data'
import { isDemoReservationId } from '@/lib/demo-mode'
import { fetchGuestSession, isDjangoReservationId } from '@/lib/neela-api'
import { getStoredGuestSession } from '@/lib/guest-session'
import { cn } from '@/lib/utils'
import LocalGuide from './LocalGuide'
import CheckoutChecklist from './CheckoutChecklist'

type ModalContent = 'wifi' | 'house-rules' | 'assistance' | 'local-guide' | 'checkout' | null

const HUB_ITEMS: {
  id: ModalContent
  label: string
  description: string
  icon: ReactNode
  wide?: boolean
}[] = [
  { id: 'wifi', label: 'WiFi', description: 'Network & password', icon: <Wifi className="h-5 w-5" /> },
  { id: 'house-rules', label: 'House Rules', description: 'What to know', icon: <Home className="h-5 w-5" /> },
  { id: 'local-guide', label: 'Local Guide', description: 'Restaurants nearby', icon: <Compass className="h-5 w-5" /> },
  { id: 'checkout', label: 'Checkout', description: 'Before you leave', icon: <CheckSquare className="h-5 w-5" /> },
  { id: 'assistance', label: 'Get Help', description: 'Message your host', icon: <MessageCircle className="h-5 w-5" />, wide: true },
]

function HubTile({
  icon,
  label,
  description,
  active,
  onClick,
  wide,
}: {
  icon: ReactNode
  label: string
  description: string
  active: boolean
  onClick: () => void
  wide?: boolean
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'hub-tile',
        active ? 'hub-tile-active' : 'hub-tile-idle',
        wide && 'sm:col-span-2'
      )}
    >
      <div className={cn(
        'flex h-11 w-11 items-center justify-center rounded-2xl transition-colors',
        active ? 'bg-neela-teal text-white' : 'bg-neela-sand text-neela-teal'
      )}>
        {icon}
      </div>
      <div>
        <span className="text-[15px] font-semibold text-neela-ink">{label}</span>
        <p className="mt-0.5 text-xs text-neela-muted">{description}</p>
      </div>
    </button>
  )
}

function LoadingScreen() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-5 gradient-mesh">
      <div className="relative">
        <div className="h-14 w-14 animate-spin rounded-full border-[3px] border-neela-sand border-t-neela-teal" />
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="font-display text-[10px] font-semibold text-neela-teal">NCI</span>
        </div>
      </div>
      <p className="text-sm text-neela-muted animate-shimmer">Loading your stay...</p>
    </div>
  )
}

export default function Dashboard() {
  const [selectedContent, setSelectedContent] = useState<ModalContent>(null)
  const [isCategoryOpen, setIsCategoryOpen] = useState(false)
  const [selectedCategory, setSelectedCategory] = useState('Select Category')
  const [property, setProperty] = useState<Property | null>(null)
  const [reservation, setReservation] = useState<Reservation | null>(null)
  const [loading, setLoading] = useState(true)
  const [assistanceMessage, setAssistanceMessage] = useState('')
  const [submittingRequest, setSubmittingRequest] = useState(false)
  const [requestSent, setRequestSent] = useState(false)

  const [houseRulesImage, setHouseRulesImage] = useState<string | null>(null)
  const [wifiImage, setWifiImage] = useState<string | null>(null)
  const [assistanceImage, setAssistanceImage] = useState<string | null>(null)
  const [carouselImages, setCarouselImages] = useState<string[]>([])
  const [currentImageIndex, setCurrentImageIndex] = useState(0)

  const searchParams = useSearchParams()
  const reservationId = searchParams.get('reservation_id')

  useEffect(() => {
    const loadReservationThenProperty = async () => {
      try {
        setLoading(true)
        if (!reservationId) throw new Error('Missing reservation id')

        if (demoMode || isDemoReservationId(reservationId)) {
          setReservation(mockReservation)
          setProperty(mockProperty)
          setCarouselImages(['/images/dashboardimage.jpg', '/images/victorian-houses.jpg'])
          return
        }

        if (isDjangoReservationId(reservationId)) {
          const cached = getStoredGuestSession(reservationId)
          const session = cached || await fetchGuestSession(reservationId)
          setReservation(session.reservation)
          setProperty(session.property)
          setCarouselImages(['/images/dashboardimage.jpg', '/images/victorian-houses.jpg'])
          setHouseRulesImage('/images/houserules.png')
          setWifiImage('/images/wifi.png')
          setAssistanceImage('/images/assistance.png')
          return
        }

        const res = await getReservationById(reservationId)
        setReservation(res)
        const { data, error } = await supabase!
          .from('properties')
          .select('*')
          .eq('id', res.property_id)
          .single()
        if (error) throw error
        setProperty(data)

        const [welcome, houseRules, wifi, assistance] = await Promise.all([
          getPropertyImagesByType(res.property_id, 'welcome_visual'),
          getPropertyImagesByType(res.property_id, 'house_rules_visual'),
          getPropertyImagesByType(res.property_id, 'wifi_visual'),
          getPropertyImagesByType(res.property_id, 'assistance_visual')
        ])

        setHouseRulesImage(houseRules)
        setWifiImage(wifi)
        setAssistanceImage(assistance)

        const { data: galleryData } = await supabase!
          .from('property_images')
          .select('url')
          .eq('property_id', res.property_id)
          .in('image_type', ['gallery', 'main_exterior', 'main_interior', 'welcome_visual'])
          .order('order_index', { ascending: true })

        if (galleryData && galleryData.length > 0) {
          setCarouselImages(galleryData.map(img => img.url))
        } else {
          setCarouselImages([welcome || '/images/dashboardimage.jpg'])
        }
      } catch (error) {
        console.error('Error loading reservation/property:', error)
      } finally {
        setLoading(false)
      }
    }

    loadReservationThenProperty()
  }, [reservationId])

  useEffect(() => {
    if (carouselImages.length <= 1) return
    const interval = setInterval(() => {
      setCurrentImageIndex((prev) => (prev + 1) % carouselImages.length)
    }, 5000)
    return () => clearInterval(interval)
  }, [carouselImages.length])

  const handleHubClick = (content: ModalContent) => {
    setSelectedContent(prev => prev === content ? null : content)
  }

  const handleSubmitAssistance = async () => {
    if (!assistanceMessage.trim() || selectedCategory === 'Select Category') return

    try {
      setSubmittingRequest(true)
      await createGuestLog({
        property_id: reservation?.property_id || '',
        guest_name: reservation?.guest_name,
        reservation_id: reservation?.id,
        category: selectedCategory.toLowerCase().replace('-', '') as 'plumbing' | 'wifi' | 'appliance' | 'other',
        message: assistanceMessage,
        status: 'pending',
        priority: 'medium'
      })
      setRequestSent(true)
      setTimeout(() => {
        setAssistanceMessage('')
        setSelectedCategory('Select Category')
        setRequestSent(false)
      }, 1500)
    } catch (error) {
      console.error('Error submitting assistance request:', error)
    } finally {
      setSubmittingRequest(false)
    }
  }

  const getRuleIcon = (rule: string) => {
    const lower = rule.toLowerCase()
    if (lower.includes('trash')) return <Trash2 className="h-5 w-5 text-neela-teal" />
    if (lower.includes('smoking')) return <CigaretteOff className="h-5 w-5 text-neela-teal" />
    if (lower.includes('parties')) return <PartyPopper className="h-5 w-5 text-neela-teal" />
    if (lower.includes('pets')) return <PawPrint className="h-5 w-5 text-neela-teal" />
    if (lower.includes('quiet')) return <Clock className="h-5 w-5 text-neela-teal" />
    return <Home className="h-5 w-5 text-neela-teal" />
  }

  if (loading) return <LoadingScreen />

  if (!property) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 gradient-mesh p-8 text-center">
        <div className="surface-card p-10">
          <h2 className="font-display text-2xl text-neela-ink">Stay not found</h2>
          <p className="mt-2 text-neela-muted">Contact your host if you need help.</p>
          <Link href="/" className="btn-primary mt-6 inline-flex">
            Back to home
          </Link>
        </div>
      </div>
    )
  }

  const dateRange = reservation
    ? `${new Date(reservation.start_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${new Date(reservation.end_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
    : '—'

  const guestName = reservation?.guest_name || 'Guest'

  return (
    <div className="min-h-screen min-h-[100dvh] gradient-mesh pb-[max(2rem,env(safe-area-inset-bottom))]">
      {/* Sticky header */}
      <header className="sticky top-0 z-30 border-b border-neela-ink/[0.04] bg-neela-cream/90 px-5 py-3 backdrop-blur-lg sm:px-8 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Link href="/">
              <button className="btn-ghost flex h-10 w-10 shrink-0 items-center justify-center !rounded-xl !p-0">
                <ArrowLeft className="h-5 w-5" />
              </button>
            </Link>
            <div className="min-w-0">
              <h1 className="truncate font-display text-lg text-neela-ink sm:text-xl">{property.name}</h1>
              <p className="flex items-center gap-1 truncate text-xs text-neela-muted">
                <MapPin className="h-3 w-3 shrink-0" />
                {property.address}
              </p>
            </div>
          </div>
          <a href={`tel:${property.contact_phone}`} className="btn-accent shrink-0 !rounded-xl !px-4 !py-2.5 text-sm">
            <Phone className="h-4 w-4" />
            <span className="hidden sm:inline">Call host</span>
          </a>
        </div>
      </header>

      <div className="mx-auto max-w-2xl px-5 sm:px-8">
        {/* Hero carousel */}
        <div className="relative mt-5 aspect-[16/10] overflow-hidden rounded-4xl shadow-card">
          {carouselImages.map((imgSrc, index) => (
            <div
              key={index}
              className={cn(
                'absolute inset-0 transition-opacity duration-1000',
                index === currentImageIndex ? 'opacity-100' : 'opacity-0'
              )}
            >
              <Image
                src={imgSrc}
                alt={`Property image ${index + 1}`}
                fill
                className="object-cover"
                priority={index === 0}
                sizes="(max-width: 640px) 100vw, 640px"
              />
            </div>
          ))}
          {carouselImages.length > 1 && (
            <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 gap-1.5">
              {carouselImages.map((_, index) => (
                <button
                  key={index}
                  onClick={() => setCurrentImageIndex(index)}
                  className={cn(
                    'h-1.5 rounded-full transition-all duration-300',
                    index === currentImageIndex
                      ? 'w-6 bg-white shadow-soft'
                      : 'w-1.5 bg-white/50 hover:bg-white/70'
                  )}
                  aria-label={`Go to image ${index + 1}`}
                />
              ))}
            </div>
          )}
        </div>

        {/* Welcome */}
        <section className="mt-7">
          <p className="section-label mb-2">Your stay</p>
          <h2 className="font-display text-3xl font-medium leading-tight text-neela-ink sm:text-4xl">
            Hi, {guestName.split(' ')[0]}.
          </h2>
          <p className="mt-2 text-sm text-neela-muted">Everything you need is right here.</p>

          <div className="mt-4 flex flex-wrap gap-2">
            <div className="flex items-center gap-2 rounded-full border border-neela-ink/[0.06] bg-white px-3.5 py-2 text-sm shadow-soft">
              <CalendarDays className="h-3.5 w-3.5 text-neela-teal" />
              <span className="font-medium text-neela-ink">{dateRange}</span>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-neela-ink/[0.06] bg-white px-3.5 py-2 text-sm shadow-soft">
              <Clock className="h-3.5 w-3.5 text-neela-teal" />
              <span className="font-medium text-neela-ink">In {property.check_in_time} · Out {property.check_out_time}</span>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-neela-ink/[0.06] bg-white px-3.5 py-2 text-sm shadow-soft">
              <Users className="h-3.5 w-3.5 text-neela-teal" />
              <span className="font-medium text-neela-ink">{reservation?.guest_count ?? 2} guests</span>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-neela-ink/[0.06] bg-white px-3.5 py-2 text-sm shadow-soft">
              <BedDouble className="h-3.5 w-3.5 text-neela-teal" />
              <span className="font-medium text-neela-ink">{reservation?.bedrooms ?? 1} BR · {reservation?.beds ?? 1} beds</span>
            </div>
          </div>
        </section>

        {/* Hub grid */}
        <section className="mt-8">
          <p className="section-label mb-4">Quick access</p>
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {HUB_ITEMS.map((item) => (
              <HubTile
                key={item.id}
                icon={item.icon}
                label={item.label}
                description={item.description}
                active={selectedContent === item.id}
                onClick={() => handleHubClick(item.id)}
                wide={item.wide}
              />
            ))}
          </div>
        </section>

        {/* Content panel */}
        {selectedContent && (
          <section className="mt-6 animate-fade-up">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="font-display text-xl text-neela-ink">
                {HUB_ITEMS.find(i => i.id === selectedContent)?.label}
              </h3>
              <button
                onClick={() => setSelectedContent(null)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-neela-ink/[0.08] bg-white text-neela-muted transition-colors hover:text-neela-ink"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedContent === 'house-rules' && (
              <div className="content-card flex flex-col gap-6">
                <div className="relative aspect-[16/9] overflow-hidden rounded-2xl">
                  <Image
                    src={houseRulesImage || '/images/houserules.png'}
                    alt="House rules"
                    fill
                    className="object-cover"
                    sizes="(max-width: 640px) 100vw, 640px"
                  />
                </div>
                <div>
                  <p className="text-sm text-neela-muted">Please respect these during your stay.</p>
                  <div className="mt-4 space-y-2">
                    {Array.isArray(property.house_rules) && property.house_rules.map((rule: string, index: number) => (
                      <div key={index} className="rule-item">
                        {getRuleIcon(rule)}
                        <span>{rule}</span>
                      </div>
                    ))}
                    <div className="rule-item">
                      <Clock className="h-5 w-5 text-neela-gold" />
                      <span>Check-in after {property.check_in_time}</span>
                    </div>
                    <div className="rule-item">
                      <Clock className="h-5 w-5 text-neela-gold" />
                      <span>Check-out before {property.check_out_time}</span>
                    </div>
                  </div>
                  <div className="mt-6 flex items-center justify-between rounded-2xl bg-neela-sand/60 p-4">
                    <p className="text-sm text-neela-muted">Need an exception?</p>
                    <a href={`tel:${property.contact_phone}`} className="btn-primary !py-2 text-sm">
                      Call host
                    </a>
                  </div>
                </div>
              </div>
            )}

            {selectedContent === 'wifi' && (
              <div className="content-card flex flex-col gap-6">
                <div className="relative aspect-[16/9] overflow-hidden rounded-2xl">
                  <Image
                    src={wifiImage || '/images/wifi.png'}
                    alt="WiFi"
                    fill
                    className="object-cover"
                    sizes="(max-width: 640px) 100vw, 640px"
                  />
                </div>
                <div>
                  <p className="text-sm text-neela-muted">
                    {property.wifi_name
                      ? 'Connect to the network below — no extra setup.'
                      : 'Call your host for the WiFi network and password.'}
                  </p>
                  {property.wifi_name && <div className="mt-5 space-y-3">
                    <div className="wifi-credential">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-neela-sand text-neela-teal">
                        <Wifi className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-neela-muted">Network</p>
                        <p className="text-lg font-semibold text-neela-ink">{property.wifi_name}</p>
                      </div>
                    </div>
                    <div className="wifi-credential">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-neela-sand text-neela-teal">
                        <Lock className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-neela-muted">Password</p>
                        <p className="font-mono text-lg font-semibold tracking-wide text-neela-ink">{property.wifi_password}</p>
                      </div>
                    </div>
                  </div>}
                  <div className="mt-6 flex items-center justify-between rounded-2xl bg-neela-sand/60 p-4">
                    <p className="text-sm text-neela-muted">Having trouble connecting?</p>
                    <a href={`tel:${property.contact_phone}`} className="btn-primary !py-2 text-sm">
                      Call host
                    </a>
                  </div>
                </div>
              </div>
            )}

            {selectedContent === 'assistance' && (
              <div className="content-card flex flex-col gap-6">
                <div className="relative aspect-[16/9] overflow-hidden rounded-2xl">
                  <Image
                    src={assistanceImage || '/images/assistance.png'}
                    alt="Assistance"
                    fill
                    className="object-cover"
                    sizes="(max-width: 640px) 100vw, 640px"
                  />
                </div>
                <div>
                  <p className="text-sm text-neela-muted">We typically respond within the hour.</p>
                  <div className="mt-5 space-y-4">
                    <div className="relative">
                      <button
                        onClick={() => setIsCategoryOpen(!isCategoryOpen)}
                        className="input-field flex items-center justify-between text-left"
                      >
                        <span className={selectedCategory === 'Select Category' ? 'text-neela-muted' : 'text-neela-ink'}>
                          {selectedCategory}
                        </span>
                        <ChevronDown className={cn('h-5 w-5 text-neela-teal transition-transform', isCategoryOpen && 'rotate-180')} />
                      </button>
                      {isCategoryOpen && (
                        <div className="dropdown-menu">
                          {['Plumbing', 'Wi-Fi', 'Appliance', 'Other'].map(category => (
                            <button
                              key={category}
                              onClick={() => { setSelectedCategory(category); setIsCategoryOpen(false) }}
                              className="w-full px-4 py-3 text-left text-neela-ink transition-colors hover:bg-neela-sand"
                            >
                              {category}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <textarea
                      value={assistanceMessage}
                      onChange={(e) => setAssistanceMessage(e.target.value)}
                      placeholder="What's going on?"
                      className={cn(
                        'input-field h-28 resize-none',
                        requestSent && 'border-neela-teal bg-neela-sand'
                      )}
                      disabled={submittingRequest || requestSent}
                    />
                    {requestSent && (
                      <div className="flex items-center justify-center gap-2 rounded-2xl bg-neela-sand py-3 text-neela-sage">
                        <CheckCircle className="h-5 w-5" />
                        <span className="text-sm font-medium">Sent — we'll be in touch soon.</span>
                      </div>
                    )}
                    <button
                      onClick={handleSubmitAssistance}
                      disabled={submittingRequest || requestSent || !assistanceMessage.trim() || selectedCategory === 'Select Category'}
                      className={cn(
                        'w-full rounded-2xl py-3.5 font-semibold transition-all',
                        requestSent
                          ? 'bg-neela-teal text-white'
                          : submittingRequest || !assistanceMessage.trim() || selectedCategory === 'Select Category'
                          ? 'cursor-not-allowed bg-neela-sand text-neela-muted'
                          : 'btn-primary w-full'
                      )}
                    >
                      {requestSent ? (
                        <span className="flex items-center justify-center gap-2">
                          <CheckCircle className="h-5 w-5" /> Sent
                        </span>
                      ) : submittingRequest ? (
                        <span className="flex items-center justify-center gap-2">
                          <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                          Sending...
                        </span>
                      ) : (
                        'Send message'
                      )}
                    </button>
                  </div>
                  <div className="mt-6 grid grid-cols-2 gap-3 rounded-2xl bg-neela-sand/50 p-4">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-neela-muted">Quick call</p>
                      <a href={`tel:${property.contact_phone}`} className="mt-1 flex items-center gap-2 text-neela-teal hover:underline">
                        <Phone className="h-4 w-4" />
                        <span className="text-sm font-medium">{property.contact_phone}</span>
                      </a>
                    </div>
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-red-400">Emergency</p>
                      <div className="mt-1 flex flex-col gap-1">
                        <a href="tel:911" className="flex items-center gap-2 text-sm text-red-600 hover:underline">
                          <Flame className="h-3.5 w-3.5" /> Fire — 911
                        </a>
                        <a href="tel:911" className="flex items-center gap-2 text-sm text-red-600 hover:underline">
                          <Phone className="h-3.5 w-3.5" /> Police — 911
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {selectedContent === 'local-guide' && property && (
              <LocalGuide property={property} />
            )}
            {selectedContent === 'checkout' && reservation && (
              <CheckoutChecklist propertyId={reservation.property_id} />
            )}
          </section>
        )}

        {!selectedContent && (
          <p className="mt-8 pb-4 text-center text-sm text-neela-muted/70">
            Tap a card above to get started
          </p>
        )}
      </div>
    </div>
  )
}

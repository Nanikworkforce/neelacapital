"use client"

import Link from 'next/link'
import Image from 'next/image'
import { ArrowUpRight, KeyRound } from 'lucide-react'
import PinInputComponent from './ui/pin-input'
import WeatherWidget from './WeatherWidget'
import { DEMO_RESERVATION_ID } from '@/lib/supabase'

export default function LandingPage() {
  return (
    <div className="relative min-h-screen min-h-[100dvh] gradient-mesh">
      <div className="pointer-events-none absolute inset-0 bg-warm-glow" />

      <div className="relative z-10 mx-auto flex min-h-screen min-h-[100dvh] max-w-lg flex-col px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1.5rem,env(safe-area-inset-top))] sm:max-w-xl sm:px-8">
        {/* Header */}
        <header className="flex items-center justify-between animate-fade-up">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-neela-ink text-white shadow-soft">
              <span className="font-display text-[10px] font-semibold tracking-wide">NCI</span>
            </div>
            <div className="leading-tight">
              <span className="font-display text-lg text-neela-ink">Neela Guest</span>
              <p className="text-[11px] text-neela-muted">Your stay guide</p>
            </div>
          </div>
          <WeatherWidget variant="light" />
        </header>

        <main className="flex flex-1 flex-col justify-center py-8 sm:py-12">
          {/* Hero image */}
          <div className="animate-fade-up-delay-1 relative mb-8 aspect-[4/3] overflow-hidden rounded-4xl shadow-card sm:aspect-[16/10]">
            <Image
              src="/images/victorian-houses.jpg"
              alt="Your rental home"
              fill
              className="object-cover"
              priority
              sizes="(max-width: 640px) 100vw, 480px"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-neela-ink/30 via-transparent to-transparent" />
          </div>

          <div className="animate-fade-up-delay-2">
            <p className="section-label mb-3">Welcome</p>
            <h1 className="font-display text-[2.25rem] font-medium leading-[1.1] tracking-tight text-neela-ink sm:text-5xl">
              Good to see you.
            </h1>
            <p className="mt-4 text-base leading-relaxed text-neela-muted sm:text-lg">
              Enter the code from your confirmation email to open WiFi, house rules, nearby restaurants, and checkout info.
            </p>
          </div>

          {/* PIN card */}
          <div className="animate-fade-up-delay-3 mt-8">
            <div className="surface-card p-6 sm:p-8">
              <div className="mb-6 flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-neela-sand text-neela-teal">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <p className="font-semibold text-neela-ink">Your stay code</p>
                  <p className="mt-1 text-sm leading-relaxed text-neela-muted">
                    Four digits — sent when your booking is confirmed.
                  </p>
                </div>
              </div>

              <PinInputComponent variant="light" />

              <Link
                href={`/dashboard?reservation_id=${DEMO_RESERVATION_ID}&demo=true`}
                className="group mt-7 flex items-center justify-center gap-1.5 text-sm text-neela-muted transition-colors hover:text-neela-teal"
              >
                <span>Preview the guest experience</span>
                <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </Link>
            </div>
          </div>
        </main>

        <footer className="animate-fade-up-delay-3 py-4 text-center text-xs text-neela-muted/70">
          Neela Capital Investments
        </footer>
      </div>
    </div>
  )
}

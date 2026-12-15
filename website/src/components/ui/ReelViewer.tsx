import { useEffect, useRef, useState } from 'react'
import type { Reel } from '../../data/reels'
import { useReelPlayer } from '../../hooks/useReelPlayer'

function SoundIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M11 5 6 9H2v6h4l5 4V5z" />
      {muted ? (
        <>
          <line x1="23" y1="9" x2="17" y2="15" />
          <line x1="17" y1="9" x2="23" y2="15" />
        </>
      ) : (
        <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
      )}
    </svg>
  )
}

function ExpandIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {expanded ? (
        <path d="M18 6 6 18M6 6l12 12" />
      ) : (
        <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
      )}
    </svg>
  )
}

function Arrow({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {dir === 'left' ? <path d="m15 18-6-6 6-6" /> : <path d="m9 18 6-6-6-6" />}
    </svg>
  )
}

export default function ReelViewer({ reels }: { reels: Reel[] }) {
  const { videoRef, index, go, next, prev, inView, muted, toggleMute } = useReelPlayer(reels.length)
  const count = reels.length
  const current = reels[index]
  const before = reels[(index - 1 + count) % count]
  const after = reels[(index + 1) % count]
  const [expanded, setExpanded] = useState(false)
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  // Full-screen mode (phones): lock page scroll, close on Esc.
  useEffect(() => {
    if (!expanded) return
    const html = document.documentElement
    const prevBody = document.body.style.overflow
    const prevHtml = html.style.overflow
    document.body.style.overflow = 'hidden'
    html.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
      else if (e.key === 'ArrowLeft') prev()
      else if (e.key === 'ArrowRight') next()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevBody
      html.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
    }
  }, [expanded, next, prev])

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.touches[0]
    touchStart.current = { x: t.clientX, y: t.clientY }
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start || count < 2) return
    const t = e.changedTouches[0]
    const dx = t.clientX - start.x
    const dy = t.clientY - start.y
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      if (dx < 0) next()
      else prev()
    }
  }

  return (
    <div className="lens-tv mx-auto w-full max-w-4xl">
      <div
        className={expanded ? 'fixed inset-0 z-[70] flex flex-col bg-charcoal' : 'lens-tv__bezel'}
        role={expanded ? 'dialog' : undefined}
        aria-modal={expanded ? true : undefined}
        aria-label={expanded ? 'Property reels' : undefined}
        style={
          expanded
            ? {
                paddingTop: 'env(safe-area-inset-top)',
                paddingBottom: 'env(safe-area-inset-bottom)',
                paddingLeft: 'env(safe-area-inset-left)',
                paddingRight: 'env(safe-area-inset-right)',
              }
            : undefined
        }
      >
        <div
          className={`lens-tv__screen relative overflow-hidden ${expanded ? 'min-h-0 flex-1 !rounded-none' : 'md:h-[min(36rem,80svh)]'}`}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <img
            src={current.poster}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
          />
          <div className="absolute inset-0 bg-charcoal/40" />

          <div className={`relative flex items-center justify-center gap-6 ${expanded ? 'h-full p-2' : 'p-3 sm:p-4 md:h-full md:py-5'}`}>
            {count > 2 && (
              <button
                type="button"
                onClick={prev}
                aria-label={`Previous reel: ${before.title}`}
                className={`hidden h-[70%] shrink-0 overflow-hidden rounded-xl opacity-45 transition-opacity hover:opacity-80 ${expanded ? '' : 'lg:block'}`}
                style={{ aspectRatio: '9 / 16' }}
              >
                <img src={before.poster} alt="" className="h-full w-full object-cover" loading="lazy" />
              </button>
            )}

            <div
              className={`relative aspect-[9/16] shrink-0 overflow-hidden rounded-2xl shadow-2xl shadow-black/50 ring-1 ring-white/15 ${
                expanded
                  ? 'max-h-full w-auto max-w-full'
                  : 'w-full max-w-[min(20rem,45svh)] md:h-full md:w-auto md:max-w-none'
              }`}
              style={expanded ? { height: 'min(100%, calc((100vw - 1rem) * 16 / 9))' } : undefined}
            >
              <video
                ref={videoRef}
                src={current.src}
                poster={current.poster}
                muted={muted}
                playsInline
                preload={inView ? 'auto' : 'none'}
                onEnded={next}
                aria-label={current.title}
                className="h-full w-full bg-black object-cover"
              />

              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
                className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65"
              >
                <SoundIcon muted={muted} />
              </button>

              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                aria-label={expanded ? 'Close full screen' : 'View full screen'}
                className={`absolute left-2 top-2 h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65 ${expanded ? 'flex' : 'flex md:hidden'}`}
              >
                <ExpandIcon expanded={expanded} />
              </button>

              {count > 1 && (
                <>
                  <button
                    type="button"
                    onClick={prev}
                    aria-label="Previous reel"
                    className={`absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/60 ${expanded ? '' : 'lg:hidden'}`}
                  >
                    <Arrow dir="left" />
                  </button>
                  <button
                    type="button"
                    onClick={next}
                    aria-label="Next reel"
                    className={`absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/60 ${expanded ? '' : 'lg:hidden'}`}
                  >
                    <Arrow dir="right" />
                  </button>
                </>
              )}
            </div>

            {count > 2 && (
              <button
                type="button"
                onClick={next}
                aria-label={`Next reel: ${after.title}`}
                className={`hidden h-[70%] shrink-0 overflow-hidden rounded-xl opacity-45 transition-opacity hover:opacity-80 ${expanded ? '' : 'lg:block'}`}
                style={{ aspectRatio: '9 / 16' }}
              >
                <img src={after.poster} alt="" className="h-full w-full object-cover" loading="lazy" />
              </button>
            )}
          </div>
        </div>

        {count > 1 && (
          <div className="flex flex-wrap items-center justify-center border-t border-white/10 bg-charcoal/90 px-2 py-0.5">
            {reels.map((r, i) => (
              <button
                key={r.id}
                type="button"
                onClick={() => go(i)}
                aria-label={`Play ${r.title}`}
                aria-current={i === index ? 'true' : undefined}
                className="group/dot flex h-11 min-w-6 items-center justify-center px-1"
              >
                <span className={`block h-1.5 rounded-full transition-all ${i === index ? 'w-6 bg-gold' : 'w-1.5 bg-white/35 group-hover/dot:bg-white/60'}`} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

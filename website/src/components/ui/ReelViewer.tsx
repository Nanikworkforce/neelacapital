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

  return (
    <div className="lens-tv mx-auto w-full max-w-4xl">
      <div className="lens-tv__bezel">
        <div className="lens-tv__screen relative overflow-hidden md:h-[min(36rem,80svh)]">
          <img
            src={current.poster}
            alt=""
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover opacity-50 blur-2xl"
          />
          <div className="absolute inset-0 bg-charcoal/40" />

          <div className="relative flex items-center justify-center gap-6 p-3 sm:p-4 md:h-full md:py-5">
            {count > 2 && (
              <button
                type="button"
                onClick={prev}
                aria-label={`Previous reel: ${before.title}`}
                className="hidden h-[70%] shrink-0 overflow-hidden rounded-xl opacity-45 transition-opacity hover:opacity-80 lg:block"
                style={{ aspectRatio: '9 / 16' }}
              >
                <img src={before.poster} alt="" className="h-full w-full object-cover" loading="lazy" />
              </button>
            )}

            <div className="relative aspect-[9/16] w-full max-w-[min(20rem,45svh)] shrink-0 overflow-hidden rounded-2xl shadow-2xl shadow-black/50 ring-1 ring-white/15 md:h-full md:w-auto md:max-w-none">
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
                className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65"
              >
                <SoundIcon muted={muted} />
              </button>

              {count > 1 && (
                <>
                  <button
                    type="button"
                    onClick={prev}
                    aria-label="Previous reel"
                    className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/60 lg:hidden"
                  >
                    <Arrow dir="left" />
                  </button>
                  <button
                    type="button"
                    onClick={next}
                    aria-label="Next reel"
                    className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-md hover:bg-black/60 lg:hidden"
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
                className="hidden h-[70%] shrink-0 overflow-hidden rounded-xl opacity-45 transition-opacity hover:opacity-80 lg:block"
                style={{ aspectRatio: '9 / 16' }}
              >
                <img src={after.poster} alt="" className="h-full w-full object-cover" loading="lazy" />
              </button>
            )}
          </div>
        </div>

        {count > 1 && (
          <div className="flex items-center justify-center gap-1.5 border-t border-white/10 bg-charcoal/90 px-3 py-3">
            {reels.map((r, i) => (
              <button
                key={r.id}
                type="button"
                onClick={() => go(i)}
                aria-label={`Play ${r.title}`}
                className={`h-1.5 rounded-full transition-all ${i === index ? 'w-6 bg-gold' : 'w-1.5 bg-white/35 hover:bg-white/60'}`}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

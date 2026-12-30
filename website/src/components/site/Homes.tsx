import { useCallback, useEffect, useRef, useState } from 'react'
import { brandReels, propertyReels } from '../../data/reels'
import { rentalsMessage, TENANT_PORTAL_URL } from '../../data/rentals'

const reels = [...propertyReels, ...brandReels]

const Arrow = ({ back }: { back?: boolean }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" style={back ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M4 12h15M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" />
  </svg>
)

export default function Homes() {
  const rail = useRef<HTMLUListElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState<number | null>(null)
  const [edge, setEdge] = useState({ start: true, end: false })

  const measure = useCallback(() => {
    const el = rail.current
    if (el) setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 })
  }, [])
  useEffect(() => {
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [measure])

  const slide = (dir: number) => rail.current?.scrollBy({ left: dir * rail.current.clientWidth * 0.8, behavior: 'smooth' })
  const step = useCallback((d: number) => setIndex((i) => (i === null ? i : (i + d + reels.length) % reels.length)), [])

  useEffect(() => {
    const el = dialog.current
    if (!el) return
    if (index !== null && !el.open) {
      el.showModal()
      document.documentElement.classList.add('locked')
    }
  }, [index])
  const closed = () => {
    setIndex(null)
    document.documentElement.classList.remove('locked')
  }

  const preview = (e: React.SyntheticEvent<HTMLElement>, on: boolean) => {
    if (!window.matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)').matches) return
    const v = e.currentTarget.querySelector('video')
    if (!v) return
    if (on) v.play().catch(() => {})
    else {
      v.pause()
      v.load()
    }
  }

  return (
    <section id="rentals" className="homes">
      <div className="wrap homes-head">
        <h2>Step inside our homes</h2>
        <div>
          <p>{rentalsMessage.replace(' — ', ': ')}</p>
          <a href={TENANT_PORTAL_URL} className="btn btn-gold">Browse available rentals</a>
        </div>
      </div>
      <ul className="rail" ref={rail} onScroll={measure}>
        {reels.map((r, i) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => setIndex(i)}
              onMouseEnter={(e) => preview(e, true)}
              onMouseLeave={(e) => preview(e, false)}
              aria-label={`Play video: ${r.title.replace(' — ', ', ')}`}
            >
              <video src={r.src} poster={r.poster} muted loop playsInline preload="none" tabIndex={-1} aria-hidden="true" />
              <span>{r.title.replace(' — ', ', ')}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="wrap rail-ctl">
        <button type="button" onClick={() => slide(-1)} disabled={edge.start} aria-label="Previous homes"><Arrow back /></button>
        <button type="button" onClick={() => slide(1)} disabled={edge.end} aria-label="More homes"><Arrow /></button>
      </div>

      <dialog
        ref={dialog}
        className="player"
        aria-label="Property video"
        onClose={closed}
        onClick={(e) => e.target === e.currentTarget && dialog.current?.close()}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') step(1)
          if (e.key === 'ArrowLeft') step(-1)
        }}
      >
        {index !== null && (
          <>
            <video key={reels[index].id} src={reels[index].src} poster={reels[index].poster} controls autoPlay playsInline onEnded={() => step(1)} />
            <div className="player-bar">
              <button type="button" onClick={() => step(-1)} aria-label="Previous video"><Arrow back /></button>
              <p>{reels[index].title.replace(' — ', ', ')}</p>
              <button type="button" onClick={() => step(1)} aria-label="Next video"><Arrow /></button>
            </div>
            <button type="button" className="player-close" onClick={() => dialog.current?.close()}>Close</button>
          </>
        )}
      </dialog>
    </section>
  )
}

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Plays a list of reels one after another in a single <video>, only while it
 * is on screen (nothing downloads until it scrolls into view). Muted by default
 * because browsers block autoplay with sound.
 */
export function useReelPlayer(count: number) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [index, setIndex] = useState(0)
  const [inView, setInView] = useState(false)
  const [muted, setMuted] = useState(true)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.35 })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    if (inView) el.play().catch(() => {})
    else el.pause()
  }, [inView, index])

  const go = useCallback((next: number) => setIndex(((next % count) + count) % count), [count])
  const next = useCallback(() => go(index + 1), [go, index])
  const prev = useCallback(() => go(index - 1), [go, index])

  const toggleMute = useCallback(() => {
    const el = videoRef.current
    setMuted((m) => {
      if (el) el.muted = !m
      return !m
    })
  }, [])

  return { videoRef, index, go, next, prev, inView, muted, toggleMute }
}

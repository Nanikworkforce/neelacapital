import { useEffect, useRef, useState } from 'react'
import { nav } from '../../data/site'
import Mark from './Mark'

export default function Header() {
  const [open, setOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!open) return
    document.documentElement.classList.add('locked')
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        button.current?.focus()
      }
    }
    const wide = window.matchMedia('(min-width: 900px)')
    const onWide = () => wide.matches && setOpen(false)
    window.addEventListener('keydown', onKey)
    wide.addEventListener('change', onWide)
    return () => {
      document.documentElement.classList.remove('locked')
      window.removeEventListener('keydown', onKey)
      wide.removeEventListener('change', onWide)
    }
  }, [open])

  return (
    <header className={`head${scrolled ? ' is-scrolled' : ''}${open ? ' is-open' : ''}`}>
      <div className="wrap head-row">
        <a href="#home" className="brand" onClick={() => setOpen(false)} aria-label="Neela Capital Investments, home">
          <Mark />
          <span>
            Neela Capital
            <br />
            Investments
          </span>
        </a>
        <nav className="head-nav" aria-label="Main">
          {nav.map((l) => (
            <a key={l.href} href={l.href}>{l.label}</a>
          ))}
        </nav>
        <a href="/portal/" className="btn btn-navy head-cta">Find a home</a>
        <button
          ref={button}
          type="button"
          className="burger"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="menu"
          onClick={() => setOpen((v) => !v)}
        >
          <i /><i />
        </button>
      </div>
      <nav id="menu" className="menu" aria-label="Menu" inert={!open}>
        {nav.map((l) => (
          <a key={l.href} href={l.href} onClick={() => setOpen(false)}>{l.label}</a>
        ))}
        <a href="/portal/" className="btn btn-gold">Find a home</a>
      </nav>
    </header>
  )
}

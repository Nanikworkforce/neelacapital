import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { navLinks } from '../data/content'
import { ease } from '../lib/motion'

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [activeSection, setActiveSection] = useState('#home')

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40)
    window.addEventListener('scroll', onScroll)

    const sections = navLinks.map((l) => document.querySelector(l.href))
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActiveSection(`#${entry.target.id}`)
        })
      },
      { threshold: 0.35 }
    )
    sections.forEach((s) => s && observer.observe(s))

    return () => {
      window.removeEventListener('scroll', onScroll)
      observer.disconnect()
    }
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    const html = document.documentElement
    const prevBody = document.body.style.overflow
    const prevHtml = html.style.overflow
    document.body.style.overflow = 'hidden'
    html.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    // Close if the viewport grows to the desktop layout (rotate / unfold).
    const mq = window.matchMedia('(min-width: 768px)')
    const onMq = () => mq.matches && setMenuOpen(false)
    window.addEventListener('keydown', onKey)
    mq.addEventListener('change', onMq)
    return () => {
      document.body.style.overflow = prevBody
      html.style.overflow = prevHtml
      window.removeEventListener('keydown', onKey)
      mq.removeEventListener('change', onMq)
    }
  }, [menuOpen])

  const closeMenu = () => setMenuOpen(false)

  return (
    <>
    <motion.header
      initial={{ y: -100, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.9, ease }}
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-500 ${
        scrolled || menuOpen ? 'glass-strong pb-2 shadow-sm' : 'bg-transparent pb-3 sm:pb-4'
      }`}
      style={{ paddingTop: `max(${scrolled || menuOpen ? '0.5rem' : '0.75rem'}, env(safe-area-inset-top))` }}
    >
      <nav className="page-container flex items-center justify-between gap-2">
        <motion.a
          href="#home"
          whileHover={{ scale: 1.04 }}
          onClick={closeMenu}
          className="group flex min-h-11 shrink-0 items-center gap-3"
        >
          <img
            src="/images/logo.png"
            alt="Neela Capital Investments"
            className="h-8 w-auto opacity-90 transition-opacity group-hover:opacity-100 sm:h-10"
          />
        </motion.a>

        <ul className="hidden items-center gap-1 md:flex">
          {navLinks.map((link) => (
            <li key={link.href} className="relative">
              <a
                href={link.href}
                className={`relative px-3 py-2 text-sm font-medium tracking-wide transition-colors xl:px-4 ${
                  activeSection === link.href ? 'text-ink' : 'text-gray-dark hover:text-ink'
                }`}
              >
                {link.label}
                {activeSection === link.href && (
                  <motion.span
                    layoutId="navIndicator"
                    className="absolute inset-x-2 -bottom-0.5 h-0.5 rounded-full bg-gradient-to-r from-chelsea to-gold"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                  />
                )}
              </a>
            </li>
          ))}
          <li>
            <motion.a
              href="#contact"
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.97 }}
              className="btn-shine ml-3 inline-flex min-h-10 items-center rounded-full bg-gradient-to-r from-chelsea via-chelsea-mid to-gold px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-chelsea/20 xl:ml-4 xl:px-6"
            >
              Get Started
            </motion.a>
          </li>
        </ul>

        <div className="flex min-w-0 items-center gap-1.5 md:hidden">
          <a
            href="#contact"
            onClick={closeMenu}
            className="btn-shine inline-flex min-h-11 items-center whitespace-nowrap rounded-full bg-gradient-to-r from-chelsea via-chelsea-mid to-gold px-4 text-sm font-semibold text-white shadow-md shadow-chelsea/20"
          >
            Get Started
          </a>
        <button
          type="button"
          onClick={() => setMenuOpen(!menuOpen)}
          className="relative z-50 flex h-11 w-11 shrink-0 flex-col items-center justify-center gap-1.5 rounded-full"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="mobile-menu"
        >
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className={`h-0.5 w-6 bg-ink transition-all duration-300 ${
                menuOpen && i === 0 ? 'translate-y-2 rotate-45' : ''
              } ${menuOpen && i === 1 ? 'opacity-0' : ''} ${
                menuOpen && i === 2 ? '-translate-y-2 -rotate-45' : ''
              }`}
            />
          ))}
        </button>
        </div>
      </nav>
    </motion.header>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            id="mobile-menu"
            key="mobile-menu"
            role="dialog"
            aria-modal="true"
            aria-label="Site menu"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.25, ease }}
            className="fixed inset-0 z-40 flex h-[100dvh] flex-col overflow-y-auto overscroll-contain bg-white/95 backdrop-blur-xl md:hidden"
            style={{
              paddingTop: 'calc(4.25rem + env(safe-area-inset-top))',
              paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))',
            }}
          >
            <ul className="page-container flex flex-1 flex-col gap-1 py-4">
              {navLinks.map((link, i) => (
                <motion.li
                  key={link.href}
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.05 + i * 0.05 }}
                >
                  <a
                    href={link.href}
                    onClick={closeMenu}
                    aria-current={activeSection === link.href ? 'page' : undefined}
                    className={`flex min-h-14 items-center rounded-2xl px-4 py-3 font-display text-2xl transition-colors ${
                      activeSection === link.href
                        ? 'bg-chelsea-pale text-ink'
                        : 'text-body hover:bg-sand-deep/60 hover:text-ink'
                    }`}
                  >
                    {link.label}
                  </a>
                </motion.li>
              ))}
              <motion.li
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 + navLinks.length * 0.05 }}
                className="mt-auto pt-6"
              >
                <a
                  href="#contact"
                  onClick={closeMenu}
                  className="btn-shine flex min-h-14 items-center justify-center rounded-2xl bg-gradient-to-r from-chelsea via-chelsea-mid to-gold px-6 py-3 text-base font-semibold text-white shadow-lg shadow-chelsea/20"
                >
                  Get Started
                </a>
              </motion.li>
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  )
}

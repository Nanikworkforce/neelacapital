import { motion, useScroll, useTransform } from 'framer-motion'
import { useRef } from 'react'
import { about } from '../data/content'
import { brandReels } from '../data/reels'
import { useReelPlayer } from '../hooks/useReelPlayer'
import Reveal from './ui/Reveal'
import { ease, staggerContainer, fadeUp } from '../lib/motion'

export default function About() {
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] })
  const imageScale = useTransform(scrollYProgress, [0, 0.5, 1], [0.92, 1, 0.96])
  const { videoRef, index, go, next, inView, muted, toggleMute } = useReelPlayer(brandReels.length)
  const reel = brandReels[index]

  return (
    <section ref={ref} id="about" className="section-pad relative overflow-hidden bg-sand-deep">
      <div className="absolute inset-0 mesh-bg opacity-50" />

      <div className="page-container relative">
        <div className="grid items-center gap-8 sm:grid-cols-[minmax(0,13rem)_1fr] sm:gap-8 md:grid-cols-[minmax(0,17rem)_1fr] md:gap-12 lg:grid-cols-[minmax(0,22rem)_1fr] lg:gap-16">
          <Reveal variants={{ hidden: { opacity: 0, x: -50 }, visible: { opacity: 1, x: 0, transition: { duration: 0.9, ease } } }}>
            <motion.div style={{ scale: imageScale }} className="relative mx-auto w-full max-w-[min(22rem,48svh)] sm:max-w-[min(100%,45svh)]">
              <div className="gradient-border overflow-hidden rounded-2xl p-[1px]">
                <div className="relative overflow-hidden rounded-2xl bg-charcoal">
                  <video
                    ref={videoRef}
                    src={reel.src}
                    poster={reel.poster}
                    muted={muted}
                    playsInline
                    preload={inView ? 'auto' : 'none'}
                    onEnded={next}
                    aria-label={`Neela Capital Investments — ${reel.title}`}
                    className="aspect-[9/16] w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-label={muted ? 'Turn sound on' : 'Turn sound off'}
                    className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/65"
                  >
                    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M11 5 6 9H2v6h4l5 4V5z" />
                      {muted ? (
                        <path d="m23 9-6 6M17 9l6 6" />
                      ) : (
                        <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
                      )}
                    </svg>
                  </button>
                  {brandReels.length > 1 && (
                    <div className="absolute inset-x-0 bottom-3 flex justify-center gap-1.5">
                      {brandReels.map((r, i) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => go(i)}
                          aria-label={`Play ${r.title}`}
                          className={`h-1.5 rounded-full transition-all ${i === index ? 'w-6 bg-gold' : 'w-1.5 bg-white/50 hover:bg-white/80'}`}
                        />
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <motion.div
                animate={{ y: [0, -10, 0] }}
                transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute -bottom-8 -right-8 hidden lg:block"
              >
                <img
                  src="/images/design-element.png"
                  alt=""
                  className="h-44 w-44 object-contain drop-shadow-2xl"
                />
              </motion.div>

              <div className="absolute -top-3 -left-3 h-14 w-14 rounded-2xl border border-chelsea/20 bg-chelsea/5 backdrop-blur-sm animate-float sm:-top-5 sm:-left-5 sm:h-20 sm:w-20" />
            </motion.div>
          </Reveal>

          <motion.div
            variants={staggerContainer}
            initial="hidden"
            whileInView="visible"
            viewport={{ once: true, margin: '-80px' }}
          >
            <motion.span
              variants={fadeUp}
              transition={{ duration: 0.6, ease }}
              className="section-eyebrow"
            >
              Who We Are
            </motion.span>
            <motion.h2
              variants={fadeUp}
              transition={{ duration: 0.7, ease }}
              className="section-title mt-4"
            >
              {about.title}
            </motion.h2>
            <motion.div variants={fadeUp} className="mt-3 h-1 w-24 rounded-full bg-gradient-to-r from-chelsea via-gold to-chelsea-light" />

            <motion.p variants={fadeUp} transition={{ duration: 0.7, ease }} className="mt-5 text-base leading-relaxed text-body sm:mt-6 sm:text-lg">
              {about.description}
            </motion.p>
            <motion.p variants={fadeUp} transition={{ duration: 0.7, ease }} className="mt-5 text-sm leading-relaxed text-body sm:mt-6 sm:text-base">
              {about.extended}
            </motion.p>

            <motion.div variants={staggerContainer} className="mt-6 grid grid-cols-1 gap-3 sm:mt-8 xl:grid-cols-3 xl:gap-4">
              {['Proven Expertise', 'Tailored Solutions', 'Commitment to Excellence'].map((item) => (
                <motion.div
                  key={item}
                  variants={fadeUp}
                  whileHover={{ y: -6, scale: 1.03 }}
                  className="flex items-center gap-3 rounded-xl border border-chelsea/10 glass p-4 text-left transition-shadow hover:shadow-md hover:shadow-chelsea/10 xl:block xl:text-center"
                >
                  <div className="mb-0 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-chelsea/15 to-gold/15 xl:mx-auto xl:mb-3 xl:h-11 xl:w-11">
                    <span className="text-gold text-lg">✦</span>
                  </div>
                  <p className="text-sm font-semibold leading-snug text-ink xl:text-xs">{item}</p>
                </motion.div>
              ))}
            </motion.div>

            <motion.a
              variants={fadeUp}
              href="#contact"
              whileHover={{ x: 6 }}
              className="mt-8 inline-flex items-center gap-2 text-sm font-semibold text-chelsea"
            >
              {about.cta} <span>→</span>
            </motion.a>
          </motion.div>
        </div>
      </div>
    </section>
  )
}

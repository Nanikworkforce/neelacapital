import { useRef } from 'react'
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion'
import { MARK } from '../../data/mark'

const W = 870
const H = 1045
/** Turns the logo's door outline into a CSS clip-path relative to its own box. */
const doorClip = `polygon(${MARK.door
  .split(' ')
  .map((p) => p.split(',').map(Number))
  .map(([x, y]) => `${((x - 640) / 274) * 100}% ${((y - 45) / 1043) * 100}%`)
  .join(',')})`

export default function Hero() {
  const ref = useRef<HTMLElement>(null)
  const still = useReducedMotion()
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const swing = useSpring(useTransform(scrollYProgress, [0, 0.5], [56, 100]), { stiffness: 90, damping: 22 })
  const drift = useTransform(scrollYProgress, [0, 1], [0, -70])

  return (
    <section id="home" className="hero" ref={ref}>
      <div className="wrap hero-grid">
        <div className="hero-copy">
          <h1>Strategic real estate investments</h1>
          <p className="lead">
            We turn Houston properties into thriving, profitable assets, and deliver superior risk-adjusted returns to the
            people who invest with us.
          </p>
          <div className="btn-row">
            <a href="#contact" className="btn btn-navy">Book a call</a>
            <a href="#rentals" className="btn btn-line">Tour our homes</a>
          </div>
        </div>

        <div className="house" role="img" aria-label="Our logo as a building: its walls show the porch of one of our Houston homes, and its gold door opens onto the living room">
          <svg viewBox={MARK.viewBox} aria-hidden="true">
            <defs>
              <clipPath id="walls">
                <polygon points={MARK.left} />
                <polygon points={MARK.top} />
                <polygon points={MARK.bottom} />
              </clipPath>
              <clipPath id="doorway">
                <polygon points="640,45 914,190 914,1088 640,967" />
              </clipPath>
              <linearGradient id="inside" x1="0" x2="1">
                <stop offset="0" stopColor="#071a45" stopOpacity="0" />
                <stop offset="1" stopColor="#071a45" stopOpacity=".55" />
              </linearGradient>
            </defs>
            <g clipPath="url(#walls)">
              <rect x="45" y="45" width={W} height={H} fill="#071a45" />
              <motion.image
                href="/images/homes/porch.webp"
                x="-330" y="20" width="1460" height="1110"
                preserveAspectRatio="xMidYMid slice"
                style={{ y: still ? 0 : drift }}
              />
            </g>
            <g clipPath="url(#doorway)">
              <image href="/images/homes/living.webp" x="380" y="40" width="1400" height="1060" preserveAspectRatio="xMinYMid slice" />
              <rect x="640" y="45" width="274" height="1043" fill="url(#inside)" />
            </g>
          </svg>
          <div className="door-frame">
            <div className="door-in">
              <motion.div className="door" style={{ rotateY: still ? 62 : swing, clipPath: doorClip }} />
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

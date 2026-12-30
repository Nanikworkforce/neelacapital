import { useEffect, useRef, useState } from 'react'
import { animate, useInView, useReducedMotion } from 'framer-motion'

const figures = [
  { pre: '$', n: 5, post: 'MM+', label: 'investor funds deployed' },
  { pre: '$', n: 10, post: 'MM+', label: 'total assets under management' },
  { pre: '', n: 16, post: '+', label: 'units acquired' },
]

function Figure({ pre, n, post, label }: (typeof figures)[number]) {
  const ref = useRef<HTMLDivElement>(null)
  const seen = useInView(ref, { once: true, amount: 0.6 })
  const still = useReducedMotion()
  const [value, setValue] = useState(n)
  useEffect(() => {
    if (!seen || still) return
    const run = animate(0, n, { duration: 1.4, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => setValue(Math.round(v)) })
    return () => run.stop()
  }, [seen, still, n])
  return (
    <div className="figure" ref={ref}>
      <strong aria-label={`${pre}${n}${post}`}>{pre}{value}<small>{post}</small></strong>
      <span>{label}</span>
    </div>
  )
}

export default function About() {
  return (
    <section id="about" className="about">
      <div className="wrap">
        <h2 className="statement">
          We buy the houses others drive past, open them up, and make them somewhere people want to live.
        </h2>
        <div className="about-grid">
          <img src="/images/homes/bungalow.webp" alt="A Neela property on a gravel lot beneath a clear blue sky" loading="lazy" width="1015" height="718" />
          <div className="about-copy">
            <p>
              Neela Capital Investments is a trusted real estate partner in Houston, Texas. We offer tailored solutions for
              every side of property management and development, from running Airbnb listings to skilled service crews for
              home repairs and maintenance.
            </p>
            <p>
              Strategic market analysis, value-add work and hands-on management let us maximize profitability while
              reducing risk. The aim is lasting value, for our investors and for the streets we work on.
            </p>
            <a href="#services" className="link">See what we do</a>
          </div>
        </div>
        <div className="figures">
          {figures.map((f) => <Figure key={f.label} {...f} />)}
        </div>
      </div>
    </section>
  )
}

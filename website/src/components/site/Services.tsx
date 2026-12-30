import { useEffect, useRef, useState } from 'react'
import { services } from '../../data/site'

export default function Services() {
  const [active, setActive] = useState(0)
  const items = useRef<(HTMLLIElement | null)[]>([])

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && setActive(Number((e.target as HTMLElement).dataset.i))),
      { rootMargin: '-48% 0px -48% 0px' },
    )
    items.current.forEach((el) => el && io.observe(el))
    return () => io.disconnect()
  }, [])

  return (
    <section id="services" className="services">
      <div className="wrap services-grid">
        <div className="services-view" aria-hidden="true">
          <div className="services-frame">
            {services.map((s, i) => (
              <img key={s.title} src={s.image} alt="" loading="lazy" className={i === active ? 'on' : i < active ? 'past' : ''} />
            ))}
          </div>
        </div>
        <div>
          <h2>One team, from the first offer to the front door key</h2>
          <ol className="services-list">
            {services.map((s, i) => (
              <li key={s.title} data-i={i} ref={(el) => { items.current[i] = el }} className={i === active ? 'on' : ''}>
                <img src={s.image} alt={s.alt} loading="lazy" />
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}

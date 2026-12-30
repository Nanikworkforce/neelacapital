import { useState } from 'react'
import { testimonials } from '../../data/content'
import { values } from '../../data/site'

export default function Clients() {
  const [i, setI] = useState(0)
  return (
    <>
      <section className="values" aria-labelledby="values-title">
        <div className="wrap">
          <h2 id="values-title">Three things hold the place up</h2>
          <ul>
            {values.map((v) => (
              <li key={v.title}>
                <h3>{v.title}</h3>
                <p>{v.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section id="clients" className="clients">
        <div className="wrap clients-grid">
          <div>
            <h2>In our clients’ words</h2>
            <div className="who" role="group" aria-label="Choose a client">
              {testimonials.map((t, n) => (
                <button key={t.name} type="button" aria-pressed={n === i} onClick={() => setI(n)}>
                  <b>{t.name}</b>
                  <span>{t.role}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="quotes" aria-live="polite">
            {testimonials.map((t, n) => (
              <blockquote key={t.name} className={n === i ? 'on' : ''} aria-hidden={n !== i}>“{t.quote}”</blockquote>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}

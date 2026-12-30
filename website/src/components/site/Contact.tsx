import { useState } from 'react'
import { contact } from '../../data/content'
import { INQUIRIES_API } from '../../data/api'

const blank = { first: '', last: '', email: '', message: '' }

export default function Contact() {
  const [form, setForm] = useState(blank)
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle')
  const [error, setError] = useState('')
  const set = (k: keyof typeof blank) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setState('sending')
    setError('')
    try {
      const response = await fetch(INQUIRIES_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          first_name: form.first.trim(),
          last_name: form.last.trim(),
          email: form.email.trim(),
          message: form.message.trim(),
          source: 'website',
        }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.error || data.detail || 'Could not send your message')
      }
      setForm(blank)
      setState('sent')
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      const offline = /failed to fetch|networkerror|load failed|timed out|timeout/i.test(message)
      setError(offline || !message ? 'We couldn’t reach the server. Please try again in a moment.' : message)
      setState('idle')
    }
  }

  const tel = `tel:+1${contact.phone.replace(/\D/g, '')}`

  return (
    <section id="contact" className="contact">
      <div className="wrap contact-grid">
        <div className="contact-copy">
          <h2>The door’s open. Come and talk to us.</h2>
          <p>Expert real estate services, property management and Airbnb hosting in Houston, Texas.</p>
          <a href={tel} className="phone">{contact.phone}</a>
          <address>{contact.address}<br />{contact.city}</address>
        </div>
        {state === 'sent' ? (
          <div className="card sent" role="status">
            <h3>Message sent</h3>
            <p>Thank you for reaching out. We’ll be in touch shortly.</p>
            <button type="button" className="btn btn-line" onClick={() => setState('idle')}>Send another</button>
          </div>
        ) : (
          <form className="card" onSubmit={submit}>
            <label>First name<input name="first" autoComplete="given-name" required value={form.first} onChange={set('first')} /></label>
            <label>Last name<input name="last" autoComplete="family-name" required value={form.last} onChange={set('last')} /></label>
            <label className="full">Email<input name="email" type="email" autoComplete="email" required value={form.email} onChange={set('email')} /></label>
            <label className="full">How can we help?<textarea name="message" rows={4} required value={form.message} onChange={set('message')} /></label>
            {error && <p className="full error" role="alert">{error}</p>}
            <button type="submit" className="btn btn-navy full" disabled={state === 'sending'}>{state === 'sending' ? 'Sending' : 'Send message'}</button>
          </form>
        )}
      </div>
    </section>
  )
}

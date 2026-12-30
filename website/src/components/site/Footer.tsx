import { contact } from '../../data/content'
import { nav } from '../../data/site'
import { useSocialLinks } from '../../hooks/useSocialLinks'
import { SocialIcon } from '../ui/SocialIcons'
import Mark from './Mark'

export default function Footer() {
  const social = useSocialLinks()
  return (
    <footer className="foot">
      <div className="wrap">
        <div className="foot-top">
          <Mark wall="#fff" />
          <p>Neela Capital Investments</p>
        </div>
        <div className="foot-cols">
          <address>{contact.address}<br />{contact.city}<br /><a href={`tel:+1${contact.phone.replace(/\D/g, '')}`}>{contact.phone}</a></address>
          <nav aria-label="Footer">{nav.map((l) => <a key={l.href} href={l.href}>{l.label}</a>)}</nav>
          <nav aria-label="Sign in">
            <a href="/portal/tenant">Tenant sign in</a>
            <a href="/manager/login">Manager sign in</a>
            <a href="/admin">Admin sign in</a>
          </nav>
          {social.length > 0 && (
            <div className="foot-social">
              {social.map((s) => (
                <a key={s.platform} href={s.url} target="_blank" rel="noopener noreferrer" aria-label={`Neela Capital on ${s.platform}`}>
                  <SocialIcon name={s.platform} className="social" />
                </a>
              ))}
            </div>
          )}
        </div>
        <p className="fine">© 2026 Neela Capital Investments</p>
      </div>
    </footer>
  )
}

import { useEffect, useState } from 'react'
import { SITE_SETTINGS_API } from '../data/api'
import type { SocialPlatform } from '../components/ui/SocialIcons'

export type SocialLink = { platform: SocialPlatform; url: string }

const CACHE_KEY = 'neela:social-links'

function readCache(): SocialLink[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(CACHE_KEY) || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

/** Footer social links, managed in the backend. Cached so icons show instantly on return visits. */
export function useSocialLinks() {
  const [links, setLinks] = useState<SocialLink[]>(readCache)

  useEffect(() => {
    const controller = new AbortController()
    fetch(SITE_SETTINGS_API, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((data: { social?: SocialLink[] }) => {
        const next = (data.social || []).filter(
          (s) => (s.platform === 'Facebook' || s.platform === 'Instagram') && /^https:\/\//.test(s.url),
        )
        setLinks(next)
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify(next))
        } catch {
          /* storage full or blocked */
        }
      })
      .catch(() => {})
    return () => controller.abort()
  }, [])

  return links
}

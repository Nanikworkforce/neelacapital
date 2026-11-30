'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Lock, ArrowRight, Shield } from 'lucide-react'

export default function AdminLogin() {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')

    if (pin === '8888') {
      sessionStorage.setItem('admin_authenticated', 'true')
      router.push('/admin/dashboard')
    } else {
      setError('Invalid admin PIN')
    }
    setLoading(false)
  }

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden gradient-mesh p-6">
      <div className="pointer-events-none absolute -left-20 top-20 h-72 w-72 rounded-full bg-neela-teal/10 blur-3xl" />
      <div className="pointer-events-none absolute -right-16 bottom-20 h-64 w-64 rounded-full bg-neela-gold/10 blur-3xl" />

      <div className="relative w-full max-w-md">
        <div className="glass-card overflow-hidden rounded-3xl p-10 shadow-soft-lg">
          <div className="absolute left-0 top-0 h-1 w-full bg-gradient-to-r from-neela-teal via-neela-gold to-neela-teal" />

          <div className="mb-8 text-center">
            <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-neela-teal to-neela-deep shadow-glow-teal">
              <Lock className="h-7 w-7 text-white" />
            </div>
            <h1 className="font-display text-3xl text-neela-ink">Admin Panel</h1>
            <p className="mt-2 text-sm text-neela-ink/50">Neela Capital Investments</p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label htmlFor="pin" className="mb-2 block text-xs font-semibold uppercase tracking-wider text-neela-ink/50">
                Admin PIN
              </label>
              <input
                type="password"
                id="pin"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="input-field text-center font-mono text-2xl tracking-[0.5em]"
                placeholder="••••"
                maxLength={4}
                disabled={loading}
              />
              {error && <p className="mt-2 text-center text-sm text-red-500">{error}</p>}
            </div>

            <button
              type="submit"
              disabled={loading || pin.length !== 4}
              className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>{loading ? 'Verifying...' : 'Access Dashboard'}</span>
              {!loading && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-2 text-xs text-neela-ink/30">
            <Shield className="h-3.5 w-3.5" />
            <span>Secured admin access</span>
          </div>
        </div>
      </div>
    </div>
  )
}

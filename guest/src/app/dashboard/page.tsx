import Dashboard from '@/components/Dashboard'
import { Suspense } from 'react'

export default function DashboardPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center gradient-mesh">
        <div className="h-12 w-12 animate-spin rounded-full border-[3px] border-neela-teal/20 border-t-neela-teal" />
      </div>
    }>
      <Dashboard />
    </Suspense>
  )
}

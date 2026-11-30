'use client'

import { useState, useEffect } from 'react'
import { CheckCircle2, Circle, Clock, Key, Star, Lightbulb, Trash2, Thermometer, Package } from 'lucide-react'
import { supabase, demoMode } from '@/lib/supabase'
import { cn } from '@/lib/utils'

interface CheckoutChecklistProps {
  propertyId: string
}

interface ChecklistItem {
  id: string
  text: string
  icon: React.ReactNode
  completed: boolean
}

interface CheckoutContent {
  checklist: string[]
  key_return: string
  cleaning_expectations: string
  review_reminder: string
}

export default function CheckoutChecklist({ propertyId }: CheckoutChecklistProps) {
  const [checklistItems, setChecklistItems] = useState<ChecklistItem[]>([])
  const [checkoutContent, setCheckoutContent] = useState<CheckoutContent | null>(null)
  const [loading, setLoading] = useState(true)
  const [allCompleted, setAllCompleted] = useState(false)

  const getIconForItem = (text: string): React.ReactNode => {
    const lowerText = text.toLowerCase()
    if (lowerText.includes('light') || lowerText.includes('electronic')) return <Lightbulb className="h-5 w-5" />
    if (lowerText.includes('trash')) return <Trash2 className="h-5 w-5" />
    if (lowerText.includes('key')) return <Key className="h-5 w-5" />
    if (lowerText.includes('thermostat') || lowerText.includes('temperature')) return <Thermometer className="h-5 w-5" />
    if (lowerText.includes('pack') || lowerText.includes('item')) return <Package className="h-5 w-5" />
    return <Circle className="h-5 w-5" />
  }

  useEffect(() => {
    const fetchCheckoutContent = async () => {
      const defaultItems = [
        'Turn off all lights and electronics',
        'Close and lock all windows',
        'Take out trash to bins outside',
        'Leave keys on kitchen counter',
        'Set thermostat to 72°F',
        'Check that all personal items are packed'
      ]

      const applyDefaults = () => {
        const items = defaultItems.map((item, index) => ({
          id: `default-${index}`,
          text: item,
          icon: getIconForItem(item),
          completed: false
        }))
        setChecklistItems(items)
        setCheckoutContent({
          checklist: defaultItems,
          key_return: 'Leave keys on the kitchen counter',
          cleaning_expectations: 'Please leave the space tidy — dishes cleaned and beds unmade for fresh linens',
          review_reminder: 'We would appreciate a review of your stay!'
        })
      }

      try {
        setLoading(true)
        if (demoMode) {
          applyDefaults()
          return
        }
        const { data, error } = await supabase!
          .from('content_management')
          .select('content')
          .eq('property_id', propertyId)
          .eq('section', 'checkout')
          .eq('is_active', true)
          .single()

        if (error) throw error

        const content = data.content as CheckoutContent
        setCheckoutContent(content)

        const items = content.checklist.map((item: string, index: number) => ({
          id: `item-${index}`,
          text: item,
          icon: getIconForItem(item),
          completed: false
        }))
        setChecklistItems(items)
      } catch (error) {
        console.error('Error fetching checkout content:', error)
        applyDefaults()
      } finally {
        setLoading(false)
      }
    }
    fetchCheckoutContent()
  }, [propertyId])

  useEffect(() => {
    const completedCount = checklistItems.filter(item => item.completed).length
    setAllCompleted(completedCount === checklistItems.length && checklistItems.length > 0)
  }, [checklistItems])

  const toggleItem = (id: string) => {
    setChecklistItems(items =>
      items.map(item => item.id === id ? { ...item, completed: !item.completed } : item)
    )
  }

  const completedCount = checklistItems.filter(item => item.completed).length
  const progressPercentage = checklistItems.length > 0 ? (completedCount / checklistItems.length) * 100 : 0

  if (loading) {
    return (
      <div className="content-card flex h-full items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-neela-teal/20 border-t-neela-teal" />
      </div>
    )
  }

  return (
    <div className="content-card flex h-full flex-col">
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <p className="text-sm text-neela-muted">Complete these before you head out</p>
          <div className="flex items-center gap-2 rounded-xl bg-neela-sand px-3 py-2">
            <Clock className="h-4 w-4 text-neela-teal" />
            <span className="text-sm font-medium text-neela-teal">{completedCount}/{checklistItems.length}</span>
          </div>
        </div>

        <div className="mt-5 h-2 overflow-hidden rounded-full bg-neela-teal/10">
          <div
            className="h-full rounded-full bg-gradient-to-r from-neela-teal to-neela-deep transition-all duration-700 ease-out"
            style={{ width: `${progressPercentage}%` }}
          />
        </div>
      </div>

      <div className="mb-6 max-h-64 flex-1 space-y-2 overflow-y-auto">
        {checklistItems.map((item) => (
          <button
            key={item.id}
            onClick={() => toggleItem(item.id)}
            className={cn(
              'flex w-full items-center gap-4 rounded-2xl border-2 p-4 text-left transition-all duration-300',
              item.completed
                ? 'border-neela-teal/30 bg-neela-teal/5'
                : 'border-transparent bg-neela-cream hover:border-neela-teal/20 hover:bg-white'
            )}
          >
            <div className={cn(
              'flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all',
              item.completed ? 'bg-neela-teal text-white' : 'bg-neela-teal/10 text-neela-teal'
            )}>
              {item.completed ? <CheckCircle2 className="h-5 w-5" /> : <Circle className="h-5 w-5" />}
            </div>
            <div className="text-neela-teal/60">{item.icon}</div>
            <span className={cn('flex-1 text-neela-ink/80', item.completed && 'line-through opacity-60')}>
              {item.text}
            </span>
          </button>
        ))}
      </div>

      {allCompleted && (
        <div className="mb-4 rounded-2xl border border-neela-teal/20 bg-gradient-to-r from-neela-teal/10 to-neela-gold/5 p-5">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-neela-teal" />
            <span className="font-display text-lg text-neela-ink">All done — safe travels!</span>
          </div>
          <p className="mt-1 text-sm text-neela-ink/60">Thank you for taking care of the space.</p>
        </div>
      )}

      {checkoutContent && (
        <div className="grid gap-3 border-t border-neela-teal/10 pt-5 sm:grid-cols-3">
          <div className="rounded-2xl bg-blue-50/80 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Key className="h-4 w-4 text-blue-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-blue-700">Key Return</span>
            </div>
            <p className="text-sm text-blue-800/80">{checkoutContent.key_return}</p>
          </div>
          <div className="rounded-2xl bg-amber-50/80 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Lightbulb className="h-4 w-4 text-amber-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-amber-700">Cleaning</span>
            </div>
            <p className="text-sm text-amber-800/80">{checkoutContent.cleaning_expectations}</p>
          </div>
          <div className="rounded-2xl bg-purple-50/80 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Star className="h-4 w-4 text-purple-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-purple-700">Review</span>
            </div>
            <p className="text-sm text-purple-800/80">{checkoutContent.review_reminder}</p>
          </div>
        </div>
      )}
    </div>
  )
}

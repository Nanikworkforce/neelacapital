import { MARK } from '../../data/mark'

export default function Mark({ wall = 'currentColor', className }: { wall?: string; className?: string }) {
  return (
    <svg viewBox={MARK.viewBox} className={className} aria-hidden="true">
      <g fill={wall}>
        <polygon points={MARK.left} />
        <polygon points={MARK.top} />
        <polygon points={MARK.bottom} />
      </g>
      <polygon points={MARK.door} fill="var(--gold)" />
    </svg>
  )
}

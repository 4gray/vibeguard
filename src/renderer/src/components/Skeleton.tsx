import { t } from '../i18n'

/** Decorative stand-in for a single value. Length is capped by the actual column. */
export function SkeletonLine({ width, height = 9 }: { width: string; height?: number }) {
  return <span aria-hidden="true" className="skeleton-line" style={{ width, height }} />
}

export function LoadingStatus({ label = t.loading }: { label?: string }) {
  return <span className="loading-status" role="status">{label}</span>
}

/** Two-line records with room for their metadata, as in the Inbox and Health lists. */
export function SkeletonRows() {
  return (
    <div aria-hidden="true">
      {['72%', '57%', '80%', '64%', '48%'].map((width) => (
        <div key={width} className="skeleton-record">
          <div><SkeletonLine width={width} /><br /><SkeletonLine width="42%" height={7} /></div>
          <SkeletonLine width="4ch" />
        </div>
      ))}
    </div>
  )
}

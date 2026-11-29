import { t } from '../i18n'
import { useFollowUps, useMemories } from '../lib/api'
import { go } from '../lib/route'
import { RailItem } from './ui'

/** "Inbox  5" in the rail: the count is what is new; brick when a P0 is still open. */
export function InboxItem({ on }: { on?: boolean }) {
  const q = useFollowUps().data
  const fresh = q?.counts.new ?? 0
  return (
    <RailItem
      on={!!on}
      onClick={() => go({ screen: 'inbox', status: 'new' })}
      {...(fresh ? { count: fresh } : {})}
      countFail={!!q?.urgent}
      {...(q?.urgent ? { title: t.followUps.priorityHelp[0] } : {})}
    >
      {t.rail.inbox}
    </RailItem>
  )
}

/** "Memory  3 to review": shown once there is anything to remember. */
export function MemoryItem({ on }: { on?: boolean }) {
  const q = useMemories().data
  const review = q?.counts.proposed ?? 0
  const any = review + (q?.counts.active ?? 0) + (q?.counts.archived ?? 0)
  if (!any && !on) return null
  return (
    <RailItem on={!!on} onClick={() => go({ screen: 'memory', status: review ? 'proposed' : 'active' })} {...(review ? { count: t.memory.toReview(review) } : {})}>
      {t.rail.memory}
    </RailItem>
  )
}

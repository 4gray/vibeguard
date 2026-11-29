import { t } from '../i18n'
import { useFollowUps } from '../lib/api'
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

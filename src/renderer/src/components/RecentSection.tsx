import type { RecentPr } from '@shared/types'
import { t } from '../i18n'
import { relative } from '../lib/format'
import { go } from '../lib/route'
import { RailItem } from './ui'

const RECENT_SHOWN = 6

/** "Recently viewed": PRs opened lately that the rail does not list already. */
export function RecentSection({ recent, current, skip = [] }: { recent: RecentPr[] | undefined; current?: string; skip?: string[] }) {
  const shown = (recent ?? []).filter((r) => r.key !== current && !skip.includes(r.key)).slice(0, RECENT_SHOWN)
  if (!shown.length) return null
  return (
    <>
      <h6>{t.rail.recent}</h6>
      {shown.map((r) => (
        <RailItem key={r.key} onClick={() => go({ screen: 'pr', key: r.key })} count={relative(r.viewedAt)} title={`${r.repo} #${r.id} · ${r.title}`}>
          <span className={r.state === 'OPEN' ? undefined : 'quiet'}>
            {r.id} · {r.title}
          </span>
        </RailItem>
      ))}
    </>
  )
}


import type { WatchEvent, WatchKind } from '@shared/domain/watch'
import { WORKSPACE } from './data'

/** What the watcher "noticed" lately on the demo PRs, so the Notifications screen is not empty in demo mode. */
export function demoWatchEvents(now: number): WatchEvent[] {
  const ev = (minAgo: number, kind: WatchKind, repo: string, prId: number, title: string, extra: Partial<WatchEvent> = {}): WatchEvent => {
    const at = new Date(now - minAgo * 60_000).toISOString()
    const prKey = `${WORKSPACE}/${repo}#${prId}`
    return { id: `${prKey}|${kind}|${at}`, kind, prKey, repo, prId, title, at, ...extra }
  }
  return [
    ev(4, 'ready', 'payments-api', 412, 'Refund domain model and migration'),
    ev(4, 'approved', 'payments-api', 412, 'Refund domain model and migration', { n: 2, of: 2 }),
    ev(22, 'bugbot-high', 'payments-api', 413, 'Refund service and idempotency', { n: 1 }),
    ev(38, 'pipeline-failed', 'payments-api', 409, 'Upgrade the pg driver to 9.1', { step: 'Integration tests' }),
    ev(90, 'review-requested', 'payments-api', 415, 'Provider webhook signatures'),
    ev(140, 'comments', 'web-checkout', 866, 'Currency rounding in the order summary', { n: 3 }),
    ev(26 * 60, 'merged', 'shared-ui', 96, 'Focus ring for IconButton')
  ]
}

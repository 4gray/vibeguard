import type { WatchEvent, WatchKind } from '@shared/domain/watch'
import { t } from '../i18n'

/** Needs the user now (fail), soon (warn), or is news (quiet). */
export function watchTone(kind: WatchKind): 'fail' | 'warn' | 'quiet' {
  if (kind === 'pipeline-failed' || kind === 'changes-requested' || kind === 'bugbot-high') return 'fail'
  if (kind === 'comments' || kind === 'review-requested') return 'warn'
  return 'quiet'
}

export function toneClass(kind: WatchKind): string {
  const tone = watchTone(kind)
  return tone === 'fail' ? 'bad' : tone === 'warn' ? 'warn' : 'quiet'
}

export function watchTitle(e: WatchEvent): string {
  const title = t.watch.event[e.kind](e)
  return e.test ? t.watch.testSuffix(title) : title
}

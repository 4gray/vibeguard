import type { WatchEvent, WatchKind } from '@shared/domain/watch'
import type { AssessNotice, UiLanguage } from '@shared/types'

/** Title and body of the system notification for a finished assessment. Pure, for tests. */
export function noticeText(n: AssessNotice, lang: UiLanguage): { title: string; body: string } {
  const ref = `${n.repo} #${n.id}`
  if (lang === 'ru') {
    if (n.outcome === 'error') return { title: `Оценка не удалась · ${ref}`, body: n.title }
    const found = n.fail || n.warn ? `${n.fail ? `нарушено правил: ${n.fail}` : ''}${n.fail && n.warn ? ', ' : ''}${n.warn ? `под вопросом: ${n.warn}` : ''}` : 'правила соблюдены'
    return { title: `Оценка готова · ${ref}`, body: `${n.title}\n${found}` }
  }
  if (n.outcome === 'error') return { title: `Assessment failed · ${ref}`, body: n.title }
  const found = n.fail || n.warn ? [n.fail ? `${n.fail} broken` : '', n.warn ? `${n.warn} doubtful` : ''].filter(Boolean).join(', ') : 'all rules hold'
  return { title: `Assessment ready · ${ref}`, body: `${n.title}\n${found}` }
}

/** Title and body of a watcher notification. Pure, for tests. */
export function watchText(e: WatchEvent, lang: UiLanguage): { title: string; body: string } {
  const ref = `${e.repo} #${e.prId}`
  const n = e.n ?? 0
  const ru = lang === 'ru'
  const titles: Record<WatchKind, string> = ru
    ? {
        ready: 'Можно мержить',
        'pipeline-failed': e.step ? `Сборка упала: ${e.step}` : 'Сборка упала',
        'pipeline-fixed': 'Сборка снова прошла',
        'changes-requested': 'Просят изменения',
        approved: e.of ? `Аппрув ${n} из ${e.of}` : 'Новый аппрув',
        comments: `Новые комментарии: ${n}`,
        'bugbot-high': `Bugbot: high и выше, ${n}`,
        'review-requested': 'Ждёт вашего ревью',
        merged: 'Смержен',
        declined: 'Отклонён'
      }
    : {
        ready: 'Ready to merge',
        'pipeline-failed': e.step ? `Build failed: ${e.step}` : 'Build failed',
        'pipeline-fixed': 'Build passes again',
        'changes-requested': 'Changes requested',
        approved: e.of ? `Approved, ${n} of ${e.of}` : 'New approval',
        comments: n === 1 ? '1 new comment' : `${n} new comments`,
        'bugbot-high': n === 1 ? 'Bugbot: 1 high or critical note' : `Bugbot: ${n} high or critical notes`,
        'review-requested': 'Waiting for your review',
        merged: 'Merged',
        declined: 'Declined'
      }
  const test = e.test ? (ru ? ' (проверка)' : ' (test)') : ''
  return { title: `${titles[e.kind]}${test} · ${ref}`, body: e.title }
}

export function watchMoreText(n: number, lang: UiLanguage): { title: string; body: string } {
  return lang === 'ru'
    ? { title: 'VibeGuard', body: `И ещё ${n} изменений в ваших PR` }
    : { title: 'VibeGuard', body: `And ${n} more ${n === 1 ? 'change' : 'changes'} on your PRs` }
}

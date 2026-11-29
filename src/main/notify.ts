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

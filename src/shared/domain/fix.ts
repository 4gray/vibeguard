import type { PrComment, ReviewNote, Severity, UiLanguage } from '../types'
import { isBugbotAuthor, parseSeverity, parseTitle } from './bugbot'

/**
 * "Fix" on a Bugbot note or a reviewer's comment: which comments count, the prompt the agent
 * gets (comment text with replies) and the short line the chat shows.
 */

const CLIP = 280

function plain(body: string): string {
  return body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`#>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Open root comments by people: not Bugbot, not the PR author, not resolved or deleted. */
export function reviewNotes(comments: readonly PrComment[], bugbotAuthor: string, prAuthorId: string): ReviewNote[] {
  const replies = new Map<number, number>()
  for (const c of comments) if (c.parentId !== undefined && !c.deleted) replies.set(c.parentId, (replies.get(c.parentId) ?? 0) + 1)
  return comments
    .filter((c) => !c.deleted && !c.resolved && c.parentId === undefined && c.author.id !== prAuthorId && !isBugbotAuthor(c, bugbotAuthor))
    .sort((a, b) => Date.parse(a.createdOn) - Date.parse(b.createdOn))
    .map((c) => {
      const text = plain(c.body)
      return {
        commentId: c.id,
        author: c.author.displayName,
        text: text.length > CLIP ? `${text.slice(0, CLIP - 1)}…` : text,
        ...(c.inline?.path ? { path: c.inline.path } : {}),
        ...(c.inline?.line ? { line: c.inline.line } : {}),
        replies: replies.get(c.id) ?? 0
      }
    })
}

export interface FixItem {
  kind: 'bugbot' | 'review'
  author: string
  severity?: Severity | null
  title: string
  path?: string
  line?: number
  body: string
  /** the thread under the comment, oldest first */
  replies: { author: string; body: string }[]
}

/** The comments to fix, open root comments only, in the order asked. */
export function fixItems(comments: readonly PrComment[], ids: readonly number[], bugbotAuthor: string): FixItem[] {
  const out: FixItem[] = []
  for (const id of ids) {
    const c = comments.find((x) => x.id === id && x.parentId === undefined && !x.deleted && !x.resolved)
    if (!c) continue
    const bot = isBugbotAuthor(c, bugbotAuthor)
    out.push({
      kind: bot ? 'bugbot' : 'review',
      author: c.author.displayName,
      ...(bot ? { severity: parseSeverity(c.body) } : {}),
      title: bot ? parseTitle(c.body) : plain(c.body).slice(0, 80),
      ...(c.inline?.path ? { path: c.inline.path } : {}),
      ...(c.inline?.line ? { line: c.inline.line } : {}),
      body: c.body.slice(0, 4000),
      replies: comments
        .filter((r) => r.parentId === c.id && !r.deleted)
        .sort((a, b) => Date.parse(a.createdOn) - Date.parse(b.createdOn))
        .map((r) => ({ author: r.author.displayName, body: r.body.slice(0, 1500) }))
    })
  }
  return out
}

/** What the agent gets: comment text, where it points, and the replies under it. */
export function fixPrompt(items: readonly FixItem[]): string {
  const lines = [
    items.length === 1
      ? 'Fix what this review comment on the PR points out.'
      : `Fix what these ${items.length} review comments on the PR point out, each one.`,
    'Change only what the comments ask for. If a comment is wrong or already handled, change nothing for it and say why in your summary.',
    ''
  ]
  items.forEach((it, i) => {
    const who = it.kind === 'bugbot' ? `Bugbot${it.severity ? ` (${it.severity})` : ''}` : `Reviewer ${it.author}`
    const where = it.path ? ` on ${it.path}${it.line ? `:${it.line}` : ''}` : ''
    lines.push(`${i + 1}. ${who}${where}:`, it.body.trim())
    for (const r of it.replies) lines.push(`   Reply by ${r.author}: ${r.body.trim()}`)
    lines.push('')
  })
  return lines.join('\n').trim()
}

/** The short request the chat and the change show, in the UI language. */
export function fixLabel(items: readonly FixItem[], lang: UiLanguage): string {
  const first = items[0]
  if (!first) return ''
  const bots = items.every((i) => i.kind === 'bugbot')
  if (items.length === 1) {
    if (lang === 'ru') return first.kind === 'bugbot' ? `Исправить заметку Bugbot: ${first.title}` : `Исправить комментарий ${first.author}: ${first.title}`
    return first.kind === 'bugbot' ? `Fix Bugbot note: ${first.title}` : `Fix ${first.author}'s comment: ${first.title}`
  }
  const titles = items.map((i) => i.title).join('; ')
  if (lang === 'ru') return bots ? `Исправить заметки Bugbot (${items.length}): ${titles}` : `Исправить комментарии (${items.length}): ${titles}`
  return bots ? `Fix ${items.length} Bugbot notes: ${titles}` : `Fix ${items.length} review comments: ${titles}`
}

/** One line per fixed note for the commit message, in English like the rest of the history. */
export function fixLine(it: FixItem): string {
  const where = it.path ? ` (${it.path}${it.line ? `:${it.line}` : ''})` : ''
  return it.kind === 'bugbot' ? `Bugbot note: ${it.title}${where}` : `${it.author}'s comment: ${it.title}${where}`
}

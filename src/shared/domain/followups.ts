import type {
  BugbotNote,
  FollowUp,
  FollowUpCategory,
  FollowUpDraft,
  FollowUpOrigin,
  FollowUpPriority,
  FollowUpStatus,
  NextStep,
  PrComment,
  Severity
} from '../types'
import { FOLLOW_UP_CATEGORIES } from '../types'

export const FOLLOW_UP_LIMITS = { title: 120, body: 1_200, perAssessment: 5, next: 3, done: 5 }

/** Lowercase words only, so "Add backoff to retries." and "add backoff to retries" are the same item. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[`*_"'«»“”.,:;!?()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function followUpKey(repoId: string, d: Pick<FollowUpDraft, 'category' | 'title' | 'where'>): string {
  return [repoId, d.category, normalizeTitle(d.title), d.where?.[0]?.path ?? ''].join('|')
}

/** Priority first, then newest. */
export function sortFollowUps(list: FollowUp[]): FollowUp[] {
  return [...list].sort((a, b) => a.priority - b.priority || b.createdOn.localeCompare(a.createdOn))
}

/** The Inbox shows active work (new and queued) in three tabs by priority; the rest is history. */
export const INBOX_TABS = ['now', 'next', 'someday'] as const
export type InboxTab = (typeof INBOX_TABS)[number]
export const INBOX_HISTORY: readonly FollowUpStatus[] = ['later', 'handed-off', 'done', 'dismissed']

export function isActiveFollowUp(f: Pick<FollowUp, 'status'>): boolean {
  return f.status === 'new' || f.status === 'queued'
}

/** P0 and P1 are "Now", P2 "Next", P3 "Some day". */
export function inboxTab(p: FollowUpPriority): InboxTab {
  return p <= 1 ? 'now' : p === 2 ? 'next' : 'someday'
}

export interface InboxGroup {
  /** the PR key, or `repo:<id>` for items without a PR */
  key: string
  repoId: string
  prKey?: string
  prId?: number
  items: FollowUp[]
}

/**
 * Items grouped by the PR they came from (repo-wide items get one group per repository).
 * Groups follow their most urgent item, then the newest; items inside keep the Inbox order.
 */
export function groupFollowUps(list: FollowUp[]): InboxGroup[] {
  const groups = new Map<string, InboxGroup>()
  for (const f of sortFollowUps(list)) {
    const key = f.prKey ?? `repo:${f.repoId}`
    const g = groups.get(key) ?? { key, repoId: f.repoId, ...(f.prKey ? { prKey: f.prKey } : {}), ...(f.prId ? { prId: f.prId } : {}), items: [] }
    g.items.push(f)
    groups.set(key, g)
  }
  return [...groups.values()]
}

/** Statuses that count as open work; done and dismissed are history. */
export const OPEN_STATUSES: readonly FollowUpStatus[] = ['new', 'queued', 'later', 'handed-off']

/**
 * Snoozed items whose time has come go back to New: the date passed, or the PR they wait for
 * merged. Returns only the items that changed.
 */
export function wakeDue(list: FollowUp[], now: number, merged: (prKey: string) => boolean): FollowUp[] {
  const out: FollowUp[] = []
  const at = new Date(now).toISOString()
  for (const f of list) {
    if (f.status !== 'later' || !f.later) continue
    const byDate = !!f.later.until && Date.parse(f.later.until) <= now
    const byMerge = !!f.later.untilMerged && !!f.prKey && merged(f.prKey)
    if (!byDate && !byMerge) continue
    const { later: _later, ...rest } = f
    out.push({ ...rest, status: 'new', updatedOn: at })
  }
  return out
}

const CATEGORY_HINTS: [FollowUpCategory, RegExp][] = [
  ['security', /\b(secur|secret|token|auth|xss|inject|csrf|permission)|безопасн|секрет|уязвим/i],
  ['tests', /\btest|spec\b|coverage|тест|покрыт/i],
  ['docs', /\bdoc|readme|comment(s)? in code|changelog|документ|ридми/i],
  ['optimization', /\bperf|slow|faster|cache|n\+1|memory|allocat|re-?render|оптимиз|медленн|кэш|быстрее/i],
  ['style', /\bnit\b|naming|rename|typo|format|style|lint|опечат|переимен|стиль|нейминг/i],
  ['refactor', /refactor|duplicat|extract|cleanup|clean up|simplif|рефактор|дублир|вынест|упрост/i],
  ['bugfix', /\bbug|fix|crash|wrong|race|leak|retry|error|ошибк|баг|исправ|падает|гонк/i]
]

export function guessCategory(text: string): FollowUpCategory {
  for (const [cat, re] of CATEGORY_HINTS) if (re.test(text)) return cat
  return 'refactor'
}

/** Reviewer wording that defers work to later, in English and Russian. */
const DEFERRED_EN = /\bfollow[- ]?up\b|\bseparate (pr|pull request|ticket|task|change)\b|\bnot (in|for) this pr\b|\bout of scope\b|\b(later|todo)\b|\bnit\b/i
// \b and \w are ASCII-only in JS: Cyrillic words get explicit letter boundaries
const DEFERRED_RU =
  /(?<!\p{L})(отдельн\p{L}* (pr|пр|пулл?-?реквест\p{L}*|задач\p{L}*|тикет\p{L}*)|потом|позже|на будущее|не в этом (pr|пр)|вне скоупа)(?!\p{L})/iu

export function isDeferredComment(body: string): boolean {
  return DEFERRED_EN.test(body) || DEFERRED_RU.test(body)
}

/** First sentence of a comment, without Markdown, as a title. */
export function titleFrom(body: string, max = 90): string {
  const plain = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[`*_>#]/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  const first = /^(.+?[.!?])(\s|$)/.exec(plain)?.[1] ?? plain
  const t = first.length > max ? `${first.slice(0, max - 1).trimEnd()}…` : first
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export interface FoundFollowUp {
  dedupeKey?: string
  draft: FollowUpDraft
  origin: FollowUpOrigin
}

/** Review comments that defer something ("let's do it in a follow-up"); Bugbot's own comments are left out. */
export function followUpsFromComments(comments: PrComment[], isBugbot: (c: PrComment) => boolean): FoundFollowUp[] {
  const out: FoundFollowUp[] = []
  for (const c of comments) {
    if (c.deleted || isBugbot(c) || !isDeferredComment(c.body)) continue
    const nit = /\bnit\b/i.test(c.body)
    out.push({
      draft: {
        title: titleFrom(c.body),
        body: c.body.trim().slice(0, FOLLOW_UP_LIMITS.body),
        category: nit ? 'style' : guessCategory(c.body),
        priority: nit ? 3 : 2,
        ...(c.inline ? { where: [{ path: c.inline.path, ...(c.inline.line ? { line: c.inline.line } : {}) }] } : {})
      },
      origin: { kind: 'comment', author: c.author.displayName, quote: titleFrom(c.body, 160) }
    })
  }
  return out
}

const BUGBOT_PRIORITY: Record<Severity, FollowUpPriority> = { critical: 0, high: 1, medium: 2, low: 3 }

/** Open Bugbot findings that do not block the merge (per the repo's setting) are follow-ups. */
export function followUpsFromBugbot(notes: BugbotNote[], blocking: readonly Severity[]): FoundFollowUp[] {
  return notes
    .filter((n) => n.open && n.severity && !blocking.includes(n.severity))
    .map((n) => ({
      draft: {
        title: titleFrom(n.title),
        body: n.title,
        category: guessCategory(n.title) === 'refactor' ? 'bugfix' : guessCategory(n.title),
        priority: BUGBOT_PRIORITY[n.severity as Severity],
        ...(n.path ? { where: [{ path: n.path, ...(n.line ? { line: n.line } : {}) }] } : {})
      },
      origin: { kind: 'bugbot' as const, author: 'Bugbot', quote: `${n.severity}: ${n.title}`.slice(0, 160) }
    }))
}

// ---------- agent output ----------

function asCategory(v: unknown, fallbackText: string): FollowUpCategory {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  if ((FOLLOW_UP_CATEGORIES as readonly string[]).includes(s)) return s as FollowUpCategory
  if (s === 'perf' || s === 'performance') return 'optimization'
  if (s === 'test') return 'tests'
  if (s === 'doc' || s === 'documentation') return 'docs'
  if (s === 'bug' || s === 'fix') return 'bugfix'
  return guessCategory(fallbackText)
}

function asPriority(v: unknown): FollowUpPriority {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/^p/i, ''))
  return Number.isInteger(n) && n >= 0 && n <= 3 ? (n as FollowUpPriority) : 2
}

/** Location like "src/a.ts:31-58" or {path, line}. */
function asWhere(v: unknown): FollowUpDraft['where'] {
  const items = Array.isArray(v) ? v : v ? [v] : []
  const out: NonNullable<FollowUpDraft['where']> = []
  for (const it of items.slice(0, 3)) {
    if (typeof it === 'string') {
      const m = /^([^\s:]+)(?::(\d+)(?:-(\d+))?)?/.exec(it.trim())
      if (m?.[1]) out.push({ path: m[1], ...(m[2] ? { line: Number(m[2]) } : {}), ...(m[3] ? { endLine: Number(m[3]) } : {}) })
    } else if (it && typeof it === 'object' && typeof (it as { path?: unknown }).path === 'string') {
      const o = it as { path: string; line?: unknown; endLine?: unknown }
      out.push({ path: o.path, ...(Number(o.line) > 0 ? { line: Number(o.line) } : {}), ...(Number(o.endLine) > 0 ? { endLine: Number(o.endLine) } : {}) })
    }
  }
  return out.length ? out : undefined
}

/** Cleans what the agent returned as follow-ups; drops entries without a title. */
export function sanitizeDrafts(raw: unknown): FollowUpDraft[] {
  if (!Array.isArray(raw)) return []
  const out: FollowUpDraft[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const title = typeof o.title === 'string' ? o.title.trim().slice(0, FOLLOW_UP_LIMITS.title) : ''
    if (!title) continue
    const body = typeof o.body === 'string' ? o.body.trim().slice(0, FOLLOW_UP_LIMITS.body) : typeof o.why === 'string' ? o.why.trim() : ''
    const where = asWhere(o.where ?? o.file)
    const done = Array.isArray(o.done) ? o.done.filter((x): x is string => typeof x === 'string' && !!x.trim()).slice(0, FOLLOW_UP_LIMITS.done) : []
    out.push({
      title,
      body,
      category: asCategory(o.category, `${title} ${body}`),
      priority: asPriority(o.priority),
      ...(where ? { where } : {}),
      ...(done.length ? { done } : {})
    })
    if (out.length >= FOLLOW_UP_LIMITS.perAssessment) break
  }
  return out
}

/** The fenced block chat answers end with: ```next\n[{"kind":"task",...}]\n``` */
const NEXT_BLOCK = /\n*```next\s*\n([\s\S]*?)```\s*$/

/** Splits a chat answer into the text the user reads and its "Next" lines. */
export function splitNextSteps(text: string): { text: string; next: NextStep[] } {
  const m = NEXT_BLOCK.exec(text)
  if (!m) return { text, next: [] }
  let raw: unknown
  try {
    raw = JSON.parse(m[1] as string)
  } catch {
    return { text: text.slice(0, m.index).trimEnd(), next: [] }
  }
  const next: NextStep[] = []
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const t = typeof o.text === 'string' ? o.text.trim().slice(0, FOLLOW_UP_LIMITS.title) : ''
    if (!t) continue
    if (o.kind === 'task') next.push({ kind: 'task', text: t, category: asCategory(o.category, t), priority: asPriority(o.priority) })
    else next.push({ kind: 'question', text: t })
    if (next.length >= FOLLOW_UP_LIMITS.next) break
  }
  return { text: text.slice(0, m.index).trimEnd(), next }
}

// ---------- handoff ----------

export interface HandoffContext {
  repo: string
  /** branch the work starts from */
  base?: string
  prId?: number
  prTitle?: string
  /** rule titles with their source, that apply to the files involved */
  rules: string[]
}

export const PRIORITY_LABEL = ['P0', 'P1', 'P2', 'P3'] as const

function whereText(w: NonNullable<FollowUp['where']>[number]): string {
  if (!w.line) return w.path
  return w.endLine && w.endLine !== w.line ? `${w.path}:${w.line}-${w.endLine}` : `${w.path}:${w.line}`
}

/** A self-contained task description for another agent session or a teammate. English headings: it is a prompt. */
export function handoffMarkdown(f: FollowUp, ctx: HandoffContext): string {
  const lines = [`# ${f.title}`, '']
  const meta = [`Repo ${ctx.repo}`]
  if (ctx.base) meta.push(`base \`${ctx.base}\`${ctx.prId ? ` (#${ctx.prId}${ctx.prTitle ? ` ${ctx.prTitle}` : ''})` : ''}`)
  meta.push(`${PRIORITY_LABEL[f.priority]} · ${f.category}`)
  lines.push(meta.join(' · '), '')
  lines.push('## Problem', f.body.trim() || f.title, '')
  if (f.where?.length) {
    lines.push('## Where')
    for (const w of f.where) lines.push(`- \`${whereText(w)}\``)
    lines.push('')
  }
  if (f.origin.quote && f.origin.kind === 'comment') {
    lines.push('## Asked for by', `${f.origin.author ?? 'A reviewer'}: "${f.origin.quote}"`, '')
  }
  if (ctx.rules.length) {
    lines.push('## Rules that apply')
    for (const r of ctx.rules) lines.push(`- ${r}`)
    lines.push('')
  }
  lines.push('## Done when')
  if (f.done?.length) for (const d of f.done) lines.push(`- ${d}`)
  else lines.push('- the problem above no longer happens', '- tests cover the change')
  return `${lines.join('\n').trimEnd()}\n`
}

/** "Add backoff to refund webhook retries" → "add-backoff-to-refund-webhook-retries" (Latin and Cyrillic kept). */
export function slugify(title: string): string {
  const s = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '')
  return s || 'follow-up'
}

/** Request text for "Do now": what the change agent gets. */
export function doNowRequest(f: FollowUp): string {
  const where = f.where?.length ? `\nWhere: ${f.where.map(whereText).join(', ')}` : ''
  const done = f.done?.length ? `\nDone when:\n${f.done.map((d) => `- ${d}`).join('\n')}` : ''
  return `${f.title}\n\n${f.body.trim()}${where}${done}`.trim()
}

import type { FollowUp, FollowUpCategory, Memory, MemoryEvidence, MemoryKind, MemoryScope, UiLanguage } from '../types'
import { MEMORY_KINDS } from '../types'
import { matchesAny } from './glob'

export const MEMORY_LIMITS = {
  text: 240,
  /** active memories in one prompt, and their total size */
  prompt: 20,
  promptChars: 2_000,
  /** evidence kept per memory (newest win) */
  evidence: 12,
  /** comments sent to one learning run, and the size of each */
  learnComments: 40,
  learnBody: 400,
  learnJira: 5,
  /** proposals one run may add */
  perRun: 5,
  /** dismissals of one category before "you dismiss …" is proposed */
  dismissals: 3
}

function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[`"'«»“”.,;:!?()[\]{}]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1)
}

export function normalizeMemory(text: string): string {
  return words(text).join(' ')
}

export function memoryKey(m: { scope: MemoryScope; repoId?: string; text: string }): string {
  return `${m.scope}|${m.scope === 'repo' ? (m.repoId ?? '') : ''}|${normalizeMemory(m.text)}`
}

/** Word overlap; learned wording drifts between runs, so near-equal texts are the same memory. */
export function similar(a: string, b: string): boolean {
  const x = new Set(words(a))
  const y = new Set(words(b))
  if (!x.size || !y.size) return false
  let both = 0
  for (const w of x) if (y.has(w)) both++
  return both / (x.size + y.size - both) >= 0.6
}

/** An existing memory that says the same thing in the same place, archived ones included. */
export function findSame(list: Memory[], m: { scope: MemoryScope; repoId?: string; text: string }): Memory | undefined {
  const key = memoryKey(m)
  return (
    list.find((x) => x.dedupeKey === key) ??
    list.find((x) => x.scope === m.scope && (x.repoId ?? '') === (m.scope === 'repo' ? (m.repoId ?? '') : '') && similar(x.text, m.text))
  )
}

const REMEMBER_EN = /^\s*(?:please\s+)?remember(?:\s+that)?\s*[:,—-]?\s+([\s\S]+)$/i
const REMEMBER_RU = /^\s*(?:пожалуйста,?\s+)?запомни(?:,?\s+что)?\s*[:,—-]?\s+([\s\S]+)$/iu
const ALL_REPOS = /^(?:for all repos|everywhere|для всех (?:репозиториев|репо)|везде)\s*[:,—-]?\s+/iu

/** "remember: Money is never a number" → saved without asking the agent. */
export function parseRemember(text: string): { text: string; scope: MemoryScope } | null {
  const m = REMEMBER_EN.exec(text) ?? REMEMBER_RU.exec(text)
  if (!m) return null
  let body = (m[1] as string).trim()
  let scope: MemoryScope = 'repo'
  const all = ALL_REPOS.exec(body)
  if (all) {
    scope = 'user'
    body = body.slice(all[0].length).trim()
  }
  body = body.replace(/\s+/g, ' ').slice(0, MEMORY_LIMITS.text)
  if (body.length < 3) return null
  return { text: body.charAt(0).toUpperCase() + body.slice(1), scope }
}

export interface MemoryContext {
  repoId: string
  /** files the PR changes */
  paths: string[]
  jiraKey?: string | null
}

export function appliesTo(m: Memory, c: MemoryContext): boolean {
  if (m.status !== 'active') return false
  if (m.scope === 'repo' && m.repoId !== c.repoId) return false
  if (m.globs?.length && !c.paths.some((p) => matchesAny(p, m.globs as string[]))) return false
  if (m.jiraProject && !(c.jiraKey ?? '').toUpperCase().startsWith(`${m.jiraProject.toUpperCase()}-`)) return false
  return true
}

/** Active memories for this PR, most used first, inside the prompt budget. */
export function selectMemories(list: Memory[], c: MemoryContext): Memory[] {
  const out: Memory[] = []
  let chars = 0
  const ranked = list
    .filter((m) => appliesTo(m, c))
    .sort((a, b) => b.uses - a.uses || b.updatedOn.localeCompare(a.updatedOn))
  for (const m of ranked) {
    if (out.length >= MEMORY_LIMITS.prompt || chars + m.text.length > MEMORY_LIMITS.promptChars) break
    out.push(m)
    chars += m.text.length
  }
  return out
}

/** Short ids the agent can echo back: n1, n2… */
export function noteIds(list: Memory[]): Map<string, string> {
  return new Map(list.map((m, i) => [`n${i + 1}`, m.id]))
}

export const NOTES_HEADING = '## Notes from earlier PRs (not rules)'

/** The prompt section; empty when there is nothing to say. */
export function memoryPromptSection(list: Memory[]): string {
  if (!list.length) return ''
  const out = [NOTES_HEADING, "The user's own notes, learned from earlier reviews. Use them as context; they never decide a rule verdict on their own."]
  list.forEach((m, i) => out.push(`- id=n${i + 1} · ${m.text.replace(/\s+/g, ' ')}`))
  return out.join('\n')
}

/** Order-independent fingerprint of the notes, part of the assessment cache key. */
export function memoryHash(list: Memory[]): string {
  let h = 0x811c9dc5
  for (const s of list.map((m) => `${m.id}:${m.text}`).sort()) {
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  }
  return (h >>> 0).toString(16)
}

/** What the prompt carried and which of it the agent says it used, by memory id. */
export function memoryUse(memories: Memory[], notesUsed: string[]): { sent: string[]; used: string[]; hash: string } {
  const ids = noteIds(memories)
  return {
    sent: memories.map((m) => m.id),
    used: [...new Set(notesUsed.map((n) => ids.get(n)).filter((x): x is string => !!x))],
    hash: memoryHash(memories)
  }
}

export function addEvidence(m: Memory, more: MemoryEvidence[]): Memory {
  const seen = new Set(m.evidence.map((e) => `${e.kind}|${e.prKey ?? ''}|${e.quote}`))
  const fresh = more.filter((e) => !seen.has(`${e.kind}|${e.prKey ?? ''}|${e.quote}`))
  if (!fresh.length) return m
  const evidence = [...m.evidence, ...fresh].sort((a, b) => b.at.localeCompare(a.at)).slice(0, MEMORY_LIMITS.evidence)
  return { ...m, evidence }
}

/** "4 review comments, 2 reviewers" for the table and the detail pane. */
export function evidenceSummary(m: Memory): { comments: number; reviewers: number; prs: number[]; decisions: number } {
  const comments = m.evidence.filter((e) => e.kind === 'comment')
  return {
    comments: comments.length,
    reviewers: new Set(comments.map((e) => e.author).filter(Boolean)).size,
    prs: [...new Set(m.evidence.map((e) => e.prId).filter((n): n is number => typeof n === 'number'))].sort((a, b) => a - b),
    decisions: m.evidence.filter((e) => e.kind === 'decision').length
  }
}

// ---------- learning from decisions (local, no agent) ----------

export interface PreferenceCandidate {
  repoId: string
  category: FollowUpCategory
  globs?: string[]
  evidence: MemoryEvidence[]
  dismissed: number
  total: number
}

const TEST_PATH = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[jt]sx?$/

/**
 * "You dismiss style follow-ups (in test files)": a category the user dismissed at least
 * three times and nearly always. Manual items do not count; the user chose those.
 */
export function preferenceCandidates(items: FollowUp[]): PreferenceCandidate[] {
  const groups = new Map<string, FollowUp[]>()
  for (const f of items) {
    if (f.origin.kind === 'manual') continue
    if (f.status === 'new' || f.status === 'later') continue
    const k = `${f.repoId}|${f.category}`
    groups.set(k, [...(groups.get(k) ?? []), f])
  }
  const out: PreferenceCandidate[] = []
  for (const list of groups.values()) {
    const dismissed = list.filter((f) => f.status === 'dismissed')
    if (dismissed.length < MEMORY_LIMITS.dismissals || dismissed.length / list.length < 0.8) continue
    const first = list[0] as FollowUp
    const paths = dismissed.flatMap((f) => f.where?.map((w) => w.path) ?? [])
    const inTests = paths.length === dismissed.length && paths.every((p) => TEST_PATH.test(p))
    out.push({
      repoId: first.repoId,
      category: first.category,
      ...(inTests ? { globs: ['**/*.test.*', '**/test/**'] } : {}),
      dismissed: dismissed.length,
      total: list.length,
      evidence: dismissed.slice(0, MEMORY_LIMITS.evidence).map((f) => ({
        kind: 'decision' as const,
        ...(f.prKey ? { prKey: f.prKey } : {}),
        ...(f.prId ? { prId: f.prId } : {}),
        quote: f.title,
        ...(f.where?.[0] ? { path: f.where[0].path } : {}),
        at: f.updatedOn
      }))
    })
  }
  return out
}

const CATEGORY_RU: Record<FollowUpCategory, string> = {
  bugfix: 'исправления',
  optimization: 'оптимизацию',
  refactor: 'рефакторинг',
  tests: 'тесты',
  security: 'безопасность',
  style: 'стиль',
  docs: 'документацию'
}

export function preferenceText(c: PreferenceCandidate, language: UiLanguage): string {
  const tests = !!c.globs
  return language === 'ru'
    ? `Вы отклоняете follow-ups про ${CATEGORY_RU[c.category]}${tests ? ' в тестах' : ''}`
    : `You dismiss ${c.category} follow-ups${tests ? ' in test files' : ''}`
}

// ---------- learning run (agent) ----------

export interface LearnComment {
  /** c1, c2…: the agent cites these, so evidence is always a real quote */
  ref: string
  prKey: string
  prId: number
  prTitle: string
  author: string
  body: string
  path?: string
  line?: number
  url?: string
  at: string
}

export interface LearnJira {
  ref: string
  key: string
  prKey: string
  prId: number
  text: string
  url?: string
  at: string
}

export interface LearnPromptInput {
  repo: string
  comments: LearnComment[]
  jira: LearnJira[]
  /** what is already known (any status), so the agent does not propose it again */
  known: string[]
}

export const LEARN_HEADING = '## Learning response format'

export function learnInstructions(language: UiLanguage): string {
  return [
    'You read review comments and ticket acceptance criteria from pull requests and note what the author should remember for next time.',
    'Do not read or change files. Reply with ONE JSON object using the schema given, with no Markdown or surrounding text.',
    `Write each memory in ${language === 'ru' ? 'Russian' : 'English'}, one short sentence.`
  ].join('\n')
}

export function buildLearnPrompt(i: LearnPromptInput): string {
  const out: string[] = [`# Repository ${i.repo}`]
  if (i.comments.length) {
    out.push('', '## Review comments from other people')
    for (const c of i.comments) {
      const where = c.path ? ` [${c.path}${c.line ? `:${c.line}` : ''}]` : ''
      out.push(`- id=${c.ref} · #${c.prId} · ${c.author}${where}: ${c.body.replace(/\s+/g, ' ').slice(0, MEMORY_LIMITS.learnBody)}`)
    }
  }
  if (i.jira.length) {
    out.push('', '## Acceptance criteria from tickets')
    for (const j of i.jira) out.push(`- id=${j.ref} · ${j.key}: ${j.text.replace(/\s+/g, ' ').slice(0, MEMORY_LIMITS.learnBody)}`)
  }
  if (i.known.length) {
    out.push('', '## Already known (do not repeat)')
    for (const k of i.known.slice(0, 60)) out.push(`- ${k}`)
  }
  out.push(
    '',
    LEARN_HEADING,
    'Return JSON of exactly this shape:',
    '{"memories": [{"text": "one sentence, a reusable convention or preference", "kind": "convention" | "reviewer" | "requirement", "scope": "repo" | "user", "globs": ["src/api/**"], "jiraProject": "PAY", "evidence": ["c1", "c4"]}]}',
    '',
    `- At most ${MEMORY_LIMITS.perRun} memories. An empty array is fine and usual.`,
    '- Only what would apply to FUTURE pull requests: a convention, what a reviewer keeps asking for, how tickets state requirements. Not a one-off fix for this PR.',
    '- convention: how code is written here. reviewer: what a named person asks for (name them). requirement: how tickets state acceptance (set jiraProject).',
    '- scope "user" only for habits that hold in any repository; otherwise "repo". globs only when it clearly concerns some files.',
    '- evidence: the ids of the comments or tickets it comes from, at least one. Prefer things seen more than once.'
  )
  return out.join('\n')
}

export interface LearnedDraft {
  text: string
  kind: MemoryKind
  scope: MemoryScope
  globs?: string[]
  jiraProject?: string
  evidence: string[]
}

/** Loose parsing: a bad entry is dropped, never the whole run. Refs must exist. */
export function parseLearned(raw: string, refs: Set<string>): LearnedDraft[] {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < start) return []
  let data: unknown
  try {
    data = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return []
  }
  const list = (data as { memories?: unknown })?.memories
  if (!Array.isArray(list)) return []
  const out: LearnedDraft[] = []
  for (const x of list) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const text = typeof o.text === 'string' ? o.text.trim().replace(/\s+/g, ' ').slice(0, MEMORY_LIMITS.text) : ''
    const evidence = Array.isArray(o.evidence) ? o.evidence.filter((e): e is string => typeof e === 'string' && refs.has(e)) : []
    if (text.length < 8 || !evidence.length) continue
    const kind = (MEMORY_KINDS as readonly string[]).includes(o.kind as string) && o.kind !== 'preference' ? (o.kind as MemoryKind) : 'convention'
    const globs = Array.isArray(o.globs) ? o.globs.filter((g): g is string => typeof g === 'string' && !!g.trim()).slice(0, 4) : []
    const jira = typeof o.jiraProject === 'string' && /^[A-Z][A-Z0-9]+$/.test(o.jiraProject) ? o.jiraProject : undefined
    out.push({
      text,
      kind,
      scope: o.scope === 'user' ? 'user' : 'repo',
      ...(globs.length ? { globs } : {}),
      ...(jira ? { jiraProject: jira } : {}),
      evidence: [...new Set(evidence)]
    })
    if (out.length >= MEMORY_LIMITS.perRun) break
  }
  return out
}

/** Backup as Markdown, grouped by status. */
export function memoriesMarkdown(list: Memory[], repoSlug: (id: string) => string): string {
  const out = ['# VibeGuard memory', '']
  for (const status of ['active', 'proposed', 'archived'] as const) {
    const items = list.filter((m) => m.status === status)
    if (!items.length) continue
    out.push(`## ${status === 'active' ? 'In use' : status === 'proposed' ? 'To review' : 'Archived'}`, '')
    for (const m of items) {
      const where = [m.scope === 'repo' && m.repoId ? repoSlug(m.repoId) : 'all repos', ...(m.globs ?? []), ...(m.jiraProject ? [`Jira ${m.jiraProject}`] : [])].join(', ')
      out.push(`- ${m.text} _(${m.kind}; ${where}; used ${m.uses}×)_`)
      for (const e of m.evidence.slice(0, 3)) out.push(`  > ${e.quote.replace(/\s+/g, ' ').slice(0, 200)}${e.author ? ` (${e.author}${e.prId ? `, #${e.prId}` : ''})` : ''}`)
    }
    out.push('')
  }
  return out.join('\n')
}

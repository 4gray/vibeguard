// Repo health, layer 2: one capped, read-only agent run over the hot files. The prompt, the parser
// of its JSON, and the forecast of what a scan costs. Pure; the provider runs it.
import type { FollowUpCategory, FollowUpPriority, HealthEffort, HealthLens, HealthLevel, UiLanguage } from '../types'
import { FOLLOW_UP_CATEGORIES } from '../types'

/** files a quick scan reads */
export const QUICK_FILES = 24
/** default token ceiling of one scan; the run stops there and returns what it has */
export const DEFAULT_SCAN_CAP = 250_000
/** at most this many "where to dig next" suggestions at a time */
export const MAX_DEEPER = 4
/** a suggestion from a suggested scan is depth 2; scans at depth 2 suggest nothing more */
export const MAX_DEPTH = 2
/** the heading the file list sits under; the mock SDK looks for it */
export const SCAN_FILES_HEADING = '## Files to read'
export const DEFAULT_LENSES: HealthLens[] = ['bug', 'security', 'quick-win']

/** What the agent found, before it becomes a HealthFinding. */
export interface ScanFinding {
  lens: HealthLens
  category: FollowUpCategory
  priority: FollowUpPriority
  title: string
  body: string
  where: { path: string; line?: number; endLine?: number }[]
  done: string[]
  effort: HealthEffort
  impact: HealthLevel
  confidence: HealthLevel
}

/** A narrower scan the agent proposes after it saw the hot files. */
export interface ScanSuggestion {
  title: string
  why: string
  /** files or globs the deeper scan reads */
  files: string[]
  lens: HealthLens
}

export interface ScanPromptInput {
  repo: string
  files: string[]
  exclusions?: string[]
  lenses: HealthLens[]
  /** rule titles (and globs) of the repo, so findings can cite them */
  rules: { title: string; globs?: string[] }[]
  /** found already, by the free checks or an earlier scan: not to be repeated */
  known: string[]
  /** a deeper scan: what to look for */
  focus?: { title: string; why: string }
  /** suggest further scans (false at the last depth) */
  suggest: boolean
}

const LENS_TEXT: Record<HealthLens, string> = {
  bug: 'bugs: wrong results, races, missing error handling, data loss on a real path',
  security: 'security: injection, missing auth or signature checks, secrets, personal data in logs',
  'quick-win': 'quick wins: a clear benefit for an hour of work or less',
  improvement: 'improvements: structure, duplication, performance, missing tests where they matter'
}

export function scanInstructions(language: UiLanguage): string {
  return [
    'You review the health of a code repository. You may only read files (read, grep, glob); never edit or run anything.',
    'Read the listed files first; open other files only to confirm a finding. Stop reading once you have enough.',
    'Report only what you can point at in the code. No style nits, no generic advice.',
    `Write titles, bodies and checks in ${language === 'ru' ? 'Russian' : 'English'}. Reply with ONE JSON object in the schema given, with no Markdown fences or text around it.`
  ].join('\n')
}

export function buildScanPrompt(i: ScanPromptInput): string {
  const out = [`# Repository ${i.repo}`, '', '## Look for', ...i.lenses.map((l) => `- ${LENS_TEXT[l]}`)]
  if (i.focus) out.push('', '## Focus of this scan', `${i.focus.title}: ${i.focus.why}`)
  out.push('', `${SCAN_FILES_HEADING} (${i.files.length})`, ...i.files.map((f) => `- ${f}`))
  if (i.exclusions?.length) {
    out.push('', '## Excluded paths', 'Skip these repository-relative paths during this scan, including when confirming a finding. A leading "=" means a literal path and a trailing slash includes the whole folder.', ...i.exclusions.map((p) => `- ${p}`))
  }
  if (i.rules.length) {
    out.push('', '## Repository rules (cite by title when one is broken)')
    for (const r of i.rules.slice(0, 40)) out.push(`- ${r.title}${r.globs?.length ? ` [${r.globs.join(', ')}]` : ''}`)
  }
  if (i.known.length) {
    out.push('', '## Already known (do not report again)')
    for (const k of i.known.slice(0, 60)) out.push(`- ${k}`)
  }
  out.push(
    '',
    '## Answer',
    'Return JSON of exactly this shape:',
    '{"findings": [{"lens": "bug" | "security" | "quick-win" | "improvement", "category": "bugfix" | "security" | "optimization" | "refactor" | "tests" | "style" | "docs", "priority": 0 | 1 | 2 | 3, "title": "short, what is wrong", "body": "why it matters and what to change, 1-3 sentences", "where": [{"path": "src/a.ts", "line": 10, "endLine": 20}], "done": ["a check that says it is fixed"], "effort": "hour" | "day" | "more", "impact": "high" | "medium" | "low", "confidence": "high" | "medium" | "low"}]' +
      (i.suggest ? ', "deeper": [{"title": "what to scan next", "why": "what you saw that points there", "files": ["src/payouts/**"], "lens": "bug"}]}' : '}'),
    '',
    '- priority 0: a vulnerability or loss of money or data on a working path. 1: a likely bug or leak on a hot path. 2: an improvement with a clear benefit. 3: some day.',
    '- confidence high only when you read the code that proves it. At most 12 findings, the most important first.',
    ...(i.suggest
      ? [`- deeper: at most ${MAX_DEEPER} narrower scans worth their tokens, each tied to something you saw. An empty array is fine.`]
      : [])
  )
  return out.join('\n')
}

export const SCAN_WRAP_UP = 'The token budget for this scan is used up. Stop reading files now and reply with the JSON for what you found so far, in the same schema.'

type Obj = Record<string, unknown>
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '')
const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback)
const LENSES: readonly HealthLens[] = ['bug', 'security', 'quick-win', 'improvement']
const LEVELS: readonly HealthLevel[] = ['high', 'medium', 'low']
const EFFORTS: readonly HealthEffort[] = ['hour', 'day', 'more']

/** Reads the agent's JSON; drops entries without a title or with paths outside the repo. */
export function parseScanReply(raw: string): { findings: ScanFinding[]; deeper: ScanSuggestion[] } | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end < start) return null
  let data: Obj
  try {
    data = JSON.parse(raw.slice(start, end + 1)) as Obj
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.findings)) return null
  const safe = (p: string) => !!p && !p.startsWith('/') && !p.split('/').includes('..')
  const findings: ScanFinding[] = []
  for (const x of data.findings.slice(0, 12)) {
    if (!x || typeof x !== 'object') continue
    const o = x as Obj
    const title = str(o.title, 160)
    if (!title) continue
    const where = (Array.isArray(o.where) ? o.where : [])
      .map((w) => w as Obj)
      .map((w) => ({ path: str(w.path, 300).replace(/^\.\//, ''), line: Number(w.line), endLine: Number(w.endLine) }))
      .filter((w) => safe(w.path))
      .slice(0, 4)
      .map((w) => ({ path: w.path, ...(w.line > 0 ? { line: Math.round(w.line) } : {}), ...(w.endLine > w.line && w.line > 0 ? { endLine: Math.round(w.endLine) } : {}) }))
    const lens = pick(o.lens, LENSES, 'bug')
    const p = Number(o.priority)
    findings.push({
      lens,
      category: pick(o.category, FOLLOW_UP_CATEGORIES, lens === 'security' ? 'security' : 'bugfix'),
      priority: (p >= 0 && p <= 3 ? Math.round(p) : 2) as FollowUpPriority,
      title,
      body: str(o.body, 1200),
      where,
      done: (Array.isArray(o.done) ? o.done : []).map((d) => str(d, 200)).filter(Boolean).slice(0, 4),
      effort: pick(o.effort, EFFORTS, 'day'),
      impact: pick(o.impact, LEVELS, 'medium'),
      confidence: pick(o.confidence, LEVELS, 'medium')
    })
  }
  const deeper: ScanSuggestion[] = []
  for (const x of Array.isArray(data.deeper) ? data.deeper : []) {
    if (!x || typeof x !== 'object') continue
    const o = x as Obj
    const title = str(o.title, 120)
    const files = (Array.isArray(o.files) ? o.files : []).map((f) => str(f, 200)).filter(safe).slice(0, 12)
    if (!title || !files.length) continue
    deeper.push({ title, why: str(o.why, 400), files, lens: pick(o.lens, LENSES, 'bug') })
    if (deeper.length === MAX_DEEPER) break
  }
  return { findings, deeper }
}

/**
 * Tokens a scan of `files` files will take: the median per file of earlier scans, or a first
 * guess of 7k per file plus 20k of instructions and answer. Rounded to 10k.
 */
export function estimateScan(files: number, history: readonly { tokens: number; files: number; capped: boolean }[], cap = DEFAULT_SCAN_CAP): number {
  const per = history.filter((h) => !h.capped && h.files > 0).map((h) => (h.tokens - 20_000) / h.files).filter((x) => x > 0).sort((a, b) => a - b)
  const perFile = per.length ? (per[Math.floor(per.length / 2)] as number) : 7_000
  const est = 20_000 + perFile * files
  return Math.min(cap, Math.round(est / 10_000) * 10_000)
}

export const SCAN_REPAIR = 'The previous reply did not parse as JSON of the schema. Return only the JSON object {"findings", "deeper"} with no text around it.'

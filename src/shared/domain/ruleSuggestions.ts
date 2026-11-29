import type { Assessment, Memory, RepoRule, RuleDecision, RuleLevel, RulePatch, RuleRef, RuleSuggestion, RuleSuggestionKind } from '../types'

/**
 * Rule suggestions, counted locally from stored assessments, "not relevant" decisions and
 * accepted memories. No agent: the model only writes the wording of one suggestion when asked.
 */
export const RULE_THRESHOLDS = {
  /** sharpen: flagged in at least this many PRs… */
  sharpenFlagged: 3,
  /** …and marked not relevant at least this many times… */
  sharpenNotRelevant: 2,
  /** …which is at least this share of the flags */
  sharpenShare: 0.4,
  /** unused: seen in this many assessments and never in scope */
  unusedSeen: 8,
  /** new rule: an accepted memory backed by this many quotes, or used this often */
  newEvidence: 2,
  newUses: 3,
  /** two rules (or a rule and a memory) say the same thing above this word overlap */
  overlap: 0.5,
  mergeOverlap: 0.6
}

export const ruleKey = (title: string): string => title.trim().toLowerCase().replace(/\s+/g, ' ')

/** Content words, crudely stemmed: "functions" and "function" match. */
function words(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .replace(/[`"'«»“”.,;:!?()[\]{}/]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .map((w) => w.replace(/(ies|es|s)$/, (m) => (m === 'ies' ? 'y' : '')))
  )
}

/** Shared words over the shorter text: 1 when one says everything the other does. */
export function overlap(a: string, b: string): number {
  const x = words(a)
  const y = words(b)
  if (!x.size || !y.size) return 0
  let both = 0
  for (const w of x) if (y.has(w)) both++
  return both / Math.min(x.size, y.size)
}

export interface RuleStat {
  title: string
  source: string
  level: RuleLevel
  /** assessments that listed the rule */
  seen: number
  /** of those, with the rule in scope */
  inScope: number
  flagged: number
  notRelevant: number
  flaggedPrIds: number[]
  notRelevantPrIds: number[]
}

const prIdOf = (key: string): number => Number(key.split('#').pop()) || 0

/** One line per rule title over the latest assessment of each PR. */
export function ruleStats(assessments: Assessment[], decisions: RuleDecision[]): Map<string, RuleStat> {
  const out = new Map<string, RuleStat>()
  for (const a of assessments) {
    for (const r of a.rules) {
      const k = ruleKey(r.title)
      const s = out.get(k) ?? { title: r.title, source: r.source, level: r.level, seen: 0, inScope: 0, flagged: 0, notRelevant: 0, flaggedPrIds: [], notRelevantPrIds: [] }
      s.seen++
      if (!r.outOfScope) s.inScope++
      if (!r.outOfScope && r.verdict !== 'pass') {
        s.flagged++
        s.flaggedPrIds.push(prIdOf(a.prKey))
      }
      out.set(k, s)
    }
  }
  const seen = new Set<string>()
  for (const d of decisions) {
    const k = ruleKey(d.rule)
    const once = `${k}|${d.prKey}`
    if (seen.has(once)) continue
    seen.add(once)
    const s = out.get(k)
    if (!s) continue
    s.notRelevant++
    s.notRelevantPrIds.push(d.prId)
  }
  return out
}

export function refOf(r: RepoRule): RuleRef {
  return { title: r.title, path: r.level === 'company' || r.level === 'team' ? r.source.path.replace(/ · Confluence$/, '') : r.source.path, level: r.level ?? 'repo', ...(r.url ? { url: r.url } : {}) }
}

/** A file that holds only this rule: deleting or rewriting it touches nothing else. */
export function ownFile(r: RepoRule, rules: RepoRule[]): boolean {
  if (r.level === 'company' || r.level === 'team') return false
  if (r.source.kind === 'agents-md') return false
  return rules.filter((x) => x.source.path === r.source.path).length === 1
}

const id = (kind: RuleSuggestionKind, ...parts: string[]) => `${kind}|${parts.map(ruleKey).join('|')}`

export interface CandidateInput {
  repoId: string
  rules: RepoRule[]
  /** latest assessment of each of the repo's PRs */
  assessments: Assessment[]
  decisions: RuleDecision[]
  /** active memories that apply to the repo */
  memories: Memory[]
  /** memories the user asked to turn into a rule, whatever their numbers */
  pinned?: string[]
}

/** Every suggestion the numbers support today, without wording. */
export function ruleCandidates(i: CandidateInput): RuleSuggestion[] {
  const T = RULE_THRESHOLDS
  const stats = ruleStats(i.assessments, i.decisions)
  const out: RuleSuggestion[] = []
  const base = (kind: RuleSuggestionKind, sid: string, title: string, rules: RuleRef[], facts: RuleSuggestion['facts']): RuleSuggestion => ({
    id: sid,
    repoId: i.repoId,
    kind,
    title,
    facts,
    rules,
    status: 'open'
  })

  // new: accepted memories with enough behind them and no rule that says it already
  for (const m of i.memories) {
    if (m.status !== 'active' || m.kind === 'preference' || m.kind === 'requirement') continue
    const pinned = i.pinned?.includes(m.id) ?? false
    const strong = m.evidence.length >= T.newEvidence || m.uses >= T.newUses
    if (!pinned && !strong) continue
    if (!pinned && i.rules.some((r) => overlap(r.title, m.text) >= T.overlap)) continue
    const prIds = [...new Set(m.evidence.flatMap((e) => (e.prId ? [e.prId] : [])))].sort((a, b) => a - b)
    out.push({ ...base('new', `new|mem:${m.id}`, m.text, [], { prIds }), memory: { id: m.id, text: m.text } })
  }

  for (const r of i.rules) {
    const s = stats.get(ruleKey(r.title))
    if (!s) continue
    const ref = refOf(r)
    if (s.flagged >= T.sharpenFlagged && s.notRelevant >= T.sharpenNotRelevant && s.notRelevant / s.flagged >= T.sharpenShare) {
      out.push(base('sharpen', id('sharpen', r.title), r.title, [ref], { prs: s.inScope, flagged: s.flagged, notRelevant: s.notRelevant, prIds: s.notRelevantPrIds }))
    }
    if (r.globs?.length && !r.alwaysApply && s.seen >= T.unusedSeen && s.inScope === 0) {
      out.push(base('unused', id('unused', r.title), r.title, [ref], { seen: s.seen }))
    }
  }

  // merge: two repo rules from different files that say nearly the same
  const repo = i.rules.filter((r) => (r.level ?? 'repo') === 'repo')
  for (let a = 0; a < repo.length; a++) {
    for (let b = a + 1; b < repo.length; b++) {
      const x = repo[a] as RepoRule
      const y = repo[b] as RepoRule
      if (x.source.path === y.source.path || overlap(x.title, y.title) < T.mergeOverlap) continue
      const smaller = (x.body.length <= y.body.length ? x : y).body
      out.push(base('merge', id('merge', x.title, y.title), x.title, [refOf(x), refOf(y)], { tokens: Math.max(20, Math.round((smaller.length + 40) / 4)) }))
    }
  }
  return out
}

// ---------- files ----------

/** ".cursor/rules/contract-tests.mdc", unique among the paths given. */
export function rulePath(text: string, taken: string[]): string {
  const slug =
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .split('-')
      .filter(Boolean)
      .slice(0, 5)
      .join('-') || 'rule'
  let path = `.cursor/rules/${slug}.mdc`
  for (let n = 2; taken.includes(path); n++) path = `.cursor/rules/${slug}-${n}.mdc`
  return path
}

/** A new .mdc rule from an accepted memory, without a model: its text, its globs, its PRs. */
export function ruleFileFromMemory(m: Pick<Memory, 'text' | 'globs' | 'evidence'>): string {
  const text = m.text.trim().replace(/\.$/, '')
  const prs = [...new Set(m.evidence.flatMap((e) => (e.prId ? [`#${e.prId}`] : [])))]
  return [
    '---',
    `description: ${text}`,
    ...(m.globs?.length ? [`globs: ${m.globs.join(', ')}`, 'alwaysApply: false'] : ['alwaysApply: true']),
    '---',
    `${text}.`,
    ...(prs.length ? ['', `Asked for in review: ${prs.join(' ')}.`] : []),
    ''
  ].join('\n')
}

export type DiffLine = { kind: ' ' | '+' | '-'; text: string }

/** Line diff of two small texts (rule files): longest common subsequence, no hunks. */
export function lineDiff(before: string | null, after: string | null): DiffLine[] {
  const a = before === null ? [] : before.replace(/\n$/, '').split('\n')
  const b = after === null ? [] : after.replace(/\n$/, '').split('\n')
  const n = a.length
  const m = b.length
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let x = n - 1; x >= 0; x--) {
    for (let y = m - 1; y >= 0; y--) {
      ;(lcs[x] as number[])[y] = a[x] === b[y] ? ((lcs[x + 1] as number[])[y + 1] as number) + 1 : Math.max((lcs[x + 1] as number[])[y] as number, (lcs[x] as number[])[y + 1] as number)
    }
  }
  const out: DiffLine[] = []
  let x = 0
  let y = 0
  while (x < n && y < m) {
    if (a[x] === b[y]) {
      out.push({ kind: ' ', text: a[x] as string })
      x++
      y++
    } else if (((lcs[x + 1] as number[])[y] as number) >= ((lcs[x] as number[])[y + 1] as number)) out.push({ kind: '-', text: a[x++] as string })
    else out.push({ kind: '+', text: b[y++] as string })
  }
  while (x < n) out.push({ kind: '-', text: a[x++] as string })
  while (y < m) out.push({ kind: '+', text: b[y++] as string })
  return out
}

// ---------- wording by the chat model ----------

export interface RulePromptInput {
  kind: RuleSuggestionKind
  repo: string
  /** the rules involved, with the whole file they live in (repo rules) or the page text (Confluence) */
  rules: { ref: RuleRef; body: string; file?: string }[]
  /** for sharpen: where the rule was flagged and the user said it did not apply */
  notRelevant?: { prId: number; evidence?: string }[]
  memory?: { text: string; quotes: string[]; globs?: string[] }
  /** paths already taken in the repo, for a new file */
  taken?: string[]
  /** the rules live on Confluence pages: the reply is page text, not files */
  confluence?: boolean
}

const KIND_TASK: Record<RuleSuggestionKind, string> = {
  new: 'Write a new Cursor rule (.mdc with description, globs or alwaysApply frontmatter) that states this convention in one or two short sentences.',
  sharpen:
    'The rule below keeps being flagged where the user says it does not apply. Rewrite it so it is precise about when it applies and when it does not, using the cases below. Keep its intent and its file format.',
  merge: 'These rules say nearly the same thing. Keep one wording in one place and remove the other, so the agent reads it once.',
  unused: 'This rule has not applied to any change in a long time. Either narrow its globs to where the code really lives or remove it; say which.'
}

export function rulePrompt(i: RulePromptInput): string {
  const lines = [
    `Improve the agent rules of the repository ${i.repo}.`,
    KIND_TASK[i.kind],
    'Use only the text below. Do not read or change any files. Write rules in English, short and checkable.',
    'Reply with one JSON object and nothing else:',
    '{"changes": [{"path": "repo-relative path", "content": "the whole new file, or null to delete it"}], "summary": "one sentence on what changes"}',
    i.confluence
      ? 'The rule is on a Confluence page this app cannot edit: use the path "confluence" and put the new rule text, ready to paste into the page, in content.'
      : 'For a rule that lives in a shared file (AGENTS.md), return that whole file with only the rule changed.'
  ]
  for (const r of i.rules) {
    lines.push('', `# Rule: ${r.ref.title} (${r.ref.path}, ${r.ref.level} level)`)
    if (r.file !== undefined) lines.push('```', r.file.trim(), '```')
    else lines.push(r.body.trim())
  }
  if (i.notRelevant?.length) {
    lines.push('', '# Flagged, and the user said it does not apply')
    for (const n of i.notRelevant.slice(0, 12)) lines.push(`- PR #${n.prId}${n.evidence ? `: ${n.evidence}` : ''}`)
  }
  if (i.memory) {
    lines.push('', '# Convention', i.memory.text, ...(i.memory.globs?.length ? [`Files: ${i.memory.globs.join(', ')}`] : []), ...i.memory.quotes.slice(0, 6).map((q) => `- "${q}"`))
  }
  if (i.taken?.length) lines.push('', `# Existing rule files\n${i.taken.slice(0, 40).join('\n')}`)
  return lines.join('\n')
}

export interface RuleReply {
  changes: { path: string; content: string | null }[]
  summary: string
}

/** The JSON reply; paths must stay inside the repo and be rule files. */
export function parseRuleReply(raw: string): RuleReply | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let v: unknown
  try {
    v = JSON.parse(raw.slice(start, end + 1))
  } catch {
    return null
  }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const changes = (Array.isArray(o.changes) ? o.changes : []).flatMap((c) => {
    const x = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>
    const path = typeof x.path === 'string' ? x.path.trim().replace(/^\.\//, '') : ''
    if (path !== 'confluence' && !isRulePath(path)) return []
    const content = typeof x.content === 'string' ? x.content : null
    return [{ path, content }]
  })
  if (!changes.length) return null
  return { changes, summary: typeof o.summary === 'string' ? o.summary.trim().slice(0, 300) : '' }
}

/** Only rule files, only inside the repo. */
export function isRulePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.split('/').includes('..') || /^[a-z]:/i.test(path)) return false
  return /(^|\/)\.cursor\/rules\/[^/]+\.mdc$/.test(path) || /(^|\/)AGENTS\.md$/.test(path) || /^\.agents\/rules\/[^/]+\.md$/.test(path)
}

/** A reply turned into the file changes the suggestion shows; files it leaves as they are drop out. */
export function patchesFrom(reply: RuleReply, read: (path: string) => string | null): RulePatch[] {
  const out: RulePatch[] = []
  for (const c of reply.changes) {
    if (out.some((p) => p.path === c.path)) continue
    const before = read(c.path)
    const after = c.content === null ? null : c.content.endsWith('\n') ? c.content : `${c.content}\n`
    if (before === after || (before === null && after === null)) continue
    out.push({ path: c.path, before, after })
  }
  return out
}

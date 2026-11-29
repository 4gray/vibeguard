import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AcceptanceCriterion, AgentRiskFactor, JiraIssue, PrComment, PullRequest, RepoRule, RuleResult, DiffStat, UiLanguage } from '@shared/types'
import { AgentError } from './errors'
import { sanitizeDrafts, FOLLOW_UP_LIMITS } from '@shared/domain/followups'
import type { FollowUpDraft } from '@shared/types'

/** Caps that keep one assessment inside a predictable token budget. */
export const LIMITS = {
  ruleBody: 1_200,
  rulesTotal: 24_000,
  patch: 60_000,
  comments: 20,
  commentBody: 600,
  description: 3_000,
  riskFactors: 3,
  riskPoints: 20,
  summary: 400,
  evidence: 200,
  acceptance: 12,
  note: 160
}

/** Same rules → same hash, whatever order the loader returned them in. */
export function rulesHash(rules: RepoRule[]): string {
  const h = createHash('sha1')
  for (const r of [...rules].sort((a, b) => a.id.localeCompare(b.id))) h.update(`${r.id}\0${r.body}\0${r.source.path}\n`)
  return h.digest('hex').slice(0, 12)
}

export const LANGUAGE_NAME: Record<UiLanguage, string> = { en: 'English', ru: 'Russian' }

export function assessInstructions(language: UiLanguage): string {
  return [
    "You check a pull request against the repository's own rules.",
    'The working folder is a copy of the repository at the PR head commit. You may read files (read, grep, glob, ls); change nothing.',
    'Judge only what this PR changes, not the whole repository.',
    'Reply with ONE JSON object using the schema provided for this assessment, with no Markdown or surrounding text.',
    `Write the summary, evidence and risk texts in ${LANGUAGE_NAME[language]}, short and to the point.`
  ].join('\n')
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}\n…[${s.length - n} more characters cut]` : s
}

export interface AssessPromptInput {
  pr: PullRequest
  diff: DiffStat
  comments: PrComment[]
  rules: RepoRule[]
  /** unified diff from the worktree, when there is a local clone */
  patch: string | null
  /** the PR's Jira issue; its acceptance criteria get a verdict each */
  jira?: JiraIssue | null
}

const LEVEL_NOTE: Record<string, string> = { company: ' (company rule, Confluence)', team: ' (team rule, Confluence)' }

/** Marker the mock SDK (and tests) use to tell an assessment prompt from a chat message. */
export const RESPONSE_FORMAT_HEADING = '## Response format'

export function buildAssessPrompt(i: AssessPromptInput): string {
  const out: string[] = []
  out.push(`# PR #${i.pr.id}: ${i.pr.title}`)
  out.push(`Branch ${i.pr.sourceBranch} → ${i.pr.destinationBranch}, head ${i.pr.headCommit}`)
  if (i.pr.description.trim()) out.push('', '## Description', clip(i.pr.description.trim(), LIMITS.description))

  out.push('', `## Changed files (+${i.diff.linesAdded} −${i.diff.linesRemoved})`)
  for (const f of i.diff.files.slice(0, 200)) out.push(`- ${f.status} ${f.path} (+${f.linesAdded} −${f.linesRemoved})`)
  if (i.diff.files.length > 200) out.push(`- … ${i.diff.files.length - 200} more`)

  if (i.patch) out.push('', '## Diff', '```diff', clip(i.patch, LIMITS.patch), '```')
  else out.push('', 'No full diff available: read the changed files in the working folder.')

  const open = i.comments.filter((c) => !c.deleted && !c.resolved).slice(0, LIMITS.comments)
  if (open.length) {
    out.push('', '## Open review comments (context, not rules)')
    for (const c of open) {
      const where = c.inline ? ` [${c.inline.path}${c.inline.line ? `:${c.inline.line}` : ''}]` : ''
      out.push(`- ${c.author.displayName}${where}: ${clip(c.body.replace(/\s+/g, ' '), LIMITS.commentBody)}`)
    }
  }

  const ac = (i.jira?.acceptance ?? []).slice(0, LIMITS.acceptance)
  if (i.jira) {
    out.push('', `## Jira ${i.jira.key}: ${i.jira.summary}`, `Status: ${i.jira.status}`)
    if (ac.length) {
      out.push('Acceptance criteria:')
      ac.forEach((c, n) => out.push(`- id=ac${n + 1} · ${c}`))
    }
  }

  out.push('', '## Rules')
  let used = 0
  for (const r of i.rules) {
    const body = clip(r.body.trim(), LIMITS.ruleBody)
    used += body.length
    const scope = r.globs?.length ? ` (files: ${r.globs.join(', ')})` : ''
    out.push(`### id=${r.id} · ${r.title}${scope}${LEVEL_NOTE[r.level ?? 'repo'] ?? ''}`, `Source: ${r.source.path}`)
    if (used <= LIMITS.rulesTotal && body !== r.title) out.push(body)
    out.push('')
  }

  out.push(
    RESPONSE_FORMAT_HEADING,
    'Return JSON of exactly this shape:',
    '{"summary": "1–2 sentences: what matters for merging",',
    ' "rules": [{"id": "<rule id>", "verdict": "pass" | "warn" | "fail", "evidence": "file:line  snippet (for warn/fail)"}],',
    ` "riskFactors": [{"points": <integer from -${LIMITS.riskPoints} to ${LIMITS.riskPoints}>, "text": "why this PR is riskier or safer"}],` +
      (ac.length ? '\n "acceptance": [{"id": "ac1", "met": true | false, "note": "what is missing (when not met)"}],' : ''),
    ' "followUps": [{"title": "imperative, under 80 characters", "body": "why it matters, 1–3 sentences", "category": "bugfix" | "optimization" | "refactor" | "tests" | "security" | "style" | "docs", "priority": 0 | 1 | 2 | 3, "where": ["path:line"], "done": ["check that says it is done"]}]}',
    '',
    '- A verdict for EVERY rule in the list; copy the id as is.',
    ...(ac.length ? ['- acceptance: one entry per criterion id. met only when this PR (or the code it builds on) clearly does it.'] : []),
    '- Company and team rules are general documents (ADRs, guidelines): pass when nothing in them applies to these changes.',
    '- pass: the rule holds or does not apply to these changes. warn: doubtful. fail: clearly broken by this PR.',
    '- warn and fail only with evidence from the diff.',
    `- riskFactors: up to ${LIMITS.riskFactors} factors not already in the facts above (diff size, migrations and Bugbot are counted). An empty array is fine.`,
    `- followUps: up to ${FOLLOW_UP_LIMITS.perAssessment} things worth doing that this PR does NOT need to merge: bugs nearby, missing tests, slow code, unclear docs. Not rule violations (those are verdicts) and not what reviewers already asked for. Priority 0 = a production bug, 1 = soon, 2 = normal, 3 = some day. An empty array is fine and usual.`
  )
  return out.join('\n')
}

const Output = z.object({
  summary: z.string().default(''),
  rules: z
    .array(
      z.object({
        id: z.string(),
        verdict: z.enum(['pass', 'warn', 'fail']),
        evidence: z.string().optional().nullable()
      })
    )
    .default([]),
  riskFactors: z
    .array(z.object({ points: z.number(), text: z.string() }))
    .default([]),
  acceptance: z
    .array(z.object({ id: z.string(), met: z.boolean(), note: z.string().optional().nullable() }))
    .default([]),
  // validated loosely: a bad follow-up is dropped, it never fails the assessment
  followUps: z.array(z.unknown()).optional().nullable()
})

/** Pulls the JSON object out of a reply that may still wrap it in a ```json fence or a sentence. */
export function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  const body = fenced?.[1] ?? text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end <= start) throw new AgentError('cursor-bad-output', 'no JSON object in reply')
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch (e) {
    throw new AgentError('cursor-bad-output', e instanceof Error ? e.message : String(e))
  }
}

export interface ParsedAssessment {
  summary: string
  rules: RuleResult[]
  riskFactors: AgentRiskFactor[]
  acceptance: AcceptanceCriterion[]
  followUps: FollowUpDraft[]
  missingVerdicts: number
}

/**
 * Validates the agent's JSON and maps rule ids back to our rules. Unknown ids are dropped;
 * rules without a verdict become warn ("not checked") so nothing silently passes.
 */
const NO_VERDICT: Record<UiLanguage, string> = { en: 'the agent returned no verdict', ru: 'агент не вернул вердикт' }

export function parseAssessment(text: string, rules: RepoRule[], language: UiLanguage = 'en', criteria: string[] = []): ParsedAssessment {
  const parsed = Output.safeParse(extractJson(text))
  if (!parsed.success) throw new AgentError('cursor-bad-output', parsed.error.issues[0]?.message)
  const out = parsed.data
  const byId = new Map(out.rules.map((r) => [r.id.trim(), r]))
  let missing = 0
  const results: RuleResult[] = rules.map((rule) => {
    const v = byId.get(rule.id)
    if (!v) {
      missing++
      return { title: rule.title, verdict: 'warn', source: rule.source.path, level: rule.level ?? 'repo', ...(rule.url ? { url: rule.url } : {}), evidence: NO_VERDICT[language] }
    }
    const evidence = v.evidence?.trim()
    return {
      title: rule.title,
      verdict: v.verdict,
      source: rule.source.path,
      level: rule.level ?? 'repo',
      ...(rule.url ? { url: rule.url } : {}),
      ...(evidence && v.verdict !== 'pass' ? { evidence: evidence.slice(0, LIMITS.evidence) } : {})
    }
  })
  const cap = LIMITS.riskPoints
  return {
    summary: out.summary.trim().slice(0, LIMITS.summary),
    rules: results,
    riskFactors: out.riskFactors
      .filter((f) => f.text.trim() && Number.isFinite(f.points) && Math.round(f.points) !== 0)
      .slice(0, LIMITS.riskFactors)
      .map((f) => ({ points: Math.max(-cap, Math.min(cap, Math.round(f.points))), text: f.text.trim() })),
    acceptance: criteria.slice(0, LIMITS.acceptance).map((c, n) => {
      const v = out.acceptance.find((a) => a.id.trim() === `ac${n + 1}`)
      if (!v) return { text: c, met: false, note: NO_VERDICT[language] }
      const note = v.note?.trim()
      return { text: c, met: v.met, ...(note && !v.met ? { note: note.slice(0, LIMITS.note) } : {}) }
    }),
    followUps: sanitizeDrafts(out.followUps ?? []),
    missingVerdicts: missing
  }
}

export const REPAIR_PROMPT =
  'The previous reply did not parse as JSON of the schema. Return only the JSON object {"summary","rules","riskFactors","acceptance","followUps"} with no text around it.'

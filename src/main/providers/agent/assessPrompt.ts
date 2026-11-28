import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AgentRiskFactor, PrComment, PullRequest, RepoRule, RuleResult, DiffStat } from '@shared/types'
import { AgentError } from './errors'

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
  evidence: 200
}

/** Same rules → same hash, whatever order the loader returned them in. */
export function rulesHash(rules: RepoRule[]): string {
  const h = createHash('sha1')
  for (const r of [...rules].sort((a, b) => a.id.localeCompare(b.id))) h.update(`${r.id}\0${r.body}\0${r.source.path}\n`)
  return h.digest('hex').slice(0, 12)
}

export const ASSESS_SYSTEM_PROMPT = [
  'Ты проверяешь pull request на соответствие правилам репозитория.',
  'Рабочая папка — копия репозитория на head-коммите PR. Можно читать файлы (read, grep, glob, ls), но ничего не меняй.',
  'Проверяй только изменения этого PR, а не весь репозиторий.',
  'Ответь ОДНИМ JSON-объектом без Markdown и без текста вокруг. Схема в сообщении пользователя.',
  'Пиши summary и тексты по-русски, коротко и по делу.'
].join('\n')

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}\n…[обрезано ${s.length - n} символов]` : s
}

export interface AssessPromptInput {
  pr: PullRequest
  diff: DiffStat
  comments: PrComment[]
  rules: RepoRule[]
  /** unified diff from the worktree, when there is a local clone */
  patch: string | null
}

export function buildAssessPrompt(i: AssessPromptInput): string {
  const out: string[] = []
  out.push(`# PR #${i.pr.id}: ${i.pr.title}`)
  out.push(`Ветка ${i.pr.sourceBranch} → ${i.pr.destinationBranch}, head ${i.pr.headCommit}`)
  if (i.pr.description.trim()) out.push('', '## Описание', clip(i.pr.description.trim(), LIMITS.description))

  out.push('', `## Изменённые файлы (+${i.diff.linesAdded} −${i.diff.linesRemoved})`)
  for (const f of i.diff.files.slice(0, 200)) out.push(`- ${f.status} ${f.path} (+${f.linesAdded} −${f.linesRemoved})`)
  if (i.diff.files.length > 200) out.push(`- … ещё ${i.diff.files.length - 200}`)

  if (i.patch) out.push('', '## Дифф', '```diff', clip(i.patch, LIMITS.patch), '```')
  else out.push('', 'Полного диффа нет: смотри изменённые файлы в рабочей папке.')

  const open = i.comments.filter((c) => !c.deleted && !c.resolved).slice(0, LIMITS.comments)
  if (open.length) {
    out.push('', '## Открытые комментарии ревью (контекст, не правила)')
    for (const c of open) {
      const where = c.inline ? ` [${c.inline.path}${c.inline.line ? `:${c.inline.line}` : ''}]` : ''
      out.push(`- ${c.author.displayName}${where}: ${clip(c.body.replace(/\s+/g, ' '), LIMITS.commentBody)}`)
    }
  }

  out.push('', '## Правила')
  let used = 0
  for (const r of i.rules) {
    const body = clip(r.body.trim(), LIMITS.ruleBody)
    used += body.length
    const scope = r.globs?.length ? ` (файлы: ${r.globs.join(', ')})` : ''
    out.push(`### id=${r.id} · ${r.title}${scope}`, `Источник: ${r.source.path}`)
    if (used <= LIMITS.rulesTotal && body !== r.title) out.push(body)
    out.push('')
  }

  out.push(
    '## Формат ответа',
    'Верни JSON строго такого вида:',
    '{"summary": "1–2 предложения: главное для мержа",',
    ' "rules": [{"id": "<id правила>", "verdict": "pass" | "warn" | "fail", "evidence": "файл:строка  фрагмент (для warn/fail)"}],',
    ` "riskFactors": [{"points": <целое от -${LIMITS.riskPoints} до ${LIMITS.riskPoints}>, "text": "почему этот PR рискованнее или безопаснее"}]}`,
    '',
    `- Вердикт для КАЖДОГО правила из списка, id копируй как есть.`,
    '- pass: правило соблюдено или к изменениям не относится. warn: сомнительно. fail: явно нарушено в этом PR.',
    '- fail и warn только с evidence из диффа.',
    `- riskFactors: до ${LIMITS.riskFactors} факторов, которых нет в фактах выше (размер диффа, миграции и Bugbot уже учтены). Можно пустой массив.`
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
    .default([])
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
  missingVerdicts: number
}

/**
 * Validates the agent's JSON and maps rule ids back to our rules. Unknown ids are dropped;
 * rules without a verdict become warn ("not checked") so nothing silently passes.
 */
export function parseAssessment(text: string, rules: RepoRule[]): ParsedAssessment {
  const parsed = Output.safeParse(extractJson(text))
  if (!parsed.success) throw new AgentError('cursor-bad-output', parsed.error.issues[0]?.message)
  const out = parsed.data
  const byId = new Map(out.rules.map((r) => [r.id.trim(), r]))
  let missing = 0
  const results: RuleResult[] = rules.map((rule) => {
    const v = byId.get(rule.id)
    if (!v) {
      missing++
      return { title: rule.title, verdict: 'warn', source: rule.source.path, level: 'repo', evidence: 'агент не вернул вердикт' }
    }
    const evidence = v.evidence?.trim()
    return {
      title: rule.title,
      verdict: v.verdict,
      source: rule.source.path,
      level: 'repo',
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
    missingVerdicts: missing
  }
}

export const REPAIR_PROMPT =
  'Предыдущий ответ не разобрался как JSON по схеме. Верни только JSON-объект {"summary","rules","riskFactors"} без какого-либо текста вокруг.'

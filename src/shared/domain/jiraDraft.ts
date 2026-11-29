import type { FollowUp, FollowUpCategory, JiraDraft, JiraFieldInfo, JiraProjectMeta, RepoSettings } from '../types'

/** P0…P3 → Jira's default priority scheme; used only when the project has that name. */
export const JIRA_PRIORITY: readonly string[] = ['Highest', 'High', 'Medium', 'Low']

/** Fields the draft fills itself; anything else that is required shows up in the form. */
const HANDLED = new Set(['project', 'issuetype', 'summary', 'description', 'priority', 'labels', 'parent', 'reporter'])

export const JIRA_LIMITS = { summary: 255, description: 30_000, label: 255 }

/** "PAY-\\d+" → "PAY"; a pattern without a literal prefix gives nothing. */
export function projectFromPattern(pattern: string): string | null {
  const m = /^\^?([A-Z][A-Z0-9]+)-/.exec(pattern)
  return m ? (m[1] as string) : null
}

export function defaultProject(settings: Pick<RepoSettings, 'jiraCreate' | 'jiraKeyPattern'>, prJiraKey?: string | null): string {
  return settings.jiraCreate?.project?.trim().toUpperCase() || prJiraKey?.split('-')[0] || projectFromPattern(settings.jiraKeyPattern) || ''
}

export function issueTypeFor(category: FollowUpCategory, available: string[] = []): string {
  const want = category === 'bugfix' || category === 'security' ? ['Bug', 'Task'] : ['Task', 'Story']
  return want.find((w) => available.some((a) => a.toLowerCase() === w.toLowerCase())) ?? available.find((a) => !/epic|sub-?task/i.test(a)) ?? want[0] as string
}

export interface DraftContext {
  project: string
  repo: string
  pr?: { id: number; title: string; url: string }
  /** the PR's epic, as the ticket's parent */
  epic?: string
  labels?: string[]
  sprint?: boolean
}

function whereLine(w: NonNullable<FollowUp['where']>[number]): string {
  return `\`${w.path}${w.line ? `:${w.line}${w.endLine && w.endLine !== w.line ? `-${w.endLine}` : ''}` : ''}\``
}

/** The draft, from the follow-up alone: no agent, no tokens. */
export function draftFromFollowUp(f: FollowUp, c: DraftContext): JiraDraft {
  const parts: string[] = []
  if (f.body.trim() && f.body.trim() !== f.title.trim()) parts.push(f.body.trim())
  if (f.where?.length) parts.push('## Where', ...f.where.map((w) => `- ${whereLine(w)}`))
  const ctx: string[] = []
  if (c.pr) ctx.push(`Found in ${c.repo} PR #${c.pr.id} "${c.pr.title}": ${c.pr.url}`)
  else ctx.push(`Found in ${c.repo}.`)
  if (f.origin.kind === 'comment' && f.origin.quote) ctx.push(`${f.origin.author ?? 'A reviewer'} wrote: "${f.origin.quote.replace(/\s+/g, ' ').trim()}"`)
  if (f.origin.kind === 'bugbot') ctx.push('Reported by Cursor Bugbot.')
  parts.push('## Context', ...ctx)
  const labels = [...new Set(['vibeguard', f.category, ...(c.labels ?? [])].map((l) => l.trim().replace(/\s+/g, '-')).filter(Boolean))]
  return {
    project: c.project,
    issueType: issueTypeFor(f.category),
    summary: f.title.slice(0, JIRA_LIMITS.summary),
    description: parts.join('\n\n').replace(/\n\n(- )/g, '\n$1').replace(/(## [^\n]+)\n\n/g, '$1\n'),
    acceptance: f.done ?? [],
    priority: JIRA_PRIORITY[f.priority] as string,
    labels,
    ...(c.epic ? { parent: c.epic } : {}),
    sprint: !!c.sprint,
    extra: {}
  }
}

/** Fits a draft to what the project offers: known type and priority, or the closest. */
export function fitDraft(d: JiraDraft, meta: JiraProjectMeta | null): JiraDraft {
  if (!meta) return d
  const out = { ...d }
  if (meta.issueTypes.length && !meta.issueTypes.includes(d.issueType)) {
    out.issueType = meta.issueTypes.find((t) => t.toLowerCase() === d.issueType.toLowerCase()) ?? issueTypeFor(d.labels.includes('bugfix') ? 'bugfix' : 'refactor', meta.issueTypes)
  }
  if (d.priority && meta.priorities.length && !meta.priorities.includes(d.priority)) {
    const p = meta.priorities.find((x) => x.toLowerCase() === d.priority?.toLowerCase())
    if (p) out.priority = p
    else delete out.priority
  }
  if (!meta.fields.some((f) => f.id === 'priority')) delete out.priority
  return out
}

/** Required fields the draft does not fill and the user has not filled yet. */
export function extraFields(meta: JiraProjectMeta | null, acceptanceField?: string): JiraFieldInfo[] {
  if (!meta) return []
  return meta.fields.filter((f) => f.required && !f.hasDefault && !HANDLED.has(f.id) && f.id !== acceptanceField)
}

export function missingRequired(d: JiraDraft, meta: JiraProjectMeta | null, acceptanceField?: string): string[] {
  const out: string[] = []
  if (!d.project.trim()) out.push('project')
  if (!d.summary.trim()) out.push('summary')
  for (const f of extraFields(meta, acceptanceField)) if (!d.extra[f.id]?.trim()) out.push(f.name)
  return out
}

// ---------- Atlassian Document Format ----------

type Adf = Record<string, unknown>

function inline(text: string): Adf[] {
  const out: Adf[] = []
  for (const part of text.split(/(`[^`]+`|https?:\/\/\S+)/g)) {
    if (!part) continue
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) out.push({ type: 'text', text: part.slice(1, -1), marks: [{ type: 'code' }] })
    else if (/^https?:\/\//.test(part)) out.push({ type: 'text', text: part, marks: [{ type: 'link', attrs: { href: part } }] })
    else out.push({ type: 'text', text: part })
  }
  return out
}

function bullets(items: string[]): Adf {
  return { type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [{ type: 'paragraph', content: inline(i) }] })) }
}

/** Light Markdown → ADF: headings, bullet lists, paragraphs, `code` and links. */
export function toAdf(md: string): Adf {
  const content: Adf[] = []
  let list: string[] = []
  let para: string[] = []
  const flush = () => {
    if (list.length) content.push(bullets(list))
    if (para.length) content.push({ type: 'paragraph', content: inline(para.join(' ')) })
    list = []
    para = []
  }
  for (const raw of md.split('\n')) {
    const line = raw.trimEnd()
    const h = /^(#{1,4})\s+(.+)$/.exec(line)
    if (!line.trim()) flush()
    else if (h) {
      flush()
      content.push({ type: 'heading', attrs: { level: Math.min(6, (h[1] as string).length + 1) }, content: inline(h[2] as string) })
    } else if (/^\s*[-*]\s+/.test(line)) {
      if (para.length) flush()
      list.push(line.replace(/^\s*[-*]\s+/, ''))
    } else {
      if (list.length) flush()
      para.push(line.trim())
    }
  }
  flush()
  return { type: 'doc', version: 1, content }
}

/** The create-issue body. Acceptance goes to its field when the project has it, else a description section. */
export function issueFields(d: JiraDraft, meta: JiraProjectMeta | null, acceptanceField?: string): Record<string, unknown> {
  const inField = !!acceptanceField && !!meta?.fields.some((f) => f.id === acceptanceField)
  const acc = d.acceptance.map((a) => a.trim()).filter(Boolean)
  const description = acc.length && !inField ? `${d.description.trim()}\n\n## Acceptance criteria\n${acc.map((a) => `- ${a}`).join('\n')}` : d.description
  const fields: Record<string, unknown> = {
    project: { key: d.project.trim().toUpperCase() },
    issuetype: { name: d.issueType },
    summary: d.summary.trim().slice(0, JIRA_LIMITS.summary),
    description: toAdf(description.slice(0, JIRA_LIMITS.description))
  }
  if (inField && acc.length) fields[acceptanceField as string] = { type: 'doc', version: 1, content: [bullets(acc)] }
  if (d.priority) fields.priority = { name: d.priority }
  const labels = d.labels.map((l) => l.trim().replace(/\s+/g, '-')).filter(Boolean)
  if (labels.length && (!meta || meta.fields.some((f) => f.id === 'labels'))) fields.labels = labels
  if (d.parent?.trim()) fields.parent = { key: d.parent.trim().toUpperCase() }
  for (const f of extraFields(meta, acceptanceField)) {
    const v = d.extra[f.id]?.trim()
    if (!v) continue
    fields[f.id] = f.kind === 'option' ? { value: v } : f.kind === 'number' ? Number(v) : v
  }
  return fields
}

// ---------- rewrite in the team's style (optional, one agent run) ----------

export interface TicketPromptInput {
  draft: Pick<JiraDraft, 'project' | 'issueType' | 'summary' | 'description' | 'acceptance'>
  /** accepted memories about this project's tickets, e.g. "PAY tickets keep a Definition of done" */
  notes: string[]
}

export const TICKET_NOTES = 8

export function ticketPrompt(i: TicketPromptInput): string {
  const lines = [
    `Rewrite a draft ${i.draft.issueType} for the Jira project ${i.draft.project} so a teammate can pick it up without the PR at hand.`,
    'Use only the draft and the notes below. Do not read or change any files. Keep every file path, PR link and quote.',
    'Keep the language of the draft. Do not invent requirements, numbers or names the draft does not give.',
    'Reply with one JSON object and nothing else: {"summary": string under 120 characters, "description": Markdown with short "## " sections, "acceptance": 1 to 5 checkable criteria as strings}.',
    '',
    '# Draft',
    `Summary: ${i.draft.summary}`,
    '',
    i.draft.description.trim(),
    ...(i.draft.acceptance.length ? ['', 'Acceptance:', ...i.draft.acceptance.map((a) => `- ${a}`)] : [])
  ]
  const notes = i.notes.slice(0, TICKET_NOTES)
  if (notes.length) lines.push('', '# Notes about this team and its tickets', ...notes.map((n) => `- ${n}`))
  return lines.join('\n')
}

export interface TicketRewrite {
  summary: string
  description: string
  acceptance: string[]
}

/** The first JSON object in the reply; null when there is none or it misses the summary. */
export function parseTicket(raw: string): TicketRewrite | null {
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
  const summary = typeof o.summary === 'string' ? o.summary.replace(/\s+/g, ' ').trim() : ''
  if (!summary) return null
  const description = typeof o.description === 'string' ? o.description.trim() : ''
  const acceptance = Array.isArray(o.acceptance) ? o.acceptance.filter((a): a is string => typeof a === 'string' && !!a.trim()).map((a) => a.trim()).slice(0, 8) : []
  return { summary: summary.slice(0, JIRA_LIMITS.summary), description: description.slice(0, JIRA_LIMITS.description), acceptance }
}

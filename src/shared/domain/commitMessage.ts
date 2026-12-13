/**
 * The message "Commit" suggests after Apply: a short subject, what the agent did, and what the
 * change answers (review notes, a follow-up), with the ticket key and a link to the PR.
 */

const SUBJECT = 72

export interface CommitMessageInput {
  request: string
  summary: string
  /** review notes the change fixes, one line each */
  fixes?: readonly string[]
  followUp?: string | null
  jiraKey?: string | null
  prUrl?: string | null
}

function plain(text: string): string {
  return text
    .replace(/\*\*|__/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function firstSentence(text: string): string {
  const t = plain(text)
  const m = /^(.+?[.!?])(\s|$)/.exec(t)
  return (m?.[1] ?? t).replace(/[.!]$/, '')
}

/** Cuts at a word boundary so the subject fits in one line of `git log --oneline`. */
export function clipSubject(text: string, max = SUBJECT): string {
  const t = plain(text)
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`
}

export function commitMessage(i: CommitMessageInput): string {
  const fixes = i.fixes ?? []
  let subject = fixes.length === 1 ? `Fix ${(fixes[0] as string).replace(/ \([^()]*\)$/, '')}` : fixes.length > 1 ? `Fix ${fixes.length} review notes` : firstSentence(i.summary) || plain(i.request)
  if (!subject) subject = 'Apply the change from VibeGuard'
  const key = i.jiraKey && !subject.includes(i.jiraKey) ? `${i.jiraKey} ` : ''
  const lines = [clipSubject(`${key}${subject}`), '']
  const summary = plain(i.summary)
  if (summary && summary.replace(/[.!]$/, '') !== subject) lines.push(summary, '')
  if (fixes.length) lines.push(...fixes.map((f) => `- ${f}`), '')
  if (i.followUp) lines.push(`Follow-up: ${plain(i.followUp)}`)
  if (i.prUrl) lines.push(`PR: ${i.prUrl}`)
  return lines.join('\n').trim()
}

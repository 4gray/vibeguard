import type { BugbotNote, PrComment, Severity } from '../types'

const SEVERITY_PATTERNS: RegExp[] = [
  /\b(critical|high|medium|low)\s+severity\b/i,
  /\bseverity\s*[:=]?\s*\**\s*(critical|high|medium|low)\b/i
]

/** Extracts the severity Cursor Bugbot writes into its comment text ("**High Severity**", "Severity: medium"). */
export function parseSeverity(text: string): Severity | null {
  for (const re of SEVERITY_PATTERNS) {
    const m = re.exec(text)
    if (m?.[1]) return m[1].toLowerCase() as Severity
  }
  return null
}

/** Title: the "### Bug: …" heading if present, else the first meaningful line. */
export function parseTitle(text: string): string {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('<!--'))
  for (const l of lines) {
    const m = /^#{1,6}\s*(?:bug\s*:\s*)?(.+)$/i.exec(l)
    if (m?.[1]) return clean(m[1])
  }
  return clean(lines[0] ?? '')
}

function clean(s: string): string {
  return s.replace(/\*\*/g, '').replace(/`/g, '').trim()
}

export function isBugbotAuthor(comment: PrComment, author: string): boolean {
  const a = author.toLowerCase()
  return (
    comment.author.nickname?.toLowerCase() === a ||
    comment.author.displayName.toLowerCase() === a ||
    comment.author.id.toLowerCase() === a
  )
}

/**
 * Turns Bugbot's root comments into notes. Replies, deleted comments and
 * summary comments without a severity ("found no bugs") are not notes.
 */
export function extractBugbotNotes(comments: readonly PrComment[], author: string): BugbotNote[] {
  return comments
    .filter((c) => !c.deleted && c.parentId === undefined && isBugbotAuthor(c, author))
    .map((c) => ({
      commentId: c.id,
      severity: parseSeverity(c.body),
      title: parseTitle(c.body),
      path: c.inline?.path,
      line: c.inline?.line,
      open: !c.resolved
    }))
    .filter((n) => n.severity !== null)
}

export function hasBugbotReviewed(comments: readonly PrComment[], author: string): boolean {
  return comments.some((c) => !c.deleted && isBugbotAuthor(c, author))
}

const RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 }

export function worstSeverity(severities: readonly (Severity | null)[]): Severity | null {
  let worst: Severity | null = null
  for (const s of severities) if (s && (!worst || RANK[s] > RANK[worst])) worst = s
  return worst
}

export function countBySeverity(notes: readonly BugbotNote[]): Partial<Record<Severity, number>> {
  const out: Partial<Record<Severity, number>> = {}
  for (const n of notes) if (n.open && n.severity) out[n.severity] = (out[n.severity] ?? 0) + 1
  return out
}

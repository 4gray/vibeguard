import type { ConfluenceSource } from '../types'

/** "ENG", "ENG/label:adr" or "label:adr" → source; null when there is no space. */
export function parseConfluenceRef(ref: string | undefined): ConfluenceSource | null {
  const s = (ref ?? '').trim()
  const m = /^([A-Za-z0-9_~-]+)(?:\s*\/\s*label:\s*([\w.-]+))?$/.exec(s)
  if (!m) return null
  return { space: m[1] as string, ...(m[2] ? { label: m[2] } : {}) }
}

export function formatConfluenceRef(src: ConfluenceSource): string {
  return src.label ? `${src.space}/label:${src.label}` : src.space
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…' }

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(n) ? String.fromCodePoint(n) : all
    }
    return ENTITIES[e.toLowerCase()] ?? all
  })
}

function tidy(s: string): string {
  return s
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Confluence storage format (XHTML) → plain text with "# " headings and "- " list items. */
export function storageToText(html: string): string {
  const s = html
    .replace(/<ac:structured-macro[^>]*ac:name="(?:toc|children|jira|anchor)"[\s\S]*?<\/ac:structured-macro>/g, '')
    .replace(/<ac:parameter[\s\S]*?<\/ac:parameter>/g, '')
    .replace(/<li[^>]*>\s*<p[^>]*>/gi, '<li>')
    .replace(/<\/p>\s*<\/li>/gi, '</li>')
    .replace(/<\/(?:ul|ol)>/gi, '\n\n')
    .replace(/<h[1-6][^>]*>/gi, '\n\n# ')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<ac:task-body[^>]*>/gi, '\n- ')
    .replace(/<(?:br)\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|tr|table|ul|ol|pre|blockquote)>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' | ')
    .replace(/<[^>]+>/g, '')
  return tidy(decode(s))
}

interface AdfNode {
  type?: string
  text?: string
  attrs?: Record<string, unknown>
  content?: AdfNode[]
}

/** Atlassian Document Format (Jira descriptions) → the same plain text shape as storageToText. */
export function adfToText(doc: unknown): string {
  if (typeof doc === 'string') return tidy(doc)
  const out: string[] = []
  const walk = (n: AdfNode, depth: number): string => {
    const kids = (n.content ?? []).map((c) => walk(c, depth + (n.type === 'bulletList' || n.type === 'orderedList' ? 1 : 0))).join('')
    switch (n.type) {
      case 'text':
        return n.text ?? ''
      case 'hardBreak':
        return '\n'
      case 'mention':
      case 'emoji':
        return String(n.attrs?.text ?? '')
      case 'inlineCard':
        return String(n.attrs?.url ?? '')
      case 'heading':
        return `\n\n# ${kids.trim()}\n`
      case 'paragraph':
        return `${kids}\n`
      case 'listItem':
      case 'taskItem':
        return `\n${'  '.repeat(Math.max(0, depth - 1))}- ${kids.trim()}`
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return `${kids}\n`
      case 'codeBlock':
        return `\n${kids}\n`
      default:
        return kids
    }
  }
  if (doc && typeof doc === 'object') out.push(walk(doc as AdfNode, 0))
  return tidy(out.join(''))
}

const AC_HEADING = /^(?:#+\s*|\*\*)?\s*(acceptance criteria|acceptance|definition of done|критерии при[её]мки|критерии готовности|AC)(?=[\s:*]*$)[\s:*]*$/i

/**
 * The items of the "Acceptance criteria" section: list items (or plain lines) after that
 * heading, up to the next heading. Capped so one ticket cannot flood the prompt.
 */
export function acceptanceFrom(text: string, max = 12): string[] {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => AC_HEADING.test(l.trim()))
  if (start < 0) return []
  const out: string[] = []
  for (const raw of lines.slice(start + 1)) {
    const l = raw.trim()
    if (!l) continue
    if (/^#+\s/.test(l)) break
    const item = l.replace(/^(?:[-*•]|\d+[.)]|\[[ xX]?\])\s*/, '').replace(/^\[[ xX]?\]\s*/, '').trim()
    if (item) out.push(item.length > 300 ? `${item.slice(0, 299)}…` : item)
    if (out.length >= max) break
  }
  return out
}

/** ADRs put the decision mid-page; move a "Decision" section to the front so a clipped body keeps it. */
export function decisionFirst(text: string): string {
  const lines = text.split('\n')
  const i = lines.findIndex((l) => /^#+\s*(decision|решение)\b/i.test(l.trim()))
  if (i <= 0) return text
  let j = lines.findIndex((l, k) => k > i && /^#+\s/.test(l.trim()))
  if (j < 0) j = lines.length
  return [...lines.slice(i, j), '', ...lines.slice(0, i), ...lines.slice(j)].join('\n').trim()
}

import type { SelfCheckNote, SelfCheckReport, SelfCheckResult } from '@shared/types'
import { SELF_CHECK_GROUPS } from '@shared/types'
import { countByStatus } from '@shared/domain/selfCheck'
import type { Strings } from '../i18n/ru'

/** One note in the given language; a key the strings do not know shows as itself, so nothing is lost. */
export function noteText(s: Strings, n: SelfCheckNote): string {
  const f = s.selfCheck.notes[n.key]
  return f ? f(n.p ?? {}) : `${n.key}${n.p ? ` ${JSON.stringify(n.p)}` : ''}`
}

export function rowTitle(s: Strings, r: SelfCheckResult): string {
  return s.selfCheck.codes[r.code] ?? r.code
}

/** "1 failed · 3 to look at · 28 fine", leaving out statuses nobody got except "fine" */
export function summaryText(s: Strings, r: Pick<SelfCheckReport, 'results'>): string {
  const c = countByStatus(r.results)
  return SUMMARY_ORDER.filter((k) => k === 'ok' || c[k] > 0)
    .map((k) => s.selfCheck.count[k](c[k]))
    .join(' · ')
}

const SUMMARY_ORDER = ['fail', 'warn', 'ok', 'skip'] as const

const MARK = { ok: 'ok', warn: 'LOOK', fail: 'FAIL', skip: 'skip' } as const
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ')

/**
 * The report to paste back into the project: always English (whatever the UI language), and
 * built only from counts, codes and field names, so it carries nothing private.
 */
export function reportMarkdown(r: SelfCheckReport, s: Strings): string {
  const lines = [
    '# VibeGuard self-check',
    '',
    `${r.finishedAt ?? r.startedAt} · ${r.demo ? 'demo mode' : 'real mode'} · agent run ${r.agentRun ? 'included' : 'not included'}`,
    Object.entries(r.env)
      .map(([k, v]) => `${k} ${v}`)
      .join(' · '),
    '',
    `**${summaryText(s, r)}**`
  ]
  for (const g of SELF_CHECK_GROUPS) {
    const rows = r.results.filter((x) => x.group === g)
    if (!rows.length) continue
    lines.push('', `## ${s.selfCheck.groups[g]}`, '', '| | Check | Found | ms |', '|---|---|---|---|')
    for (const x of rows) {
      const found = [...x.notes.map((n) => noteText(s, n)), ...(x.hint ? [`→ ${noteText(s, x.hint)}`] : [])].join('; ')
      lines.push(`| ${MARK[x.status]} | ${cell(rowTitle(s, x))}${x.subject ? ` · \`${x.subject}\`` : ''} | ${cell(found)} | ${x.ms} |`)
    }
  }
  if (r.shapes.length) {
    lines.push('', '## Response shapes', '', '| Endpoint | Field | Issue | Items |', '|---|---|---|---|')
    for (const i of r.shapes) {
      const issue = i.kind === 'missing' ? 'missing' : `unknown value ${(i.values ?? []).join(', ')}`
      lines.push(`| ${i.endpoint} | \`${i.field}\` | ${cell(issue)} | ${i.seen}/${i.of} |`)
    }
  }
  if (r.calls.length) {
    lines.push('', '## Bitbucket calls', '', '| Endpoint | HTTP | Calls |', '|---|---|---|')
    for (const x of r.calls) lines.push(`| ${x.endpoint} | ${x.status} | ${x.count} |`)
  }
  return lines.join('\n') + '\n'
}

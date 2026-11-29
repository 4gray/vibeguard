import { describe, expect, it } from 'vitest'
import type { SelfCheckReport } from '@shared/types'
import { en } from '../i18n/en'
import { ru } from '../i18n/ru'
import { noteText, reportMarkdown } from './selfCheckReport'
// the checks' source, to find every note key they can write
import src from '../../../main/selfCheck.ts?raw'

describe('self-check strings and report', () => {
  it('words every note the checks can write, in both languages', () => {
    const keys = [...new Set([...src.matchAll(/note\('([A-Za-z]+)'/g)].map((m) => m[1] as string))]
    const ternary = [...src.matchAll(/note\([^)]*\? '([A-Za-z]+)' : '([A-Za-z]+)'/g)].flatMap((m) => [m[1] as string, m[2] as string])
    const all = [...new Set([...keys, ...ternary])]
    expect(all.length).toBeGreaterThan(80)
    expect(all.filter((k) => !en.selfCheck.notes[k])).toEqual([])
    expect(all.filter((k) => !ru.selfCheck.notes[k])).toEqual([])
    expect(Object.keys(ru.selfCheck.notes).sort()).toEqual(Object.keys(en.selfCheck.notes).sort())
  })

  it('writes an English Markdown report with the rows, shapes and calls', () => {
    const r: SelfCheckReport = {
      startedAt: '2026-11-29T10:00:00.000Z',
      finishedAt: '2026-11-29T10:00:30.000Z',
      demo: false,
      agentRun: false,
      env: { app: '0.9.0', os: 'darwin 15.1' },
      results: [
        { id: 'bb-auth', group: 'bitbucket', code: 'bb-auth', status: 'ok', notes: [{ key: 'signedIn' }], ms: 120 },
        {
          id: 'bb-merge:pay',
          group: 'bitbucket',
          code: 'bb-merge',
          subject: 'pay',
          status: 'warn',
          notes: [{ key: 'mergeRead', p: { approvals: 0, conflicts: 0 } }],
          hint: { key: 'restrictionsHint' },
          ms: 300
        },
        { id: 'x', group: 'app', code: 'app-mode', status: 'ok', notes: [{ key: 'brandNew', p: { a: 1 } }], ms: 0 }
      ],
      shapes: [{ endpoint: 'pipelines', field: 'state.name', kind: 'unknown-value', seen: 2, of: 9, values: ['QUEUED'] }],
      calls: [{ endpoint: '/repositories/:ws/:repo/branch-restrictions', status: 403, count: 1 }]
    }
    const md = reportMarkdown(r, en)
    expect(md).toContain('**1 to look at · 2 fine**')
    expect(md).toContain('| LOOK | Merge checks · `pay` | 0 approvals required, 0 files in conflict; → Reading them needs repo admin.')
    expect(md).toContain('| pipelines | `state.name` | unknown value QUEUED | 2/9 |')
    expect(md).toContain('| /repositories/:ws/:repo/branch-restrictions | 403 | 1 |')
    // a note this build does not know still shows its key
    expect(noteText(en, { key: 'brandNew', p: { a: 1 } })).toBe('brandNew {"a":1}')
  })
})

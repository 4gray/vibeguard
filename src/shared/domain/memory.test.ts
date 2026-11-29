import { describe, expect, it } from 'vitest'
import type { FollowUp, Memory } from '../types'
import {
  findSame,
  memoryHash,
  memoryKey,
  memoryPromptSection,
  memoryUse,
  parseLearned,
  parseRemember,
  preferenceCandidates,
  selectMemories
} from './memory'

function mem(p: Partial<Memory> & { text: string }): Memory {
  const base = { scope: 'repo' as const, repoId: 'acme/pay', ...p }
  return {
    id: p.id ?? `m-${p.text}`,
    kind: 'convention',
    status: 'active',
    source: 'learned',
    evidence: [],
    uses: 0,
    createdOn: '2026-11-01T00:00:00Z',
    updatedOn: '2026-11-01T00:00:00Z',
    ...base,
    dedupeKey: memoryKey(base)
  } as Memory
}

describe('memory', () => {
  it('reads "remember" in English and Russian, for a repo or for all', () => {
    expect(parseRemember('remember: Money is never a number')).toEqual({ text: 'Money is never a number', scope: 'repo' })
    expect(parseRemember('Please remember that we squash merges')).toEqual({ text: 'We squash merges', scope: 'repo' })
    expect(parseRemember('запомни: для всех репозиториев: пишем тесты рядом с кодом')).toEqual({ text: 'Пишем тесты рядом с кодом', scope: 'user' })
    expect(parseRemember('Запомни, что миграции обратимы')).toEqual({ text: 'Миграции обратимы', scope: 'repo' })
    expect(parseRemember('do you remember why we did this?')).toBeNull()
    expect(parseRemember('remember:')).toBeNull()
  })

  it('picks active memories by repo, files and Jira project, most used first', () => {
    const list = [
      mem({ text: 'a', uses: 1 }),
      mem({ text: 'b', uses: 5 }),
      mem({ text: 'other repo', repoId: 'acme/web' }),
      mem({ text: 'everywhere', scope: 'user', uses: 2 }),
      mem({ text: 'api only', globs: ['src/api/**'] }),
      mem({ text: 'pay tickets', jiraProject: 'PAY' }),
      mem({ text: 'proposed', status: 'proposed' })
    ]
    const ctx = { repoId: 'acme/pay', paths: ['src/refunds/x.ts'], jiraKey: 'PAY-12' }
    expect(selectMemories(list, ctx).map((m) => m.text)).toEqual(['b', 'everywhere', 'a', 'pay tickets'])
    expect(selectMemories(list, { ...ctx, paths: ['src/api/r.ts'], jiraKey: 'WEB-1' }).map((m) => m.text)).toContain('api only')
    expect(selectMemories(list, { ...ctx, jiraKey: 'WEB-1' }).map((m) => m.text)).not.toContain('pay tickets')
  })

  it('treats near-equal wording as the same memory', () => {
    const list = [mem({ text: 'New endpoints need a contract test in test/contract' })]
    expect(findSame(list, { scope: 'repo', repoId: 'acme/pay', text: 'New endpoints need a contract test' })).toBeDefined()
    expect(findSame(list, { scope: 'repo', repoId: 'acme/web', text: 'New endpoints need a contract test' })).toBeUndefined()
    expect(findSame(list, { scope: 'repo', repoId: 'acme/pay', text: 'Commit messages start with the Jira key' })).toBeUndefined()
  })

  it('writes notes with short ids and maps the used ones back', () => {
    const list = [mem({ id: 'x1', text: 'first' }), mem({ id: 'x2', text: 'second' })]
    expect(memoryPromptSection(list)).toContain('- id=n2 · second')
    expect(memoryPromptSection([])).toBe('')
    expect(memoryUse(list, ['n2', 'n9'])).toMatchObject({ sent: ['x1', 'x2'], used: ['x2'] })
    expect(memoryHash(list)).toBe(memoryHash([...list].reverse()))
    expect(memoryHash(list)).not.toBe(memoryHash([list[0] as Memory]))
  })

  it('keeps only learned entries that cite real comments', () => {
    const raw = JSON.stringify({
      memories: [
        { text: 'Reviewers ask for a contract test', kind: 'reviewer', scope: 'repo', evidence: ['c1', 'c9'] },
        { text: 'No evidence at all here', kind: 'convention', evidence: ['c7'] },
        { text: 'short', evidence: ['c1'] },
        { text: 'Tickets list a Definition of done', kind: 'requirement', jiraProject: 'PAY', scope: 'nonsense', evidence: ['j1'] }
      ]
    })
    expect(parseLearned(`Here: ${raw}`, new Set(['c1', 'j1']))).toEqual([
      { text: 'Reviewers ask for a contract test', kind: 'reviewer', scope: 'repo', evidence: ['c1'] },
      { text: 'Tickets list a Definition of done', kind: 'requirement', scope: 'repo', jiraProject: 'PAY', evidence: ['j1'] }
    ])
    expect(parseLearned('not json', new Set())).toEqual([])
  })

  it('notices a category the user keeps dismissing, and where', () => {
    const fu = (n: number, status: FollowUp['status'], path: string, category: FollowUp['category'] = 'style'): FollowUp =>
      ({
        id: `f${n}`,
        repoId: 'acme/pay',
        title: `t${n}`,
        body: '',
        category,
        priority: 3,
        status,
        origin: { kind: 'assessment' },
        where: [{ path }],
        dedupeKey: `k${n}`,
        createdOn: '',
        updatedOn: `2026-11-0${n}T00:00:00Z`
      }) as FollowUp
    const two = [fu(1, 'dismissed', 'test/a.test.ts'), fu(2, 'dismissed', 'src/b.test.ts')]
    expect(preferenceCandidates(two)).toEqual([])
    const three = [...two, fu(3, 'dismissed', 'test/c.ts'), fu(4, 'done', 'src/x.ts', 'tests')]
    const [c] = preferenceCandidates(three)
    expect(c).toMatchObject({ category: 'style', dismissed: 3, globs: ['**/*.test.*', '**/test/**'] })
    expect(c?.evidence).toHaveLength(3)
    // one kept out of four: not "always"
    expect(preferenceCandidates([...three, fu(5, 'queued', 'src/y.ts'), fu(6, 'done', 'src/z.ts')])).toEqual([])
  })
})

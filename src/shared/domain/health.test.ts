import { describe, expect, it } from 'vitest'
import type { PipelineRun, PrFlow } from '../types'
import { autoInbox, freeChecks, hasTestNear, hotspotsOf, isEnvFile, isQuickWin, uncoveredFolders, type RepoFacts } from './health'

const NOW = Date.parse('2026-11-29T12:00:00Z')
const DAY = 86_400_000

const facts = (over: Partial<RepoFacts> = {}): RepoFacts => ({
  head: 'abc',
  files: [
    { path: 'src/a/big.ts', lines: 500 },
    { path: 'src/a/small.ts', lines: 20 },
    { path: 'src/a/small.test.ts', lines: 30 },
    { path: 'src/b/x.py', lines: 100 },
    { path: 'pnpm-lock.yaml', lines: 9000 }
  ],
  churn: { 'src/a/big.ts': 10, 'src/a/small.ts': 12, 'src/a/small.test.ts': 9, 'src/b/x.py': 7, 'pnpm-lock.yaml': 40 },
  envFiles: [],
  secrets: [],
  todos: [],
  ...over
})

describe('free health checks', () => {
  it('knows env files and tests', () => {
    expect(['.env', 'deploy/.env.production', 'staging.env'].map(isEnvFile)).toEqual([true, true, true])
    expect(['.env.example', 'env.ts', '.envrc.sample'].map(isEnvFile)).toEqual([false, false, false])
    expect(hasTestNear('src/a/small.ts', ['src/a/small.test.ts'])).toBe(true)
    expect(hasTestNear('src/a/big.ts', ['src/a/small.test.ts'])).toBe(false)
  })

  it('ranks hot files by changes × size and leaves out tests and lock files', () => {
    expect(hotspotsOf(facts()).map((h) => [h.path, h.tested])).toEqual([
      ['src/a/big.ts', false],
      ['src/b/x.py', false],
      ['src/a/small.ts', true]
    ])
  })

  it('finds folders no rule glob covers', () => {
    expect(uncoveredFolders(facts(), [{ globs: ['src/a/**'] }])).toEqual([{ folder: 'src/b', changes: 7 }])
    expect(uncoveredFolders(facts(), [{ globs: ['src/**'] }])).toEqual([])
  })

  it('turns facts, runs and Bugbot notes into prioritised findings', () => {
    const run = (id: string, commit: string, failed: boolean): PipelineRun => ({
      id, build: Number(id), branch: 'b', commit, status: failed ? 'failed' : 'passed', createdOn: new Date(NOW - DAY + Number(id) * 60_000).toISOString(),
      steps: [{ name: 'e2e', status: failed ? 'failed' : 'passed' }]
    })
    const flow = (id: number): PrFlow => ({
      key: `r#${id}`, id, title: '', author: { id: 'a', displayName: 'A' }, state: 'MERGED', branch: 'b', destination: 'main', createdOn: '', lines: 1, files: 1,
      pushesAfterReview: 0, reviewers: [], bugbot: [{ severity: 'medium', title: 'x', path: 'src/a/big.ts' }]
    })
    const r = freeChecks({
      repoId: 'r',
      facts: facts({
        secrets: [{ path: 'src/b/x.py', line: 3, kind: 'AWS access key' }],
        envFiles: [{ path: '.env', commit: 'deadbeef00', at: '' }],
        todos: [
          { path: 'src/a/big.ts', line: 4, text: 'TODO: old', at: new Date(NOW - 400 * DAY).toISOString() },
          { path: 'src/a/big.ts', line: 9, text: 'TODO: new', at: new Date(NOW - 10 * DAY).toISOString() }
        ]
      }),
      rules: [{ globs: ['src/a/**'] }],
      flows: [flow(1), flow(2), flow(3)],
      runs: [run('1', 'c1', true), run('2', 'c1', false), run('3', 'c2', true), run('4', 'c2', false)],
      jira: { project: 'PAY', open: 3, highest: 0 },
      language: 'en',
      now: NOW
    })
    expect(r.findings.map((f) => [f.priority, f.lens, f.title])).toEqual([
      [0, 'security', 'Possible credential in src/b/x.py'],
      [1, 'security', '.env is tracked in git'],
      [1, 'bug', 'Flaky pipeline step e2e'],
      [2, 'improvement', 'Add tests next to src/a/big.ts'],
      [2, 'improvement', 'Add tests next to src/b/x.py'],
      [2, 'bug', 'Bugbot keeps flagging src/a/big.ts'],
      [3, 'improvement', 'No rule covers src/b/'],
      [3, 'quick-win', 'Old TODO in big.ts: TODO: old']
    ])
    expect(r.findings.filter(autoInbox)).toHaveLength(3)
    expect(r.checks.map((c) => `${c.id}:${c.status}`)).toEqual([
      'secrets:found', 'env:found', 'hotspots:found', 'uncovered:found', 'todos:found', 'flaky:found', 'bugbot:found', 'jira:found'
    ])
    expect(r.findings.find((f) => f.source === 'bugbot')?.evidence).toBe('#3, #2, #1')
  })

  it('skips the git checks without a clone and Jira without a connection', () => {
    const r = freeChecks({ repoId: 'r', facts: null, rules: [], flows: [], runs: [], jira: null, language: 'ru', now: NOW })
    expect(r.findings).toEqual([])
    expect(r.checks.every((c) => c.status === 'skipped')).toBe(true)
  })

  it('calls a finding a quick win when it is useful and takes an hour', () => {
    expect(isQuickWin({ lens: 'bug', impact: 'high', effort: 'hour' })).toBe(true)
    expect(isQuickWin({ lens: 'bug', impact: 'low', effort: 'hour' })).toBe(false)
    expect(isQuickWin({ lens: 'quick-win', impact: 'low', effort: 'day' })).toBe(true)
  })
})

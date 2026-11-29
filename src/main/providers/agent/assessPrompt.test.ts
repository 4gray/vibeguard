import { describe, expect, it } from 'vitest'
import type { PullRequest, RepoRule } from '@shared/types'
import { classifyAgentError } from './errors'
import { buildAssessPrompt, compactPatch, extractJson, LIMITS, parseAssessment, rulesHash, scopeRules } from './assessPrompt'

const rule = (id: string, title: string, path = '.cursor/rules/db.mdc'): RepoRule => ({
  id,
  title,
  body: `${title}. Rule details.`,
  source: { kind: 'cursor-mdc', path },
  duplicateSources: []
})

const RULES = [rule('r1', 'Migrations are additive only'), rule('r2', 'Time only in UTC', '.agents/rules/time.md')]

const PR: PullRequest = {
  key: 'acme/payments-api#413',
  workspace: 'acme',
  repo: 'payments-api',
  id: 413,
  title: 'Refund service',
  description: 'Refund service',
  state: 'OPEN',
  draft: false,
  author: { id: 'u1', displayName: 'Sergey' },
  sourceBranch: 'refunds/2-service',
  destinationBranch: 'refunds/1-model',
  headCommit: 'abc1234def56',
  createdOn: '2026-11-27T10:00:00Z',
  updatedOn: '2026-11-28T10:00:00Z',
  url: 'https://bitbucket.org/acme/payments-api/pull-requests/413',
  reviewers: [],
  commentCount: 0
}

describe('assessment prompt', () => {
  it('lists every rule with its id and source, the diff and the JSON contract', () => {
    const p = buildAssessPrompt({
      pr: PR,
      diff: { files: [{ path: 'src/refund.ts', status: 'modified', linesAdded: 10, linesRemoved: 2 }], linesAdded: 10, linesRemoved: 2 },
      comments: [],
      rules: RULES,
      patch: '+const x = 1'
    })
    expect(p).toContain('### id=r1 · Migrations are additive only')
    expect(p).toContain('Source: .agents/rules/time.md')
    expect(p).toContain('- modified src/refund.ts (+10 −2)')
    expect(p).toContain('```diff\n+const x = 1')
    expect(p).toContain('## Response format')
  })

  it('puts the rules and answer format before the PR, so the prefix is the same across PRs', () => {
    const p = buildAssessPrompt({ pr: PR, diff: { files: [], linesAdded: 0, linesRemoved: 0 }, comments: [], rules: RULES, patch: '+x' })
    expect(p.indexOf('## Rules')).toBe(0)
    expect(p.indexOf('## Response format')).toBeLessThan(p.indexOf('# PR #413'))
  })

  it('leaves lock-file hunks out of the diff and cuts a huge file', () => {
    const lock = 'diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n--- a/pnpm-lock.yaml\n+++ b/pnpm-lock.yaml\n@@ -1 +1,2 @@\n-a\n+b\n+c\n'
    const big = `diff --git a/src/big.ts b/src/big.ts\n${'+line\n'.repeat(LIMITS.patchFile / 4)}`
    const small = 'diff --git a/src/a.ts b/src/a.ts\n+ok\n'
    const out = compactPatch(lock + big + small)
    expect(out).toContain('[generated or lock file: +2 −1 lines left out]')
    expect(out).not.toContain('+c')
    expect(out).toContain('more characters of src/big.ts cut')
    expect(out).toContain('+ok')
  })

  it('scopes rules by their globs, unless alwaysApply', () => {
    const sql: RepoRule = { ...rule('sql', 'SQL style'), globs: ['**/*.sql'] }
    const always: RepoRule = { ...rule('al', 'Always'), globs: ['**/*.sql'], alwaysApply: true }
    const { send, skip } = scopeRules([sql, always, ...RULES], ['src/refund.ts'])
    expect(skip.map((r) => r.id)).toEqual(['sql'])
    expect(send.map((r) => r.id)).toEqual(['al', 'r1', 'r2'])
    expect(scopeRules([sql], ['db/001.sql']).send).toHaveLength(1)
    // no file list (no diff stat): nothing is skipped
    expect(scopeRules([sql], []).send).toHaveLength(1)
  })

  it('says so when there is no patch', () => {
    const p = buildAssessPrompt({ pr: PR, diff: { files: [], linesAdded: 0, linesRemoved: 0 }, comments: [], rules: [], patch: null })
    expect(p).toContain('No full diff available')
  })

  it('hashes rules independent of order', () => {
    expect(rulesHash(RULES)).toBe(rulesHash([...RULES].reverse()))
    expect(rulesHash(RULES)).not.toBe(rulesHash(RULES.slice(0, 1)))
  })
})

describe('parsing the agent reply', () => {
  it('maps ids back to rules and keeps evidence only for warn/fail', () => {
    const a = parseAssessment(
      JSON.stringify({
        summary: 'One violation',
        rules: [
          { id: 'r1', verdict: 'fail', evidence: 'db/001.sql:3  DROP COLUMN' },
          { id: 'r2', verdict: 'pass', evidence: 'ignored' }
        ],
        riskFactors: [{ points: 35, text: 'Changes how amounts are calculated' }]
      }),
      RULES
    )
    expect(a.rules).toEqual([
      { title: 'Migrations are additive only', verdict: 'fail', source: '.cursor/rules/db.mdc', level: 'repo', evidence: 'db/001.sql:3  DROP COLUMN' },
      { title: 'Time only in UTC', verdict: 'pass', source: '.agents/rules/time.md', level: 'repo' }
    ])
    expect(a.riskFactors).toEqual([{ points: 20, text: 'Changes how amounts are calculated' }])
    expect(a.missingVerdicts).toBe(0)
  })

  it('reads JSON inside a fence or a sentence', () => {
    expect(extractJson('Here is the answer:\n```json\n{"summary":"ok"}\n```')).toEqual({ summary: 'ok' })
    expect(extractJson('Answer: {"summary":"ok"} end')).toEqual({ summary: 'ok' })
  })

  it('turns missing verdicts into warn and drops unknown ids', () => {
    const a = parseAssessment('{"summary":"","rules":[{"id":"zzz","verdict":"fail"},{"id":"r2","verdict":"pass"}]}', RULES)
    expect(a.rules.map((r) => r.verdict)).toEqual(['warn', 'pass'])
    expect(a.missingVerdicts).toBe(1)
  })

  it('drops zero and empty risk factors and keeps at most three', () => {
    const f = (points: number, text = 'x') => ({ points, text })
    const a = parseAssessment(JSON.stringify({ rules: [], riskFactors: [f(0), f(5, ' '), f(3), f(-4), f(6), f(7)] }), [])
    expect(a.riskFactors.map((x) => x.points)).toEqual([3, -4, 6])
  })

  it('fails with cursor-bad-output on prose or a wrong shape', () => {
    expect(() => parseAssessment('All good!', RULES)).toThrowError('cursor-bad-output')
    expect(() => parseAssessment('{"rules":[{"id":"r1","verdict":"ok"}]}', RULES)).toThrowError('cursor-bad-output')
  })
})

describe('SDK error mapping', () => {
  it('recognises the Free plan 403 that SDK 1.5 reports as UnknownAgentError', () => {
    const e = Object.assign(new Error('[plan_required] Cloud Agent is not available for free users. Please upgrade to Pro.'), {
      name: 'UnknownAgentError',
      code: 'plan_required',
      status: 403
    })
    expect(classifyAgentError(e).message).toBe('cursor-plan-required')
  })

  it('maps auth, rate limit and network errors', () => {
    expect(classifyAgentError(Object.assign(new Error('nope'), { name: 'AuthenticationError' })).message).toBe('cursor-auth')
    expect(classifyAgentError(Object.assign(new Error('slow down'), { status: 429 })).message).toBe('cursor-rate-limit')
    expect(classifyAgentError(new Error('fetch failed')).message).toBe('cursor-network')
    expect(classifyAgentError(new Error('something odd')).message).toBe('something odd')
  })
})

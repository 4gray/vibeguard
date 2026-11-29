import { describe, expect, it } from 'vitest'
import type { Assessment, Memory, RepoRule, RuleResult } from '../types'
import { isRulePath, lineDiff, overlap, parseRuleReply, patchesFrom, ruleCandidates, ruleFileFromMemory, rulePath, rulePrompt, ruleStats } from './ruleSuggestions'

const rule = (title: string, path: string, extra: Partial<RepoRule> = {}): RepoRule => ({
  id: title,
  title,
  body: title,
  source: { kind: path.endsWith('AGENTS.md') ? 'agents-md' : path.endsWith('.mdc') ? 'cursor-mdc' : 'agents-dir', path },
  duplicateSources: [],
  ...extra
})
const result = (title: string, verdict: RuleResult['verdict'], outOfScope = false): RuleResult => ({ title, verdict, source: 'x', level: 'repo', ...(outOfScope ? { outOfScope } : {}) })
const assessment = (id: number, rules: RuleResult[]): Assessment =>
  ({ prKey: `a/r#${id}`, commit: 'c', model: 'm', createdOn: '2026-11-01', summary: '', rules, acceptance: [], riskFactors: [], context: [], tokens: 0, costUsd: 0 }) as Assessment
const memory = (over: Partial<Memory>): Memory => ({
  id: 'm1',
  scope: 'repo',
  repoId: 'a/r',
  kind: 'convention',
  text: 'Outbox events have a versioned schema',
  status: 'active',
  source: 'learned',
  evidence: [],
  uses: 0,
  dedupeKey: 'k',
  createdOn: '',
  updatedOn: '',
  ...over
})

describe('overlap', () => {
  it('compares content words, plural or not', () => {
    expect(overlap('Every public service function has a unit test', 'Service functions are covered by unit tests')).toBeGreaterThanOrEqual(0.6)
    expect(overlap('Money is always Money, never number', 'Money is stored in minor units, never as float')).toBe(0.5)
    expect(overlap('Time only in UTC', 'Feature flags via LaunchDarkly')).toBe(0)
  })
})

describe('ruleStats', () => {
  it('counts scope, flags and one not-relevant mark per PR', () => {
    const s = ruleStats(
      [assessment(1, [result('A', 'warn'), result('B', 'pass', true)]), assessment(2, [result('A', 'fail')]), assessment(3, [result('a', 'pass')])],
      [
        { prKey: 'a/r#1', prId: 1, rule: 'A', verdict: 'warn', at: '' },
        { prKey: 'a/r#1', prId: 1, rule: 'A', verdict: 'warn', at: '' },
        { prKey: 'a/r#9', prId: 9, rule: 'Gone', verdict: 'warn', at: '' }
      ]
    )
    expect(s.get('a')).toMatchObject({ seen: 3, inScope: 3, flagged: 2, notRelevant: 1, flaggedPrIds: [1, 2], notRelevantPrIds: [1] })
    expect(s.get('b')).toMatchObject({ seen: 1, inScope: 0, flagged: 0 })
  })
})

describe('ruleCandidates', () => {
  const rules = [
    rule('Domain errors extend DomainError', '.agents/rules/errors.md'),
    rule('Feature flags via LaunchDarkly', '.cursor/rules/flags.mdc', { globs: ['src/flags/**'] }),
    rule('Every public service function has a unit test', 'AGENTS.md'),
    rule('Service functions are covered by unit tests', '.agents/rules/tests.md'),
    rule('Money is stored in minor units', '.cursor/rules/money.mdc', { alwaysApply: true })
  ]
  const many = (n: number, f: (i: number) => RuleResult[]) => Array.from({ length: n }, (_, i) => assessment(i + 1, f(i)))

  it('finds each kind only past its threshold', () => {
    const assessments = many(8, (i) => [result('Domain errors extend DomainError', i < 3 ? 'warn' : 'pass'), result('Feature flags via LaunchDarkly', 'pass', true)])
    const decisions = [1, 2].map((prId) => ({ prKey: `a/r#${prId}`, prId, rule: 'Domain errors extend DomainError', verdict: 'warn' as const, at: '' }))
    const memories = [
      memory({ evidence: [{ kind: 'comment', prId: 4, quote: 'q', at: '' }, { kind: 'comment', prId: 2, quote: 'q', at: '' }] }),
      memory({ id: 'm2', text: 'Money is kept in minor units', uses: 9 }),
      memory({ id: 'm3', text: 'Small one', uses: 1 }),
      memory({ id: 'm4', kind: 'preference', text: 'You dismiss style', uses: 9 })
    ]
    const c = ruleCandidates({ repoId: 'a/r', rules, assessments, decisions, memories })
    expect(c.map((x) => [x.kind, x.title])).toEqual([
      ['new', 'Outbox events have a versioned schema'],
      ['sharpen', 'Domain errors extend DomainError'],
      ['unused', 'Feature flags via LaunchDarkly'],
      ['merge', 'Every public service function has a unit test']
    ])
    expect(c[0]?.facts.prIds).toEqual([2, 4])
    expect(c[1]?.facts).toMatchObject({ prs: 8, flagged: 3, notRelevant: 2 })
    // pinned: a memory the user asked for, numbers or not
    expect(ruleCandidates({ repoId: 'a/r', rules, assessments: [], decisions: [], memories, pinned: ['m3'] }).map((x) => x.title)).toContain('Small one')
    // fewer than 8 assessments: not "unused" yet; one mark: not "sharpen"
    const thin = ruleCandidates({ repoId: 'a/r', rules, assessments: assessments.slice(0, 7), decisions: decisions.slice(0, 1), memories: [] })
    expect(thin.map((x) => x.kind)).toEqual(['merge'])
  })
})

describe('files', () => {
  it('names a new rule file and writes it from a memory', () => {
    expect(rulePath('Outbox events have a versioned schema in events/', [])).toBe('.cursor/rules/outbox-events-have-a-versioned.mdc')
    expect(rulePath('Деньги', ['.cursor/rules/rule.mdc'])).toBe('.cursor/rules/rule-2.mdc')
    expect(ruleFileFromMemory({ text: 'Outbox events have a schema.', globs: ['events/**'], evidence: [{ kind: 'comment', prId: 4, quote: '', at: '' }, { kind: 'comment', prId: 4, quote: '', at: '' }] })).toBe(
      '---\ndescription: Outbox events have a schema\nglobs: events/**\nalwaysApply: false\n---\nOutbox events have a schema.\n\nAsked for in review: #4.\n'
    )
    expect(ruleFileFromMemory({ text: 'X y z', evidence: [] })).toContain('alwaysApply: true')
  })

  it('diffs lines', () => {
    expect(lineDiff('a\nb\nc\n', 'a\nB\nc\nd\n')).toEqual([
      { kind: ' ', text: 'a' },
      { kind: '-', text: 'b' },
      { kind: '+', text: 'B' },
      { kind: ' ', text: 'c' },
      { kind: '+', text: 'd' }
    ])
    expect(lineDiff(null, 'x')).toEqual([{ kind: '+', text: 'x' }])
    expect(lineDiff('x', null)).toEqual([{ kind: '-', text: 'x' }])
  })
})

describe('model reply', () => {
  it('keeps only rule files inside the repo', () => {
    expect(isRulePath('.cursor/rules/a.mdc')).toBe(true)
    expect(isRulePath('pkg/.cursor/rules/a.mdc')).toBe(true)
    expect(isRulePath('src/refunds/AGENTS.md')).toBe(true)
    expect(isRulePath('.agents/rules/x.md')).toBe(true)
    for (const bad of ['../AGENTS.md', '/etc/AGENTS.md', 'src/app.ts', '.cursor/rules/../../x.mdc', 'C:/AGENTS.md', '']) expect(isRulePath(bad)).toBe(false)
    const r = parseRuleReply('ok {"changes": [{"path": "./.agents/rules/e.md", "content": "new"}, {"path": "src/x.ts", "content": "evil"}, {"path": ".cursor/rules/t.mdc", "content": null}], "summary": " s "}')
    expect(r).toEqual({ changes: [{ path: '.agents/rules/e.md', content: 'new' }, { path: '.cursor/rules/t.mdc', content: null }], summary: 's' })
    expect(parseRuleReply('{"changes": [{"path": "src/x.ts", "content": "x"}]}')).toBeNull()
    expect(parseRuleReply('nope')).toBeNull()
    expect(patchesFrom(r!, (p) => (p === '.agents/rules/e.md' ? 'old\n' : null))).toEqual([{ path: '.agents/rules/e.md', before: 'old\n', after: 'new\n' }])
  })

  it('asks for page text for Confluence rules, and sends the not-relevant cases', () => {
    const p = rulePrompt({
      kind: 'sharpen',
      repo: 'payments-api',
      confluence: true,
      rules: [{ ref: { title: 'ADR-009', path: 'ADR-009 · Domain errors', level: 'company' }, body: 'Errors extend DomainError' }],
      notRelevant: [{ prId: 401, evidence: 'psp.client.ts:40' }]
    })
    expect(p).toContain('use the path "confluence"')
    expect(p).toContain('- PR #401: psp.client.ts:40')
    expect(parseRuleReply('{"changes": [{"path": "confluence", "content": "text"}]}')?.changes[0]?.path).toBe('confluence')
  })
})

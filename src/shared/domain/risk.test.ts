import { describe, expect, it } from 'vitest'
import type { BugbotNote, DiffStat } from '../types'
import { computeRisk, riskLevel, type RiskInput } from './risk'

const diff = (files: [string, number, number][]): DiffStat => ({
  files: files.map(([path, a, r]) => ({ path, linesAdded: a, linesRemoved: r, status: 'modified' })),
  linesAdded: files.reduce((s, f) => s + f[1], 0),
  linesRemoved: files.reduce((s, f) => s + f[2], 0)
})
const note = (severity: BugbotNote['severity'], open = true): BugbotNote => ({ commentId: 1, severity, title: 't', open })

const base: RiskInput = {
  diff: diff([['src/a.ts', 10, 2]]),
  stackedAbove: 0,
  bugbot: [],
  criticalPaths: [],
  migrationGlobs: ['migrations/**'],
  agentFactors: []
}

describe('computeRisk', () => {
  it('a small isolated change is low risk with only the zero migration factor', () => {
    const r = computeRisk(base)
    expect(r.score).toBe(0)
    expect(r.level).toBe('low')
    expect(r.factors).toEqual([{ kind: 'no-migrations', points: 0 }])
  })

  it('reproduces the mockup PR #413: 58 of 100, medium', () => {
    const files: [string, number, number][] = [
      ['src/refunds/refund.service.ts', 214, 9],
      ['src/payments/locks/redis-lock.ts', 58, 17],
      ['src/other.ts', 340, 22]
    ]
    const r = computeRisk({
      ...base,
      diff: diff(files),
      stackedAbove: 1,
      bugbot: [note('high'), note('low')],
      criticalPaths: [
        { glob: 'src/refunds/*.service.ts', label: 'платёжное ядро' },
        { glob: 'src/payments/locks/**', label: 'платёжное ядро' }
      ]
    })
    expect(r.factors.map((f) => [f.kind, f.points])).toEqual([
      ['critical-path', 20],
      ['bugbot', 14],
      ['diff-size', 12],
      ['stacked-above', 12],
      ['no-migrations', 0]
    ])
    const cp = r.factors[0]
    expect(cp?.kind === 'critical-path' && cp.files).toEqual(['src/refunds/refund.service.ts', 'src/payments/locks/redis-lock.ts'])
    expect(cp?.kind === 'critical-path' && cp.shown).toEqual(['refund.service.ts', 'payments/locks'])
    expect(r.score).toBe(58)
    expect(r.level).toBe('medium')
  })

  it('caps critical paths and stacked-above contributions', () => {
    const r = computeRisk({
      ...base,
      diff: diff([['a/x.ts', 1, 0], ['b/y.ts', 1, 0]]),
      criticalPaths: [{ glob: 'a/**', label: 'A' }, { glob: 'b/**', label: 'B' }],
      stackedAbove: 5
    })
    const sum = (k: string) => r.factors.filter((f) => f.kind === k).reduce((s, f) => s + f.points, 0)
    expect(sum('critical-path')).toBe(30)
    expect(sum('stacked-above')).toBe(24)
  })

  it('uses only the worst open Bugbot severity', () => {
    const r = computeRisk({ ...base, bugbot: [note('critical', false), note('medium'), note('low')] })
    expect(r.factors.find((f) => f.kind === 'bugbot')).toEqual({ kind: 'bugbot', points: 7, severity: 'medium' })
  })

  it('adds migrations and agent factors, clamping agent points and the total', () => {
    const r = computeRisk({
      ...base,
      diff: diff([['migrations/001.sql', 3000, 0]]),
      agentFactors: [{ points: 90, text: 'big' }, { points: -5, text: 'tests' }]
    })
    expect(r.factors.find((f) => f.kind === 'migrations')?.points).toBe(15)
    expect(r.factors.find((f) => f.kind === 'agent' && f.text === 'big')?.points).toBe(20)
    expect(r.score).toBe(15 + 28 + 20 - 5)
    expect(r.level).toBe('medium')
  })

  it('maps scores to levels at 35 and 65', () => {
    expect([0, 34, 35, 64, 65, 100].map(riskLevel)).toEqual(['low', 'low', 'medium', 'medium', 'high', 'high'])
  })
})

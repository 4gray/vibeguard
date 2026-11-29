import { describe, expect, it } from 'vitest'
import { THINKING_LIMIT, reduceAssess, type AssessLive } from './assessProgress'
import type { AssessStep } from '../types'

const run = (steps: AssessStep[], from?: AssessLive): AssessLive => steps.reduce<AssessLive | undefined>((s, st, n) => reduceAssess(s, st, 1000 + n), from) as AssessLive

describe('assessment progress', () => {
  it('merges reasoning chunks and updates a tool call in place', () => {
    const s = run([
      { kind: 'phase', phase: 'workspace' },
      { kind: 'start', model: 'grok-4.20', rules: 8, outOfScope: 3 },
      { kind: 'thinking', text: 'Reading ' },
      { kind: 'thinking', text: 'the diff.' },
      { kind: 'tool', id: 'c1', name: 'read', target: 'src/a.ts', status: 'running' },
      { kind: 'tool', id: 'c1', name: 'read', status: 'completed' },
      { kind: 'tokens', total: 12_000 }
    ])
    expect(s.running).toBe(true)
    expect(s.phase).toBe('agent')
    expect(s.outOfScope).toBe(3)
    expect(s.log).toEqual([
      { kind: 'thinking', text: 'Reading the diff.', at: 1002 },
      { kind: 'tool', id: 'c1', name: 'read', target: 'src/a.ts', status: 'completed', at: 1004 }
    ])
    expect(s.toolCalls).toBe(1)
    expect(s.tokens).toBe(12_000)
    expect(s.lastAt).toBe(1006)
  })

  it('ends, and the next run starts a new feed', () => {
    const ended = run([{ kind: 'phase', phase: 'agent' }, { kind: 'thinking', text: 'x' }, { kind: 'end', outcome: 'cancelled' }])
    expect(ended).toMatchObject({ running: false, outcome: 'cancelled', endedAt: 1002 })
    const next = reduceAssess(ended, { kind: 'phase', phase: 'workspace' }, 5000)
    expect(next).toMatchObject({ running: true, startedAt: 5000, log: [] })
  })

  it('keeps only the tail of a long reasoning stretch', () => {
    const s = run([{ kind: 'thinking', text: 'a'.repeat(THINKING_LIMIT) }, { kind: 'thinking', text: 'END' }])
    const t = s.log[0]
    expect(t?.kind === 'thinking' && t.text.endsWith('END') && t.text.length <= THINKING_LIMIT + 1).toBe(true)
  })
})

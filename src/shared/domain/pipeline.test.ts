import { describe, expect, it } from 'vitest'
import type { PipelineStep } from '../types'
import { buildSeconds, stepUrl, timeline } from './pipeline'

const at = (sec: number) => new Date(Date.UTC(2026, 10, 28, 9, 0, 0) + sec * 1000).toISOString()
const step = (name: string, from: number, to: number | null, status: PipelineStep['status'] = 'passed'): PipelineStep => ({
  id: `{${name}}`,
  name,
  status,
  startedOn: at(from),
  ...(to != null ? { completedOn: at(to), durationSec: to - from } : {})
})

describe('pipeline timeline', () => {
  // the shape from the screenshot: install, then parallel steps, then a push
  const steps = [step('install', 0, 214), step('lint', 216, 409), step('backend', 216, 817), step('e2e', 216, 775), step('push', 820, 1409)]

  it('adds up build time, which parallel steps make longer than the wall-clock', () => {
    expect(buildSeconds(steps)).toBe(214 + 193 + 601 + 559 + 589)
    expect(timeline(steps)?.spanSec).toBe(1409)
  })

  it('places steps on the build clock and notices the overlap', () => {
    const tl = timeline(steps)
    expect(tl?.parallel).toBe(true)
    expect(tl?.spans[0]?.start).toBe(0)
    expect(tl?.spans[1]?.start).toBeCloseTo(216 / 1409)
    expect(tl?.spans[2]?.start).toBeCloseTo(tl?.spans[3]?.start ?? -1)
    expect((tl?.spans[4]?.start ?? 0) + (tl?.spans[4]?.width ?? 0)).toBeCloseTo(1)
  })

  it('treats back-to-back steps as sequential and gives waiting steps no span', () => {
    const tl = timeline([step('a', 0, 10), step('b', 10, 20), { id: '{c}', name: 'c', status: 'pending' }])
    expect(tl?.parallel).toBe(false)
    expect(tl?.spans[2]).toBeNull()
  })

  it('runs a running step up to now', () => {
    const tl = timeline([step('a', 0, 10), step('b', 10, null, 'running')], Date.parse(at(40)))
    expect(tl?.spans[1]).toMatchObject({ running: true })
    expect(tl?.spans[1]?.width).toBeCloseTo(0.75)
  })

  it('has no timeline without start times', () => {
    expect(timeline([{ id: '{x}', name: 'x', status: 'passed', durationSec: 5 }])).toBeNull()
  })

  it('links a step on bitbucket.org', () => {
    expect(stepUrl('https://bitbucket.org/acme/api/pipelines/results/891', '{ab-12}')).toBe(
      'https://bitbucket.org/acme/api/pipelines/results/891/steps/%7Bab-12%7D'
    )
  })
})

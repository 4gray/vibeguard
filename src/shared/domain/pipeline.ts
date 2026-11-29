import type { Pipeline, PipelineStep } from '../types'

/** The step's page on bitbucket.org, under the build's page. */
export function stepUrl(pipelineUrl: string, stepId: string): string {
  return `${pipelineUrl}/steps/${encodeURIComponent(stepId)}`
}

/** Build time: what the steps add up to. More than the wall-clock when steps ran in parallel. */
export function buildSeconds(steps: readonly PipelineStep[]): number {
  return steps.reduce((s, x) => s + (x.durationSec ?? 0), 0)
}

export interface StepSpan {
  /** offset from the first step's start, 0..1 of the whole span */
  start: number
  /** 0..1 of the whole span, at least a sliver so short steps stay visible */
  width: number
  running: boolean
}

export interface Timeline {
  spans: (StepSpan | null)[]
  /** some steps overlapped in time */
  parallel: boolean
  /** first start to last end, seconds */
  spanSec: number
}

const MIN_WIDTH = 0.012

/**
 * Where each step sits on the pipeline's clock, for a one-line Gantt under each step.
 * Steps without a start (waiting, not run) get null. A running step ends at `now`.
 */
export function timeline(steps: readonly PipelineStep[], now = Date.now()): Timeline | null {
  const t = steps.map((s) => {
    if (!s.startedOn) return null
    const a = Date.parse(s.startedOn)
    if (Number.isNaN(a)) return null
    const b = s.completedOn ? Date.parse(s.completedOn) : s.durationSec != null && s.status !== 'running' ? a + s.durationSec * 1000 : now
    return { a, b: Math.max(a, Number.isNaN(b) ? now : b), running: !s.completedOn && s.status === 'running' }
  })
  const known = t.filter((x): x is NonNullable<typeof x> => x !== null)
  if (!known.length) return null
  const from = Math.min(...known.map((x) => x.a))
  const to = Math.max(...known.map((x) => x.b))
  const span = Math.max(to - from, 1000)
  let parallel = false
  for (let i = 0; i < known.length && !parallel; i++) {
    for (let j = i + 1; j < known.length; j++) {
      const x = known[i] as (typeof known)[number]
      const y = known[j] as (typeof known)[number]
      // a second of overlap is just the hand-over between two sequential steps
      if (Math.min(x.b, y.b) - Math.max(x.a, y.a) > 1000) {
        parallel = true
        break
      }
    }
  }
  return {
    spans: t.map((x) => {
      if (!x) return null
      const start = (x.a - from) / span
      const width = Math.max((x.b - x.a) / span, MIN_WIDTH)
      return { start: Math.min(start, 1 - MIN_WIDTH), width: Math.min(width, 1 - Math.min(start, 1 - MIN_WIDTH)), running: x.running }
    }),
    parallel,
    spanSec: Math.round(span / 1000)
  }
}

/** The step a click on the pipeline header should open: the first failed one, else the running one, else the first. */
export function focusStep(p: Pick<Pipeline, 'steps'>): PipelineStep | undefined {
  return p.steps.find((s) => s.status === 'failed') ?? p.steps.find((s) => s.status === 'running') ?? p.steps[0]
}

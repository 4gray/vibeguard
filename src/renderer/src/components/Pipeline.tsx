import { useMemo } from 'react'
import type { Pipeline, PipelineStep } from '@shared/types'
import { buildSeconds, timeline } from '@shared/domain/pipeline'
import { t } from '../i18n'
import { dur } from '../lib/format'
import { go } from '../lib/route'

/** Status word for steps that have no duration to show, or that failed. */
function stateWord(s: PipelineStep): string {
  switch (s.status) {
    case 'failed':
      return t.detail.stepFailed
    case 'running':
      return t.detail.stepRunning
    case 'pending':
      return t.detail.stepPending
    case 'stopped':
      return s.startedOn ? t.detail.stepStopped : t.detail.stepNotRun
    case 'passed':
      return dur(s.durationSec)
  }
}

export function openStep(prKey: string, pipelineId: string, stepId: string): void {
  go({ screen: 'log', key: prKey, pipelineId, stepId })
}

/**
 * The pipeline's steps as a small timetable: name and duration on one row, and under it a hairline
 * placed on the build's clock, so steps that ran side by side line up under each other.
 * Every row opens the step's log.
 */
export function PipelineSteps({
  pipeline: p,
  steps = p.steps,
  current,
  onOpen,
  excerpts = false
}: {
  pipeline: Pipeline
  /** fresher steps than the pipeline carries (the log screen polls them) */
  steps?: PipelineStep[]
  current?: string
  onOpen: (s: PipelineStep) => void
  excerpts?: boolean
}) {
  const tl = useMemo(() => timeline(steps), [steps])
  return (
    <ol className="steps">
      {steps.map((s, i) => {
        const span = tl?.spans[i]
        const failed = s.status === 'failed'
        const word = stateWord(s)
        return (
          <li key={s.id || s.name} className={`${s.status}${current === s.id ? ' on' : ''}`}>
            <button
              type="button"
              className="step"
              aria-current={current === s.id ? 'true' : undefined}
              title={t.detail.openLog(s.name)}
              onClick={() => onOpen(s)}
            >
              <span className="nm">{s.name}</span>
              <span className="v" title={failed && s.durationSec ? dur(s.durationSec) : undefined}>
                {word}
              </span>
              {tl && (
                <span className="track" aria-hidden="true">
                  {span && <i style={{ left: `${span.start * 100}%`, width: `${span.width * 100}%` }} />}
                </span>
              )}
            </button>
            {excerpts && s.failureExcerpt && (
              <button type="button" className="log mono excerpt" onClick={() => onOpen(s)}>
                {s.failureExcerpt}
              </button>
            )}
          </li>
        )
      })}
    </ol>
  )
}

/** "1h 0m of build time, steps ran in parallel", only when parallelism makes the two numbers differ. */
export function buildTimeNote(p: Pipeline, steps = p.steps): string | null {
  const build = buildSeconds(steps)
  const tl = timeline(steps)
  const wall = p.durationSec ?? tl?.spanSec
  if (!tl?.parallel || !wall || build < wall * 1.1) return null
  return t.detail.buildTime(dur(build))
}

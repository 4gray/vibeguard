import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { GitHubWorkflowRun, PipelineStep } from '@shared/types'
import { t } from '../i18n'
import { api, errorText } from '../lib/api'
import { dur } from '../lib/format'
import { openStep } from './Pipeline'
import { LoadingStatus } from './Skeleton'

export function GitHubCheckStatus({ check }: { check: Pick<PipelineStep, 'status' | 'conclusion'> }) {
  const tone = check.status === 'failed' || check.status === 'stopped' ? 'bad' : 'quiet'
  return <span className={tone}>{t.github.checkStatus[check.conclusion ?? check.status]}</span>
}

export function GitHubWorkflows({ prKey, head }: { prKey: string; head: string }) {
  const runs = useQuery({
    queryKey: ['github-workflows', prKey, head],
    queryFn: () => api.listGitHubWorkflows(prKey),
    retry: false,
    refetchInterval: (q) => q.state.data?.some((run) => run.status === 'pending' || run.status === 'running') ? 15_000 : false
  })
  return (
    <div>
      {runs.isLoading && <LoadingStatus />}
      {runs.error && <p className="help" role="status">{errorText(runs.error)}</p>}
      {runs.data?.length === 0 && <p className="help">{t.github.workflowsNone}</p>}
      {runs.data?.map((run) => <WorkflowRun key={run.id} prKey={prKey} run={run} />)}
    </div>
  )
}

function WorkflowRun({ prKey, run }: { prKey: string; run: GitHubWorkflowRun }) {
  const [expanded, setExpanded] = useState(false)
  const jobs = useQuery({
    queryKey: ['github-jobs', prKey, run.id],
    queryFn: () => api.listGitHubJobs(prKey, run.id),
    enabled: expanded,
    retry: false,
    refetchInterval: expanded && (run.status === 'pending' || run.status === 'running') ? 15_000 : false
  })
  const runUrl = run.url
  return (
    <details className="inner-fold" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{run.name}{' · '}<GitHubCheckStatus check={run} />{run.attempt > 1 && <span className="quiet"> · {t.github.attempt(run.attempt)}</span>}</summary>
      {jobs.isLoading && <LoadingStatus />}
      {jobs.error && <p className="help" role="status">{errorText(jobs.error)}</p>}
      {jobs.data?.length === 0 && <p className="help">{t.github.jobsNone}</p>}
      {jobs.data?.map((job) => (
        <div className="line" key={job.id}>
          <span>{job.name}</span>
          <span>
            <GitHubCheckStatus check={job} />
            {job.durationSec ? <> {' · '}{dur(job.durationSec)}</> : null}
            {job.startedOn && job.conclusion !== 'skipped' && <> {' · '}<button type="button" className="linkish"
              aria-label={t.github.openJobLogNamed(job.name)} onClick={() => openStep(prKey, job.id, 'job')}>{t.github.openJobLog}</button></>}
          </span>
        </div>
      ))}
      {runUrl?.startsWith('https://github.com/') && <button type="button" className="linkish" onClick={() => void api.openExternal(runUrl)}>{t.github.openWorkflow}</button>}
    </details>
  )
}

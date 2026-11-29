import type { DiffStat, MergeChecks, Pipeline, PipelineStep, PrActivity, PrComment, PrRole, PrState, PullRequest, UserRef } from '@shared/types'
import type { BitbucketProvider, RepoRef } from './types'
import { buildDemoDataset, ME, type DemoPr } from '../../demo/data'
import { demoStepLog } from '../../demo/logs'
import { buildDemoFlows, type DemoFlowData } from '../../demo/flow'

/** Serves the demo dataset. Default provider; never touches the network. */
export class FixtureBitbucketProvider implements BitbucketProvider {
  readonly kind = 'fixture' as const
  private readonly data: DemoPr[]
  private flowData: Record<string, DemoFlowData> | null = null

  constructor(data: DemoPr[] = buildDemoDataset()) {
    this.data = data
  }

  private flows(repo: RepoRef): DemoFlowData {
    this.flowData ??= buildDemoFlows(this.data)
    return this.flowData[`${repo.workspace}/${repo.slug}`] ?? { prs: [], pipelines: [] }
  }

  async listRepoPullRequests(repo: RepoRef, state: PrState, updatedSince: string): Promise<PullRequest[]> {
    const since = Date.parse(updatedSince)
    return this.flows(repo)
      .prs.filter((x) => x.pr.state === state && Date.parse(x.pr.updatedOn) > since)
      .map((x) => structuredClone(x.pr))
  }

  async listActivity(repo: RepoRef, id: number): Promise<PrActivity[]> {
    return structuredClone(this.flows(repo).prs.find((x) => x.pr.id === id)?.activity ?? [])
  }

  async listRepoPipelines(repo: RepoRef, since: string): Promise<Pipeline[]> {
    const cut = Date.parse(since)
    return this.flows(repo)
      .pipelines.filter((p) => Date.parse(p.createdOn) >= cut)
      .sort((a, b) => Date.parse(b.createdOn) - Date.parse(a.createdOn))
      .map((p) => ({ ...structuredClone(p), steps: [] }))
  }

  async whoAmI(): Promise<UserRef> {
    return ME
  }

  async listMyPullRequests(repo: RepoRef, state: PrState, role: PrRole = 'author'): Promise<PullRequest[]> {
    return this.data
      .filter((d) => d.role === role && d.pr.state === state && matches(d.pr, repo))
      .map((d) => structuredClone(d.pr))
  }

  async getPullRequest(repo: RepoRef, id: number): Promise<PullRequest> {
    return structuredClone(this.find(repo, id).pr)
  }

  async getDiffStat(repo: RepoRef, id: number): Promise<DiffStat> {
    const history = this.data.some((x) => matches(x.pr, repo) && x.pr.id === id) ? null : this.flows(repo).prs.find((x) => x.pr.id === id)
    return structuredClone(history ? history.diff : this.find(repo, id).diff)
  }

  async listComments(repo: RepoRef, id: number): Promise<PrComment[]> {
    return structuredClone(this.find(repo, id).comments)
  }

  async listPipelines(repo: RepoRef, branch: string): Promise<Pipeline[]> {
    const d = this.data.find((x) => matches(x.pr, repo) && x.pr.sourceBranch === branch)
    const web = `https://bitbucket.org/${repo.workspace}/${repo.slug}/pipelines/results`
    return d ? d.pipelines.map((p) => ({ ...structuredClone(p), url: `${web}/${p.buildNumber}`, steps: [] })) : []
  }

  async listPipelineSteps(repo: RepoRef, pipelineId: string): Promise<PipelineStep[]> {
    for (const d of this.data) {
      if (!matches(d.pr, repo)) continue
      const p = d.pipelines.find((x) => x.id === pipelineId)
      if (p) return structuredClone(p.steps)
    }
    return structuredClone(this.flows(repo).pipelines.find((x) => x.id === pipelineId)?.steps ?? [])
  }

  async getStepLog(repo: RepoRef, pipelineId: string, stepId: string): Promise<string | null> {
    for (const d of this.data) {
      if (!matches(d.pr, repo)) continue
      const step = d.pipelines.find((x) => x.id === pipelineId)?.steps.find((s) => s.id === stepId)
      if (step) return demoStepLog(step)
    }
    return null
  }

  async getMergeChecks(repo: RepoRef, pr: PullRequest): Promise<MergeChecks> {
    return structuredClone(this.find(repo, pr.id).mergeChecks)
  }

  private find(repo: RepoRef, id: number): DemoPr {
    const d = this.data.find((x) => matches(x.pr, repo) && x.pr.id === id)
    if (!d) throw new Error(`Demo PR ${repo.workspace}/${repo.slug}#${id} not found`)
    return d
  }
}

function matches(pr: PullRequest, repo: RepoRef): boolean {
  return pr.workspace === repo.workspace && pr.repo === repo.slug
}

import type { DiffStat, MergeChecks, Pipeline, PipelineStep, PrComment, PrRole, PrState, PullRequest, UserRef } from '@shared/types'
import type { BitbucketProvider, RepoRef } from './types'
import { buildDemoDataset, ME, type DemoPr } from '../../demo/data'

/** Serves the demo dataset. Default provider; never touches the network. */
export class FixtureBitbucketProvider implements BitbucketProvider {
  readonly kind = 'fixture' as const
  private readonly data: DemoPr[]

  constructor(data: DemoPr[] = buildDemoDataset()) {
    this.data = data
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
    return structuredClone(this.find(repo, id).diff)
  }

  async listComments(repo: RepoRef, id: number): Promise<PrComment[]> {
    return structuredClone(this.find(repo, id).comments)
  }

  async listPipelines(repo: RepoRef, branch: string): Promise<Pipeline[]> {
    const d = this.data.find((x) => matches(x.pr, repo) && x.pr.sourceBranch === branch)
    return d ? d.pipelines.map((p) => ({ ...structuredClone(p), steps: [] })) : []
  }

  async listPipelineSteps(repo: RepoRef, pipelineId: string): Promise<PipelineStep[]> {
    for (const d of this.data) {
      if (!matches(d.pr, repo)) continue
      const p = d.pipelines.find((x) => x.id === pipelineId)
      if (p) return structuredClone(p.steps)
    }
    return []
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

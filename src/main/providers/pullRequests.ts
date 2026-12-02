import type { DiffStat, MergeChecks, Pipeline, PipelineStep, PrActivity, PrComment, PrRole, PrState, PullRequest, RepoSettings, UserRef } from '@shared/types'

export interface RepoRef {
  workspace: string
  slug: string
  id?: string
}

export function repoRef(repo: RepoSettings): RepoRef {
  return { workspace: repo.workspace, slug: repo.slug, id: repo.id }
}

/** Read-only pull request data used by the app. */
export interface PullRequestProvider {
  readonly kind: 'fixture' | 'cloud'
  whoAmI(): Promise<UserRef>
  listMyPullRequests(repo: RepoRef, state: PrState, role?: PrRole): Promise<PullRequest[]>
  getPullRequest(repo: RepoRef, id: number): Promise<PullRequest>
  getDiffStat(repo: RepoRef, id: number): Promise<DiffStat>
  listComments(repo: RepoRef, id: number): Promise<PrComment[]>
  listPipelines(repo: RepoRef, branch: string): Promise<Pipeline[]>
  listPipelineSteps(repo: RepoRef, pipelineId: string, opts?: { excerpts?: boolean }): Promise<PipelineStep[]>
  getStepLog(repo: RepoRef, pipelineId: string, stepId: string): Promise<string | null>
  getMergeChecks(repo: RepoRef, pr: PullRequest): Promise<MergeChecks>
  listRepoPullRequests(repo: RepoRef, state: PrState, updatedSince: string): Promise<PullRequest[]>
  listActivity(repo: RepoRef, id: number): Promise<PrActivity[]>
  listRepoPipelines(repo: RepoRef, since: string): Promise<Pipeline[]>
  getDiff?(repo: RepoRef, id: number): Promise<string>
  getHeadChecks?(repo: RepoRef, pr: PullRequest): Promise<Pipeline | null>
}

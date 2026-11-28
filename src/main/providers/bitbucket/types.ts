import type { DiffStat, MergeChecks, Pipeline, PipelineStep, PrComment, PrRole, PrState, PullRequest, UserRef } from '@shared/types'

export interface RepoRef {
  workspace: string
  slug: string
}

/** Read-only view of Bitbucket Cloud that VibeGuard needs. */
export interface BitbucketProvider {
  readonly kind: 'fixture' | 'cloud'
  whoAmI(): Promise<UserRef>
  listMyPullRequests(repo: RepoRef, state: PrState, role?: PrRole): Promise<PullRequest[]>
  getPullRequest(repo: RepoRef, id: number): Promise<PullRequest>
  getDiffStat(repo: RepoRef, id: number): Promise<DiffStat>
  listComments(repo: RepoRef, id: number): Promise<PrComment[]>
  /** newest first, without steps */
  listPipelines(repo: RepoRef, branch: string): Promise<Pipeline[]>
  listPipelineSteps(repo: RepoRef, pipelineId: string): Promise<PipelineStep[]>
  getMergeChecks(repo: RepoRef, pr: PullRequest): Promise<MergeChecks>
}

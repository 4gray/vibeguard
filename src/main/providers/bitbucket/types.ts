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
  /** excerpts: read the logs of failed steps for a short failure excerpt (default true) */
  listPipelineSteps(repo: RepoRef, pipelineId: string, opts?: { excerpts?: boolean }): Promise<PipelineStep[]>
  /** the step's full log, escapes included; null when Bitbucket has none yet */
  getStepLog(repo: RepoRef, pipelineId: string, stepId: string): Promise<string | null>
  getMergeChecks(repo: RepoRef, pr: PullRequest): Promise<MergeChecks>
}

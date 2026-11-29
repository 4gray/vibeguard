import type { DiffStat, MergeChecks, Pipeline, PipelineStep, PrActivity, PrComment, PrRole, PrState, PullRequest, UserRef } from '@shared/types'
import type { BitbucketProvider, RepoRef } from './types'
import type {
  RawActivity,
  RawBranchRestriction,
  RawComment,
  RawDiffStat,
  RawPage,
  RawPipeline,
  RawPipelineStep,
  RawPullRequest,
  RawUser
} from './raw'
import {
  extractFailureExcerpt,
  mapActivity,
  mapComment,
  mapDiffStat,
  mapPipeline,
  mapPullRequest,
  mapStep,
  mapUser,
  requiredApprovals
} from './mapping'

export type FetchLike = (url: string, init: { headers: Record<string, string> }) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
  text(): Promise<string>
}>

export interface CloudOptions {
  email: string
  /** Atlassian API token with read:repository:bitbucket, read:pullrequest:bitbucket, read:pipeline:bitbucket, read:user:bitbucket */
  token: string
  baseUrl?: string
  fetch?: FetchLike
  /** safety stop for pagination */
  maxPages?: number
}

export class BitbucketHttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string
  ) {
    super(`Bitbucket ${status} for ${url}`)
  }
}

/** Bitbucket Cloud REST 2.0, read-only, Basic auth with email + Atlassian API token. */
export class CloudBitbucketProvider implements BitbucketProvider {
  readonly kind = 'cloud' as const
  private readonly base: string
  private readonly fetchImpl: FetchLike
  private readonly auth: string
  private readonly maxPages: number
  private me: UserRef | null = null
  private diffCache = new Map<string, DiffStat>()

  constructor(opts: CloudOptions) {
    this.base = (opts.baseUrl ?? 'https://api.bitbucket.org/2.0').replace(/\/$/, '')
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as FetchLike)
    this.auth = 'Basic ' + Buffer.from(`${opts.email}:${opts.token}`).toString('base64')
    this.maxPages = opts.maxPages ?? 20
  }

  async whoAmI(): Promise<UserRef> {
    if (!this.me) this.me = mapUser(await this.get<RawUser>('/user'))
    return this.me
  }

  async listMyPullRequests(repo: RepoRef, state: PrState, role: PrRole = 'author'): Promise<PullRequest[]> {
    const me = await this.whoAmI()
    const who = role === 'author' ? `author.uuid="${me.id}"` : `reviewers.uuid="${me.id}"`
    const q = encodeURIComponent(`${who} AND state="${state}"`)
    const fields = encodeURIComponent('+values.participants')
    const raw = await this.all<RawPullRequest>(
      `${repoPath(repo)}/pullrequests?q=${q}&state=${state}&fields=${fields}&pagelen=50&sort=-updated_on`
    )
    return raw.map((r) => mapPullRequest(r, repo.workspace, repo.slug))
  }

  async getPullRequest(repo: RepoRef, id: number): Promise<PullRequest> {
    return mapPullRequest(await this.get<RawPullRequest>(`${repoPath(repo)}/pullrequests/${id}`), repo.workspace, repo.slug)
  }

  async getDiffStat(repo: RepoRef, id: number): Promise<DiffStat> {
    const key = `${repo.workspace}/${repo.slug}#${id}`
    const cached = this.diffCache.get(key)
    if (cached) return cached
    const diff = mapDiffStat(await this.all<RawDiffStat>(`${repoPath(repo)}/pullrequests/${id}/diffstat?pagelen=100`))
    this.diffCache.set(key, diff)
    return diff
  }

  async listComments(repo: RepoRef, id: number): Promise<PrComment[]> {
    const raw = await this.all<RawComment>(`${repoPath(repo)}/pullrequests/${id}/comments?pagelen=100`)
    return raw.map(mapComment)
  }

  async listPipelines(repo: RepoRef, branch: string): Promise<Pipeline[]> {
    const page = await this.get<RawPage<RawPipeline>>(
      `${repoPath(repo)}/pipelines/?target.branch=${encodeURIComponent(branch)}&sort=-created_on&pagelen=5`
    )
    const web = `https://bitbucket.org/${encodeURIComponent(repo.workspace)}/${encodeURIComponent(repo.slug)}`
    return page.values.map((p) => mapPipeline(p, web))
  }

  async listPipelineSteps(repo: RepoRef, pipelineId: string, opts: { excerpts?: boolean } = {}): Promise<PipelineStep[]> {
    const pid = encodeURIComponent(pipelineId)
    const raw = await this.all<RawPipelineStep>(`${repoPath(repo)}/pipelines/${pid}/steps/`)
    const steps: PipelineStep[] = []
    for (const s of raw) {
      const step = mapStep(s)
      if (step.status === 'failed' && opts.excerpts !== false) {
        const log = await this.getStepLog(repo, pipelineId, s.uuid).catch(() => null)
        const excerpt = log ? extractFailureExcerpt(log) : undefined
        if (excerpt) step.failureExcerpt = excerpt
      }
      steps.push(step)
    }
    return steps
  }

  /** read:pipeline:bitbucket covers this; Bitbucket answers with a redirect to the stored log, which fetch follows. */
  async getStepLog(repo: RepoRef, pipelineId: string, stepId: string): Promise<string | null> {
    const path = `${repoPath(repo)}/pipelines/${encodeURIComponent(pipelineId)}/steps/${encodeURIComponent(stepId)}/log`
    try {
      return await this.text(path)
    } catch (e) {
      // no log until the step's container has started
      if (e instanceof BitbucketHttpError && e.status === 404) return null
      throw e
    }
  }

  async getMergeChecks(repo: RepoRef, pr: PullRequest): Promise<MergeChecks> {
    const [restrictions, diff] = await Promise.all([
      this.all<RawBranchRestriction>(`${repoPath(repo)}/branch-restrictions?pagelen=100`).catch(
        (e: unknown) => {
          // reading branch restrictions needs repo admin; without it fall back to "no requirement"
          if (e instanceof BitbucketHttpError && (e.status === 403 || e.status === 404)) return []
          throw e
        }
      ),
      this.getDiffStat(repo, pr.id)
    ])
    const conflictedFiles = diff.files.filter((f) => f.status === 'conflict').map((f) => f.path)
    return {
      requiredApprovals: requiredApprovals(restrictions, pr.destinationBranch),
      hasConflicts: conflictedFiles.length > 0,
      conflictedFiles
    }
  }

  async listRepoPullRequests(repo: RepoRef, state: PrState, updatedSince: string): Promise<PullRequest[]> {
    const q = encodeURIComponent(`state="${state}" AND updated_on > ${updatedSince}`)
    const fields = encodeURIComponent('+values.participants')
    const raw = await this.all<RawPullRequest>(
      `${repoPath(repo)}/pullrequests?q=${q}&state=${state}&fields=${fields}&pagelen=50&sort=-updated_on`
    )
    return raw.map((r) => mapPullRequest(r, repo.workspace, repo.slug))
  }

  async listActivity(repo: RepoRef, id: number): Promise<PrActivity[]> {
    const raw = await this.all<RawActivity>(`${repoPath(repo)}/pullrequests/${id}/activity?pagelen=50`)
    return raw.flatMap((a) => {
      const m = mapActivity(a)
      return m ? [m] : []
    })
  }

  /** Pages back until the runs are older than `since`; a busy repo does not page through its whole history. */
  async listRepoPipelines(repo: RepoRef, since: string): Promise<Pipeline[]> {
    const web = `https://bitbucket.org/${encodeURIComponent(repo.workspace)}/${encodeURIComponent(repo.slug)}`
    const cut = Date.parse(since)
    const out: Pipeline[] = []
    let next: string | undefined = `${repoPath(repo)}/pipelines/?sort=-created_on&pagelen=100`
    for (let i = 0; next && i < this.maxPages; i++) {
      const page: RawPage<RawPipeline> = await this.get<RawPage<RawPipeline>>(next)
      const mapped = page.values.map((p) => mapPipeline(p, web))
      out.push(...mapped.filter((p) => Date.parse(p.createdOn) >= cut))
      if (mapped.some((p) => Date.parse(p.createdOn) < cut)) break
      next = page.next
    }
    return out
  }

  // ---------- http ----------

  private url(path: string): string {
    return path.startsWith('http') ? path : this.base + path
  }

  private async get<T>(path: string): Promise<T> {
    const url = this.url(path)
    const res = await this.fetchImpl(url, { headers: { Authorization: this.auth, Accept: 'application/json' } })
    if (!res.ok) throw new BitbucketHttpError(res.status, url)
    return (await res.json()) as T
  }

  private async text(path: string): Promise<string> {
    const url = this.url(path)
    const res = await this.fetchImpl(url, { headers: { Authorization: this.auth, Accept: 'text/plain' } })
    if (!res.ok) throw new BitbucketHttpError(res.status, url)
    return res.text()
  }

  private async all<T>(path: string): Promise<T[]> {
    const out: T[] = []
    let next: string | undefined = path
    for (let i = 0; next && i < this.maxPages; i++) {
      const page: RawPage<T> = await this.get<RawPage<T>>(next)
      out.push(...page.values)
      next = page.next
    }
    return out
  }
}

function repoPath(repo: RepoRef): string {
  return `/repositories/${encodeURIComponent(repo.workspace)}/${encodeURIComponent(repo.slug)}`
}

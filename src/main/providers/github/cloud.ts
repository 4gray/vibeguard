import type { DiffFile, DiffStat, GitHubInstallation, GitHubRepository, GitHubWorkflowRun, MergeChecks, Pipeline, PipelineStatus, PipelineStep, PrActivity, PrComment, PrRole, PrState, PullRequest, Reviewer, StepLog, UserRef } from '@shared/types'
import { githubRepoId } from '@shared/domain/repoIdentity'
import type { PullRequestProvider, RepoRef } from '../pullRequests'
import { GitHubHttpError, type GitHubSession } from './session'

interface User { id: number; login: string }
interface Repo { id: number; name: string; full_name: string; owner: User; private?: boolean }
interface Installation { id: number; account: { login: string } | null; html_url?: string }
interface Branch { ref: string; sha: string; repo: Repo | null }
interface Pull {
  number: number
  title: string
  body: string | null
  draft: boolean
  state: 'open' | 'closed'
  merged_at: string | null
  closed_at: string | null
  created_at: string
  updated_at: string
  html_url: string
  user: User | null
  head: Branch
  base: Branch
  comments?: number
  review_comments?: number
  requested_reviewers?: User[]
}
interface Review { id: number; user: User | null; state: string; body: string | null; submitted_at?: string }
interface Comment {
  id: number
  user: User | null
  body: string
  created_at: string
  node_id?: string
  in_reply_to_id?: number
  path?: string
  line?: number | null
  original_line?: number | null
}
interface File { filename: string; status: string; additions: number; deletions: number }
interface GitHubResult {
  status: string
  conclusion: string | null
}
interface Check extends GitHubResult {
  id: number
  name: string
  started_at: string | null
  completed_at: string | null
  html_url?: string
  head_sha: string
}
interface WorkflowRun extends GitHubResult {
  id: number
  name: string
  head_sha: string
  run_attempt: number
  html_url: string
}
interface WorkflowStep extends GitHubResult {
  number: number
  name: string
  started_at: string | null
  completed_at: string | null
}
interface WorkflowJob extends Check {
  run_id: number
  workflow_name?: string
  steps?: WorkflowStep[]
}
interface Status { id: number; context: string; state: string; created_at: string; updated_at: string; target_url?: string }
interface ThreadNode { isResolved: boolean; comments: { nodes: { id: string }[] } }
interface PullSignals {
  headRefOid: string
  mergeable: string
  mergeStateStatus: string
  reviewDecision: string | null
  reviewThreads?: { nodes: ThreadNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } }
}

const EPOCH = new Date(0).toISOString()
/** Closed pull requests a listing reads: the latest page only; the rest are counted, not fetched. */
export const CLOSED_PAGE = 50
const ACCESS_MS = 10 * 60_000

interface SearchPull {
  number: number
  title: string
  body: string | null
  isDraft: boolean
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  mergedAt: string | null
  closedAt: string | null
  createdAt: string
  updatedAt: string
  url: string
  headRefName: string
  baseRefName: string
  headRefOid: string
  headRepository: { nameWithOwner: string } | null
  author: { login: string; databaseId?: number } | null
}
interface ClosedSummary {
  repository?: { merged: { totalCount: number }; closed: { totalCount: number } }
  mineMerged?: { issueCount: number; nodes: (SearchPull | Record<string, never>)[] }
  mineClosed?: { issueCount: number; nodes: (SearchPull | Record<string, never>)[] }
}

/** Totals of closed pull requests, which a listing does not read in full. */
export interface ClosedTotals {
  MERGED: number
  DECLINED: number
  mine?: { MERGED: number; DECLINED: number }
}

const PULL_FIELDS = `number title body isDraft state mergedAt closedAt createdAt updatedAt url
  headRefName baseRefName headRefOid headRepository { nameWithOwner }
  author { login ... on User { databaseId } ... on Bot { databaseId } }`

function searchPull(p: SearchPull): Pull {
  return {
    number: p.number, title: p.title, body: p.body, draft: p.isDraft,
    state: p.state === 'OPEN' ? 'open' : 'closed', merged_at: p.mergedAt, closed_at: p.closedAt,
    created_at: p.createdAt, updated_at: p.updatedAt, html_url: p.url,
    user: p.author ? { id: p.author.databaseId ?? 0, login: p.author.login } : null,
    head: { ref: p.headRefName, sha: p.headRefOid, repo: p.headRepository ? { full_name: p.headRepository.nameWithOwner } as Repo : null },
    base: { ref: p.baseRefName, sha: '', repo: null }
  }
}
const user = (u: User | null): UserRef => u
  ? { id: String(u.id), displayName: u.login, nickname: u.login.replace(/\[bot\]$/, '') }
  : { id: '', displayName: '' }

function pull(repo: RepoRef, p: Pull): PullRequest {
  return {
    key: `${repo.id}#${p.number}`,
    workspace: repo.workspace,
    repo: repo.slug,
    id: p.number,
    title: p.title,
    description: p.body ?? '',
    state: p.state === 'open' ? 'OPEN' : p.merged_at ? 'MERGED' : 'DECLINED',
    draft: p.draft,
    author: user(p.user),
    sourceBranch: p.head.ref,
    destinationBranch: p.base.ref,
    headCommit: p.head.sha,
    headRepository: p.head.repo?.full_name ?? '',
    createdOn: p.created_at,
    updatedOn: p.updated_at,
    url: p.html_url,
    reviewers: (p.requested_reviewers ?? []).map((r) => ({ user: user(r), state: 'none' })),
    commentCount: (p.comments ?? 0) + (p.review_comments ?? 0)
  }
}

function reviewers(pr: PullRequest, reviews: Review[]): Reviewer[] {
  const byUser = new Map(pr.reviewers.map((r) => [r.user.id, r]))
  for (const r of reviews) {
    if (!r.user || r.state === 'PENDING') continue
    const author = user(r.user)
    if (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED' || r.state === 'DISMISSED') {
      byUser.set(author.id, {
        user: author,
        state: r.state === 'APPROVED' ? 'approved' : r.state === 'CHANGES_REQUESTED' ? 'changes_requested' : 'none'
      })
    } else if (r.state === 'COMMENTED' && (!byUser.has(author.id) || byUser.get(author.id)?.state === 'none')) {
      byUser.set(author.id, { user: author, state: 'commented' })
    }
  }
  return [...byUser.values()]
}

function comment(c: Comment, kind: 0 | 1 | 2, resolved = false): PrComment {
  return {
    id: c.id * 3 + kind,
    author: user(c.user),
    body: c.body,
    createdOn: c.created_at,
    parentId: c.in_reply_to_id ? c.in_reply_to_id * 3 + kind : undefined,
    inline: c.path ? { path: c.path, line: c.line ?? c.original_line ?? undefined } : undefined,
    resolved,
    deleted: false
  }
}

function checkStatus(c: GitHubResult): PipelineStatus {
  if (c.status === 'in_progress') return 'running'
  if (c.status !== 'completed') return 'pending'
  if (c.conclusion === 'success' || c.conclusion === 'skipped' || c.conclusion === 'neutral') return 'passed'
  if (c.conclusion === 'cancelled') return 'stopped'
  return c.conclusion ? 'failed' : 'pending'
}

function checkConclusion(c: GitHubResult): PipelineStep['conclusion'] {
  return c.conclusion === 'skipped' || c.conclusion === 'neutral' ? c.conclusion : undefined
}

function timedStep(id: string, value: WorkflowStep | Check): PipelineStep {
  const start = value.started_at
  const end = value.completed_at
  return {
    id, name: value.name, status: checkStatus(value), conclusion: checkConclusion(value),
    startedOn: start ?? undefined, completedOn: end ?? undefined,
    durationSec: start && end ? Math.max(0, (Date.parse(end) - Date.parse(start)) / 1000) : undefined
  }
}

async function logTail(response: Response, maxLength: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: '', truncated: false }
  const decoder = new TextDecoder()
  let text = ''
  let truncated = false
  for await (const chunk of response.body) {
    text += decoder.decode(chunk, { stream: true })
    if (text.length > maxLength) {
      truncated = true
      text = text.slice(-maxLength)
    }
  }
  text += decoder.decode()
  if (text.length > maxLength) {
    truncated = true
    text = text.slice(-maxLength)
  }
  if (truncated) text = text.slice(text.indexOf('\n') + 1)
  return { text, truncated }
}

function statusState(c: Status): PipelineStatus {
  if (c.state === 'error' || c.state === 'failure') return 'failed'
  return c.state === 'success' ? 'passed' : 'pending'
}

export class GitHubProvider implements PullRequestProvider {
  readonly kind = 'cloud' as const
  private access?: { until: number; result: Promise<GitHubInstallation[]> }
  private me?: { login: string; result: Promise<UserRef> }
  private readonly shared = new Map<string, Promise<unknown>>()

  constructor(private readonly session: GitHubSession, private readonly now: () => number = Date.now) {}

  resetAccess(): void {
    this.access = undefined
    this.me = undefined
  }

  /**
   * One request for identical reads in flight: a PR snapshot asks for reviews, signals and pages
   * from several places at once. Answered reads are not kept here; the session's ETag cache makes
   * repeating them cheap and free of rate-limit cost.
   */
  private share<T>(key: string, read: () => Promise<T>): Promise<T> {
    const hit = this.shared.get(key)
    if (hit) return hit as Promise<T>
    const result = read().finally(() => { if (this.shared.get(key) === result) this.shared.delete(key) })
    this.shared.set(key, result)
    return result
  }

  private json<T>(path: string): Promise<T> {
    return this.share(`json ${path}`, () => this.session.request(path).then((r) => r.json() as Promise<T>))
  }

  private async *pages<T, Page = T[]>(path: string, items: (page: Page) => T[] = (p) => p as T[], publicActions = false): AsyncGenerator<T[]> {
    let next: string | undefined = path + (path.includes('?') ? '&' : '?') + 'per_page=100'
    while (next) {
      const response: Response = publicActions ? await this.session.publicActions(next) : await this.session.request(next)
      const page = (await response.json()) as Page
      yield items(page)
      next = /<([^>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1]
    }
  }

  private all<T, Page = T[]>(path: string, items?: (page: Page) => T[], publicActions = false): Promise<T[]> {
    return this.share(`all ${publicActions ? 'public ' : ''}${path}`, async () => {
      const result: T[] = []
      for await (const page of this.pages<T, Page>(path, items, publicActions)) result.push(...page)
      return result
    })
  }

  installations(refresh = false): Promise<GitHubInstallation[]> {
    if (!refresh && this.access && this.access.until > this.now()) return this.access.result
    const result = this.readInstallations().catch((e: unknown) => {
      if (this.access?.result === result) this.resetAccess()
      throw e
    })
    this.access = { until: this.now() + ACCESS_MS, result }
    return result
  }

  private async readInstallations(): Promise<GitHubInstallation[]> {
    const list = await this.all<Installation, { installations: Installation[] }>('/user/installations', (p) => p.installations)
    return Promise.all(list.map(async ({ id, account, html_url }) => ({
      id,
      account: account?.login ?? '',
      settingsUrl: html_url && /^https:\/\/github\.com\/(?:organizations\/[\w.-]+\/)?settings\/installations\/\d+$/.test(html_url)
        ? html_url : `https://github.com/settings/installations/${id}`,
      repositories: (await this.all<Repo, { repositories: Repo[] }>(`/user/installations/${id}/repositories`, (p) => p.repositories))
        .map((r) => ({ id: r.id, name: r.name, owner: r.owner.login, private: r.private }))
        .sort((a, b) => `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`))
    })))
  }

  async repository(id: string): Promise<GitHubRepository> {
    for (const installation of await this.installations()) {
      const repo = installation.repositories.find((r) => githubRepoId(r.id) === id)
      if (repo) return repo
    }
    throw new Error('github-access')
  }

  private async route(ref: RepoRef): Promise<{ ref: RepoRef; path: string; publicRepo: boolean }> {
    const { owner, name, private: isPrivate } = await this.repository(ref.id ?? '')
    return {
      ref: { id: ref.id, workspace: owner, slug: name },
      publicRepo: isPrivate === false,
      path: `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`
    }
  }

  /** The signed-in user; it changes only with the session, so it is read once per sign-in. */
  whoAmI(): Promise<UserRef> {
    const login = this.session.status().login ?? ''
    if (this.me?.login === login) return this.me.result
    const result = this.json<User>('/user').then(user)
    const entry = { login, result }
    this.me = entry
    result.catch(() => { if (this.me === entry) this.me = undefined })
    return result
  }

  /**
   * What the PR list needs from one repository: every open PR, the latest page of closed ones,
   * my latest closed ones, and totals for the rest. Merged history is counted, never paged through.
   */
  async listing(repo: RepoRef): Promise<{ open: PullRequest[]; closed: PullRequest[]; mine?: PullRequest[]; totals?: ClosedTotals; me: UserRef }> {
    const r = await this.route(repo)
    const meTask = this.whoAmI()
    const [open, closed, me, summary] = await Promise.all([
      this.pulls(r, true, EPOCH),
      this.json<Pull[]>(`${r.path}/pulls?state=closed&sort=updated&direction=desc&per_page=${CLOSED_PAGE}`).then((list) => list.map((p) => pull(r.ref, p))),
      meTask,
      meTask.then((me) => this.closedSummary(r.ref, me.displayName)).catch(() => undefined)
    ])
    return { open, closed, me, ...(summary ?? {}) }
  }

  /** Closed totals and my latest closed PRs in one GraphQL request (GitHub search keeps the per-author index). */
  private async closedSummary(ref: RepoRef, login: string): Promise<{ mine?: PullRequest[]; totals: ClosedTotals } | undefined> {
    const repoQuery = `repo:${ref.workspace}/${ref.slug} is:pr author:${login} sort:updated-desc`
    const query = `query($owner: String!, $name: String!, $merged: String!, $declined: String!) {
      repository(owner: $owner, name: $name) {
        merged: pullRequests(states: MERGED) { totalCount }
        closed: pullRequests(states: CLOSED) { totalCount }
      }
      ${login ? `mineMerged: search(query: $merged, type: ISSUE, first: ${CLOSED_PAGE}) { issueCount nodes { ... on PullRequest { ${PULL_FIELDS} } } }
      mineClosed: search(query: $declined, type: ISSUE, first: ${CLOSED_PAGE}) { issueCount nodes { ... on PullRequest { ${PULL_FIELDS} } } }` : ''}
    }`
    const data = await this.graphql<ClosedSummary>(query, {
      owner: ref.workspace, name: ref.slug, merged: `${repoQuery} is:merged`, declined: `${repoQuery} is:unmerged is:closed`
    })
    if (!data?.repository?.merged || !data.repository.closed) return undefined
    const totals: ClosedTotals = { MERGED: data.repository.merged.totalCount, DECLINED: data.repository.closed.totalCount }
    if (!data.mineMerged || !data.mineClosed) return { totals }
    totals.mine = { MERGED: data.mineMerged.issueCount, DECLINED: data.mineClosed.issueCount }
    const mine = [...data.mineMerged.nodes, ...data.mineClosed.nodes]
      .filter((n): n is SearchPull => 'number' in n)
      .map((n) => pull(ref, searchPull(n)))
    return { mine, totals }
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T | undefined> {
    const response = await this.session.request('/graphql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables })
    })
    const body = (await response.json()) as { errors?: unknown[]; data?: T }
    return body.errors?.length ? undefined : body.data
  }

  private async pulls(r: { ref: RepoRef; path: string }, open: boolean, since: string): Promise<PullRequest[]> {
    const result: PullRequest[] = []
    for await (const page of this.pages<Pull>(`${r.path}/pulls?state=${open ? 'open' : 'closed'}&sort=updated&direction=desc`)) {
      result.push(...page.filter((p) => p.updated_at >= since).map((p) => pull(r.ref, p)))
      if (page.some((p) => p.updated_at < since)) break
    }
    return result
  }

  async listMyPullRequests(repo: RepoRef, state: PrState, role: PrRole = 'author'): Promise<PullRequest[]> {
    const { open, closed, mine, me } = await this.listing(repo)
    if (state === 'OPEN') return open.filter((p) => role === 'author' ? p.author.id === me.id : p.reviewers.some((r) => r.user.id === me.id))
    if (role !== 'author') return []
    return (mine ?? closed.filter((p) => p.author.id === me.id)).filter((p) => p.state === state)
  }

  async listRepoPullRequests(repo: RepoRef, state: PrState, updatedSince: string): Promise<PullRequest[]> {
    const list = await this.pulls(await this.route(repo), state === 'OPEN', updatedSince)
    return list.filter((p) => p.state === state)
  }

  async getPullRequest(repo: RepoRef, id: number): Promise<PullRequest> {
    const r = await this.route(repo)
    const [raw, reviews] = await Promise.all([
      this.json<Pull>(`${r.path}/pulls/${id}`),
      this.all<Review>(`${r.path}/pulls/${id}/reviews`).catch(() => undefined)
    ])
    const pr = pull(r.ref, raw)
    if (reviews) pr.reviewers = reviewers(pr, reviews)
    return pr
  }

  async getDiffStat(repo: RepoRef, id: number): Promise<DiffStat> {
    const r = await this.route(repo)
    const files = (await this.all<File>(`${r.path}/pulls/${id}/files`)).map((f): DiffFile => ({
      path: f.filename,
      status: f.status === 'added' || f.status === 'removed' || f.status === 'renamed' ? f.status : 'modified',
      linesAdded: f.additions,
      linesRemoved: f.deletions
    }))
    return {
      files,
      linesAdded: files.reduce((total, f) => total + f.linesAdded, 0),
      linesRemoved: files.reduce((total, f) => total + f.linesRemoved, 0)
    }
  }

  async getDiff(repo: RepoRef, id: number): Promise<string> {
    const r = await this.route(repo)
    const response = await this.session.request(`${r.path}/pulls/${id}`, { headers: { Accept: 'application/vnd.github.diff' } })
    return response.text()
  }

  /** Merge signals and one page of review threads; the merge checks and the comments share the first page. */
  private signals(ref: RepoRef, id: number, after: string | null = null): Promise<PullSignals | undefined> {
    return this.share(`signals ${ref.workspace}/${ref.slug}#${id}@${after ?? ''}`, () => this.readSignals(ref, id, after))
  }

  private async readSignals(ref: RepoRef, id: number, after: string | null): Promise<PullSignals | undefined> {
    const query = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          headRefOid mergeable mergeStateStatus reviewDecision
          reviewThreads(first: 50, after: $after) { nodes { isResolved comments(first: 1) { nodes { id } } } pageInfo { hasNextPage endCursor } }
        }
      }
    }`
    const data = await this.graphql<{ repository?: { pullRequest?: PullSignals } }>(query, { owner: ref.workspace, name: ref.slug, number: id, after })
    return data?.repository?.pullRequest
  }

  async listComments(repo: RepoRef, id: number): Promise<PrComment[]> {
    const r = await this.route(repo)
    const [discussion, inline, reviews] = await Promise.all([
      this.all<Comment>(`${r.path}/issues/${id}/comments`),
      this.all<Comment>(`${r.path}/pulls/${id}/comments`),
      this.all<Review>(`${r.path}/pulls/${id}/reviews`)
    ])
    const resolvedRoots = new Set<string>()
    if (inline.length) {
      let after: string | null = null
      do {
        const response: PullSignals | undefined = await this.signals(r.ref, id, after).catch(() => undefined)
        const page: PullSignals['reviewThreads'] = response?.reviewThreads
        for (const node of page?.nodes ?? []) {
          const root = node.comments.nodes[0]?.id
          if (root && node.isResolved) resolvedRoots.add(root)
        }
        after = page?.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
      } while (after)
    }
    const resolvedIds = new Set(inline.filter((c) => c.node_id && resolvedRoots.has(c.node_id)).map((c) => c.id))
    return [
      ...discussion.map((c) => comment(c, 0)),
      ...inline.map((c) => comment(c, 1, resolvedIds.has(c.in_reply_to_id ?? c.id))),
      ...reviews.flatMap((r) => r.body && r.submitted_at
        ? [comment({ id: r.id, user: r.user, body: r.body, created_at: r.submitted_at }, 2)] : [])
    ].sort((a, b) => a.createdOn.localeCompare(b.createdOn))
  }

  async getMergeChecks(repo: RepoRef, pr: PullRequest): Promise<MergeChecks> {
    const r = await this.route(repo)
    const p = await this.signals(r.ref, pr.id, null).catch(() => undefined)
    const merge: MergeChecks = {
      requiredApprovals: 0, hasConflicts: false, conflictedFiles: [], mergeState: pr.draft ? 'draft' : 'unknown', reviewDecision: 'unknown'
    }
    if (!p || p.headRefOid !== pr.headCommit) return merge
    merge.reviewDecision = p.reviewDecision === 'APPROVED' ? 'approved'
      : p.reviewDecision === 'CHANGES_REQUESTED' ? 'changes-requested'
      : p.reviewDecision === 'REVIEW_REQUIRED' ? 'required'
      : p.reviewDecision === null && p.mergeStateStatus === 'CLEAN' ? undefined : 'unknown'
    merge.hasConflicts = p.mergeable === 'CONFLICTING' || p.mergeStateStatus === 'DIRTY'
    const state = p.mergeStateStatus
    merge.mergeState = pr.draft || state === 'DRAFT' ? 'draft' : state === 'BLOCKED' ? 'blocked' : state === 'BEHIND' ? 'behind'
      : state === 'UNSTABLE' ? 'checks' : state === 'CLEAN' && p.mergeable === 'MERGEABLE' ? 'clean' : 'unknown'
    return merge
  }

  async getHeadChecks(repo: RepoRef, pr: PullRequest): Promise<Pipeline | null> {
    const r = await this.route(repo)
    const path = `${r.path}/commits/${encodeURIComponent(pr.headCommit)}`
    const [checks, statuses] = await Promise.all([
      this.all<Check, { check_runs: Check[] }>(`${path}/check-runs?filter=latest`, (p) => p.check_runs).catch(() => null),
      this.all<Status>(`${path}/statuses`).catch(() => null)
    ])
    const latestStatuses = new Map<string, Status>()
    for (const s of statuses ?? []) if (!latestStatuses.has(s.context)) latestStatuses.set(s.context, s)
    const steps: PipelineStep[] = [
      ...(checks ?? []).filter((c) => c.head_sha === pr.headCommit).map((c) => ({ ...timedStep(`check:${c.id}`, c), url: c.html_url })),
      ...[...latestStatuses.values()].map((s) => ({
        id: `status:${s.id}`, name: s.context, status: statusState(s),
        startedOn: s.created_at, completedOn: s.state === 'pending' ? undefined : s.updated_at, url: s.target_url
      }))
    ]
    if (!steps.length && checks && statuses) return null
    const checksIncomplete = !checks || !statuses || checks.some((c) => c.head_sha !== pr.headCommit)
    const status = steps.some((s) => s.status === 'failed' || s.status === 'stopped') ? 'failed'
      : checksIncomplete ? 'pending'
      : steps.some((s) => s.status === 'running') ? 'running' : steps.some((s) => s.status === 'pending') ? 'pending' : 'passed'
    return { id: pr.headCommit, buildNumber: 0, checksIncomplete, commit: pr.headCommit, status, steps, createdOn: pr.updatedOn, url: `${pr.url}/checks` }
  }

  listPipelines = async (): Promise<Pipeline[]> => []
  listRepoPipelines = async (): Promise<Pipeline[]> => []
  listPipelineSteps = async (): Promise<PipelineStep[]> => []
  getStepLog = async (): Promise<null> => null

  async listWorkflows(repo: RepoRef, pr: PullRequest): Promise<GitHubWorkflowRun[]> {
    const r = await this.route(repo)
    const runs = await this.all<WorkflowRun, { workflow_runs: WorkflowRun[] }>(
      `${r.path}/actions/runs?head_sha=${encodeURIComponent(pr.headCommit)}`, (p) => p.workflow_runs, r.publicRepo
    )
    return runs.filter((run) => run.head_sha === pr.headCommit).map((run) => ({
      id: `${run.id}:${run.run_attempt}`, name: run.name, attempt: run.run_attempt,
      status: checkStatus(run), conclusion: checkConclusion(run), url: run.html_url
    }))
  }

  private async workflowJobs(r: { path: string; publicRepo: boolean }, pr: PullRequest, runId: string): Promise<WorkflowJob[]> {
    const match = /^(\d+):([1-9]\d*)$/.exec(runId)
    if (!match) throw new Error('github-request')
    const jobs = await this.all<WorkflowJob, { jobs: WorkflowJob[] }>(
      `${r.path}/actions/runs/${match[1]}/attempts/${match[2]}/jobs`, (p) => p.jobs, r.publicRepo
    )
    return jobs.filter((job) => job.head_sha === pr.headCommit && String(job.run_id) === match[1])
  }

  async listWorkflowJobs(repo: RepoRef, pr: PullRequest, runId: string): Promise<PipelineStep[]> {
    const jobs = await this.workflowJobs(await this.route(repo), pr, runId)
    return jobs.map((job) => ({ ...timedStep(`actions:${runId}:${job.id}`, job), url: job.html_url }))
  }

  async workflowLog(repo: RepoRef, pr: PullRequest, pipelineId: string, stepId: string, maxLength: number): Promise<StepLog> {
    const match = /^actions:(\d+:[1-9]\d*):(\d+)$/.exec(pipelineId)
    if (!match) throw new Error('github-request')
    const r = await this.route(repo)
    const jobs = await this.workflowJobs(r, pr, match[1]!)
    const job = jobs.find((entry) => String(entry.id) === match[2])
    if (!job) throw new Error('github-actions-job-missing')
    const wholeJob = timedStep('job', job)
    const steps = [wholeJob, ...(job.steps ?? []).map((step) => timedStep(String(step.number), step))]
    const selected = steps.find((step) => step.id === stepId)
    if (!selected) throw new Error('github-actions-job-missing')
    const metadata = {
      name: job.workflow_name || job.name, id: pipelineId, buildNumber: job.run_id, status: wholeJob.status,
      commit: job.head_sha, createdOn: job.started_at ?? pr.updatedOn, completedOn: wholeJob.completedOn,
      durationSec: wholeJob.durationSec, url: job.html_url, steps
    }
    const base = { steps, job: metadata }
    if (!selected.startedOn || selected.conclusion === 'skipped') return { ...base, text: '', truncated: false, missing: true }
    const path = `${r.path}/actions/jobs/${job.id}${stepId === 'job' ? '' : `/steps/${stepId}`}/logs`
    try {
      const log = await logTail(await this.session.actionLog(path, stepId !== 'job'), maxLength)
      return { ...base, ...log, missing: !log.text }
    } catch (e) {
      if (e instanceof GitHubHttpError && e.status === 403 && e.message === 'github-access') {
        return { ...base, text: '', truncated: false, missing: true, unavailable: 'permissions' }
      }
      if (e instanceof GitHubHttpError && [404, 410].includes(e.status)) return { ...base, text: '', truncated: false, missing: true }
      throw e
    }
  }

  async listActivity(repo: RepoRef, id: number): Promise<PrActivity[]> {
    const r = await this.route(repo)
    const [p, reviews, comments] = await Promise.all([
      this.json<Pull>(`${r.path}/pulls/${id}`),
      this.all<Review>(`${r.path}/pulls/${id}/reviews`),
      this.listComments(repo, id)
    ])
    const list: PrActivity[] = comments.map((c) => ({ kind: 'comment', at: c.createdOn, user: c.author, comment: c }))
    for (const review of reviews) {
      if (review.submitted_at && (review.state === 'APPROVED' || review.state === 'CHANGES_REQUESTED')) {
        list.push({ kind: review.state === 'APPROVED' ? 'approval' : 'changes-requested', at: review.submitted_at, user: user(review.user) })
      }
    }
    if (p.closed_at) list.push({ kind: 'update', at: p.closed_at, user: user(null), state: p.merged_at ? 'MERGED' : 'DECLINED' })
    return list.sort((a, b) => a.at.localeCompare(b.at))
  }
}

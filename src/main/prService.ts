import type { ListArgs, PrDetail, PrFilter, PrGroup, PrListResult, PrRow, StackRailItem } from '@shared/ipc'
import type {
  ApplyTarget,
  ChangeCommit,
  SpendKind,
  Assessment,
  ChangeFile,
  ChangeProposal,
  ChatMessage,
  ContextLink,
  DescriptionSummary,
  JiraIssue,
  LineRef,
  AssessNotice,
  AssessStep,
  RepoRule,
  PrRole,
  PrState,
  PullRequest,
  RepoSettings,
  RulesLoadResult,
  Stack,
  StepLog,
  UiLanguage,
  Usage,
  VibeEvent
} from '@shared/types'
import { extractBugbotNotes, isBugbotAuthor } from '@shared/domain/bugbot'
import { fixItems, fixLabel, fixLine, fixPrompt, reviewNotes } from '@shared/domain/fix'
import { commonBranchPrefix } from '@shared/domain/stack'
import { parseUnifiedDiff } from '@shared/domain/diff'
import { findJiraKey } from '@shared/domain/jira'
import { commitMessage } from '@shared/domain/commitMessage'
import type { AtlassianContext } from './atlassianContext'
import { DEMO_PR_DIFFS } from './demo/prDiffs'
import type { PullRequestProvider } from './providers/pullRequests'
import { repoRef } from './providers/pullRequests'
import type { GitHubProvider } from './providers/github/cloud'
import { isGitHubRepo, prRepoId } from '@shared/domain/repoIdentity'
import type { AgentProvider } from './providers/agent/types'
import type { GitProvider } from './providers/git/types'
import type { Store } from './store/types'
import type { Workspace } from './worktree'
import { AgentError } from './providers/agent/errors'
import { rulesHash } from './providers/agent/assessPrompt'
import { descriptionHash } from './providers/agent/summaryPrompt'
import { tmpdir } from 'node:os'
import { buildRow, compareByReadiness, compareByUpdated, matchesQuery, type PrSnapshot } from './view'
import type { FollowUpBox } from './followups'
import { followUpsFromBugbot, followUpsFromComments, type HandoffContext } from '@shared/domain/followups'
import { matchesAny } from '@shared/domain/glob'
import { inThread, threadRoot } from '@shared/domain/chatThreads'
import { linkedRequirements, requirementsHash } from './requirements'
import type { FollowUp, Memory, MemoryEvidence } from '@shared/types'
import type { MemoryBox, MemoryDraft } from './memory'
import type { JiraDraftView, JiraIssueCreated, LearnRun } from '@shared/ipc'
import type { JiraDraft } from '@shared/types'
import { defaultProject, draftFromFollowUp, extraFields, fitDraft, issueFields, missingRequired } from '@shared/domain/jiraDraft'
import { AtlassianHttpError } from './providers/atlassian/cloud'
import { MEMORY_LIMITS, memoryHash, parseRemember, type LearnComment, type LearnJira, type MemoryContext } from '@shared/domain/memory'

export interface PrServiceDeps {
  bitbucket: PullRequestProvider
  github?: GitHubProvider
  agent: AgentProvider
  git: GitProvider
  snapshots: Store
  repos: () => RepoSettings[]
  loadRules: (dir: string) => Promise<RulesLoadResult>
  /** Jira issues and Confluence rules; absent in tests that do not need them */
  atlassian?: AtlassianContext
  /** PR worktrees; without it the agent gets no folder (fine for the fake) */
  workspaces?: WorkspaceProvider
  /** Keep each scratch worktree reserved through agent switches and settings changes. */
  changesInProgress: Set<string>
  emit?: (e: VibeEvent) => void
  /** language of the agent's answers; a description summary is kept per language */
  language?: () => UiLanguage
  now?: () => number
  listTtlMs?: number
  /** the Inbox; absent in tests that do not need it */
  followUps?: FollowUpBox
  /** memory; absent in tests that do not need it */
  memory?: MemoryBox
  /** learn after my PRs merge or decline (real mode; demo learns only on request) */
  autoLearn?: boolean
}

const LEARN_FIRST_DAYS = 14
const LEARN_PRS = 10

export interface WorkspaceProvider {
  ensure(pr: PullRequest, localPath: string): Promise<Workspace>
  diff(pr: PullRequest, ws: Workspace): Promise<string | null>
  pathFor(pr: PullRequest): string
  isGitRepo(dir: string): Promise<boolean>
  sandbox(pr: PullRequest, localPath: string, patch?: string): Promise<string>
  sandboxDiff(path: string): Promise<string>
  checkout(localPath: string): Promise<{ git: boolean; branch: string | null; dirty: string[] }>
  applyToCheckout(localPath: string, patch: string, files: string[]): Promise<void>
  commitInCheckout(localPath: string, files: string[], message: string): Promise<string>
  pushCheckout(localPath: string): Promise<void>
  /** the PR diff from the clone's git objects, without checking anything out */
  diffInClone?(pr: PullRequest, localPath: string): Promise<string | null>
  /** removes the scratch copy of a PR */
  dropSandbox?(pr: PullRequest, localPath: string): Promise<void>
}

export interface AssessResult {
  assessed: string[]
  /** already assessed for this commit, rules and model: nothing was sent */
  cached: string[]
  errors: string[]
}

const STATES: PrState[] = ['OPEN', 'MERGED', 'DECLINED']

const RECENT_KEY = 'recentAssessments'
const RECENT_LIMIT = 20

interface Listing {
  at: number
  prs: Map<string, PullRequest[]> // `${role}:${state}` → PRs across repos
  errors: string[]
  /** repos whose PRs could not be listed */
  failed: Set<string>
  /** closed PRs counted but not fetched, by `${scope}:${state}:${repoId}` (GitHub reads only the latest page) */
  hidden: Map<string, number>
}

export type SpendLedger = Partial<Record<SpendKind, { runs: number; tokens: number; usd: number }>>

/** What the agent cost on one PR, by kind, for the PR's "Path" tab. `runs` 0 adds a late cost to the last run. */
export function recordSpend(store: Store, prKey: string, kind: SpendKind, tokens: number, usd: number, runs = 1): void {
  const key = `spend:${prKey}`
  const ledger = store.getJson<SpendLedger>(key) ?? {}
  const e = ledger[kind] ?? { runs: 0, tokens: 0, usd: 0 }
  ledger[kind] = { runs: e.runs + runs, tokens: e.tokens + tokens, usd: Math.max(0, e.usd + usd) }
  store.setJson(key, ledger)
}

export class BudgetExceededError extends AgentError {
  constructor() {
    super('budget-exceeded')
  }
}

/** Should this PR be assessed without a click? Pure, for the auto-assess queue. */
export function wantsAutoAssess(pr: PullRequest, trigger: RepoSettings['evalTrigger'], latest: Assessment | null): boolean {
  if (pr.state !== 'OPEN' || trigger === 'manual') return false
  if (trigger === 'commit-no-draft' && pr.draft) return false
  return !latest || latest.commit !== pr.headCommit
}

export class PrService {
  private listing: Listing | null = null
  private listGeneration = 0
  private loading: Promise<Listing> | null = null
  private snapshots = new Map<string, PrSnapshot>()
  /** the previous listing's snapshots: a GitHub row whose PR did not change re-reads only its checks */
  private stale = new Map<string, PrSnapshot>()
  /** snapshots that reused comments from an earlier listing; the PR page reads those in full */
  private readonly reused = new WeakSet<PrSnapshot>()
  private plans = new Map<string, { title?: string; planPath?: string }>()
  private autoQueue: string[] = []
  private autoRunning = false
  /** PR heads auto-assess already tried, so a failing PR is not retried on every refresh */
  private autoTried = new Set<string>()
  private gitRepos = new Map<string, boolean>()
  /** assessments running now, by PR key, so the PR screen can stop one */
  private running = new Map<string, AbortController>()
  private readonly chatting = new Map<string, AbortController>()
  private stopped = false
  private learning = false

  constructor(private readonly d: PrServiceDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  // ---------- listing ----------

  invalidateRepos(): void {
    this.listing = null
    this.loading = null
    this.listGeneration++
    this.snapshots = new Map()
    this.stale = new Map()
  }

  private provider(repoId: string): PullRequestProvider {
    if (!isGitHubRepo(repoId)) return this.d.bitbucket
    if (!this.d.github) throw new Error('github-sign-in-required')
    return this.d.github
  }

  private async load(refresh = false): Promise<Listing> {
    const ttl = this.d.listTtlMs ?? 60_000
    if (this.loading) return this.loading
    if (!refresh && this.listing && this.now() - this.listing.at < ttl) return this.listing
    const loading = this.fetchListing().finally(() => {
      if (this.loading === loading) this.loading = null
    })
    this.loading = loading
    return loading
  }

  private async fetchListing(): Promise<Listing> {
    const generation = this.listGeneration
    const prs = new Map<string, PullRequest[]>()
    const errors: string[] = []
    const failed = new Set<string>()
    const hidden = new Map<string, number>()
    const add = (key: string, list: PullRequest[]) => {
      const current = prs.get(key) ?? []
      current.push(...list)
      prs.set(key, current)
    }
    const jobs: Promise<void>[] = []
    for (const repo of this.d.repos()) {
      if (isGitHubRepo(repo.id) && this.d.github) {
        jobs.push(this.d.github.listing(repoRef(repo)).then(({ open, closed, mine, totals, me }) => {
          for (const state of STATES) {
            const list = state === 'OPEN' ? open : closed.filter((p) => p.state === state)
            const own = state === 'OPEN' || !mine ? list.filter((p) => p.author.id === me.id) : mine.filter((p) => p.state === state)
            add(`${repo.id}:${state}`, list)
            add(`author:${state}`, own)
            if (state === 'OPEN' || !totals) continue
            hidden.set(`${repo.id}:${state}:${repo.id}`, Math.max(0, totals[state] - list.length))
            if (totals.mine) hidden.set(`author:${state}:${repo.id}`, Math.max(0, totals.mine[state] - own.length))
          }
          add('reviewer:OPEN', open.filter((p) => p.reviewers.some((r) => r.user.id === me.id)))
        }).catch((e: unknown) => {
          failed.add(repo.id)
          errors.push(`${repo.workspace}/${repo.slug}: ${message(e)}`)
        }))
        continue
      }
      for (const role of ['author', 'reviewer'] as PrRole[]) {
        for (const state of STATES) {
          if (role === 'reviewer' && state !== 'OPEN') continue
          jobs.push(
            this.d.bitbucket.listMyPullRequests(repoRef(repo), state, role)
              .then((list) => add(`${role}:${state}`, list))
              .catch((e: unknown) => {
                failed.add(repo.id)
                errors.push(`${repo.id}: ${message(e)}`)
              })
          )
        }
      }
    }
    await Promise.all(jobs)
    if (generation !== this.listGeneration) return this.load()
    this.stale = this.snapshots
    this.snapshots = new Map()
    this.listing = { at: this.now(), prs, errors: [...new Set(errors)], failed, hidden }
    return this.listing
  }

  /**
   * Everything a row needs about one PR. light: a GitHub PR whose head and update time did not
   * change since the last listing keeps its files, comments and reviews and re-reads only CI and
   * mergeability, which change without touching the PR (3 requests instead of 9, mostly free 304s).
   */
  private async snapshot(listed: PullRequest, light = false): Promise<PrSnapshot> {
    const cacheKey = `${listed.key}@${listed.headCommit}@${listed.updatedOn}`
    const snapshots = this.snapshots
    const hit = snapshots.get(cacheKey)
    if (hit && (light || !this.reused.has(hit))) return hit
    const repoId = prRepoId(listed)
    const provider = this.provider(repoId)
    const repo = repoRef(this.settingsFor(repoId))
    const github = isGitHubRepo(repoId)
    const previous = light && github ? this.stale.get(cacheKey) : undefined
    if (previous && provider.getHeadChecks) {
      const [pipeline, mergeChecks] = await Promise.all([provider.getHeadChecks(repo, previous.pr), provider.getMergeChecks(repo, previous.pr)])
      const snap: PrSnapshot = { ...previous, pipeline, mergeChecks }
      this.reused.add(snap)
      snapshots.set(cacheKey, snap)
      return snap
    }
    const pr = github ? await provider.getPullRequest(repo, listed.id) : listed
    const diffTask = provider.getDiffStat(repo, pr.id)
    const commentsTask = provider.listComments(repo, pr.id)
    const [diff, comments, pipeline, mergeChecks] = await Promise.all([
      github ? diffTask.catch(() => null) : diffTask,
      github ? commentsTask.catch(() => null) : commentsTask,
      provider.getHeadChecks ? provider.getHeadChecks(repo, pr) : this.branchPipeline(provider, repo, pr),
      provider.getMergeChecks(repo, pr)
    ])
    const snap: PrSnapshot = {
      pr, diff: diff ?? { files: [], linesAdded: 0, linesRemoved: 0 }, comments: comments ?? [], pipeline, mergeChecks,
      ...(github ? { githubUnavailable: { files: !diff, comments: !comments } } : {})
    }
    snapshots.set(cacheKey, snap)
    snapshots.set(`${pr.key}@${pr.headCommit}@${pr.updatedOn}`, snap)
    return snap
  }

  private async branchPipeline(provider: PullRequestProvider, repo: ReturnType<typeof repoRef>, pr: PullRequest) {
    const pipelines = await provider.listPipelines(repo, pr.sourceBranch)
    const latest = pipelines.find((p) => p.commit === pr.headCommit) ?? pipelines[0] ?? null
    return latest ? { ...latest, steps: await provider.listPipelineSteps(repo, latest.id) } : null
  }

  private settingsFor(repoId: string): RepoSettings {
    const s = this.d.repos().find((r) => r.id === repoId)
    if (!s) throw new Error(`Unknown repo ${repoId}`)
    return s
  }

  private async stackTitle(stack: Stack, prs: PullRequest[], settings: RepoSettings): Promise<{ title?: string; planPath?: string }> {
    const cached = this.plans.get(stack.id)
    if (cached) return cached
    const branches = prs.map((p) => p.sourceBranch)
    const prefix = commonBranchPrefix(branches) ?? ''
    const plan = prefix && settings.localPath ? await this.d.git.findPlan(settings.localPath, settings.plansGlob, prefix) : null
    const out = plan ? { title: plan.title, planPath: plan.path } : prefix ? { title: prefix } : {}
    this.plans.set(stack.id, out)
    return out
  }

  /** Builds rows for a set of PRs, with stacks detected among them. */
  private async rowsFor(prs: PullRequest[], detail?: PrSnapshot): Promise<{ rows: PrRow[]; stacks: Stack[] }> {
    const stacks: Stack[] = []
    const byRepo = new Map<string, PullRequest[]>()
    for (const pr of prs) {
      const id = prRepoId(pr)
      byRepo.set(id, [...(byRepo.get(id) ?? []), pr])
    }
    for (const [repoId, list] of byRepo) {
      for (const st of this.d.git.detectStacks(list)) {
        if (st.prKeys.length > 1) {
          const members = st.prKeys.map((k) => list.find((p) => p.key === k)).filter((p): p is PullRequest => !!p)
          Object.assign(st, await this.stackTitle(st, members, this.settingsFor(repoId)))
        }
        stacks.push(st)
      }
    }
    const stackOf = new Map<string, Stack>()
    for (const st of stacks) for (const k of st.prKeys) stackOf.set(k, st)

    const rows = await Promise.all(
      prs.map(async (pr) => {
        const settings = this.settingsFor(prRepoId(pr))
        const snap = detail?.pr.key === pr.key
          ? detail
          : pr.state === 'OPEN'
            ? await this.snapshot(pr, true)
            : {
                pr,
                diff: { files: [], linesAdded: 0, linesRemoved: 0 },
                comments: [],
                pipeline: null,
                mergeChecks: { requiredApprovals: 0, hasConflicts: false, conflictedFiles: [] }
              }
        const assessment = this.assessment(pr.key)
        const row = buildRow(snap, settings, stackOf.get(pr.key), assessment)
        const hash = requirementsHash(linkedRequirements(this.d.snapshots, pr.key))
        if (assessment && (assessment.requirementsHash ?? '') !== hash) row.assessmentStale = true
        return row
      })
    )
    return { rows, stacks }
  }

  private assessment(key: string): Assessment | null {
    return this.d.snapshots.latestAssessment(key) ?? null
  }

  private epicOf(key: string): { key: string; title: string } | undefined {
    return this.assessment(key)?.epic ?? this.d.snapshots.getJson<{ key: string; title: string }>(`epic:${key}`)
  }

  async listPrs(args: ListArgs & { refresh?: boolean }): Promise<PrListResult> {
    const repos = this.d.repos()
    const usage = this.d.snapshots.getUsage(today(this.now()))
    const source = this.d.bitbucket.kind === 'fixture' ? 'demo' : 'cloud'
    if (!repos.length) {
      return {
        groups: [],
        counts: { OPEN: 0, MERGED: 0, DECLINED: 0 },
        needsAssessment: [],
        rail: { mine: 0, review: 0, blocking: 0, repos: [], epics: [] },
        mineOpen: [],
        fetchedAt: new Date(this.now()).toISOString(),
        usage,
        source,
        notice: 'no-repos',
        errors: []
      }
    }
    const listing = await this.load(args.refresh)
    const role: PrRole = args.filter.kind === 'review' ? 'reviewer' : 'author'
    const githubFilter = args.filter.kind === 'repo' && isGitHubRepo(args.filter.repoId) ? args.filter.repoId : null
    const scope = githubFilter ?? role
    const mineOpen = listing.prs.get('author:OPEN') ?? []
    const mine = await this.rowsFor(mineOpen)
    const mineRows = mine.rows
    this.queueAutoAssess(mineOpen)
    this.queueLearn(listing)

    const predicate = (row: PrRow): boolean => this.filterRow(row, args.filter)

    const counts = { OPEN: 0, MERGED: 0, DECLINED: 0 } as Record<PrState, number>
    // Closed PRs GitHub counted but the listing did not read, for the scope and filter shown.
    const hiddenFor = (state: PrState): number => {
      if (args.filter.kind !== 'repo' && args.filter.kind !== 'mine') return 0
      let n = 0
      for (const r of repos) if (args.filter.kind === 'mine' || r.id === args.filter.repoId) n += listing.hidden.get(`${scope}:${state}:${r.id}`) ?? 0
      return n
    }
    for (const state of STATES) {
      const prs = listing.prs.get(`${scope}:${state}`) ?? []
      if (state === 'OPEN' && scope === 'author') counts[state] = mineRows.filter(predicate).length
      else if (args.filter.kind === 'blocking') counts[state] = 0
      else {
        counts[state] = prs.filter((p) => {
          if (args.filter.kind === 'repo') return prRepoId(p) === args.filter.repoId
          if (args.filter.kind === 'epic') return this.epicOf(p.key)?.key === args.filter.key
          return true
        }).length + hiddenFor(state)
      }
    }

    const selected = listing.prs.get(`${scope}:${args.state}`) ?? []
    const { rows, stacks } = scope === 'author' && args.state === 'OPEN' ? mine : await this.rowsFor(selected)
    const visible = rows.filter(predicate).filter((r) => matchesQuery(r, args.query ?? ''))
    const groups = this.group(visible, stacks, args.sort)
    const older = args.query ? 0 : hiddenFor(args.state)

    const epics = new Map<string, { key: string; title: string; count: number }>()
    for (const r of mineRows) {
      const e = this.epicOf(r.key)
      if (!e) continue
      const cur = epics.get(e.key) ?? { key: e.key, title: e.title, count: 0 }
      cur.count++
      epics.set(e.key, cur)
    }

    const bitbucketMissing = !repos.some((r) => isGitHubRepo(r.id)) && listing.errors.some((e) => e.includes('bitbucket-not-configured'))
    return {
      groups,
      counts,
      needsAssessment: mineRows.filter((r) => !r.assessed || r.assessmentStale).map((r) => r.key),
      rail: {
        mine: mineRows.length,
        review: (listing.prs.get('reviewer:OPEN') ?? []).length,
        blocking: mineRows.filter((r) => r.readiness.blockers > 0).length,
        repos: repos.map((r) => ({ id: r.id, slug: r.slug, count: isGitHubRepo(r.id) ? (listing.prs.get(`${r.id}:OPEN`)?.length ?? 0) : mineRows.filter((x) => x.repoId === r.id).length })),
        epics: [...epics.values()]
      },
      mineOpen: this.group(mineRows, mine.stacks, 'readiness')
        .flatMap((g) => g.rows)
        .map((r) => ({ key: r.key, id: r.id, shortLabel: r.shortLabel, readiness: r.readiness })),
      fetchedAt: new Date(listing.at).toISOString(),
      usage,
      source,
      ...(older ? { older } : {}),
      ...(bitbucketMissing ? { notice: 'not-configured' as const } : {}),
      errors: listing.errors.filter((e) => (!bitbucketMissing || !e.includes('bitbucket-not-configured')) &&
        (!githubFilter || !e.includes('bitbucket-not-configured')))
    }
  }

  private filterRow(row: PrRow, f: PrFilter): boolean {
    switch (f.kind) {
      case 'mine':
      case 'review':
        return true
      case 'blocking':
        return row.state === 'OPEN' && row.readiness.blockers > 0
      case 'repo':
        return row.repoId === f.repoId
      case 'epic':
        return this.epicOf(row.key)?.key === f.key
    }
  }

  private group(rows: PrRow[], stacks: Stack[], sort: ListArgs['sort']): PrGroup[] {
    const cmp = sort === 'updated' ? compareByUpdated : compareByReadiness
    const byKey = new Map(rows.map((r) => [r.key, r]))
    const groups: PrGroup[] = []
    const singles: PrRow[] = []
    for (const st of stacks) {
      const members = st.prKeys.map((k) => byKey.get(k)).filter((r): r is PrRow => !!r)
      if (!members.length) continue
      if (st.prKeys.length > 1 && members.length > 1) groups.push({ kind: 'stack', stack: st, rows: members })
      else singles.push(...members.map((m) => ({ ...m, stackPos: 'single' as const })))
    }
    singles.sort(cmp)
    groups.sort((a, b) => cmp(a.rows[0] as PrRow, b.rows[0] as PrRow))
    if (singles.length) groups.push({ kind: 'singles', rows: singles })
    return groups
  }

  // ---------- detail ----------

  async openPullRequests(repoId: string): Promise<PullRequest[]> {
    const { prs } = await this.load()
    if (isGitHubRepo(repoId)) return prs.get(`${repoId}:OPEN`) ?? []
    const open = [...(prs.get('author:OPEN') ?? []), ...(prs.get('reviewer:OPEN') ?? [])]
    return [...new Map(open.filter((pr) => prRepoId(pr) === repoId).map((pr) => [pr.key, pr])).values()]
  }

  /**
   * Open PRs by repo, fresh, for the worktree cleanup. A repo whose listing failed is left
   * out, so a network error never reads as "every PR closed".
   */
  async openPrsForCleanup(): Promise<Map<string, PullRequest[]>> {
    const listing = await this.load(true)
    const out = new Map<string, PullRequest[]>()
    for (const repo of this.d.repos()) {
      if (listing.failed.has(repo.id)) continue
      out.set(repo.id, await this.openPullRequests(repo.id))
    }
    return out
  }

  async currentPrState(key: string): Promise<PrState> {
    const { repoId, id } = parseKey(key)
    return (await this.provider(repoId).getPullRequest(repoRef(this.settingsFor(repoId)), id)).state
  }

  /** A PR by key: use the listing if present. */
  pullRequest(key: string): Promise<PullRequest> {
    return this.findPr(key)
  }

  private async findPr(key: string): Promise<PullRequest> {
    const { repoId, id } = parseKey(key)
    // A GitHub PR can open while the repository's paginated history is refreshing.
    const listing = isGitHubRepo(repoId) ? this.listing : await this.load()
    for (const list of listing?.prs.values() ?? []) {
      const pr = list.find((p) => p.key === key)
      if (pr) return pr
    }
    return this.provider(repoId).getPullRequest(repoRef(this.settingsFor(repoId)), id)
  }

  async getPr(key: string): Promise<PrDetail> {
    const snap = await this.snapshot(await this.findPr(key))
    const { pr } = snap
    const repoId = prRepoId(pr)
    const settings = this.settingsFor(repoId)
    const github = isGitHubRepo(repoId)
    const listing = github ? this.listing : await this.load()
    const siblings = pr.state === 'OPEN'
      ? (listing?.prs.get(github ? `${repoId}:OPEN` : 'author:OPEN') ?? []).filter((p) => prRepoId(p) === repoId)
      : [pr]
    const candidates = [...siblings.filter((p) => p.key !== pr.key), pr]
    const stackKeys = github ? this.d.git.detectStacks(candidates).find((stack) => stack.prKeys.includes(key))?.prKeys : undefined
    // A GitHub repo lists everyone's open PRs; snapshot only this PR's stack, not the whole repository.
    const scope = stackKeys ? candidates.filter((p) => stackKeys.includes(p.key)) : github ? [pr] : candidates
    const { rows, stacks } = await this.rowsFor(scope, snap)
    const row = rows.find((r) => r.key === key) as PrRow
    const stack = stacks.find((s) => s.prKeys.includes(key))
    const assessment = this.assessment(key)
    const jira = await this.jiraFor(pr, settings)
    const requirements = linkedRequirements(this.d.snapshots, key)

    const stackRail: StackRailItem[] = []
    if (stack && stack.prKeys.length > 1) {
      const bottom = rows.find((r) => r.key === stack.prKeys[0])
      stackRail.push({ label: bottom?.destinationBranch ?? 'main', state: 'done' })
      for (const k of stack.prKeys) {
        const r = rows.find((x) => x.key === k)
        if (!r) continue
        stackRail.push({
          label: `#${r.id} ${r.shortLabel}`,
          key: r.key,
          id: r.id,
          state: r.key === key ? 'current' : r.readiness.ready || r.state === 'MERGED' ? 'done' : 'open'
        })
      }
    }

    const bugbotAuthor = settings.bugbotAuthor
    const openDiscussions = snap.comments.filter(
      (c) => !c.deleted && !c.resolved && c.parentId === undefined && (!snap.githubUnavailable || c.inline) && !isBugbotAuthor(c, bugbotAuthor)
    ).length

    // review comments that defer work, and Bugbot findings that do not block, go to the Inbox
    const box = this.d.followUps
    if (box && pr.state === 'OPEN') {
      const repoId = prRepoId(pr)
      box.ingest(repoId, pr, [
        ...followUpsFromComments(snap.comments, (c) => isBugbotAuthor(c, bugbotAuthor)),
        ...followUpsFromBugbot(extractBugbotNotes(snap.comments, bugbotAuthor), settings.bugbotBlocking)
      ])
    }

    const chat = this.d.snapshots.getChat(key)
    const summary = this.d.snapshots.getJson<DescriptionSummary>(`descSummary:${key}`)
    const changes: Record<string, ChangeProposal> = {}
    for (const m of chat) {
      const c = m.changeId ? this.change(m.changeId) : undefined
      if (c) changes[c.id] = c
    }

    return {
      row,
      pr,
      diff: snap.diff,
      pipeline: snap.pipeline,
      mergeChecks: snap.mergeChecks,
      ...(snap.githubUnavailable ? { github: { unavailable: snap.githubUnavailable, comments: snap.comments } } : {}),
      bugbotNotes: extractBugbotNotes(snap.comments, bugbotAuthor),
      openDiscussions,
      reviewNotes: reviewNotes(snap.comments, bugbotAuthor, pr.author.id),
      assessment,
      requirements,
      requirementsStale: !!assessment && (
        (assessment.requirementsHash ?? '') !== requirementsHash(requirements) || (requirements.length > 0 && assessment.commit !== pr.headCommit)
      ),
      jira,
      stackRail,
      worktreePath: await this.agentFolder(pr, settings),
      chat,
      descriptionSummary: summary ? { ...summary, stale: summary.hash !== descriptionHash(pr.description, this.lang()) } : null,
      changes,
      models: await this.d.agent.listModels().catch(() => []),
      settings,
      agentAvailable: this.d.agent.available ? await this.d.agent.available() : this.d.agent.kind !== 'unavailable',
      agentKind: this.d.agent.kind,
      followUps: box?.forPr(key) ?? [],
      notRelevant: (this.d.snapshots.getJson<{ prKey: string; rule: string }[]>(`rules.notRelevant:${settings.id}`) ?? []).filter((x) => x.prKey === key).map((x) => x.rule)
    }
  }

  // ---------- agent ----------

  /** Folder and diff for the agent. The fake needs neither, so demo mode never touches git. */
  private async workspace(pr: PullRequest, settings: RepoSettings): Promise<{ cwd: string | null; patch: string | null }> {
    if ((this.d.agent.kind !== 'cursor' && this.d.agent.kind !== 'codex') || !this.d.workspaces) return { cwd: settings.localPath || null, patch: null }
    const ws = await this.d.workspaces.ensure(pr, settings.localPath)
    return { cwd: ws.path, patch: await this.d.workspaces.diff(pr, ws) }
  }

  /** Where the agent will read this PR: its worktree, or the folder itself when it is not a git repo. */
  private async agentFolder(pr: PullRequest, settings: RepoSettings): Promise<string> {
    const ws = this.d.workspaces
    if (!ws || !settings.localPath) return settings.localPath
    let git = this.gitRepos.get(settings.localPath)
    if (git === undefined) {
      git = await ws.isGitRepo(settings.localPath)
      this.gitRepos.set(settings.localPath, git)
    }
    return git ? ws.pathFor(pr) : settings.localPath
  }

  /** Repo rules from the clone plus the enabled Confluence layers. */
  async rulesFor(settings: RepoSettings): Promise<{ rules: RepoRule[]; skipped: string[] }> {
    const repo = settings.localPath ? (await this.d.loadRules(settings.localPath)).rules : []
    const repoOn = settings.ruleLayers.find((l) => l.level === 'repo')?.enabled ?? true
    const cf = this.d.atlassian ? await this.d.atlassian.rules(settings) : { rules: [], failed: false }
    return { rules: [...cf.rules, ...(repoOn ? repo : [])], skipped: cf.failed ? ['Confluence'] : [] }
  }

  /** The PR's Jira issue (cached); also remembers its epic for the list rail. Never throws. */
  private async jiraFor(pr: PullRequest, settings: RepoSettings, fresh = false): Promise<JiraIssue | null> {
    if (!this.d.atlassian) return null
    const key = findJiraKey(settings.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description)
    const issue = await this.d.atlassian.issue(key, settings, fresh).catch(() => null)
    if (issue?.epic) this.d.snapshots.setJson(`epic:${pr.key}`, { key: issue.epic.key, title: issue.epic.title })
    return issue
  }

  /** Creates or updates the PR worktree, for "Open in Cursor". */
  async prepareWorkspace(key: string): Promise<string> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    if (!this.d.workspaces) {
      if (!settings.localPath) throw new AgentError('no-local-clone')
      return settings.localPath
    }
    return (await this.d.workspaces.ensure(pr, settings.localPath)).path
  }

  /**
   * Assesses PRs one by one. An assessment is cached by head commit + rule set + model:
   * a PR that has not changed is not sent again unless `force` (the "reassess" link).
   */
  async assess(keys: string[], opts: { force?: boolean } = {}): Promise<AssessResult> {
    const out: AssessResult = { assessed: [], cached: [], errors: [] }
    for (const key of keys) {
      if (this.stopped) break
      try {
        const pr = await this.findPr(key)
        const settings = this.settingsFor(prRepoId(pr))
        const { rules, skipped } = await this.rulesFor(settings)
        const latest = this.assessment(key)
        const memories = this.d.memory ? this.d.memory.forPrompt(await this.memoryContext(pr, settings)) : []
        if (
          !opts.force &&
          latest &&
          latest.commit === pr.headCommit &&
          (latest.requestedModel ?? latest.model) === settings.reviewModel &&
          (latest.provider === 'codex') === (this.d.agent.kind === 'codex') &&
          (latest.rulesHash === undefined || latest.rulesHash === rulesHash(rules)) &&
          (latest.requirementsHash ?? '') === requirementsHash(linkedRequirements(this.d.snapshots, key)) &&
          (latest.memory?.hash ?? '') === (memories.length ? memoryHash(memories) : '')
        ) {
          out.cached.push(key)
          continue
        }
        const usage = this.d.snapshots.getUsage(today(this.now()))
        if (usage.usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
        await this.runAssessment(pr, settings, rules, skipped, memories)
        out.assessed.push(key)
      } catch (e) {
        out.errors.push(`${key}: ${message(e)}`)
      }
    }
    if (out.assessed.length) this.d.emit?.({ type: 'assessed', prKeys: out.assessed })
    return out
  }

  private lang(): UiLanguage {
    return this.d.language?.() ?? 'en'
  }

  /**
   * A short summary of the PR description, kept by PR. It is made again only when the
   * description or the language changed (or `force`), so opening the PR again costs nothing.
   */
  async summarizeDescription(key: string, opts: { force?: boolean } = {}): Promise<DescriptionSummary> {
    const pr = await this.findPr(key)
    if (!pr.description.trim()) throw new AgentError('description-empty')
    const settings = this.settingsFor(prRepoId(pr))
    const language = this.lang()
    const hash = descriptionHash(pr.description, language)
    const saved = this.d.snapshots.getJson<DescriptionSummary>(`descSummary:${key}`)
    if (!opts.force && saved?.hash === hash) return saved
    const usage = this.d.snapshots.getUsage(today(this.now()))
    if (usage.usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
    const model = settings.chatModel
    // the text is in the prompt: any folder will do, so no worktree is made for this
    const reply = await this.d.agent.summarize({ pr, model, language, cwd: settings.localPath || tmpdir() })
    const s: DescriptionSummary = {
      hash,
      language,
      text: reply.text,
      model: reply.model ?? model,
      createdOn: new Date(this.now()).toISOString(),
      tokens: reply.tokens,
      costUsd: reply.costUsd
    }
    this.d.snapshots.setJson(`descSummary:${key}`, s)
    this.d.snapshots.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    recordSpend(this.d.snapshots, key, 'other', reply.tokens, reply.costUsd)
    return s
  }

  /** One assessment with live progress; the PR screen can stop it with `cancelAssess`. */
  private async runAssessment(pr: PullRequest, settings: RepoSettings, rules: RepoRule[], skipped: string[], memories: Memory[] = []): Promise<void> {
    const key = pr.key
    if (this.stopped) throw new AgentError('assess-cancelled')
    if (this.running.has(key)) throw new AgentError(this.d.agent.kind === 'codex' ? 'codex-busy' : 'cursor-busy')
    const ctrl = new AbortController()
    this.running.set(key, ctrl)
    const step = (s: AssessStep): void => this.d.emit?.({ type: 'assess-progress', prKey: key, at: this.now(), step: s })
    try {
      step({ kind: 'phase', phase: 'workspace' })
      const snap = await this.snapshot(pr)
      const { cwd, patch } = await this.workspace(pr, settings)
      if (ctrl.signal.aborted) throw new AgentError('assess-cancelled')
      step({ kind: 'phase', phase: 'jira' })
      const jira = await this.jiraFor(pr, settings, true)
      if (ctrl.signal.aborted) throw new AgentError('assess-cancelled')
      step({ kind: 'phase', phase: 'agent' })
      const day = today(this.now())
      let created = ''
      const requirements = linkedRequirements(this.d.snapshots, key)
      const raw = await this.d.agent.assess({
        requirements,
        pr,
        diff: snap.diff,
        comments: snap.comments,
        rules,
        model: settings.reviewModel,
        cwd,
        patch,
        jira,
        ...(memories.length ? { memories } : {}),
        signal: ctrl.signal,
        onProgress: step,
        onLateCost: (usd) => this.lateCost(key, created, day, usd)
      })
      if (ctrl.signal.aborted) throw new AgentError('assess-cancelled')
      step({ kind: 'phase', phase: 'saving' })
      const a = withContext(raw, jira, rules)
      if (requirements.length) a.requirementsHash = requirementsHash(requirements)
      created = a.createdOn
      if (a.memory?.used.length) this.d.memory?.used(a.memory.used)
      if (skipped.length) a.skippedSources = skipped
      this.d.snapshots.putAssessment(a)
      this.d.snapshots.addUsage(day, a.tokens, a.costUsd)
      recordSpend(this.d.snapshots, pr.key, 'assess', a.tokens, a.costUsd)
      if (a.followUps?.length) {
        this.d.followUps?.ingest(
          settings.id,
          pr,
          a.followUps.map((draft) => ({ draft, origin: { kind: 'assessment', author: a.model, commit: a.commit } }))
        )
      }
      step({ kind: 'end', outcome: 'done' })
      this.notify(pr, { outcome: 'done', fail: a.rules.filter((r) => r.verdict === 'fail').length, warn: a.rules.filter((r) => r.verdict === 'warn').length, ...(a.summary ? { summary: a.summary } : {}) })
    } catch (e) {
      const cancelled = e instanceof AgentError && e.code === 'assess-cancelled'
      step({ kind: 'end', outcome: cancelled ? 'cancelled' : 'error', ...(cancelled ? {} : { error: message(e) }) })
      // a stop the user asked for needs no notice
      if (!cancelled) this.notify(pr, { outcome: 'error', fail: 0, warn: 0, error: message(e) })
      throw e
    } finally {
      this.running.delete(key)
    }
  }

  /** Cursor billed an assessment after it was saved: put the cost on it and on that day's spend. */
  private lateCost(key: string, createdOn: string, day: string, usd: number): void {
    const a = this.assessment(key)
    if (!a || a.createdOn !== createdOn || a.costReported) return
    this.d.snapshots.putAssessment({ ...a, costUsd: usd, costReported: true })
    this.d.snapshots.addUsage(day, 0, usd - a.costUsd)
    recordSpend(this.d.snapshots, key, 'assess', 0, usd - a.costUsd, 0)
    this.d.emit?.({ type: 'assessed', prKeys: [key] })
  }

  private notify(pr: PullRequest, n: Pick<AssessNotice, 'outcome' | 'fail' | 'warn' | 'summary' | 'error'>): void {
    const notice: AssessNotice = { prKey: pr.key, repo: pr.repo, id: pr.id, title: pr.title, at: new Date(this.now()).toISOString(), seen: false, ...n }
    const list = [notice, ...this.recentAssessments().filter((x) => x.prKey !== pr.key)].slice(0, RECENT_LIMIT)
    this.d.snapshots.setJson(RECENT_KEY, list)
    this.d.emit?.({ type: 'assess-finished', notice })
  }

  /** Finished assessments, newest first, one per PR. */
  recentAssessments(): AssessNotice[] {
    return this.d.snapshots.getJson<AssessNotice[]>(RECENT_KEY) ?? []
  }

  markAssessmentsSeen(prKey?: string): AssessNotice[] {
    const list = this.recentAssessments().map((x) => (!prKey || x.prKey === prKey ? { ...x, seen: true } : x))
    this.d.snapshots.setJson(RECENT_KEY, list)
    return list
  }

  /** Stops a running assessment of this PR; nothing is saved for it. */
  cancelAssess(key: string): boolean {
    const ctrl = this.running.get(key)
    if (!ctrl) return false
    ctrl.abort()
    return true
  }

  /** PR keys with an assessment running now. */
  assessing(): string[] {
    return [...this.running.keys()]
  }

  // ---------- auto-assess ----------

  /** Queues my open PRs whose head changed, per each repo's trigger. Only for the real agent. */
  private queueAutoAssess(prs: PullRequest[]): void {
    if (this.stopped || (this.d.agent.kind !== 'cursor' && this.d.agent.kind !== 'codex')) return
    for (const pr of prs) {
      const settings = this.d.repos().find((r) => r.id === prRepoId(pr))
      if (!settings || (isGitHubRepo(settings.id) && !settings.localPath)) continue
      const tried = `${pr.key}@${pr.headCommit}@${settings.reviewModel}`
      if (this.autoTried.has(tried) || this.autoQueue.includes(pr.key)) continue
      if (!wantsAutoAssess(pr, settings.evalTrigger, this.assessment(pr.key))) continue
      this.autoTried.add(tried)
      this.autoQueue.push(pr.key)
    }
    if (this.autoQueue.length && !this.autoRunning) void this.drainAutoQueue()
  }

  private async drainAutoQueue(): Promise<void> {
    this.autoRunning = true
    try {
      if (this.d.agent.available && !(await this.d.agent.available())) {
        this.autoQueue = []
        this.autoTried.clear()
        return
      }
      while (this.autoQueue.length && !this.stopped) {
        this.d.emit?.({ type: 'auto-assess', running: true, queued: this.autoQueue.length })
        const key = this.autoQueue.shift() as string
        const r = await this.assess([key])
        // over budget: stop for today instead of failing every remaining PR
        if (r.errors.some((e) => e.endsWith('budget-exceeded'))) {
          this.autoQueue = []
          break
        }
      }
    } finally {
      this.autoRunning = false
      this.d.emit?.({ type: 'auto-assess', running: false, queued: 0 })
    }
  }

  /** Spend per day, newest first, for the "Models and budget" screen. */
  usageHistory(days: number): Usage[] {
    const out: Usage[] = []
    for (let i = 0; i < days; i++) out.push(this.d.snapshots.getUsage(today(this.now() - i * 86_400_000)))
    return out
  }

  /** For tests: resolves when the auto-assess queue is empty. */
  async idle(): Promise<void> {
    while (this.autoRunning) await new Promise((r) => setTimeout(r, 5))
  }

  cancelAgentRuns(): void {
    this.stopped = true
    for (const ctrl of this.running.values()) ctrl.abort()
    for (const ctrl of this.chatting.values()) ctrl.abort()
  }

  cancelChat(key: string): void {
    this.chatting.get(key)?.abort()
  }

  async sendChat(key: string, text: string, model: string, ref?: LineRef, threadId?: string): Promise<ChatMessage[]> {
    if (this.stopped) throw new AgentError('chat-cancelled')
    if (this.chatting.has(key) || this.d.changesInProgress.has(key)) {
      throw new AgentError(this.d.agent.kind === 'codex' ? 'codex-busy' : 'cursor-busy')
    }
    const ctrl = new AbortController()
    this.chatting.set(key, ctrl)
    try {
      return await this.runChat(key, text, model, ctrl.signal, ref, threadId)
    } catch (e) {
      if (ctrl.signal.aborted) throw new AgentError('chat-cancelled')
      throw e
    } finally {
      this.chatting.delete(key)
    }
  }

  private async runChat(key: string, text: string, model: string, signal: AbortSignal, ref?: LineRef, threadId?: string): Promise<ChatMessage[]> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    const history = this.d.snapshots.getChat(key)
    const codex = this.d.agent.kind === 'codex'
    const agentHistory = history.filter((entry) => (entry.provider === 'codex') === codex)
    // a follow-up stays in its thread; a new line question opens one of its own
    const root = ref ? undefined : threadRoot(history, threadId)
    const userMsg: ChatMessage = {
      id: `u-${this.now()}`,
      role: 'user',
      text,
      ...(codex ? { provider: 'codex' } : {}),
      createdOn: new Date(this.now()).toISOString(),
      ...(ref ? { ref } : {}),
      ...(root ? { threadId: root.id } : {})
    }
    signal.throwIfAborted()
    const remember = !ref && this.d.memory ? parseRemember(text) : null
    if (remember && this.d.memory) {
      const m = this.d.memory.remember({
        text: remember.text,
        kind: 'convention',
        scope: remember.scope,
        repoId: settings.id,
        evidence: [{ kind: 'chat', prKey: pr.key, prId: pr.id, quote: text.slice(0, 400), at: userMsg.createdOn }]
      })
      const saved: ChatMessage = {
        id: `m-${this.now()}`,
        role: 'agent',
        text: '',
        createdOn: userMsg.createdOn,
        remembered: { id: m.id, text: m.text, scope: m.scope, ...(m.scope === 'repo' ? { repoSlug: settings.slug } : {}) },
        ...(root ? { threadId: root.id } : {})
      }
      this.d.snapshots.appendChat(key, [userMsg, saved])
      return this.d.snapshots.getChat(key)
    }
    const { cwd } = await this.workspace(pr, settings)
    const memories = this.d.memory && !agentHistory.length ? this.d.memory.forPrompt(await this.memoryContext(pr, settings)) : []
    const reply = await this.d.agent.chat({
      pr,
      assessment: this.assessment(key),
      history: agentHistory,
      message: root ? inThread(text, root) : withRef(text, ref, ref?.changeId ? this.change(ref.changeId) : undefined),
      model: model || settings.chatModel,
      cwd,
      signal,
      ...(memories.length ? { memories } : {}),
      onText: (chunk) => this.d.emit?.({ type: 'chat-delta', prKey: key, text: chunk })
    })
    signal.throwIfAborted()
    this.d.snapshots.appendChat(key, [userMsg, root ? { ...reply.message, threadId: root.id } : reply.message])
    this.d.snapshots.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    recordSpend(this.d.snapshots, key, 'chat', reply.tokens, reply.costUsd)
    return this.d.snapshots.getChat(key)
  }

  // ---------- the PR's own diff ----------

  /**
   * The PR diff by file, from the local clone (PR worktree against the destination branch).
   * Demo fixtures are plain folders: a recorded diff stands in where there is one.
   */
  /** A step's log for the log screen, with the pipeline's steps read fresh so a running build moves on. */
  async stepLog(key: string, pipelineId: string, stepId: string): Promise<StepLog> {
    const { repoId } = parseKey(key)
    const repo = repoRef(this.settingsFor(repoId))
    if (isGitHubRepo(repoId) && this.d.github) {
      return this.d.github.workflowLog(repo, await this.findPr(key), pipelineId, stepId, STEP_LOG_CAP)
    }
    const provider = this.provider(repoId)
    const [steps, log] = await Promise.all([
      provider.listPipelineSteps(repo, pipelineId, { excerpts: false }),
      provider.getStepLog(repo, pipelineId, stepId)
    ])
    if (log == null) return { steps, text: '', truncated: false, missing: true }
    if (log.length <= STEP_LOG_CAP) return { steps, text: log, truncated: false, missing: false }
    // keep the tail, where failures are, starting on a whole line
    const tail = log.slice(log.length - STEP_LOG_CAP)
    return { steps, text: tail.slice(tail.indexOf('\n') + 1), truncated: true, missing: false }
  }

  async prDiff(key: string): Promise<{ files: ChangeFile[]; source: 'git' | 'github' | 'demo' | 'none' }> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    const provider = this.provider(settings.id)
    if (provider.getDiff) return { files: parseUnifiedDiff(await provider.getDiff(repoRef(settings), pr.id)), source: 'github' }
    const ws = this.d.workspaces
    if (ws && settings.localPath && (await ws.isGitRepo(settings.localPath))) {
      // straight from the clone's objects: viewing a PR's files never creates a worktree
      const patch = ws.diffInClone ? await ws.diffInClone(pr, settings.localPath) : await ws.diff(pr, await ws.ensure(pr, settings.localPath))
      return { files: patch ? parseUnifiedDiff(patch) : [], source: 'git' }
    }
    const recorded = DEMO_PR_DIFFS[`${pr.repo}#${pr.id}`]
    if (this.d.bitbucket.kind === 'fixture' && recorded) return { files: parseUnifiedDiff(recorded), source: 'demo' }
    return { files: [], source: 'none' }
  }

  // ---------- proposed changes ----------

  private change(id: string): ChangeProposal | undefined {
    return this.d.snapshots.getJson<ChangeProposal>(`change:${id}`)
  }

  private saveChange(c: ChangeProposal): ChangeProposal {
    this.d.snapshots.setJson(`change:${c.id}`, c)
    return c
  }

  async getChange(key: string, id: string): Promise<ChangeProposal> {
    const c = this.change(id)
    if (!c || c.prKey !== key) throw new AgentError('change-not-found')
    return c
  }

  /** "Fix" on Bugbot notes or review comments: one change for all of them. */
  async fixComments(key: string, commentIds: number[], model: string): Promise<{ chat: ChatMessage[]; change: ChangeProposal | null }> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    const comments = await this.provider(settings.id).listComments(repoRef(settings), pr.id)
    const ids = [...new Set(commentIds)]
    const items = fixItems(comments, ids, settings.bugbotAuthor)
    if (!items.length || items.length !== ids.length) throw new AgentError('comment-not-found')
    return this.proposeChange(key, fixLabel(items, this.d.language?.() ?? 'en'), model, undefined, undefined, undefined, { prompt: fixPrompt(items), fixes: items.map(fixLine) })
  }

  /** Each PR shares one scratch copy. Keep it reserved until the proposal diff has been saved. */
  async proposeChange(
    key: string,
    request: string,
    model: string,
    revises?: string,
    ref?: LineRef,
    threadId?: string,
    /** prompt: what the agent gets instead of `request`, which stays the short line the chat shows; fixes: the notes it answers */
    opts: { prompt?: string; fixes?: string[] } = {}
  ): Promise<{ chat: ChatMessage[]; change: ChangeProposal | null }> {
    if (this.d.changesInProgress.has(key) || this.chatting.has(key)) throw new AgentError('change-in-progress')
    this.d.changesInProgress.add(key)
    try {
      return await this.runChange(key, request, model, revises, ref, threadId, opts)
    } finally {
      this.d.changesInProgress.delete(key)
    }
  }

  private async runChange(
    key: string,
    request: string,
    model: string,
    revises?: string,
    ref?: LineRef,
    threadId?: string,
    { prompt, fixes: asked }: { prompt?: string; fixes?: string[] } = {}
  ): Promise<{ chat: ChatMessage[]; change: ChangeProposal | null }> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    if (!this.d.workspaces) throw new AgentError('no-local-clone')
    if (this.d.snapshots.getUsage(today(this.now())).usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
    const base = revises ? await this.getChange(key, revises) : undefined
    if (base && base.state !== 'ready') throw new AgentError('change-closed')
    // a revision still answers the notes the first round was asked to fix
    const fixes = asked ?? base?.fixes

    const history = this.d.snapshots.getChat(key)
    const codex = this.d.agent.kind === 'codex'
    const root = ref ? undefined : threadRoot(history, threadId)
    const userMsg: ChatMessage = {
      id: `u-${this.now()}`,
      role: 'user',
      text: request,
      ...(codex ? { provider: 'codex' } : {}),
      createdOn: new Date(this.now()).toISOString(),
      ...(ref ? { ref } : {}),
      ...(root ? { threadId: root.id } : {})
    }
    const cwd = await this.d.workspaces.sandbox(pr, settings.localPath, base?.patch)
    const id = `ch-${this.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    const reply = await this.d.agent.propose({
      id,
      pr,
      assessment: this.assessment(key),
      history: history.filter((entry) => (entry.provider === 'codex') === codex),
      request: prompt ?? (root ? inThread(request, root) : withRef(request, ref, base)),
      model: model || settings.chatModel,
      cwd,
      ...(base ? { revises: { id: base.id, request: base.request, summary: base.summary } } : {}),
      onText: (chunk) => this.d.emit?.({ type: 'chat-delta', prKey: key, text: chunk })
    })
    this.d.snapshots.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    recordSpend(this.d.snapshots, key, 'change', reply.tokens, reply.costUsd)
    const patch = await this.d.workspaces.sandboxDiff(cwd)
    const files = parseUnifiedDiff(patch)
    const createdOn = new Date(this.now()).toISOString()

    let change: ChangeProposal | null = null
    const agentMsg: ChatMessage = { id: `a-${id}`, role: 'agent', text: reply.summary, model: reply.model ?? (model || settings.chatModel), createdOn, ...(codex ? { provider: 'codex' } : {}), ...(root ? { threadId: root.id } : {}) }
    if (files.length) {
      change = this.saveChange({
        id,
        prKey: key,
        revision: (base?.revision ?? 0) + 1,
        ...(base ? { revises: base.id } : {}),
        ...(fixes?.length ? { fixes } : {}),
        request,
        summary: reply.summary,
        model: reply.model ?? (model || settings.chatModel),
        baseCommit: pr.headCommit,
        createdOn,
        files,
        patch,
        state: 'ready',
        tokens: reply.tokens,
        costUsd: reply.costUsd,
        ...(reply.costReported === false ? { costReported: false } : {})
      })
      agentMsg.changeId = id
      if (base) {
        this.saveChange({ ...base, state: 'superseded' })
        this.d.followUps?.changeRevised(base.id, id)
      }
    } else if (!agentMsg.text) {
      agentMsg.text = '—'
    }
    this.d.snapshots.appendChat(key, [userMsg, agentMsg])
    return { chat: this.d.snapshots.getChat(key), change }
  }

  /** The local clone "Apply" writes into, as it is right now. */
  async applyTarget(key: string): Promise<ApplyTarget> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    const path = settings.localPath || null
    if (!path || !this.d.workspaces) return { path, git: false, branch: null, onPrBranch: false, dirty: [] }
    const c = await this.d.workspaces.checkout(path)
    const onPrBranch = !!c.branch && (c.branch === pr.sourceBranch || c.branch.startsWith('gitbutler/'))
    return { path, ...c, onPrBranch }
  }

  /**
   * Writes the selected files of a change into the user's checkout as uncommitted edits.
   * The checkout must be on the PR branch (or a GitButler workspace). A plain folder (demo
   * fixtures) is never written to: the change is only marked as applied.
   */
  async applyChange(key: string, id: string, files: string[]): Promise<ChangeProposal> {
    const c = await this.getChange(key, id)
    if (c.state !== 'ready') throw new AgentError('change-closed')
    const all = c.files.map((f) => f.path)
    const picked = files.length ? all.filter((p) => files.includes(p)) : all
    if (!picked.length) throw new AgentError('change-empty')
    const target = await this.applyTarget(key)
    const on = new Date(this.now()).toISOString()
    if (!target.git || !target.path) {
      this.d.followUps?.changeApplied(id)
      const saved = this.saveChange({ ...c, state: 'applied', applied: { files: picked, on, branch: null, path: target.path, demo: true } })
      await this.dropSandbox(key)
      return saved
    }
    if (!target.onPrBranch) throw new AgentError('apply-wrong-branch', target.branch ?? '')
    const include =
      picked.length === all.length
        ? []
        : c.files.filter((f) => picked.includes(f.path)).flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path]))
    await (this.d.workspaces as WorkspaceProvider).applyToCheckout(target.path, c.patch, include)
    this.d.followUps?.changeApplied(id)
    const saved = this.saveChange({ ...c, state: 'applied', applied: { files: picked, on, branch: target.branch, path: target.path } })
    await this.dropSandbox(key)
    return saved
  }

  /** A closed change needs no scratch copy: its patch is kept. Not while another change is being made. */
  private async dropSandbox(key: string): Promise<void> {
    const ws = this.d.workspaces
    if (!ws?.dropSandbox || this.d.changesInProgress.has(key)) return
    const pr = await this.findPr(key).catch(() => null)
    if (pr) await ws.dropSandbox(pr, this.settingsFor(prRepoId(pr)).localPath).catch(() => undefined)
  }

  /** What "Commit" suggests: a subject, the agent's summary, the notes or follow-up it answers, and the PR. */
  async commitDraft(key: string, id: string): Promise<string> {
    const c = await this.getChange(key, id)
    const pr = await this.findPr(key)
    const settings = this.settingsFor(prRepoId(pr))
    const followUp = this.d.followUps?.all().find((f) => f.changeId === id)
    return commitMessage({
      request: c.request,
      summary: c.summary,
      ...(c.fixes ? { fixes: c.fixes } : {}),
      followUp: followUp?.title ?? null,
      jiraKey: findJiraKey(settings.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description),
      prUrl: pr.url
    })
  }

  /**
   * Commits the applied files of a change in the user's checkout, then pushes when asked.
   * Only the files Apply wrote are committed; other edits stay as they are. A failed push keeps
   * the commit and says why, so "Push" can try again.
   */
  async commitChange(key: string, id: string, message: string, push: boolean): Promise<ChangeProposal> {
    const c = await this.getChange(key, id)
    const applied = c.applied
    if (c.state !== 'applied' || !applied || c.commit) throw new AgentError('commit-not-applied')
    const msg = message.trim()
    if (!msg) throw new AgentError('commit-failed')
    const on = new Date(this.now()).toISOString()
    if (applied.demo || !applied.path || !this.d.workspaces) {
      const pr = await this.findPr(key)
      return this.saveChange({ ...c, commit: { sha: 'demo', message: msg, on, branch: applied.branch ?? pr.sourceBranch, pushed: push, demo: true } })
    }
    const target = await this.applyTarget(key)
    if (target.branch?.startsWith('gitbutler/')) throw new AgentError('commit-gitbutler')
    if (!target.git || !target.branch || target.path !== applied.path || target.branch !== applied.branch) {
      throw withDetail(new AgentError('commit-wrong-branch', target.branch ?? 'HEAD'))
    }
    const files = c.files.filter((f) => applied.files.includes(f.path)).flatMap((f) => (f.oldPath ? [f.path, f.oldPath] : [f.path]))
    const sha = await this.d.workspaces.commitInCheckout(target.path, files, msg).catch((e: unknown) => {
      throw withDetail(e)
    })
    const saved = this.saveChange({ ...c, commit: { sha, message: msg, on, branch: target.branch, pushed: false } })
    return push ? this.pushCommitted(saved) : saved
  }

  /** "Push" again after a push failed. */
  async pushChange(key: string, id: string): Promise<ChangeProposal> {
    const c = await this.getChange(key, id)
    if (!c.commit) throw new AgentError('commit-not-applied')
    if (c.commit.pushed) return c
    if (c.commit.demo) return this.saveChange({ ...c, commit: { ...c.commit, pushed: true } })
    return this.pushCommitted(c)
  }

  private async pushCommitted(c: ChangeProposal): Promise<ChangeProposal> {
    const commit = c.commit as ChangeCommit
    const { pushError: _, ...rest } = commit
    try {
      await (this.d.workspaces as WorkspaceProvider).pushCheckout(c.applied?.path as string)
      return this.saveChange({ ...c, commit: { ...rest, pushed: true } })
    } catch (e) {
      const why = e instanceof AgentError ? (e.detail ?? e.code) : e instanceof Error ? e.message : String(e)
      return this.saveChange({ ...c, commit: { ...rest, pushed: false, pushError: why } })
    }
  }

  // ---------- follow-ups ----------

  /** My open and merged PR keys: "Do now" needs an open PR, "Later, until merged" a merged one. */
  async prStates(): Promise<{ open: Set<string>; merged: Set<string>; titles: Map<string, string> }> {
    const listing = await this.load()
    const keys = (k: string) => new Set((listing.prs.get(k) ?? []).map((p) => p.key))
    const titles = new Map([...(listing.prs.get('author:OPEN') ?? []), ...(listing.prs.get('author:MERGED') ?? [])].map((p) => [p.key, p.title]))
    return { open: keys('author:OPEN'), merged: keys('author:MERGED'), titles }
  }

  async prRef(key: string): Promise<{ key: string; id: number; state: PrState }> {
    const pr = await this.findPr(key)
    return { key: pr.key, id: pr.id, state: pr.state }
  }

  /** What a handoff needs: base branch, PR, and the rules for the files the follow-up names. */
  async handoffContext(f: FollowUp): Promise<{ ctx: HandoffContext; clone: string }> {
    const settings = this.settingsFor(f.repoId)
    const pr = f.prKey ? await this.findPr(f.prKey).catch(() => null) : null
    const { rules } = await this.rulesFor(settings)
    const paths = f.where?.map((w) => w.path) ?? []
    const applies = rules.filter((r) => {
      if (r.level === 'company' || r.level === 'team') return false
      if (r.alwaysApply) return true
      return !!r.globs?.length && paths.some((p) => matchesAny(p, r.globs as string[]))
    })
    const ctx: HandoffContext = {
      repo: settings.slug,
      ...(pr ? { base: pr.state === 'OPEN' ? pr.sourceBranch : pr.destinationBranch, prId: pr.id, prTitle: pr.title } : {}),
      rules: applies.slice(0, 8).map((r) => `${r.title} (${r.source.path})`)
    }
    return { ctx, clone: settings.localPath }
  }

  // ---------- Jira tickets ----------

  private jira(): AtlassianContext {
    const a = this.d.atlassian
    if (!a?.configured) throw new Error('atlassian-not-configured')
    return a
  }

  /** The PR's Jira key and epic, when the follow-up came from one. */
  private async ticketContext(f: FollowUp): Promise<{ pr: PullRequest | null; key: string | null; epic?: string }> {
    const settings = this.settingsFor(f.repoId)
    const pr = f.prKey ? await this.findPr(f.prKey).catch(() => null) : null
    const key = pr ? findJiraKey(settings.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description) : null
    const epic = pr ? this.epicOf(pr.key)?.key : undefined
    return { pr, key, ...(epic ? { epic } : {}) }
  }

  /**
   * A Jira draft built from the follow-up alone, fitted to the project's types, priorities and
   * required fields. Given the user's draft, only the fitting runs again (project or type changed).
   */
  async jiraDraft(f: FollowUp, edited?: JiraDraft): Promise<JiraDraftView> {
    const jira = this.jira()
    const settings = this.settingsFor(f.repoId)
    const home = defaultProject(settings, null)
    let draft: JiraDraft
    if (edited) draft = { ...edited, project: edited.project.trim().toUpperCase() }
    else {
      const { pr, key, epic } = await this.ticketContext(f)
      const project = defaultProject(settings, key)
      const create = settings.jiraCreate
      draft = draftFromFollowUp(f, {
        project,
        repo: settings.slug,
        ...(pr ? { pr: { id: pr.id, title: pr.title, url: pr.url } } : {}),
        // an epic of another project cannot be the parent
        ...(epic && epic.startsWith(`${project}-`) ? { epic } : {}),
        ...(create?.labels?.length ? { labels: create.labels } : {}),
        sprint: !!(create?.sprint && create.boardId && project === home)
      })
    }
    const acceptanceField = settings.jiraAcceptanceField?.trim()
    let meta: JiraDraftView['meta'] = null
    let error: string | undefined
    if (draft.project) {
      try {
        meta = await jira.createMeta(draft.project, draft.issueType)
      } catch (e) {
        error = e instanceof Error ? e.message : String(e)
      }
    }
    if (meta) draft = { ...fitDraft(draft, meta), issueType: meta.issueType }
    const boardId = settings.jiraCreate?.boardId
    let sprint: string | null | undefined
    if (boardId && draft.project === home) sprint = (await jira.activeSprint(boardId).catch(() => null))?.name ?? null
    else draft = { ...draft, sprint: false }
    return {
      draft,
      meta,
      acceptanceInField: !!acceptanceField && !!meta?.fields.some((x) => x.id === acceptanceField),
      extra: extraFields(meta, acceptanceField),
      ...(sprint !== undefined ? { sprint } : {}),
      notes: this.ticketNotes(f.repoId, draft.project).length,
      ...(error ? { error } : {})
    }
  }

  /** Accepted memories about how this project writes tickets. */
  private ticketNotes(repoId: string, project: string): Memory[] {
    return (this.d.memory?.all() ?? []).filter(
      (m) =>
        m.status === 'active' &&
        (m.scope === 'user' || m.repoId === repoId) &&
        (m.jiraProject ? m.jiraProject === project : m.kind === 'requirement')
    )
  }

  async rewriteJiraDraft(f: FollowUp, draft: JiraDraft): Promise<{ draft: JiraDraft; tokens: number; costUsd: number }> {
    const settings = this.settingsFor(f.repoId)
    if (!draft.summary.trim()) throw new Error('jira-missing: summary')
    const usage = this.d.snapshots.getUsage(today(this.now()))
    if (usage.usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
    const notes = this.ticketNotes(f.repoId, draft.project)
    const reply = await this.d.agent.writeTicket({
      draft,
      notes: notes.map((m) => m.text),
      model: settings.chatModel,
      cwd: settings.localPath || tmpdir()
    })
    this.d.snapshots.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    this.d.memory?.used(notes.map((m) => m.id))
    return {
      draft: { ...draft, summary: reply.summary, description: reply.description || draft.description, acceptance: reply.acceptance.length ? reply.acceptance : draft.acceptance },
      tokens: reply.tokens,
      costUsd: reply.costUsd
    }
  }

  /**
   * Creates the issue the user confirmed. The PR link and the sprint come after: if either
   * fails the issue stays and the reply says what is left to do by hand.
   */
  async createJiraIssue(f: FollowUp, draft: JiraDraft): Promise<Omit<JiraIssueCreated, 'item'>> {
    if (f.jira) throw new Error('jira-exists')
    const jira = this.jira()
    const settings = this.settingsFor(f.repoId)
    const acceptanceField = settings.jiraAcceptanceField?.trim()
    const project = draft.project.trim().toUpperCase()
    const meta = project ? await jira.createMeta(project, draft.issueType).catch(() => null) : null
    const missing = missingRequired(draft, meta, acceptanceField)
    if (missing.length) throw new Error(`jira-missing: ${missing.join(', ')}`)
    let created: { key: string; url: string }
    try {
      created = await jira.createIssue(issueFields(draft, meta, acceptanceField))
    } catch (e) {
      if (e instanceof AtlassianHttpError && e.status === 400) throw new Error(`jira-rejected: ${e.detail || e.path}`, { cause: e })
      throw e
    }
    const warnings: string[] = []
    const pr = f.prKey ? await this.findPr(f.prKey).catch(() => null) : null
    if (pr) {
      await jira.addRemoteLink(created.key, pr.url, `${pr.repo} PR #${pr.id}: ${pr.title}`).catch(() => warnings.push('jira-link-failed'))
    }
    let sprint: string | undefined
    const boardId = settings.jiraCreate?.boardId
    if (draft.sprint && boardId && project === defaultProject(settings, null)) {
      const active = await jira.activeSprint(boardId, true).catch(() => undefined)
      if (active === null) warnings.push('jira-no-sprint')
      else if (!active) warnings.push('jira-sprint-failed')
      else {
        try {
          await jira.addToSprint(active.id, created.key)
          sprint = active.name
        } catch {
          warnings.push('jira-sprint-failed')
        }
      }
    }
    return { ...created, ...(sprint ? { sprint } : {}), warnings }
  }

  // ---------- memory ----------

  /** Files and Jira key that decide which memories apply to a PR; no network beyond the cached snapshot. */
  private async memoryContext(pr: PullRequest, settings: RepoSettings): Promise<MemoryContext> {
    const diff = pr.state === 'OPEN' ? (await this.snapshot(pr)).diff : null
    return {
      repoId: settings.id,
      paths: diff?.files.map((f) => f.path) ?? [],
      jiraKey: findJiraKey(settings.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description)
    }
  }

  lastLearnRun(repoId: string): LearnRun | undefined {
    return this.d.snapshots.getJson<LearnRun>(`learn.run:${repoId}`) ?? undefined
  }

  get learningNow(): boolean {
    return this.learning
  }

  /**
   * After one of my PRs merged or was declined, learn from that repo's new comments. Only with
   * the real agent; the first look at a repo just sets the starting point, so turning the app
   * on does not spend tokens on old history ("Learn now" does that on request).
   */
  private queueLearn(listing: Listing): void {
    if (this.stopped || !this.d.autoLearn || (this.d.agent.kind !== 'cursor' && this.d.agent.kind !== 'codex') || !this.d.memory || this.learning) return
    for (const settings of this.d.repos()) {
      if (settings.learning === false) continue
      const last = this.lastLearnRun(settings.id)
      if (!last) {
        this.d.snapshots.setJson(`learn.run:${settings.id}`, { at: new Date(this.now()).toISOString(), repoId: settings.id, proposed: 0 } satisfies LearnRun)
        continue
      }
      if (this.now() - Date.parse(last.at) < 3_600_000) continue
      const closed = [...(listing.prs.get('author:MERGED') ?? []), ...(listing.prs.get('author:DECLINED') ?? [])]
        .filter((p) => prRepoId(p) === settings.id && p.updatedOn > last.at)
        .sort((a, b) => b.updatedOn.localeCompare(a.updatedOn))
      const pr = closed[0]
      if (!pr) continue
      void this.learn({ repoId: settings.id, after: { id: pr.id, state: pr.state === 'DECLINED' ? 'DECLINED' : 'MERGED' } }).catch(() => undefined)
      return // one repo per refresh; the next refresh picks up the rest
    }
  }

  /**
   * One learning run per repo: other people's review comments and the tickets' acceptance
   * criteria since the last run go to the chat model, which proposes memories that cite them.
   * Decisions (dismissed follow-ups) are learned locally first, for free.
   */
  async learn(opts: { repoId?: string; after?: LearnRun['after'] } = {}): Promise<{ proposed: number; errors: string[] }> {
    const box = this.d.memory
    if (!box) return { proposed: 0, errors: [] }
    if (this.learning) return { proposed: 0, errors: ['learn-running'] }
    this.learning = true
    const out = { proposed: 0, errors: [] as string[] }
    try {
      if (this.d.followUps) out.proposed += box.learnFromDecisions(this.d.followUps.all(), this.d.language?.() ?? 'en').length
      const listing = await this.load()
      const mine = ['author:OPEN', 'author:MERGED', 'author:DECLINED'].flatMap((k) => listing.prs.get(k) ?? [])
      for (const settings of this.d.repos()) {
        if (opts.repoId ? settings.id !== opts.repoId : settings.learning === false) continue
        try {
          const added = await this.learnRepo(settings, mine, opts.after)
          out.proposed += added
        } catch (e) {
          const err = message(e)
          out.errors.push(`${settings.slug}: ${err}`)
          if (err === 'budget-exceeded') break
        }
      }
      this.d.emit?.({ type: 'learned', repoId: opts.repoId ?? '', proposed: out.proposed })
      return out
    } finally {
      this.learning = false
    }
  }

  private async learnRepo(settings: RepoSettings, mine: PullRequest[], after?: LearnRun['after']): Promise<number> {
    const box = this.d.memory as MemoryBox
    const last = this.lastLearnRun(settings.id)
    const since = last?.at ?? new Date(this.now() - LEARN_FIRST_DAYS * 86_400_000).toISOString()
    const prs = mine
      .filter((p) => prRepoId(p) === settings.id && p.updatedOn > since)
      .sort((a, b) => b.updatedOn.localeCompare(a.updatedOn))
      .slice(0, LEARN_PRS)
    const comments: LearnComment[] = []
    const jira: LearnJira[] = []
    for (const pr of prs) {
      const list = await this.provider(settings.id).listComments(repoRef(settings), pr.id).catch(() => [])
      for (const c of list) {
        if (c.deleted || c.author.id === pr.author.id || isBugbotAuthor(c, settings.bugbotAuthor)) continue
        if (c.createdOn <= since || c.body.trim().length < 12) continue
        if (comments.length >= MEMORY_LIMITS.learnComments) break
        comments.push({
          ref: `c${comments.length + 1}`,
          prKey: pr.key,
          prId: pr.id,
          prTitle: pr.title,
          author: c.author.displayName,
          body: c.body.trim(),
          ...(c.inline ? { path: c.inline.path, ...(c.inline.line ? { line: c.inline.line } : {}) } : {}),
          url: `${pr.url}#comment-${c.id}`,
          at: c.createdOn
        })
      }
      if (jira.length < MEMORY_LIMITS.learnJira) {
        const issue = await this.jiraFor(pr, settings)
        if (issue?.acceptance.length && !jira.some((j) => j.key === issue.key)) {
          jira.push({ ref: `j${jira.length + 1}`, key: issue.key, prKey: pr.key, prId: pr.id, text: issue.acceptance.join(' · '), url: issue.url, at: pr.updatedOn })
        }
      }
    }
    const run: LearnRun = { at: new Date(this.now()).toISOString(), repoId: settings.id, ...(after ? { after } : {}), proposed: 0 }
    if (!comments.length && !jira.length) {
      this.d.snapshots.setJson(`learn.run:${settings.id}`, run)
      return 0
    }
    if (this.d.snapshots.getUsage(today(this.now())).usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
    const reply = await this.d.agent.learn({
      repo: settings.slug,
      comments,
      jira,
      known: box.all().map((m) => m.text),
      model: settings.chatModel,
      cwd: settings.localPath || null
    })
    this.d.snapshots.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    const byRef = new Map<string, LearnComment | LearnJira>([...comments, ...jira].map((x) => [x.ref, x]))
    const drafts: MemoryDraft[] = reply.drafts.map((d) => ({
      text: d.text,
      kind: d.kind,
      scope: d.scope,
      ...(d.scope === 'repo' ? { repoId: settings.id } : {}),
      ...(d.globs ? { globs: d.globs } : {}),
      ...(d.jiraProject ? { jiraProject: d.jiraProject } : {}),
      evidence: d.evidence.flatMap((r): MemoryEvidence[] => {
        const x = byRef.get(r)
        if (!x) return []
        if ('body' in x) {
          return [{ kind: 'comment' as const, prKey: x.prKey, prId: x.prId, author: x.author, quote: x.body.slice(0, 400), ...(x.path ? { path: x.path } : {}), ...(x.line ? { line: x.line } : {}), ...(x.url ? { url: x.url } : {}), at: x.at }]
        }
        return [{ kind: 'jira' as const, prKey: x.prKey, prId: x.prId, author: x.key, quote: x.text.slice(0, 400), ...(x.url ? { url: x.url } : {}), at: x.at }]
      })
    }))
    const added = box.propose(drafts).length
    this.d.snapshots.setJson(`learn.run:${settings.id}`, { ...run, proposed: added })
    return added
  }

  async discardChange(key: string, id: string): Promise<ChangeProposal> {
    const c = await this.getChange(key, id)
    if (c.state !== 'ready') return c
    const saved = this.saveChange({ ...c, state: 'discarded' })
    await this.dropSandbox(key)
    return saved
  }
}

/** Puts the selected diff lines in front of the user's words, so the agent knows exactly what they point at. */
export function withRef(text: string, ref: LineRef | undefined, change?: ChangeProposal): string {
  if (!ref) return text
  const where = ref.from === ref.to ? `line ${ref.from}` : `lines ${ref.from}-${ref.to}`
  if (ref.log) {
    const status = ref.log.status === 'failed' ? 'it failed' : ref.log.status === 'running' ? 'it is still running' : `it ${ref.log.status}`
    return [
      `About the CI log of the Bitbucket pipeline step \`${ref.path}\` (build #${ref.log.build}, ${status}), ${where}.`,
      'The excerpt starts with the command that printed them; the lines asked about are marked with ">".',
      '```text',
      ref.snippet.slice(0, 8000),
      '```',
      '',
      text
    ].join('\n')
  }
  const of = ref.changeId
    ? `of the change you proposed${change ? ` for "${change.request.slice(0, 120)}"` : ''} (not applied yet; the PR files do not contain it)`
    : 'of the PR diff'
  const side = ref.side === 'old' ? ' (old file, removed lines)' : ''
  return [`About \`${ref.path}\` ${where}${side} ${of}:`, '```diff', ref.snippet.slice(0, 6000), '```', '', text].join('\n')
}

/** characters of a step log sent to the renderer; longer logs keep their tail */
export const STEP_LOG_CAP = 6_000_000

export function parseKey(key: string): { repoId: string; id: number } {
  const m = /^(.+)#(\d+)$/.exec(key)
  if (!m) throw new Error(`Bad PR key ${key}`)
  return { repoId: m[1] as string, id: Number(m[2]) }
}

export function today(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * Adds what the harness knows for certain to an agent assessment: the Jira issue and epic,
 * and the Confluence pages that were checked (the ones with findings first).
 */
export function withContext(a: Assessment, jira: JiraIssue | null, rules: RepoRule[]): Assessment {
  const out: Assessment = { ...a }
  const context: ContextLink[] = []
  if (jira) {
    out.jiraKey = jira.key
    context.push({ label: jira.key, meta: jira.status, kind: 'jira', url: jira.url })
    if (jira.epic) {
      out.epic = { key: jira.epic.key, title: jira.epic.title, done: jira.epic.done, total: jira.epic.total }
      context.push({
        label: `Epic ${jira.epic.key}`,
        ...(jira.epic.total ? { meta: `${jira.epic.done}/${jira.epic.total}` } : {}),
        kind: 'epic',
        ...(jira.epic.url ? { url: jira.epic.url } : {})
      })
    }
  }
  const verdict = new Map(a.rules.map((r) => [r.url ?? r.source, r.verdict]))
  const order = { fail: 0, warn: 1, pass: 2 } as const
  const docs = rules
    .filter((r) => r.source.kind === 'confluence')
    .map((r) => ({ r, v: verdict.get(r.url ?? r.source.path) ?? 'pass' }))
    .sort((x, y) => order[x.v] - order[y.v])
    .slice(0, 4)
  for (const { r } of docs) context.push({ label: r.title, kind: 'doc', ...(r.url ? { url: r.url } : {}) })
  // keep what the agent (or a canned demo assessment) already linked when the harness has nothing
  out.context = context.length ? context : a.context
  return out
}

/** "code: detail" crosses IPC whole, so the renderer shows what git or a hook said. */
function withDetail(e: unknown): Error {
  return e instanceof AgentError && e.detail ? new Error(`${e.code}: ${e.detail}`) : (e as Error)
}

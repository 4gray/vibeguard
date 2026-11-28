import type { ListArgs, PrDetail, PrFilter, PrGroup, PrListResult, PrRow, StackRailItem } from '@shared/ipc'
import type {
  Assessment,
  ChatMessage,
  PrRole,
  PrState,
  PullRequest,
  RepoSettings,
  RulesLoadResult,
  Stack
} from '@shared/types'
import { extractBugbotNotes, isBugbotAuthor } from '@shared/domain/bugbot'
import { commonBranchPrefix } from '@shared/domain/stack'
import type { BitbucketProvider, RepoRef } from './providers/bitbucket/types'
import type { AgentProvider } from './providers/agent/types'
import type { GitProvider } from './providers/git/types'
import type { Store } from './store/types'
import { buildRow, compareByReadiness, compareByUpdated, matchesQuery, type PrSnapshot } from './view'

export interface PrServiceDeps {
  bitbucket: BitbucketProvider
  agent: AgentProvider
  git: GitProvider
  snapshots: Store
  repos: () => RepoSettings[]
  loadRules: (dir: string) => Promise<RulesLoadResult>
  now?: () => number
  listTtlMs?: number
}

const STATES: PrState[] = ['OPEN', 'MERGED', 'DECLINED']

interface Listing {
  at: number
  prs: Map<string, PullRequest[]> // `${role}:${state}` → PRs across repos
  errors: string[]
}

export class BudgetExceededError extends Error {
  constructor() {
    super('budget-exceeded')
  }
}

export class PrService {
  private listing: Listing | null = null
  private snapshots = new Map<string, PrSnapshot>()
  private plans = new Map<string, { title?: string; planPath?: string }>()

  constructor(private readonly d: PrServiceDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  // ---------- listing ----------

  private async load(refresh = false): Promise<Listing> {
    const ttl = this.d.listTtlMs ?? 60_000
    if (!refresh && this.listing && this.now() - this.listing.at < ttl) return this.listing
    const prs = new Map<string, PullRequest[]>()
    const errors: string[] = []
    const jobs: Promise<void>[] = []
    for (const role of ['author', 'reviewer'] as PrRole[]) {
      for (const state of STATES) {
        if (role === 'reviewer' && state !== 'OPEN') continue
        prs.set(`${role}:${state}`, [])
        for (const repo of this.d.repos()) {
          jobs.push(
            this.d.bitbucket
              .listMyPullRequests(ref(repo), state, role)
              .then((list) => void prs.get(`${role}:${state}`)?.push(...list))
              .catch((e: unknown) => void errors.push(`${repo.id}: ${message(e)}`))
          )
        }
      }
    }
    await Promise.all(jobs)
    if (refresh) this.snapshots.clear()
    this.listing = { at: this.now(), prs, errors: [...new Set(errors)] }
    return this.listing
  }

  private async snapshot(pr: PullRequest): Promise<PrSnapshot> {
    const cacheKey = `${pr.key}@${pr.headCommit}@${pr.updatedOn}`
    const hit = this.snapshots.get(cacheKey)
    if (hit) return hit
    const repo = { workspace: pr.workspace, slug: pr.repo }
    const [diff, comments, pipelines, mergeChecks] = await Promise.all([
      this.d.bitbucket.getDiffStat(repo, pr.id),
      this.d.bitbucket.listComments(repo, pr.id),
      this.d.bitbucket.listPipelines(repo, pr.sourceBranch),
      this.d.bitbucket.getMergeChecks(repo, pr)
    ])
    const latest = pipelines.find((p) => p.commit === pr.headCommit) ?? pipelines[0] ?? null
    const pipeline = latest ? { ...latest, steps: await this.d.bitbucket.listPipelineSteps(repo, latest.id) } : null
    const snap: PrSnapshot = { pr, diff, comments, pipeline, mergeChecks }
    this.snapshots.set(cacheKey, snap)
    return snap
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
    const plan = prefix ? await this.d.git.findPlan(settings.localPath, settings.plansGlob, prefix) : null
    const out = plan ? { title: plan.title, planPath: plan.path } : prefix ? { title: prefix } : {}
    this.plans.set(stack.id, out)
    return out
  }

  /** Builds rows for a set of PRs, with stacks detected among them. */
  private async rowsFor(prs: PullRequest[]): Promise<{ rows: PrRow[]; stacks: Stack[] }> {
    const stacks: Stack[] = []
    const byRepo = new Map<string, PullRequest[]>()
    for (const pr of prs) {
      const id = `${pr.workspace}/${pr.repo}`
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
        const settings = this.settingsFor(`${pr.workspace}/${pr.repo}`)
        const snap =
          pr.state === 'OPEN'
            ? await this.snapshot(pr)
            : {
                pr,
                diff: { files: [], linesAdded: 0, linesRemoved: 0 },
                comments: [],
                pipeline: null,
                mergeChecks: { requiredApprovals: 0, hasConflicts: false, conflictedFiles: [] }
              }
        return buildRow(snap, settings, stackOf.get(pr.key), this.assessment(pr.key))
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
    const mineOpen = listing.prs.get('author:OPEN') ?? []
    const mine = await this.rowsFor(mineOpen)
    const mineRows = mine.rows

    const predicate = (row: PrRow): boolean => this.filterRow(row, args.filter)

    const counts = { OPEN: 0, MERGED: 0, DECLINED: 0 } as Record<PrState, number>
    for (const state of STATES) {
      const prs = listing.prs.get(`${role}:${state}`) ?? []
      if (state === 'OPEN' && role === 'author') counts[state] = mineRows.filter(predicate).length
      else if (args.filter.kind === 'blocking') counts[state] = 0
      else {
        counts[state] = prs.filter((p) => {
          if (args.filter.kind === 'repo') return `${p.workspace}/${p.repo}` === args.filter.repoId
          if (args.filter.kind === 'epic') return this.epicOf(p.key)?.key === args.filter.key
          return true
        }).length
      }
    }

    const selected = listing.prs.get(`${role}:${args.state}`) ?? []
    const { rows, stacks } = role === 'author' && args.state === 'OPEN' ? mine : await this.rowsFor(selected)
    const visible = rows.filter(predicate).filter((r) => matchesQuery(r, args.query ?? ''))
    const groups = this.group(visible, stacks, args.sort)

    const epics = new Map<string, { key: string; title: string; count: number }>()
    for (const r of mineRows) {
      const e = this.epicOf(r.key)
      if (!e) continue
      const cur = epics.get(e.key) ?? { key: e.key, title: e.title, count: 0 }
      cur.count++
      epics.set(e.key, cur)
    }

    return {
      groups,
      counts,
      needsAssessment: mineRows.filter((r) => !r.assessed || r.assessmentStale).map((r) => r.key),
      rail: {
        mine: mineRows.length,
        review: (listing.prs.get('reviewer:OPEN') ?? []).length,
        blocking: mineRows.filter((r) => r.readiness.blockers > 0).length,
        repos: repos.map((r) => ({ id: r.id, slug: r.slug, count: mineRows.filter((x) => x.repoId === r.id).length })),
        epics: [...epics.values()]
      },
      mineOpen: this.group(mineRows, mine.stacks, 'readiness')
        .flatMap((g) => g.rows)
        .map((r) => ({ key: r.key, id: r.id, shortLabel: r.shortLabel, readiness: r.readiness })),
      fetchedAt: new Date(listing.at).toISOString(),
      usage,
      source,
      ...(listing.errors.some((e) => e.includes('bitbucket-not-configured')) ? { notice: 'not-configured' as const } : {}),
      errors: listing.errors.filter((e) => !e.includes('bitbucket-not-configured'))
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

  private async findPr(key: string): Promise<PullRequest> {
    const listing = await this.load()
    for (const list of listing.prs.values()) {
      const pr = list.find((p) => p.key === key)
      if (pr) return pr
    }
    const { repoId, id } = parseKey(key)
    const [workspace, slug] = repoId.split('/') as [string, string]
    return this.d.bitbucket.getPullRequest({ workspace, slug }, id)
  }

  async getPr(key: string): Promise<PrDetail> {
    const pr = await this.findPr(key)
    const settings = this.settingsFor(`${pr.workspace}/${pr.repo}`)
    const listing = await this.load()
    const siblings = pr.state === 'OPEN' ? (listing.prs.get('author:OPEN') ?? []).filter((p) => p.repo === pr.repo) : [pr]
    const scope = siblings.some((p) => p.key === pr.key) ? siblings : [...siblings, pr]
    const { rows, stacks } = await this.rowsFor(scope)
    const row = rows.find((r) => r.key === key) as PrRow
    const stack = stacks.find((s) => s.prKeys.includes(key))
    const snap = await this.snapshot(pr)
    const assessment = this.assessment(key)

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
      (c) => !c.deleted && !c.resolved && c.parentId === undefined && !isBugbotAuthor(c, bugbotAuthor)
    ).length

    const chat = this.d.snapshots.getChat(key)

    return {
      row,
      pr,
      diff: snap.diff,
      pipeline: snap.pipeline,
      mergeChecks: snap.mergeChecks,
      bugbotNotes: extractBugbotNotes(snap.comments, bugbotAuthor),
      openDiscussions,
      assessment,
      stackRail,
      worktreePath: `~/.vibeguard/wt/${pr.id}`,
      chat,
      models: await this.d.agent.listModels(),
      settings,
      agentAvailable: this.d.agent.kind !== 'unavailable'
    }
  }

  // ---------- agent ----------

  async assess(keys: string[]): Promise<{ assessed: string[]; errors: string[] }> {
    const assessed: string[] = []
    const errors: string[] = []
    for (const key of keys) {
      try {
        const pr = await this.findPr(key)
        const settings = this.settingsFor(`${pr.workspace}/${pr.repo}`)
        const usage = this.d.snapshots.getUsage(today(this.now()))
        if (usage.usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
        const snap = await this.snapshot(pr)
        const rules = settings.localPath ? (await this.d.loadRules(settings.localPath)).rules : []
        const a = await this.d.agent.assess({
          pr,
          diff: snap.diff,
          comments: snap.comments,
          rules,
          model: settings.reviewModel
        })
        this.d.snapshots.putAssessment(a)
        this.d.snapshots.addUsage(today(this.now()), a.tokens, a.costUsd)
        assessed.push(key)
      } catch (e) {
        errors.push(`${key}: ${message(e)}`)
      }
    }
    return { assessed, errors }
  }

  async sendChat(key: string, text: string, model: string): Promise<ChatMessage[]> {
    const pr = await this.findPr(key)
    const history = this.d.snapshots.getChat(key)
    const userMsg: ChatMessage = { id: `u-${this.now()}`, role: 'user', text, createdOn: new Date(this.now()).toISOString() }
    const reply = await this.d.agent.chat({ pr, assessment: this.assessment(key), history, message: text, model })
    this.d.snapshots.appendChat(key, [userMsg, reply.message])
    this.d.snapshots.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    return this.d.snapshots.getChat(key)
  }
}

export function parseKey(key: string): { repoId: string; id: number } {
  const m = /^(.+)#(\d+)$/.exec(key)
  if (!m) throw new Error(`Bad PR key ${key}`)
  return { repoId: m[1] as string, id: Number(m[2]) }
}

function ref(r: RepoSettings): RepoRef {
  return { workspace: r.workspace, slug: r.slug }
}

export function today(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

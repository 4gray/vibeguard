import { isGitHubRepo } from '@shared/domain/repoIdentity'
import { execFile } from 'node:child_process'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type {
  ConfluenceSource,
  PrComment,
  PullRequest,
  RepoSettings,
  RulesLoadResult,
  SelfCheckCode,
  SelfCheckGroup,
  SelfCheckNote,
  SelfCheckReport,
  SelfCheckResult,
  SelfCheckStatus
} from '@shared/types'
import { extractBugbotNotes } from '@shared/domain/bugbot'
import { findJiraKey } from '@shared/domain/jira'
import { parseConfluenceRef } from '@shared/domain/atlassianText'
import { botAuthors, redact, remoteSlug, similarModels, streamKind } from '@shared/domain/selfCheck'
import { checkShapes, summarizeCalls, type RecordedResponse } from '@shared/domain/shapes'
import { HARNESS_PATH } from '@shared/domain/harness'
import type { BitbucketProvider, RepoRef } from './providers/bitbucket/types'
import type { FetchLike } from './providers/bitbucket/cloud'
import { BitbucketHttpError } from './providers/bitbucket/cloud'
import type { AtlassianProvider } from './providers/atlassian/types'
import type { CodexAgentProvider } from './providers/agent/codex'
import type { CursorSdk } from './providers/agent/sdk'
import { classifyAgentError } from './providers/agent/errors'

const run = promisify(execFile)

/** at most this many repos get the per-repo checks */
const MAX_REPOS = 5
/** PRs whose comments are read for the Bugbot check */
const BUGBOT_SAMPLE = 5
const DAY = 86_400_000
/** the agent is asked for exactly this */
const RUN_TOKEN = 'VIBEGUARD-OK'

export interface SelfCheckDeps {
  demo: boolean
  repos: RepoSettings[]
  bitbucket: BitbucketProvider
  /** Bitbucket responses seen during the run (filled by `recordingFetch`); empty in demo */
  records: RecordedResponse[]
  worktrees: {
    isGitRepo(dir: string): Promise<boolean>
    ensure(pr: PullRequest, localPath: string): Promise<{ path: string; worktree: boolean }>
  }
  loadRules(dir: string): Promise<RulesLoadResult>
  secureStorage: boolean
  /** null: not configured; demo without real Cursor is `demoAgent` */
  cursor: { sdk: CursorSdk; apiKey: string; via?: 'login' | 'key'; expiresAt?: number } | null
  codex?: CodexAgentProvider
  demoAgent: boolean
  atlassian: AtlassianProvider
  companySources: ConfluenceSource[]
  env: Record<string, string>
  cursorApp(): Promise<boolean>
  emit?(r: SelfCheckResult): void
  now?(): number
  /** git with a timeout and no prompts; replaced in tests */
  git?(dir: string, args: string[]): Promise<string>
  /** waits before asking Cursor again for a late cost; short in tests */
  costDelaysMs?: number[]
}

/** A fetch that keeps every Bitbucket response it passes through, for the shape check. */
export function recordingFetch(inner: FetchLike, records: RecordedResponse[]): FetchLike {
  return async (url, init) => {
    const res = await inner(url, init)
    const rec: RecordedResponse = { url, status: res.status }
    records.push(rec)
    return {
      ok: res.ok,
      status: res.status,
      json: async () => {
        const body = await res.json()
        rec.body = body
        return body
      },
      text: () => res.text()
    }
  }
}

const note = (key: string, p?: SelfCheckNote['p']): SelfCheckNote => (p ? { key, p } : { key })

function errorNote(e: unknown): SelfCheckNote {
  if (e instanceof BitbucketHttpError) return note('httpError', { status: e.status })
  const err = classifyAgentError(e)
  return note('error', { msg: redact(err.message) })
}

function bbHint(e: unknown): SelfCheckNote | undefined {
  if (!(e instanceof BitbucketHttpError)) return undefined
  if (e.status === 401) return note('bbToken')
  if (e.status === 403) return note('bbScope')
  if (e.status === 404) return note('bbNotFound')
  return undefined
}

const tilde = (p: string) => (p.startsWith(homedir()) ? `~${p.slice(homedir().length)}` : p)

interface Sample {
  repo: RepoSettings
  ref: RepoRef
  pr: PullRequest | null
  /** PRs whose comments the Bugbot check reads */
  more: PullRequest[]
}

/**
 * Runs the live checks from the phase briefs one after another and reports each row as it
 * finishes. Reads only, except the PR worktree (which the app would create anyway) and the
 * optional one-line agent run.
 */
export class SelfCheck {
  private readonly results: SelfCheckResult[] = []
  private readonly now: () => number

  constructor(private readonly d: SelfCheckDeps) {
    this.now = d.now ?? Date.now
  }

  async run(opts: { agentRun: boolean }): Promise<SelfCheckReport> {
    const started = this.now()
    await this.app()
    const samples = await this.bitbucket()
    await this.gitChecks(samples)
    if (this.d.codex) await this.codex(this.d.codex, opts.agentRun)
    else await this.cursor(opts.agentRun)
    await this.atlassianChecks(samples)
    return {
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(this.now()).toISOString(),
      demo: this.d.demo,
      agentRun: opts.agentRun,
      results: this.results,
      shapes: this.d.demo ? [] : checkShapes(this.d.records),
      calls: summarizeCalls(this.d.records),
      env: this.d.env
    }
  }

  /** times `fn`, which returns the row; a throw becomes a failed row */
  private async row(
    group: SelfCheckGroup,
    code: SelfCheckCode,
    subject: string | undefined,
    fn: () => Promise<{ status: SelfCheckStatus; notes: SelfCheckNote[]; hint?: SelfCheckNote }>,
    onError?: (e: unknown) => SelfCheckNote | undefined
  ): Promise<SelfCheckResult> {
    const t0 = this.now()
    let r: { status: SelfCheckStatus; notes: SelfCheckNote[]; hint?: SelfCheckNote }
    try {
      r = await fn()
    } catch (e) {
      const hint = onError?.(e)
      r = { status: 'fail', notes: [errorNote(e)], ...(hint ? { hint } : {}) }
    }
    const result: SelfCheckResult = {
      id: `${code}${subject ? `:${subject}` : ''}`,
      group,
      code,
      ...(subject ? { subject } : {}),
      status: r.status,
      notes: r.notes,
      ...(r.hint ? { hint: r.hint } : {}),
      ms: this.now() - t0
    }
    this.results.push(result)
    this.d.emit?.(result)
    return result
  }

  private skip(group: SelfCheckGroup, code: SelfCheckCode, subject: string | undefined, why: SelfCheckNote, hint?: SelfCheckNote) {
    return this.row(group, code, subject, async () => ({ status: 'skip', notes: [why], ...(hint ? { hint } : {}) }))
  }

  // ---------- app ----------

  private async app(): Promise<void> {
    const env = this.d.env
    await this.row('app', 'app-version', undefined, async () => ({
      status: 'ok',
      notes: [note('version', { app: env.app ?? '?', electron: env.electron ?? '?', os: env.os ?? '?', arch: env.arch ?? '?' })]
    }))
    await this.row('app', 'app-mode', undefined, async () =>
      this.d.demo
        ? { status: 'warn', notes: [note('demoOn')], hint: note('demoOff') }
        : { status: 'ok', notes: [note('realMode', { repos: this.d.repos.length })] }
    )
    await this.row('app', 'app-storage', undefined, async () =>
      this.d.secureStorage ? { status: 'ok', notes: [note('storageOk')] } : { status: 'fail', notes: [note('storageMissing')], hint: note('storageHint') }
    )
    await this.row('app', 'app-cursor', undefined, async () =>
      (await this.d.cursorApp()) ? { status: 'ok', notes: [note('cursorAppFound')] } : { status: 'warn', notes: [note('cursorAppMissing')], hint: note('cursorAppHint') }
    )
  }

  // ---------- Bitbucket ----------

  private async bitbucket(): Promise<Sample[]> {
    const bb = this.d.bitbucket
    const auth = await this.row(
      'bitbucket',
      'bb-auth',
      undefined,
      async () => {
        await bb.whoAmI()
        return { status: 'ok', notes: [note(this.d.demo ? 'fixtures' : 'signedIn')] }
      },
      (e) => bbHint(e) ?? note('connectBitbucket')
    )
    const bitbucketRepos = this.d.repos.filter((repo) => !isGitHubRepo(repo.id))
    const repos = bitbucketRepos.slice(0, MAX_REPOS)
    if (auth.status === 'fail' || !repos.length) {
      if (!repos.length) await this.skip('bitbucket', 'bb-prs', undefined, note('noRepos'), note('addRepo'))
      return []
    }
    const samples: Sample[] = []
    for (const repo of repos) samples.push(await this.repoChecks(repo))
    if (bitbucketRepos.length > MAX_REPOS) await this.skip('bitbucket', 'bb-prs', undefined, note('moreRepos', { n: bitbucketRepos.length - MAX_REPOS }))

    await this.row('bitbucket', 'bb-shape', undefined, async () => {
      if (this.d.demo) return { status: 'skip', notes: [note('shapesDemo')] }
      const issues = checkShapes(this.d.records)
      const calls = this.d.records.length
      if (!issues.length) return { status: 'ok', notes: [note('shapesOk', { calls })] }
      return { status: 'warn', notes: [note('shapesIssues', { n: issues.length, calls })], hint: note('shapesHint') }
    })
    return samples
  }

  private async repoChecks(repo: RepoSettings): Promise<Sample> {
    const bb = this.d.bitbucket
    const ref = { workspace: repo.workspace, slug: repo.slug }
    const s = repo.slug
    const sample: Sample = { repo, ref, pr: null, more: [] }
    let mine: PullRequest[] = []
    let review: PullRequest[] = []
    let merged: PullRequest[] = []

    const prs = await this.row(
      'bitbucket',
      'bb-prs',
      s,
      async () => {
        mine = await bb.listMyPullRequests(ref, 'OPEN', 'author')
        review = await bb.listMyPullRequests(ref, 'OPEN', 'reviewer')
        merged = await bb.listRepoPullRequests(ref, 'MERGED', new Date(this.now() - 30 * DAY).toISOString())
        const notes = [note('prCounts', { mine: mine.length, review: review.length, merged: merged.length })]
        if (!mine.length && !review.length && !merged.length) return { status: 'warn', notes, hint: note('noPrs') }
        return { status: 'ok', notes }
      },
      bbHint
    )
    if (prs.status === 'fail') return sample
    const pick = mine[0] ?? review[0] ?? merged[0] ?? null
    sample.more = [...mine, ...review, ...merged].filter((p) => p.key !== pick?.key).slice(0, BUGBOT_SAMPLE - 1)

    let comments: PrComment[] = []
    if (pick) {
      await this.row(
        'bitbucket',
        'bb-pr',
        s,
        async () => {
          const pr = await bb.getPullRequest(ref, pick.id)
          sample.pr = pr
          const diff = await bb.getDiffStat(ref, pr.id)
          comments = await bb.listComments(ref, pr.id)
          const activity = await bb.listActivity(ref, pr.id)
          const notes = [note('prRead', { id: pr.id, files: diff.files.length, comments: comments.length, events: activity.length })]
          if (!pr.headCommit) return { status: 'warn', notes: [...notes, note('noHead')] }
          return { status: 'ok', notes }
        },
        bbHint
      )
    } else {
      await this.skip('bitbucket', 'bb-pr', s, note('noSample'))
    }

    await this.row(
      'bitbucket',
      'bb-bugbot',
      s,
      async () => {
        const all = [...comments]
        let prsRead = sample.pr ? 1 : 0
        for (const p of sample.more) {
          // one unreadable PR does not make the check fail; the counts say how many were read
          const list = await bb.listComments(ref, p.id).catch(() => null)
          if (!list) continue
          all.push(...list)
          prsRead++
        }
        if (!prsRead) return { status: 'skip', notes: [note('noSample')] }
        const notes = extractBugbotNotes(all, repo.bugbotAuthor)
        const unparsed = notes.filter((n) => !n.severity).length
        if (!notes.length) {
          const bots = botAuthors(all, repo.bugbotAuthor)
          if (bots.length) {
            return { status: 'warn', notes: [note('bugbotOther', { author: repo.bugbotAuthor, prs: prsRead, bots: bots.slice(0, 3).join(', ') })], hint: note('bugbotAuthorHint') }
          }
          return { status: 'warn', notes: [note('bugbotNone', { author: repo.bugbotAuthor, prs: prsRead })], hint: note('bugbotNoneHint') }
        }
        if (unparsed) return { status: 'warn', notes: [note('bugbotUnparsed', { n: notes.length, unparsed })], hint: note('bugbotSeverityHint') }
        return { status: 'ok', notes: [note('bugbotOk', { n: notes.length, prs: prsRead })] }
      },
      bbHint
    )

    await this.row(
      'bitbucket',
      'bb-pipelines',
      s,
      async () => {
        let runs = sample.pr ? await bb.listPipelines(ref, sample.pr.sourceBranch) : []
        if (!runs.length) runs = await bb.listRepoPipelines(ref, new Date(this.now() - 14 * DAY).toISOString())
        const latest = runs[0]
        if (!latest) return { status: 'warn', notes: [note('noPipelines')], hint: note('noPipelinesHint') }
        const steps = await bb.listPipelineSteps(ref, latest.id, { excerpts: false })
        const withLog = steps.find((x) => x.status === 'failed') ?? steps.find((x) => x.status !== 'pending') ?? steps[0]
        const log = withLog ? await bb.getStepLog(ref, latest.id, withLog.id) : null
        const notes = [note('pipelineRead', { runs: runs.length, steps: steps.length, kb: log ? Math.max(1, Math.round(log.length / 1024)) : 0 })]
        if (withLog && log === null) return { status: 'warn', notes: [...notes, note('noLog')] }
        return { status: 'ok', notes }
      },
      bbHint
    )

    await this.row(
      'bitbucket',
      'bb-merge',
      s,
      async () => {
        if (!sample.pr) return { status: 'skip', notes: [note('noSample')] }
        const before = this.d.records.length
        const checks = await bb.getMergeChecks(ref, sample.pr)
        const hidden = this.d.records.slice(before).some((r) => r.url.includes('/branch-restrictions') && (r.status === 403 || r.status === 404))
        const notes = [note('mergeRead', { approvals: checks.requiredApprovals, conflicts: checks.conflictedFiles.length })]
        if (hidden) return { status: 'warn', notes: [...notes, note('restrictionsHidden')], hint: note('restrictionsHint') }
        return { status: 'ok', notes }
      },
      bbHint
    )

    await this.row(
      'bitbucket',
      'bb-history',
      s,
      async () => {
        const runs = await bb.listRepoPipelines(ref, new Date(this.now() - 7 * DAY).toISOString())
        return { status: 'ok', notes: [note('historyRead', { merged: merged.length, runs: runs.length })] }
      },
      bbHint
    )
    return sample
  }

  // ---------- git ----------

  private gitCmd(dir: string, args: string[]): Promise<string> {
    if (this.d.git) return this.d.git(dir, args)
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' }
    return run('git', ['-C', dir, ...args], { env, timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }).then((r) => r.stdout)
  }

  private async gitChecks(samples: Sample[]): Promise<void> {
    for (const repo of this.d.repos.slice(0, MAX_REPOS)) {
      const s = repo.slug
      const sample = samples.find((x) => x.repo.id === repo.id)
      if (this.d.demo) {
        await this.skip('git', 'git-clone', s, note('demoFolder'))
      } else if (!repo.localPath) {
        await this.row('git', 'git-clone', s, async () => ({ status: 'warn', notes: [note('noPath')], hint: note('noPathHint') }))
        continue
      } else {
        const clone = await this.row('git', 'git-clone', s, async () =>
          (await this.d.worktrees.isGitRepo(repo.localPath))
            ? { status: 'ok', notes: [note('cloneOk', { path: tilde(repo.localPath) })] }
            : { status: 'fail', notes: [note('notRepo', { path: tilde(repo.localPath) })], hint: note('notRepoHint') }
        )
        if (clone.status === 'ok') await this.cloneChecks(repo, sample?.pr ?? null)
      }
      if (repo.localPath) {
        await this.row('git', 'git-rules', s, async () => {
          const loaded = await this.d.loadRules(repo.localPath)
          const harness = await access(join(repo.localPath, HARNESS_PATH)).then(
            () => true,
            () => false
          )
          const notes = [note('rulesRead', { rules: loaded.rules.length, hidden: loaded.duplicatesHidden, skills: loaded.skills.length }), note(harness ? 'harnessFound' : 'harnessMissing')]
          if (!loaded.rules.length) return { status: 'warn', notes, hint: note('noRulesHint') }
          return { status: 'ok', notes }
        })
      }
    }
  }

  private async cloneChecks(repo: RepoSettings, pr: PullRequest | null): Promise<void> {
    const s = repo.slug
    await this.row('git', 'git-remote', s, async () => {
      const url = (await this.gitCmd(repo.localPath, ['remote', 'get-url', 'origin'])).trim()
      const slug = remoteSlug(url)
      const want = `${repo.workspace}/${repo.slug}`.toLowerCase()
      if (slug === want) return { status: 'ok', notes: [note('remoteOk', { remote: slug })] }
      return { status: 'warn', notes: [note('remoteOther', { remote: slug ?? '?', want })], hint: note('remoteHint') }
    })
    await this.row('git', 'git-fetch', s, async () => {
      const t0 = this.now()
      await this.gitCmd(repo.localPath, ['ls-remote', '--heads', 'origin'])
      return { status: 'ok', notes: [note('fetchOk', { ms: this.now() - t0 })] }
    }, () => note('fetchHint'))
    if (!pr) return
    await this.row('git', 'git-worktree', s, async () => {
      const ws = await this.d.worktrees.ensure(pr, repo.localPath)
      return ws.worktree
        ? { status: 'ok', notes: [note('worktreeOk', { id: pr.id, path: tilde(ws.path) })] }
        : { status: 'warn', notes: [note('worktreeFolder')] }
    })
  }

  // ---------- Cursor ----------

  private async cursor(agentRun: boolean): Promise<void> {
    const c = this.d.cursor
    if (!c) {
      if (this.d.demoAgent) await this.skip('cursor', 'cursor-key', undefined, note('demoAgent'), note('demoAgentHint'))
      else await this.row('cursor', 'cursor-key', undefined, async () => ({ status: 'fail', notes: [note('noKey')], hint: note('connectCursor') }))
      return
    }
    await this.row('cursor', 'cursor-key', undefined, async () => {
      const notes = [note(c.via === 'login' ? 'keyLogin' : 'keyPasted')]
      if (!c.expiresAt) return { status: 'ok', notes }
      const days = Math.floor((c.expiresAt - this.now()) / DAY)
      if (days < 0) return { status: 'fail', notes: [...notes, note('keyExpired')], hint: note('connectCursor') }
      if (days < 7) return { status: 'warn', notes: [...notes, note('keyExpires', { days })], hint: note('connectCursor') }
      return { status: 'ok', notes: [...notes, note('keyValid', { days })] }
    })
    let catalog: string[] = []
    const account = await this.row(
      'cursor',
      'cursor-account',
      undefined,
      async () => {
        await c.sdk.me(c.apiKey)
        catalog = (await c.sdk.listModels(c.apiKey)).map((m) => m.id)
        return { status: 'ok', notes: [note('cursorModels', { n: catalog.length })] }
      },
      (e) => (classifyAgentError(e).message === 'cursor-plan-required' ? note('planHint') : undefined)
    )
    if (account.status === 'fail') return
    await this.row('cursor', 'cursor-models', undefined, async () => {
      const wanted = new Map<string, string[]>()
      for (const r of this.d.repos) {
        for (const [use, id] of [['review', r.reviewModel], ['chat', r.chatModel]] as const) wanted.set(id, [...(wanted.get(id) ?? []), `${r.slug} ${use}`])
      }
      const missing = [...wanted.entries()].filter(([id]) => !catalog.includes(id))
      if (!missing.length) return { status: 'ok', notes: [note('modelsOk', { ids: [...wanted.keys()].join(', ') || '—' })] }
      return {
        status: 'fail',
        notes: missing.map(([id, uses]) => note('modelMissing', { id, uses: uses.join(', '), similar: similarModels(id, catalog).join(', ') || '—' })),
        hint: note('modelHint')
      }
    })
    if (!agentRun) {
      await this.skip('cursor', 'cursor-run', undefined, note('runOff'), note('runOn'))
      return
    }
    const model = this.d.repos.map((r) => r.reviewModel).find((id) => catalog.includes(id)) ?? catalog[0]
    if (!model) {
      await this.skip('cursor', 'cursor-run', undefined, note('noModel'))
      return
    }
    await this.row('cursor', 'cursor-run', undefined, () => this.agentRun(c, model))
  }

  private async agentRun(c: NonNullable<SelfCheckDeps['cursor']>, model: string) {
    const dir = await mkdtemp(join(tmpdir(), 'vibeguard-check-'))
    const t0 = this.now()
    try {
      const agent = await c.sdk.createAgent({
        apiKey: c.apiKey,
        model: { id: model },
        name: 'VibeGuard self-check',
        tools: ['read'],
        local: { cwd: dir, settingSources: [] }
      })
      try {
        const r = await agent.send(`This is a connection test. Reply with exactly ${RUN_TOKEN} and nothing else. Do not use tools.`)
        const chunks: string[] = []
        const types = new Map<string, number>()
        const streamed = (async () => {
          try {
            for await (const m of r.stream()) {
              types.set(m.type, (types.get(m.type) ?? 0) + 1)
              if (m.type !== 'assistant') continue
              chunks.push((m.message?.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join(''))
            }
          } catch {
            // the stream is a preview; wait() decides
          }
        })()
        const result = await r.wait()
        await streamed
        const kind = streamKind(chunks)
        let usage = await agent.getUsage().catch(() => null)
        for (const ms of this.d.costDelaysMs ?? [3000, 6000]) {
          if (usage?.cost) break
          await new Promise((res) => setTimeout(res, ms))
          usage = await c.sdk.agentUsage(agent.agentId, c.apiKey).catch(() => usage)
        }
        const typeList = [...types.entries()].map(([k, n]) => `${k}×${n}`).join(', ') || '—'
        const tokens = usage?.usage.totalTokens ?? result.usage?.totalTokens ?? 0
        const notes = [note('runDone', { model, ms: this.now() - t0, tokens }), note('runStream', { kind, types: typeList })]
        if (result.status !== 'finished') return { status: 'fail' as const, notes: [note('runStatus', { status: result.status, msg: redact(result.error?.message ?? '') })] }
        if (!(result.result ?? '').includes(RUN_TOKEN)) notes.push(note('runAnswer', { text: redact((result.result ?? '').slice(0, 60)) }))
        if (kind === 'cumulative') notes.push(note('runCumulative'))
        if (!usage?.cost) return { status: 'warn' as const, notes: [...notes, note('costLate')], hint: note('costHint') }
        notes.push(note('runCost', { usd: (usage.cost.chargedCents / 100).toFixed(4) }))
        return { status: kind === 'cumulative' || !(result.result ?? '').includes(RUN_TOKEN) ? ('warn' as const) : ('ok' as const), notes }
      } finally {
        agent.close()
      }
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async codex(agent: CodexAgentProvider, agentRun: boolean): Promise<void> {
    if (this.d.demoAgent) {
      await this.skip('codex', 'codex-account', undefined, note('demoAgent'))
      return
    }
    const account = await this.row('codex', 'codex-account', undefined, async () => {
      const connection = await agent.connection()
      if (connection.status !== 'connected') return { status: 'fail', notes: [note(`codex-${connection.status}`)] }
      const models = await agent.listModels()
      return { status: 'ok', notes: [note('cursorModels', { n: Math.max(0, models.length - 1) })] }
    })
    if (account.status === 'fail') return
    if (!agentRun) {
      await this.skip('codex', 'codex-run', undefined, note('runOff'))
      return
    }
    await this.row('codex', 'codex-run', undefined, async () => {
      const dir = await mkdtemp(join(tmpdir(), 'vibeguard-check-'))
      const start = this.now()
      try {
        const { model, tokens } = await agent.probe(dir)
        return { status: 'ok', notes: [note('runDone', { model, tokens, ms: this.now() - start })] }
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(() => undefined)
      }
    })
  }

  // ---------- Jira and Confluence ----------

  private async atlassianChecks(samples: Sample[]): Promise<void> {
    const atl = this.d.atlassian
    if (atl.kind === 'none') {
      await this.skip('atlassian', 'atl-auth', undefined, note('atlNotConnected'), note('atlConnect'))
      return
    }
    const auth = await this.row('atlassian', 'atl-auth', undefined, async () => {
      await atl.whoAmI()
      return { status: 'ok', notes: [note(this.d.demo ? 'fixtures' : 'signedIn')] }
    }, () => note('atlTokenHint'))
    if (auth.status === 'fail') return

    await this.row('atlassian', 'atl-issue', undefined, async () => {
      let found: { key: string; repo: RepoSettings } | null = null
      for (const s of samples) {
        for (const pr of [s.pr, ...s.more].filter((p): p is PullRequest => !!p)) {
          const key = findJiraKey(s.repo.jiraKeyPattern, pr.sourceBranch, pr.title, pr.description)
          if (key) {
            found = { key, repo: s.repo }
            break
          }
        }
        if (found) break
      }
      if (!found) return { status: 'warn', notes: [note('noJiraKey')], hint: note('jiraKeyHint') }
      const issue = await atl.getIssue(found.key, found.repo.jiraAcceptanceField ? { acceptanceField: found.repo.jiraAcceptanceField } : undefined)
      if (!issue) return { status: 'warn', notes: [note('issueHidden', { key: found.key })], hint: note('issueHiddenHint') }
      const notes = [note('issueRead', { key: issue.key, type: issue.type, criteria: issue.acceptance.length }), note(issue.epic ? 'epicFound' : 'epicNone')]
      if (!issue.acceptance.length) return { status: 'warn', notes, hint: note('criteriaHint') }
      return { status: 'ok', notes }
    })

    await this.row('atlassian', 'atl-company', undefined, async () => {
      if (!this.d.companySources.length) return { status: 'skip', notes: [note('noSources')], hint: note('sourcesHint') }
      return this.pages(this.d.companySources)
    })
    for (const repo of this.d.repos.slice(0, MAX_REPOS)) {
      const team = repo.ruleLayers.find((l) => l.level === 'team' && l.enabled)
      const src = team?.ref ? parseConfluenceRef(team.ref) : null
      if (!src) continue
      await this.row('atlassian', 'atl-team', repo.slug, () => this.pages([src]))
    }
  }

  private async pages(sources: ConfluenceSource[]) {
    let pages = 0
    let chars = 0
    for (const src of sources) {
      const list = await this.d.atlassian.listPages(src)
      pages += list.length
      chars += list.reduce((n, p) => n + p.text.length, 0)
    }
    const notes = [note('pagesRead', { pages, sources: sources.length, avg: pages ? Math.round(chars / pages) : 0 })]
    if (!pages) return { status: 'warn' as const, notes, hint: note('noPagesHint') }
    return { status: 'ok' as const, notes }
  }
}

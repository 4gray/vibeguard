import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gateById, computeReadiness } from '@shared/domain/readiness'
import type { Assessment, PullRequest } from '@shared/types'
import { AppController, defaultRepoSettings } from './app'
import { SecretVault } from './secrets'
import { MemoryStore } from './store/memory'
import { WorktreeManager } from './worktree'
import { GitHubProvider } from './providers/github/cloud'
import { GitHubSession, githubRegistration } from './providers/github/session'

const registration = githubRegistration('Iv1synthetic', 'https://github.com/apps/fixture-review/installations/new')!
const date = new Date().toISOString()
const head = 'a'.repeat(40)
const repoId = 'github:42'
const key = repoId + '#413'
const user = { id: 33, login: 'fixture-reviewer' }
const reviewer = { id: 34, login: 'fixture-teammate' }
const repo = { id: 42, owner: { login: 'acme' }, name: 'payments-api', full_name: 'acme/payments-api' }
const recorded = (file: string) => new Response(readFileSync(join(__dirname, '../../fixtures/bitbucket', file), 'utf8'))
const pull = {
  number: 413, title: 'Validate the synthetic ledger', body: 'Fixture summary.', state: 'open', draft: false,
  html_url: 'https://github.com/acme/payments-api/pull/413', created_at: date, updated_at: date, user, comments: 1, review_comments: 2,
  head: { ref: 'synthetic/ledger', sha: head, repo: { ...repo, full_name: 'fixture-reviewer/payments-api' } },
  base: { ref: 'main', sha: 'b'.repeat(40), repo }, requested_reviewers: [reviewer], merged_at: null
}
const patch = [
  'diff --git a/src/ledger.ts b/src/ledger.ts',
  'index 02aabc1..02aabc2 100644',
  '--- a/src/ledger.ts',
  '+++ b/src/ledger.ts',
  '@@ -1 +1 @@',
  '-export const version = 1',
  '+export const version = 2',
  ''
].join('\n')

const temps: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup() {
  const store = new MemoryStore()
  const vault = new SecretVault(store, {
    isEncryptionAvailable: () => true,
    encryptString: (value) => Buffer.from(value.split('').reverse().join('')),
    decryptString: (encoded) => encoded.toString().split('').reverse().join('')
  })
  vault.set('github.session', JSON.stringify({ clientId: registration.clientId, login: user.login, access: 'ghu_synthetic_test' }))
  const fixture = {
    installed: true, checks: 'success', statuses: 'success',
    signals: { headRefOid: head, mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: 'APPROVED' },
    signalError: false, summary: false, publicRepo: false, actionsDenied: false, logDenied: false,
    logUrl: 'https://fixture.blob.core.windows.net/actions/fixtures?signature=synthetic',
    logText: 'Prepare fixture\nCheck fixture output\nDone\n'
  }
  const route = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    const p = url.pathname
    if (url.hostname === 'api.bitbucket.org') {
      if (p === '/2.0/user') return recorded('user.json')
      if (p.endsWith('/pullrequests')) return url.searchParams.get('q')?.includes('author.uuid') && url.searchParams.get('q')?.includes('OPEN')
        ? recorded('pullrequests-open.json') : Response.json({ values: [] })
      if (p.endsWith('/pullrequests/413/diffstat')) return recorded('diffstat-413.json')
      return Response.json({ values: [] })
    }
    const headers = new Headers(init?.headers)
    if (url.hostname === 'fixture.blob.core.windows.net') {
      expect(headers.has('Authorization')).toBe(false)
      expect(init?.credentials).toBe('omit')
      expect(init?.redirect).toBe('error')
      return new Response(fixture.logText)
    }
    expect(url.origin).toBe('https://api.github.com')
    if (p.includes('/actions/') && !p.endsWith('/logs') && fixture.actionsDenied) {
      if (headers.has('Authorization')) return Response.json({}, { status: 403 })
      expect(fixture.publicRepo).toBe(true)
    } else expect(headers.get('Authorization')).toBe('Bearer ghu_synthetic_test')
    if (p === '/user') return Response.json(user)
    if (p === '/user/installations' && !url.searchParams.has('page')) {
      const link = '<https://api.github.com/user/installations?per_page=100&page=2>; rel="next"'
      return Response.json({ installations: [] }, { headers: { Link: link } })
    }
    if (p === '/user/installations') return Response.json({ installations: fixture.installed ? [
      { id: 54, account: { login: 'acme' }, html_url: 'https://github.com/organizations/acme/settings/installations/54' }
    ] : [] })
    if (p === '/user/installations/54/repositories') return Response.json({ repositories: [{ ...repo, private: !fixture.publicRepo }] })
    if (p.endsWith('/actions/runs')) {
      expect(url.searchParams.get('head_sha')).toBe(head)
      const run = { id: 700, name: 'CI', head_sha: head, run_attempt: 2, status: 'completed', conclusion: 'success', html_url: 'https://github.com/acme/payments-api/actions/runs/700' }
      return Response.json({ workflow_runs: [run, { ...run, id: 701, head_sha: 'f'.repeat(40) }] })
    }
    if (p.endsWith('/actions/runs/700/attempts/2/jobs')) {
      const job = {
        id: 810, run_id: 700, head_sha: head, name: 'Unit tests', workflow_name: 'CI', status: 'completed', conclusion: 'success',
        started_at: date, completed_at: date, html_url: 'https://github.com/acme/payments-api/actions/runs/700/job/810',
        steps: [
          { number: 1, name: 'Run the suite', status: 'completed', conclusion: 'success', started_at: date, completed_at: date },
          { number: 2, name: 'Publish test data', status: 'completed', conclusion: 'skipped', started_at: null, completed_at: null }
        ]
      }
      return Response.json({ jobs: [job, { ...job, id: 811, head_sha: 'f'.repeat(40) }] })
    }
    if (/\/actions\/jobs\/810(?:\/steps\/1)?\/logs$/.test(p)) {
      expect(headers.get('X-GitHub-Api-Version')).toBe(p.includes('/steps/') ? '2026-03-10' : '2022-11-28')
      expect(init?.redirect).toBe('manual')
      return fixture.logDenied ? Response.json({}, { status: 403 }) : new Response(null, { status: 302, headers: { Location: fixture.logUrl } })
    }
    if (p === '/repos/acme/payments-api/pulls') return Response.json(url.searchParams.get('state') === 'open' ? [
      pull,
      { ...pull, number: 414, title: 'Verify the reporting rule', user: reviewer, requested_reviewers: [user] }
    ] : [{ ...pull, number: 415, state: 'closed', merged_at: date }])
    const prNumber = /\/pulls\/(413|414|415)(?:\/|$)/.exec(p)?.[1]
    if (p === `/repos/acme/payments-api/pulls/${prNumber}`) {
      if (new Headers(init?.headers).get('accept') === 'application/vnd.github.diff') return new Response(patch)
      return Response.json({ ...pull, number: Number(prNumber), ...(prNumber === '415' ? { state: 'closed', merged_at: date } : {}), ...(prNumber === '414'
        ? { title: 'Verify the reporting rule', user: reviewer, requested_reviewers: [user] } : {}) })
    }
    if (p.endsWith('/files')) return Response.json([{ filename: 'src/ledger.ts', status: 'modified', additions: 1, deletions: 1 }])
    if (p.endsWith('/reviews')) return Response.json([
      { id: 10, state: 'APPROVED', user: reviewer, body: 'Looks correct.', submitted_at: date },
      ...(prNumber === '415' ? [
        { id: 11, state: 'COMMENTED', user: reviewer, body: 'One more note.', submitted_at: date },
        { id: 12, state: 'COMMENTED', user: { id: 35, login: 'fixture-commenter' }, body: 'An example review.', submitted_at: date }
      ] : [])
    ])
    if (p.includes('/issues/') && p.endsWith('/comments')) return Response.json([{ id: 10, user, body: 'Example discussion.', created_at: date }])
    if (p.endsWith('/comments')) return Response.json([
      { id: 10, node_id: 'fixture-comment', user: reviewer, body: 'Example inline note.', created_at: date, path: 'src/ledger.ts', line: 1 },
      { id: 11, user, body: 'Example reply.', created_at: date, path: 'src/ledger.ts', line: 1, in_reply_to_id: 10 }
    ])
    if (p.endsWith('/check-runs')) {
      if (fixture.checks === 'unavailable') return Response.json({}, { status: 403 })
      return Response.json({ check_runs: fixture.checks === 'empty' ? [] : [{
        id: 3, name: 'Unit tests', head_sha: head, status: 'completed', conclusion: fixture.checks, started_at: date, completed_at: date
      }] })
    }
    if (p.endsWith('/statuses')) {
      if (fixture.statuses === 'unavailable') return Response.json({}, { status: 403 })
      return Response.json(fixture.statuses === 'empty' ? [] : [
        { id: 5, context: 'Quality gate', state: fixture.statuses, created_at: date, updated_at: date },
        { id: 4, context: 'Quality gate', state: 'failure', created_at: date, updated_at: date }
      ])
    }
    if (p === '/graphql') {
      const query = (JSON.parse(String(init?.body)) as { query: string; variables: Record<string, string> })
      if (query.query.includes('mineMerged')) {
        if (!fixture.summary) return Response.json({ errors: [{ message: 'Fixture has no search' }] })
        expect(query.variables.merged).toBe('repo:acme/payments-api is:pr author:fixture-reviewer sort:updated-desc is:merged')
        const node = {
          number: 412, title: 'Earlier ledger change', body: '', isDraft: false, state: 'MERGED', mergedAt: date, closedAt: date,
          createdAt: date, updatedAt: date, url: 'https://github.com/acme/payments-api/pull/412', headRefName: 'synthetic/earlier',
          baseRefName: 'main', headRefOid: 'c'.repeat(40), headRepository: { nameWithOwner: 'acme/payments-api' }, author: { login: user.login, databaseId: user.id }
        }
        return Response.json({ data: {
          repository: { merged: { totalCount: 1240 }, closed: { totalCount: 88 } },
          mineMerged: { issueCount: 37, nodes: [node, {}] },
          mineClosed: { issueCount: 0, nodes: [] }
        } })
      }
      if (fixture.signalError) return Response.json({ errors: [{ message: 'Fixture denied' }] })
      return Response.json({ data: { repository: { pullRequest: {
        ...fixture.signals,
        reviewThreads: { nodes: [{ isResolved: true, comments: { nodes: [{ id: 'fixture-comment' }] } }], pageInfo: { hasNextPage: false, endCursor: null } }
      } } } })
    }
    return Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', route)
  const opened: string[] = []
  let picked: string | null = null
  const app = new AppController({
    store, vault, githubRegistration: registration, githubFetch: route,
    platform: {
      pickFolder: async () => picked,
      saveFile: async () => null,
      openExternal: async (url) => { opened.push(url) },
      openInCursor: async () => {}
    },
    fixturesDir: join(__dirname, '../../fixtures/sample-repos'),
    gitFetch: false
  })
  return { api: app.api(), store, vault, fixture, opened, pick: (value: string) => { picked = value }, route }
}

describe('GitHub import alongside Bitbucket', () => {
  it('imports only installed repos, keeps identity and history separate, and opens remote changes, reviews and CI', async () => {
    const { api, store, opened, fixture, route } = setup()
    const bitbucketRepo = { ...defaultRepoSettings('acme', 'payments-api', ''), dailyBudgetUsd: 7 }
    store.setJson('repos', [bitbucketRepo])
    store.setJson('recent.prs', [{ key: bitbucketRepo.id + '#413', repoId: bitbucketRepo.id, title: 'Bitbucket fixture' }])
    await api.saveBitbucket({ email: 'fixture@example.com', token: 'fixture-bb-token', workspace: 'acme' })
    expect((await api.getAccount()).demoMode).toBe(true)
    const installations = await api.listGitHubInstallations()
    expect(installations[0]?.repositories).toEqual([{ id: 42, owner: 'acme', name: 'payments-api', private: true }])
    await api.openGitHubInstallation(54)
    expect(opened.at(-1)).toBe('https://github.com/organizations/acme/settings/installations/54')
    await api.openGitHubInstallation()
    expect(opened.at(-1)).toBe(registration.installUrl)
    await expect(api.importGitHubRepository(55)).rejects.toThrow('github-access')
    const github = await api.importGitHubRepository(42)
    expect(github).toMatchObject({ id: repoId, localPath: '' })
    expect(await api.getRepos()).toEqual([bitbucketRepo, github])
    expect((await api.getAccount()).demoMode).toBe(false)
    expect((await api.recentPrs())[0]?.key).toBe('acme/payments-api#413')
    expect((await api.importGitHubRepository(42)).id).toBe(repoId)
    expect(await api.getRepos()).toHaveLength(2)

    const args = { state: 'OPEN', sort: 'readiness' } as const
    const list = await api.listPrs({ ...args, filter: { kind: 'mine' } })
    expect(list.groups.flatMap((g) => g.rows).map((r) => r.key)).toEqual(expect.arrayContaining([key, 'acme/payments-api#413']))
    const githubList = await api.listPrs({ ...args, filter: { kind: 'repo', repoId } })
    expect(githubList.groups.flatMap((g) => g.rows).map((r) => r.key).sort()).toEqual(['github:42#413', 'github:42#414'])
    const review = await api.listPrs({ ...args, filter: { kind: 'review' } })
    expect(review.groups.flatMap((g) => g.rows).map((r) => r.key)).toContain('github:42#414')
    const merged = await api.listPrs({ ...args, state: 'MERGED', filter: { kind: 'repo', repoId } })
    expect(merged.groups.flatMap((g) => g.rows).map((r) => r.key)).toEqual(['github:42#415'])

    const detail = await api.getPr(key)
    expect(detail).toMatchObject({
      pr: { key, reviewers: [{ user: { displayName: reviewer.login }, state: 'approved' }] },
      row: { repoId }, diff: { linesAdded: 1 },
      pipeline: { status: 'passed', commit: head, steps: [{ name: 'Unit tests' }, { name: 'Quality gate' }] },
      mergeChecks: { mergeState: 'clean', reviewDecision: 'approved' }
    })
    expect(detail.github?.comments).toHaveLength(4)
    expect(detail.github?.comments.find((c) => c.body === 'Example reply.')).toMatchObject({ parentId: 31, resolved: true })
    expect(await api.getPrDiff(key)).toMatchObject({ source: 'github', files: [{ path: 'src/ledger.ts', status: 'modified' }] })
    expect((await api.getPr('acme/payments-api#413')).github).toBeUndefined()
    expect(route.mock.calls.some(([url]) => String(url).includes('/repositories/github:42'))).toBe(false)

    fixture.installed = false
    const revoke = await api.listGitHubInstallations()
    expect(revoke).toEqual([])
    await expect(api.importGitHubRepository(42)).rejects.toThrow('github-access')
    await api.disconnectGitHub()
    expect(await api.getRepos()).toHaveLength(2)
    expect((await api.getAccount()).connections.bitbucket.configured).toBe(true)
  })

  it('uses the fetched checks for the merged PR detail summary', async () => {
    const { api, route } = setup()
    await api.importGitHubRepository(42)
    const list = await api.listPrs({ state: 'MERGED', filter: { kind: 'repo', repoId }, sort: 'readiness' })
    expect(list.groups.flatMap((group) => group.rows).map((row) => row.id)).toEqual([415])
    expect(route.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/pulls/415'))).toBe(false)

    const detail = await api.getPr('github:42#415')
    expect(detail.pr.state).toBe('MERGED')
    expect(detail.pr.reviewers.map((review) => review.state)).toEqual(['approved', 'commented'])
    expect(detail.pipeline?.status).toBe('passed')
    expect(detail.row.pipeline.status).toBe('passed')
    expect(gateById(detail.row.readiness, 'pipeline')).toMatchObject({ state: 'pass', detail: { status: 'passed' } })

    await api.importGitHubRepository(42)
    route.mockClear()
    expect((await api.getPr('github:42#415')).row.pipeline.status).toBe('passed')
    expect(route.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/pulls'))).toBe(false)
  })

  it('reads only the latest closed page, counts the rest, and opens one PR without snapshotting the repository', async () => {
    const { api, route, fixture } = setup()
    fixture.summary = true
    await api.importGitHubRepository(42)
    const merged = await api.listPrs({ state: 'MERGED', filter: { kind: 'repo', repoId }, sort: 'readiness' })
    expect(merged.counts).toMatchObject({ OPEN: 2, MERGED: 1240, DECLINED: 88 })
    expect(merged.older).toBe(1239)
    const closedReads = route.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/repos/acme/payments-api/pulls' &&
      new URL(String(url)).searchParams.get('state') === 'closed')
    expect(closedReads.map(([url]) => new URL(String(url)).searchParams.get('per_page'))).toEqual(['50'])

    const mine = await api.listPrs({ state: 'MERGED', filter: { kind: 'mine' }, sort: 'readiness' })
    expect(mine.groups.flatMap((g) => g.rows).map((r) => r.id)).toEqual([412])
    expect(mine.counts.MERGED).toBe(37)
    expect(mine.older).toBe(36)

    route.mockClear()
    await api.getPr('github:42#414')
    expect(route.mock.calls.some(([url]) => new URL(String(url)).pathname.startsWith('/repos/acme/payments-api/pulls/413'))).toBe(false)
    expect(route.mock.calls.filter(([url]) => new URL(String(url)).pathname === '/user')).toHaveLength(0)

    // A refresh where no PR changed re-reads only CI and mergeability for the rows ...
    route.mockClear()
    await api.listPrs({ state: 'OPEN', filter: { kind: 'repo', repoId }, sort: 'readiness', refresh: true })
    const paths = () => route.mock.calls.map(([url]) => new URL(String(url)).pathname)
    expect(paths().some((p) => p.endsWith('/files') || p.endsWith('/comments') || p.endsWith('/reviews'))).toBe(false)
    expect(paths().filter((p) => p.endsWith('/check-runs'))).toHaveLength(2)
    // ... and the PR page still reads its comments in full.
    route.mockClear()
    await api.getPr(key)
    expect(paths().some((p) => p.endsWith('/pulls/413/comments'))).toBe(true)
  })

  it('reads the current head’s workflow and pinned attempt, job, and step logs', async () => {
    const { api, route, fixture, vault } = setup()
    await api.importGitHubRepository(42)
    const runs = await api.listGitHubWorkflows(key)
    expect(runs).toMatchObject([{ id: '700:2', attempt: 2, name: 'CI', status: 'passed' }])
    const jobs = await api.listGitHubJobs(key, runs[0]!.id)
    expect(jobs).toMatchObject([{ id: 'actions:700:2:810', name: 'Unit tests', status: 'passed' }])
    const pipeline = jobs[0]!.id
    const full = await api.getStepLog(key, pipeline, 'job')
    expect(full).toMatchObject({ job: { name: 'CI', status: 'passed' }, missing: false, text: fixture.logText })
    expect(full.steps.map((s) => [s.id, s.conclusion])).toEqual([['job', undefined], ['1', undefined], ['2', 'skipped']])
    expect((await api.getStepLog(key, pipeline, '1')).text).toBe(fixture.logText)
    expect((await api.getStepLog(key, pipeline, '2')).missing).toBe(true)
    await expect(api.getStepLog(key, 'actions:700:2:811', 'job')).rejects.toThrow('github-actions-job-missing')
    expect(route.mock.calls.some(([url]) => String(url).includes('/steps/2/logs'))).toBe(false)

    const provider = new GitHubProvider(new GitHubSession(vault, registration, route))
    const ref = { id: repoId, workspace: repo.owner.login, slug: repo.name }
    const pr = await provider.getPullRequest(ref, 413)
    expect(await provider.workflowLog(ref, pr, pipeline, 'job', 12)).toMatchObject({ text: 'Done\n', truncated: true })

    fixture.logDenied = true
    expect(await api.getStepLog(key, pipeline, 'job')).toMatchObject({
      unavailable: 'permissions', missing: true, job: { name: 'CI' }
    })
    fixture.logDenied = false
    fixture.logUrl = 'http://localhost:1200/not-a-log'
    await expect(api.getStepLog(key, pipeline, 'job')).rejects.toThrow('github-request')
    expect(route.mock.calls.some(([url]) => String(url).includes('localhost:1200'))).toBe(false)
  })

  it('reads public workflow metadata when the installed app lacks Actions access', async () => {
    const { api, route, fixture } = setup()
    fixture.actionsDenied = true
    await api.importGitHubRepository(42)
    await expect(api.listGitHubWorkflows(key)).rejects.toThrow('github-access')
    fixture.publicRepo = true
    await api.listGitHubInstallations()
    expect(await api.listGitHubWorkflows(key)).toMatchObject([{ id: '700:2' }])
    expect(await api.listGitHubJobs(key, '700:2')).toMatchObject([{ id: 'actions:700:2:810' }])
    expect(route.mock.calls.filter(([url, init]) => String(url).includes('/actions/runs') && !new Headers(init?.headers).has('Authorization'))).toHaveLength(2)
  })

  it('validates a matching remote before binding a checkout and keeps GitHub worktrees separate', async () => {
    const { api, pick } = setup()
    const localPath = realpathSync(mkdtempSync(join(tmpdir(), 'vg-gh-fixture-')))
    temps.push(localPath)
    const git = (...args: string[]) => execFileSync('git', ['-C', localPath, ...args], { stdio: 'ignore' })
    git('init', '-q')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '--allow-empty', '--no-gpg-sign', '-qm', 'Fixture')
    git('remote', 'add', 'origin', 'https://github.com/fixture/fork.git')
    await api.importGitHubRepository(42)
    pick(localPath)
    await expect(api.attachGitHubFolder(repoId)).rejects.toThrow('github-remote-mismatch')
    git('remote', 'add', 'upstream', 'git@github.com:ACME/PAYMENTS-API.git')
    expect((await api.attachGitHubFolder(repoId))?.localPath).toBe(localPath)
    const imported = (await api.getRepos())[0]!
    expect((await api.saveRepo({ ...imported, localPath: '/unvalidated', workspace: 'tampered' })))
      .toMatchObject({ localPath, workspace: 'acme' })
    const sha = execFileSync('git', ['-C', localPath, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const detail = await api.getPr(key)
    const worktrees = new WorktreeManager({ baseDir: join(localPath, 'worktrees'), fetch: false })
    const pr = { ...detail.pr, headCommit: sha }
    const ws = await worktrees.ensure(pr, localPath)
    expect(ws).toEqual({ path: join(localPath, 'worktrees', 'github', '42-413'), worktree: true })
    expect(worktrees.pathFor({ ...pr, key: 'acme/payments-api#413' })).not.toBe(ws.path)
  })

  it('keeps absent or inaccessible checks, unknown mergeability, draft, policy blocks and required reviews out of Ready', async () => {
    const { vault, route, fixture } = setup()
    const provider = new GitHubProvider(new GitHubSession(vault, registration, route))
    const ref = { id: repoId, workspace: repo.owner.login, slug: repo.name }
    const p = await provider.getPullRequest(ref, 413)
    const ready = async (testPr: PullRequest = p) => {
      const [pipeline, mergeChecks] = await Promise.all([provider.getHeadChecks(ref, testPr), provider.getMergeChecks(ref, testPr)])
      return computeReadiness({
        pr: testPr, pipeline, mergeChecks,
        comments: [{ id: 1, author: { id: 'fixture-bot', displayName: 'fixture-bot' }, body: 'Review complete.', createdOn: date, resolved: false, deleted: false }],
        assessment: { commit: head, rules: [] } as unknown as Assessment, bugbotAuthor: 'fixture-bot', bugbotBlocking: ['high']
      })
    }
    expect((await ready()).ready).toBe(true)
    fixture.statuses = 'unavailable'
    expect(gateById(await ready(), 'pipeline').state).toBe('pending')
    fixture.checks = 'empty'
    fixture.statuses = 'empty'
    expect(gateById(await ready(), 'pipeline').state).toBe('pending')
    fixture.checks = 'failure'
    expect(gateById(await ready(), 'pipeline').state).toBe('fail')
    fixture.checks = 'success'
    fixture.signals.mergeable = 'UNKNOWN'
    expect(gateById(await ready(), 'merge').state).toBe('pending')
    fixture.signals.mergeable = 'MERGEABLE'
    fixture.signalError = true
    expect((await ready()).ready).toBe(false)
    fixture.signalError = false
    fixture.signals.headRefOid = 'c'.repeat(40)
    expect(gateById(await ready(), 'merge').state).toBe('pending')
    fixture.signals.headRefOid = head
    expect(gateById(await ready({ ...p, draft: true }), 'merge').state).toBe('pending')
    fixture.signals.mergeStateStatus = 'BLOCKED'
    expect(gateById(await ready(), 'merge').state).toBe('fail')
    fixture.signals.mergeStateStatus = 'CLEAN'
    fixture.signals.reviewDecision = 'REVIEW_REQUIRED'
    expect(gateById(await ready(), 'review').state).toBe('pending')
    fixture.signals.reviewDecision = 'CHANGES_REQUESTED'
    expect(gateById(await ready(), 'review').state).toBe('fail')
    fixture.signals.reviewDecision = 'APPROVED'
    fixture.signals.mergeable = 'CONFLICTING'
    expect(gateById(await ready(), 'merge').state).toBe('fail')
  })
})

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
    signalError: false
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
    expect(url.origin).toBe('https://api.github.com')
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer ghu_synthetic_test')
    if (p === '/user') return Response.json(user)
    if (p === '/user/installations' && !url.searchParams.has('page')) {
      const link = '<https://api.github.com/user/installations?per_page=100&page=2>; rel="next"'
      return Response.json({ installations: [] }, { headers: { Link: link } })
    }
    if (p === '/user/installations') return Response.json({ installations: fixture.installed ? [
      { id: 54, account: { login: 'acme' }, html_url: 'https://github.com/organizations/acme/settings/installations/54' }
    ] : [] })
    if (p === '/user/installations/54/repositories') return Response.json({ repositories: [repo] })
    if (p === '/repos/acme/payments-api/pulls') return Response.json(url.searchParams.get('state') === 'open' ? [
      pull,
      { ...pull, number: 414, title: 'Verify the reporting rule', user: reviewer, requested_reviewers: [user] }
    ] : [{ ...pull, number: 415, state: 'closed', merged_at: date }])
    const prNumber = /\/pulls\/(413|414|415)(?:\/|$)/.exec(p)?.[1]
    if (p === `/repos/acme/payments-api/pulls/${prNumber}`) {
      if (new Headers(init?.headers).get('accept') === 'application/vnd.github.diff') return new Response(patch)
      return Response.json({ ...pull, number: Number(prNumber), state: prNumber === '415' ? 'closed' : 'open', ...(prNumber === '414'
        ? { title: 'Verify the reporting rule', user: reviewer, requested_reviewers: [user] } : {}) })
    }
    if (p.endsWith('/files')) return Response.json([{ filename: 'src/ledger.ts', status: 'modified', additions: 1, deletions: 1 }])
    if (p.endsWith('/reviews')) return Response.json([{ id: 10, state: 'APPROVED', user: reviewer, body: 'Looks correct.', submitted_at: date }])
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
    expect(installations[0]?.repositories).toEqual([{ id: 42, owner: 'acme', name: 'payments-api' }])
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

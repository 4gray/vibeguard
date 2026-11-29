import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BitbucketHttpError, CloudBitbucketProvider, type FetchLike } from './cloud'
import { extractFailureExcerpt, requiredApprovals } from './mapping'
import { computeReadiness } from '@shared/domain/readiness'

const DIR = join(__dirname, '../../../../fixtures/bitbucket')
const API = 'https://api.bitbucket.org/2.0'

const routes: [RegExp, string][] = [
  [/\/2\.0\/user$/, 'user.json'],
  [/\/pullrequests\?q=/, 'pullrequests-open.json'],
  [/\/pullrequests\/413\/diffstat/, 'diffstat-413.json'],
  [/\/pullrequests\/409\/diffstat/, 'diffstat-409.json'],
  [/\/pullrequests\/413\/comments\?pagelen=100&page=2$/, 'comments-413-p2.json'],
  [/\/pullrequests\/413\/comments\?pagelen=100$/, 'comments-413-p1.json'],
  [/\/pipelines\/\?target\.branch=refunds%2F2-service/, 'pipelines-refunds-2-service.json'],
  [/\/pipelines\/%7B5f1c-pipe-1873%7D\/steps\/%7Bstep-test%7D\/log$/, 'step-test-log.txt'],
  [/\/pipelines\/%7B5f1c-pipe-1873%7D\/steps\/$/, 'steps-1873.json'],
  [/\/branch-restrictions/, 'branch-restrictions.json']
]

function recordedFetch(calls: { url: string; auth: string }[]): FetchLike {
  return async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization ?? '' })
    const hit = routes.find(([re]) => re.test(url))
    if (!hit) return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
    const body = readFileSync(join(DIR, hit[1]), 'utf8')
    return { ok: true, status: 200, json: async () => JSON.parse(body) as unknown, text: async () => body }
  }
}

function provider(calls: { url: string; auth: string }[] = []) {
  return new CloudBitbucketProvider({ email: 'me@example.com', token: 'test-token', fetch: recordedFetch(calls) })
}
const repo = { workspace: 'acme', slug: 'payments-api' }

describe('CloudBitbucketProvider (recorded JSON)', () => {
  it('uses Basic auth with email and API token, and queries my PRs by uuid and state', async () => {
    const calls: { url: string; auth: string }[] = []
    await provider(calls).listMyPullRequests(repo, 'OPEN')
    expect(calls[0]?.auth).toBe('Basic ' + Buffer.from('me@example.com:test-token').toString('base64'))
    const list = calls.find((c) => c.url.includes('/pullrequests?'))!.url
    expect(decodeURIComponent(list)).toContain('author.uuid="{8c1f6f4e-1d0b-4a39-9f62-2f3a0e0b7c11}" AND state="OPEN"')
    expect(decodeURIComponent(list)).toContain('fields=+values.participants')
    expect(list.startsWith(`${API}/repositories/acme/payments-api/`)).toBe(true)
  })

  it('maps pull requests and reviewer states', async () => {
    const [p413, p412] = await provider().listMyPullRequests(repo, 'OPEN')
    expect(p413).toMatchObject({
      key: 'acme/payments-api#413',
      id: 413,
      state: 'OPEN',
      sourceBranch: 'refunds/2-service',
      destinationBranch: 'refunds/1-model',
      headCommit: 'a91f3c2d7e5b',
      url: 'https://bitbucket.org/acme/payments-api/pull-requests/413',
      commentCount: 6
    })
    expect(p413?.reviewers.map((r) => [r.user.displayName, r.state])).toEqual([
      ['Anna K.', 'approved'],
      ['Dmitri P.', 'none']
    ])
    expect(p412?.reviewers.map((r) => r.state)).toEqual(['approved', 'changes_requested'])
    expect(p412?.draft).toBe(false)
  })

  it('maps diffstat including renames, removals and conflicts', async () => {
    const d = await provider().getDiffStat(repo, 413)
    expect(d.linesAdded).toBe(303)
    expect(d.linesRemoved).toBe(48)
    expect(d.files.map((f) => [f.path, f.status])).toEqual([
      ['src/refunds/refund.service.ts', 'modified'],
      ['src/refunds/refund.errors.ts', 'added'],
      ['src/payments/locks/redis-lock.ts', 'renamed'],
      ['src/payments/legacy-lock.ts', 'removed']
    ])
  })

  it('follows comment pagination and maps inline, resolved and deleted', async () => {
    const c = await provider().listComments(repo, 413)
    expect(c.map((x) => x.id)).toEqual([9001, 9002, 9003, 9004, 9005])
    expect(c[0]?.inline).toEqual({ path: 'src/refunds/refund.service.ts', line: 88 })
    expect(c[1]?.inline).toEqual({ path: 'src/refunds/refund.repo.ts', line: 31 })
    expect(c[2]?.resolved).toBe(true)
    expect(c[4]).toMatchObject({ deleted: true, parentId: 9004 })
  })

  it('maps pipelines and steps, with a failure excerpt from the step log', async () => {
    const p = provider()
    const [latest, older] = await p.listPipelines(repo, 'refunds/2-service')
    expect(latest).toMatchObject({ buildNumber: 1873, status: 'failed', commit: 'a91f3c2d7e5b', durationSec: 340 })
    expect(older?.status).toBe('passed')
    const steps = await p.listPipelineSteps(repo, latest!.id)
    expect(steps.map((s) => [s.name, s.status, s.durationSec])).toEqual([
      ['install', 'passed', 48],
      ['lint and typecheck', 'passed', 72],
      ['test:integration', 'failed', 220]
    ])
    expect(steps[2]?.failureExcerpt).toBe('RefundService › retries with same key\nexpected 1 refund, received 2')
    expect(steps[0]).toMatchObject({ id: '{step-install}', startedOn: '2026-11-27T09:00:05.000Z', completedOn: '2026-11-27T09:00:53.000Z' })
    expect(latest?.url).toBe('https://bitbucket.org/acme/payments-api/pipelines/results/1873')
  })

  it('reads a step log on demand, null when Bitbucket has none yet, and skips excerpts when asked', async () => {
    const calls: { url: string; auth: string }[] = []
    const p = provider(calls)
    const log = await p.getStepLog(repo, '{5f1c-pipe-1873}', '{step-test}')
    expect(log).toContain('expected 1 refund, received 2')
    expect(calls.at(-1)?.url).toBe(`${API}/repositories/acme/payments-api/pipelines/%7B5f1c-pipe-1873%7D/steps/%7Bstep-test%7D/log`)
    expect(await p.getStepLog(repo, '{5f1c-pipe-1873}', '{step-lint}')).toBeNull()
    const before = calls.length
    const steps = await p.listPipelineSteps(repo, '{5f1c-pipe-1873}', { excerpts: false })
    expect(steps[2]?.failureExcerpt).toBeUndefined()
    expect(calls.length - before).toBe(1)
  })

  it('derives merge checks from branch restrictions and conflict diffstat', async () => {
    const p = provider()
    const [p413] = await p.listMyPullRequests(repo, 'OPEN')
    expect(await p.getMergeChecks(repo, p413!)).toEqual({ requiredApprovals: 2, hasConflicts: false, conflictedFiles: [] })
    const p409 = { ...p413!, id: 409, destinationBranch: 'main' }
    expect(await p.getMergeChecks(repo, p409)).toEqual({ requiredApprovals: 2, hasConflicts: true, conflictedFiles: ['package.json'] })
  })

  it('end to end: recorded #413 gives the same gate picture as the mockup', async () => {
    const p = provider()
    const [pr] = await p.listMyPullRequests(repo, 'OPEN')
    const [pipeline] = await p.listPipelines(repo, pr!.sourceBranch)
    const steps = await p.listPipelineSteps(repo, pipeline!.id)
    const r = computeReadiness({
      pr: pr!,
      pipeline: { ...pipeline!, steps },
      comments: await p.listComments(repo, 413),
      mergeChecks: await p.getMergeChecks(repo, pr!),
      assessment: null,
      bugbotAuthor: 'cursor-bugbot',
      bugbotBlocking: ['high', 'medium']
    })
    expect(r.gates.map((g) => [g.id, g.state])).toEqual([
      ['pipeline', 'fail'],
      ['review', 'pending'],
      ['bugbot', 'fail'],
      ['rules', 'pending'],
      ['merge', 'pass']
    ])
  })

  it('surfaces HTTP errors with status', async () => {
    const p = new CloudBitbucketProvider({
      email: 'e',
      token: 't',
      fetch: async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => '' })
    })
    await expect(p.whoAmI()).rejects.toBeInstanceOf(BitbucketHttpError)
  })
})

describe('mapping helpers', () => {
  it('picks the strictest matching approval requirement', () => {
    const rs = [
      { kind: 'require_approvals_to_merge', value: 1, pattern: '*', branch_match_kind: 'glob' as const },
      { kind: 'require_approvals_to_merge', value: 3, pattern: 'release/*', branch_match_kind: 'glob' as const }
    ]
    expect(requiredApprovals(rs, 'main')).toBe(1)
    expect(requiredApprovals(rs, 'release/2.0')).toBe(3)
    expect(requiredApprovals([], 'main')).toBe(0)
  })

  it('returns undefined for logs without a failure', () => {
    expect(extractFailureExcerpt('all good\n✓ 12 tests')).toBeUndefined()
  })
})

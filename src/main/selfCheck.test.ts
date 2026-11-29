import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { RepoSettings, SelfCheckResult, VibeEvent } from '@shared/types'
import type { RecordedResponse } from '@shared/domain/shapes'
import { AppController, defaultRepoSettings } from './app'
import { MemoryStore } from './store/memory'
import { SecretVault, type Cipher } from './secrets'
import { CloudBitbucketProvider, type FetchLike } from './providers/bitbucket/cloud'
import { MockCursorSdk } from './providers/agent/mockSdk'
import { AtlassianNotConfigured } from './providers/atlassian/types'
import { loadRepoRules } from './rules/loader'
import { WorktreeManager } from './worktree'
import { SelfCheck, recordingFetch } from './selfCheck'

const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString()
}
const FIX = join(__dirname, '../../fixtures/bitbucket')
const json = (name: string) => JSON.parse(readFileSync(join(FIX, name), 'utf8')) as { values: Record<string, unknown>[] }

const row = (rs: SelfCheckResult[], code: string, subject?: string) => rs.find((r) => r.code === code && (subject === undefined || r.subject === subject))

describe('self-check in demo mode', () => {
  it('runs every group on the fixtures, streams rows and keeps the report', async () => {
    const store = new MemoryStore()
    const events: VibeEvent[] = []
    const c = new AppController({
      store,
      vault: new SecretVault(store, cipher),
      platform: { pickFolder: async () => null, saveFile: async () => null, openExternal: async () => {}, openInCursor: async () => {}, cursorApp: async () => true },
      fixturesDir: join(__dirname, '../../fixtures/sample-repos'),
      cursorSdk: async () => new MockCursorSdk(),
      worktreeBase: mkdtempSync(join(tmpdir(), 'vg-wt-')),
      gitFetch: false,
      emit: (e) => void events.push(e)
    })
    const api = c.api()
    const r = await api.runSelfCheck()
    expect(r.demo).toBe(true)
    expect(row(r.results, 'app-mode')?.status).toBe('warn')
    expect(row(r.results, 'bb-auth')?.status).toBe('ok')
    expect(row(r.results, 'bb-prs', 'payments-api')?.status).toBe('ok')
    expect(row(r.results, 'bb-pr', 'payments-api')?.status).toBe('ok')
    expect(row(r.results, 'bb-bugbot', 'payments-api')?.status).toBe('ok')
    expect(row(r.results, 'bb-shape')?.status).toBe('skip')
    expect(row(r.results, 'git-clone', 'payments-api')?.status).toBe('skip')
    expect(row(r.results, 'git-rules', 'payments-api')).toMatchObject({ status: 'ok', notes: [{ key: 'rulesRead', p: { rules: 11 } }, { key: 'harnessFound' }] })
    expect(row(r.results, 'cursor-key')?.status).toBe('skip')
    expect(row(r.results, 'atl-auth')?.status).toBe('ok')
    expect(row(r.results, 'atl-issue')?.status).toBe('ok')
    expect(r.results.filter((x) => x.status === 'fail')).toEqual([])
    // each row went out as it finished, then the end of the run
    const streamed = events.filter((e) => e.type === 'self-check')
    expect(streamed.filter((e) => e.type === 'self-check' && e.result).length).toBe(r.results.length)
    expect(streamed.at(-1)).toEqual({ type: 'self-check', done: true })
    expect(await api.lastSelfCheck()).toEqual(r)
    expect(await api.selfCheckRunning()).toBe(false)
  })
})

describe('self-check against Bitbucket Cloud', () => {
  function cloudFetch(): FetchLike {
    const open = json('pullrequests-open.json')
    const first = open.values[0] as { author: Record<string, unknown> }
    const one = { ...first, author: { ...first.author, display_name: undefined } }
    const routes: [RegExp, number, unknown][] = [
      [/\/2\.0\/user$/, 200, json('user.json')],
      [/\/pullrequests\?q=/, 200, open],
      [/\/pullrequests\/413$/, 200, one],
      [/\/pullrequests\/\d+\/diffstat/, 200, json('diffstat-413.json')],
      [/\/pullrequests\/\d+\/comments/, 200, json('comments-413-p1.json')],
      [/\/pullrequests\/\d+\/activity/, 200, { values: [{ update: { date: '2026-11-01T00:00:00Z' } }, { reaction: {} }] }],
      [/\/pipelines\/%7B5f1c-pipe-1873%7D\/steps\/%7Bstep-test%7D\/log$/, 200, 'log line'],
      [/\/pipelines\/%7B5f1c-pipe-1873%7D\/steps\/$/, 200, json('steps-1873.json')],
      [/\/pipelines\/\?/, 200, json('pipelines-refunds-2-service.json')],
      [/\/branch-restrictions/, 403, {}]
    ]
    return async (url) => {
      const hit = routes.find(([re]) => re.test(url))
      if (!hit) return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
      const [, status, body] = hit
      return { ok: status < 300, status, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) }
    }
  }

  function clone(): string {
    const dir = mkdtempSync(join(tmpdir(), 'vg-clone-'))
    const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' })
    git('init', '-q')
    git('remote', 'add', 'origin', 'git@bitbucket.org:acme/other-repo.git')
    mkdirSync(join(dir, '.cursor/rules'), { recursive: true })
    writeFileSync(join(dir, 'AGENTS.md'), '# Rules\n\n- Keep it small\n')
    return dir
  }

  it('records the responses, finds the mapping gaps and the hidden restrictions, and checks models and the agent run', async () => {
    const records: RecordedResponse[] = []
    const dir = clone()
    const repo: RepoSettings = { ...defaultRepoSettings('acme', 'payments-api', dir), reviewModel: 'grok-9' }
    const sdk = new MockCursorSdk({ script: { reply: () => 'VIBEGUARD-OK' } })
    const check = new SelfCheck({
      demo: false,
      repos: [repo],
      bitbucket: new CloudBitbucketProvider({ email: 'e', token: 't', fetch: recordingFetch(cloudFetch(), records) }),
      records,
      worktrees: new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false }),
      loadRules: loadRepoRules,
      secureStorage: true,
      cursor: { sdk, apiKey: 'k', via: 'login', expiresAt: Date.now() + 3 * 86_400_000 },
      demoAgent: false,
      atlassian: new AtlassianNotConfigured(),
      companySources: [],
      env: { app: '0.0.0' },
      cursorApp: async () => false,
      // ls-remote would go to the network
      git: async (d, args) => (args[0] === 'ls-remote' ? '' : execFileSync('git', ['-C', d, ...args]).toString()),
      costDelaysMs: [1]
    })
    const r = await check.run({ agentRun: true })
    const rs = r.results

    expect(row(rs, 'app-mode')?.status).toBe('ok')
    expect(row(rs, 'app-cursor')?.status).toBe('warn')
    expect(row(rs, 'bb-auth')?.status).toBe('ok')
    expect(row(rs, 'bb-prs')?.notes[0]).toMatchObject({ key: 'prCounts', p: { mine: 2, review: 2 } })
    expect(row(rs, 'bb-merge')).toMatchObject({ status: 'warn', hint: { key: 'restrictionsHint' } })
    expect(row(rs, 'bb-pipelines')?.status).toBe('ok')
    expect(row(rs, 'bb-shape')?.status).toBe('warn')
    expect(r.shapes).toContainEqual({ endpoint: 'pull request', field: 'author.display_name', kind: 'missing', seen: 1, of: 1 })
    expect(r.shapes.find((s) => s.endpoint === 'activity')).toMatchObject({ seen: 1, of: 2 })
    expect(r.calls).toContainEqual({ endpoint: '/repositories/:ws/:repo/branch-restrictions', status: 403, count: 1 })

    expect(row(rs, 'git-clone')?.status).toBe('ok')
    expect(row(rs, 'git-remote')).toMatchObject({ status: 'warn', notes: [{ key: 'remoteOther', p: { remote: 'acme/other-repo' } }] })
    expect(row(rs, 'git-fetch')?.status).toBe('ok')
    // the PR head commit does not exist in the empty clone
    expect(row(rs, 'git-worktree')).toMatchObject({ status: 'fail', notes: [{ key: 'error', p: { msg: 'commit-missing' } }] })
    expect(row(rs, 'git-rules')?.status).toBe('ok')

    expect(row(rs, 'cursor-key')).toMatchObject({ status: 'warn', notes: [{ key: 'keyLogin' }, { key: 'keyExpires', p: { days: 2 } }] })
    expect(row(rs, 'cursor-models')).toMatchObject({ status: 'fail', notes: [{ key: 'modelMissing', p: { id: 'grok-9', similar: 'grok-4.20, grok-4.20-fast' } }] })
    const agent = row(rs, 'cursor-run')
    expect(agent?.status).toBe('ok')
    expect(agent?.notes.map((n) => n.key)).toEqual(['runDone', 'runStream', 'runCost'])
    expect(agent?.notes[0]?.p?.model).toBe('grok-4.20')
    expect(row(rs, 'atl-auth')?.status).toBe('skip')
  })
})

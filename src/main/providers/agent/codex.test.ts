import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { buildDemoDataset } from '../../demo/data'
import { CodexAgentProvider } from './codex'
import { CodexRpc } from './codexRpc'
import { AgentError } from './errors'
import type { ChatInput } from './types'

const server = String.raw`
import { createInterface } from 'node:readline'
import { appendFileSync, writeFileSync } from 'node:fs'
const [log, startSignedIn] = process.argv.slice(1)
let signedIn = startSignedIn === 'true'
let numThreads = 0
let numTurns = 0
const workspaces = new Map()
const emit = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const note = (method, params) => emit({ method, params })
const usage = (totalTokens) => ({ totalTokens, inputTokens: totalTokens - 2, outputTokens: 2, cachedInputTokens: 1 })
createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line)
  const { id, method, params } = request
  appendFileSync(log, line + '\n')
  const respond = (result = {}) => emit({ id, result })
  if (!method || id === undefined) return
  if (method === 'account/read') return respond({ account: signedIn ? { type: 'chatgpt' } : null })
  if (method === 'account/login/start') {
    respond({ loginId: 'login-1', type: 'chatgpt', authUrl: 'https://auth.openai.com/authorize' })
    note('account/login/completed', { loginId: 'some-other-login', success: false })
    signedIn = true
    note('account/login/completed', { loginId: 'login-1', success: true })
    return
  }
  if (method === 'model/list') {
    return respond(params.cursor
      ? { data: [{ id: 'test-default', isDefault: true }], nextCursor: null }
      : { data: [{ id: 'test-small' }, { id: 'test-hidden', hidden: true }], nextCursor: 'page-2' })
  }
  if (method === 'config/read') return respond({ config: { mcp_servers: { external: {} } } })
  if (method === 'thread/start' || method === 'thread/resume') {
    const threadId = params.threadId ?? 'thread-' + ++numThreads
    workspaces.set(threadId, params.cwd)
    return respond({ thread: { id: threadId }, model: params.model, cwd: params.cwd, approvalPolicy: params.approvalPolicy,
      activePermissionProfile: { id: params.permissions, extends: null }, runtimeWorkspaceRoots: [params.cwd] })
  }
  if (method === 'turn/start') {
    const { threadId } = params
    const turnId = 'turn-' + ++numTurns
    const finish = (status) => note('turn/completed', { threadId, turn: { id: turnId, status } })
    const prompt = params.input[0].text
    // An immediate notification before the reply exercises the startup race.
    note('item/agentMessage/delta', { threadId, turnId, itemId: 'answer', delta: 'Fixture' })
    respond({ turn: { id: turnId } })
    if (prompt.endsWith('Wait until stopped')) return
    if (prompt.endsWith('Propose a synthetic file')) writeFileSync(workspaces.get(threadId) + '/proposed.txt', 'Synthetic edit\n')
    const text = prompt.includes('id=fixture-rule')
      ? JSON.stringify({ summary: 'Synthetic review', rules: [{ id: 'fixture-rule', verdict: 'pass' }], riskFactors: [] })
      : 'Fixture answer'
    note('item/agentMessage/delta', { threadId: 'other-thread', turnId, itemId: 'ignored', delta: 'ignored' })
    note('item/agentMessage/delta', { threadId, turnId, itemId: 'answer', delta: ' answer' })
    note('item/completed', { threadId, turnId, item: { type: 'agentMessage', id: 'answer', phase: 'final_answer', text } })
    note('thread/tokenUsage/updated', { threadId, turnId, tokenUsage: { total: usage(50), last: usage(10) } })
    note('thread/tokenUsage/updated', { threadId, turnId, tokenUsage: { total: usage(61), last: usage(11) } })
    finish('completed')
    return
  }
  if (method === 'turn/interrupt') {
    respond()
    return note('turn/completed', { threadId: params.threadId, turn: { id: params.turnId, status: 'interrupted' } })
  }
  respond()
})
`

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function fixture(signedIn = true) {
  const cwd = mkdtempSync(join(tmpdir(), 'vg-fake-app-server-'))
  const log = join(cwd, 'requests.jsonl')
  writeFileSync(log, '')
  cleanups.push(() => rmSync(cwd, { force: true, recursive: true }))
  const ids = new Map()
  const provider = () => {
    const agent = new CodexAgentProvider({
      connect: async () => {
        const rpc = new CodexRpc(spawn(process.execPath, ['--input-type=module', '-e', server, log, String(signedIn)]))
        return rpc.initialize()
      },
      language: () => 'en',
      chats: { get: (key) => ids.get(key), set: (key, session) => ids.set(key, session) }
    })
    cleanups.push(() => agent.dispose())
    return agent
  }
  const pr = buildDemoDataset()[0]!.pr
  const input: ChatInput = { pr, assessment: null, history: [], message: 'Explain the sample', model: 'auto', cwd }
  const requests = (method: string) => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
    .map((line) => JSON.parse(line)).filter((entry) => entry.method === method).map((entry) => entry.params)
  return { cwd, ids, input, provider, requests }
}

it('reads ChatGPT auth and waits for the matching browser sign-in before enabling models', async () => {
  const f = fixture(false)
  const agent = f.provider()
  expect(await agent.connection()).toEqual({ status: 'signed-out' })
  expect(await agent.listModels()).toEqual([])
  const browser = vi.fn(async () => {})
  await agent.login(browser)
  expect(browser).toHaveBeenCalledWith('https://auth.openai.com/authorize')
  expect(await agent.connection()).toEqual({ status: 'connected' })
  expect(await agent.listModels()).toEqual(['auto', 'test-small', 'test-default'])
})

it('streams its own turn, counts current usage, resumes across instances and starts fresh at a new head', async () => {
  const f = fixture()
  const first = f.provider()
  const stream: string[] = []
  const reply = await first.chat({ ...f.input, onText: (chunk) => stream.push(chunk) })
  expect(stream.join('')).toBe('Fixture answer')
  expect(reply).toMatchObject({ message: { text: 'Fixture answer', model: 'test-default' }, tokens: 21, costUsd: 0 })
  expect(f.requests('thread/start')[0]).toMatchObject({
    model: 'test-default', ephemeral: false, permissions: 'vg-read', approvalPolicy: 'never', config: { 'mcp_servers.external.enabled': false }
  })
  first.dispose()
  const second = f.provider()
  await second.chat({ ...f.input, message: 'Resume', model: 'test-small' })
  expect(f.requests('thread/resume')[0]).toMatchObject({ threadId: 'thread-1', excludeTurns: true, model: 'test-small' })
  await second.chat({ ...f.input, pr: { ...f.input.pr, headCommit: 'a'.repeat(40) } })
  expect(f.requests('thread/resume')).toHaveLength(1)
  expect(f.requests('thread/start')).toHaveLength(2)
})

it('interrupts a chat turn that was cancelled before its start reply', async () => {
  const f = fixture()
  const agent = f.provider()
  const ctrl = new AbortController()
  await expect(agent.chat({
    ...f.input, message: 'Wait until stopped', signal: ctrl.signal, onText: () => ctrl.abort()
  })).rejects.toThrow('chat-cancelled')
  expect(f.requests('turn/interrupt')).toEqual([{ threadId: 'thread-1', turnId: 'turn-1' }])
  expect(f.ids.size).toBe(0)
})

it('uses a read-only ephemeral review and an editable ephemeral change without sharing chat state', async () => {
  const f = fixture()
  const agent = f.provider()
  const result = await agent.assess({
    ...f.input, patch: null, comments: [], diff: { files: [], linesAdded: 0, linesRemoved: 0 },
    rules: [{ id: 'fixture-rule', body: 'Synthetic rule', title: 'Review the sample', duplicateSources: [], source: { kind: 'agents-md', path: 'AGENTS.md' } }]
  })
  expect(result).toMatchObject({ model: 'test-default', provider: 'codex', summary: 'Synthetic review', costReported: false, tokens: 21 })
  expect(result.rules[0]?.verdict).toBe('pass')
  const edit = join(f.cwd, 'edit')
  mkdirSync(edit)
  await agent.propose({ ...f.input, id: 'change', cwd: edit, request: 'Propose a synthetic file' })
  expect(f.requests('thread/start')).toMatchObject([
    { ephemeral: true, permissions: 'vg-read' }, { ephemeral: true, permissions: 'vg-edit', cwd: expect.stringMatching('/edit$') }
  ])
  expect(readFileSync(join(edit, 'proposed.txt'), 'utf8')).toBe('Synthetic edit\n')
  expect(f.ids.size).toBe(0)
})

it('reports when the CLI is unavailable and allows retrying', async () => {
  const connect = vi.fn(async () => { throw new AgentError('codex-not-installed') })
  const agent = new CodexAgentProvider({ connect, language: () => 'en', chats: { get: () => undefined, set: () => {} } })
  expect(await agent.connection()).toEqual({ status: 'missing' })
  await expect(agent.listModels()).rejects.toThrow('codex-not-installed')
  expect(connect).toHaveBeenCalledTimes(2)
})

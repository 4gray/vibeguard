import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readdir } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { createInterface } from 'node:readline'
import { AgentError } from './errors'

export interface CodexEvent {
  method: string
  params: unknown
}

export class CodexRpcError extends Error {
  constructor(readonly code: number, message: string) {
    super(message)
  }
}

type Pending = { resolve(value: unknown): void; reject(error: Error): void }

export class CodexRpc {
  private id = 0
  private pending = new Map<number, Pending>()
  private listeners = new Set<(event: CodexEvent) => void>()
  readonly lifetime = new AbortController()

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => this.receive(line))
    child.stderr.resume()
    child.stdin.on('error', () => this.close())
    child.on('error', (e: NodeJS.ErrnoException) => this.close(e.code === 'ENOENT' ? 'codex-not-installed' : 'codex-unavailable'))
    child.on('close', () => {
      lines.close()
      this.close()
    })
  }

  private send(body: object): void {
    this.child.stdin.write(JSON.stringify(body) + '\n')
  }

  private receive(line: string): void {
    let msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string } }
    try {
      msg = JSON.parse(line)
      if (!msg || typeof msg !== 'object') throw new Error()
    } catch {
      this.close()
      return
    }
    if (msg.method) {
      // This client never grants an approval, escalates the sandbox, or answers a tool on the user's behalf.
      if (msg.id !== undefined) this.send({ id: msg.id, error: { code: -32601, message: 'Client request declined' } })
      else {
        try {
          for (const listener of this.listeners) listener({ method: msg.method, params: msg.params })
        } catch {
          this.close()
        }
      }
      return
    }
    if (typeof msg.id !== 'number') return
    const pending = this.pending.get(msg.id)
    if (msg.error) pending?.reject(new CodexRpcError(msg.error.code, msg.error.message))
    else pending?.resolve(msg.result)
  }

  request<T>(method: string, params?: object, ms = 20_000): Promise<T> {
    if (this.lifetime.signal.aborted) return Promise.reject(this.lifetime.signal.reason)
    const id = ++this.id
    return new Promise<T>((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(timer)
        this.pending.delete(id)
      }
      const timer = setTimeout(() => this.close(), ms)
      this.pending.set(id, {
        resolve: (value) => { finish(); resolve(value as T) },
        reject: (error) => { finish(); reject(error) }
      })
      this.send({ id, method, params })
    })
  }

  listen(listener: (event: CodexEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async initialize(): Promise<this> {
    await this.request('initialize', {
      clientInfo: { name: 'vibeguard', title: 'VibeGuard', version: '0.2.0' },
      capabilities: { experimentalApi: true }
    })
    this.send({ method: 'initialized' })
    return this
  }

  close(code: 'codex-not-installed' | 'codex-unavailable' = 'codex-unavailable'): void {
    if (this.lifetime.signal.aborted) return
    const error = new AgentError(code)
    this.lifetime.abort(error)
    for (const pending of this.pending.values()) pending.reject(error)
    this.listeners.clear()
    this.child.kill()
  }
}

async function codexExecutable(): Promise<string> {
  const home = homedir()
  const nvm = join(home, '.nvm/versions/node')
  const versions = await readdir(nvm).catch(() => [])
  const dirs = [
    ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute),
    join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin',
    ...versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((v) => join(nvm, v, 'bin'))
  ]
  for (const dir of new Set(dirs)) {
    const file = join(dir, 'codex')
    if (await access(file, constants.X_OK).then(() => true, () => false)) return file
  }
  throw new AgentError('codex-not-installed')
}

export async function connectCodex(): Promise<CodexRpc> {
  const binary = await codexExecutable()
  const rpc = new CodexRpc(spawn(binary, [
    'app-server', '--listen', 'stdio://',
    '--disable', 'hooks', '--disable', 'apps', '--disable', 'plugins', '--disable', 'multi_agent',
    '--disable', 'memories', '--disable', 'skill_mcp_dependency_install',
    '-c', 'model_provider="openai"',
    '-c', 'web_search="disabled"',
    '-c', 'project_doc_max_bytes=0',
    '-c', 'allow_login_shell=false',
    '-c', 'shell_environment_policy.inherit="none"',
    '-c', 'default_permissions="vg-read"',
    '-c', 'permissions.vg-read.filesystem={":minimal"="read",":workspace_roots"="read"}',
    '-c', 'permissions.vg-read.network.enabled=false',
    '-c', 'permissions.vg-edit.filesystem={":minimal"="read",":workspace_roots"={"."="write",".git"="read",".codex"="read",".agents"="read"}}',
    '-c', 'permissions.vg-edit.network.enabled=false'
  ], {
    cwd: tmpdir(),
    env: { ...process.env, PATH: [dirname(binary), process.env.PATH].filter(Boolean).join(delimiter) }
  }))
  return rpc.initialize().catch((e: unknown) => {
    rpc.close()
    if (e instanceof AgentError) throw e
    throw new AgentError('codex-unavailable')
  })
}

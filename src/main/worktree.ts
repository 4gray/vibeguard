import { execFile } from 'node:child_process'
import { access, cp, mkdir, mkdtemp, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { promisify } from 'node:util'
import type { PullRequest } from '@shared/types'
import type { LocalWorktree } from '@shared/ipc'
import { isGitHubRepo, prRepoId } from '@shared/domain/repoIdentity'
import { AgentError } from './providers/agent/errors'

const run = promisify(execFile)

/** no user hooks, signing or pagers in the copies VibeGuard makes */
const GIT_SAFE = ['-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgsign=false', '-c', 'user.name=VibeGuard', '-c', 'user.email=vibeguard@localhost']

/** folders never copied into a scratch copy of a plain folder */
const SKIP_COPY = new Set(['.git', 'node_modules', 'dist', 'out', '.next', 'build', 'coverage'])

export interface Workspace {
  /** folder the agent reads */
  path: string
  /** true: a git worktree detached at the PR head; false: the repo folder itself (no git, e.g. demo fixtures) */
  worktree: boolean
}

export interface WorktreeOptions {
  /** where worktrees live, default ~/.vibeguard/wt */
  baseDir: string
  /** fetch the PR branches before checkout; off in tests */
  fetch?: boolean
  git?: string
}

async function exists(p: string): Promise<boolean> {
  return access(p).then(
    () => true,
    () => false
  )
}

/**
 * One git worktree per PR, detached at its head commit, so the agent reads exactly what
 * the PR contains without touching the user's own checkout.
 *
 *   ~/.vibeguard/wt/<workspace>-<repo>-<id>
 */
export class WorktreeManager {
  private locks = new Map<string, Promise<unknown>>()

  constructor(private readonly o: WorktreeOptions) {}

  private git(cwd: string, args: string[]): Promise<string> {
    return run(this.o.git ?? 'git', ['-C', cwd, ...GIT_SAFE, ...args], { maxBuffer: 64 * 1024 * 1024 }).then((r) => r.stdout)
  }

  pathFor(pr: PullRequest): string {
    const repoId = prRepoId(pr)
    if (isGitHubRepo(repoId)) return join(this.o.baseDir, 'github', `${repoId.slice(7)}-${pr.id}`)
    return join(this.o.baseDir, `${pr.workspace}-${pr.repo}-${pr.id}`.replace(/[^\w.-]+/g, '_'))
  }

  /** Serialises work per worktree folder: two clicks must not race two `git worktree add`, nor a cleanup. */
  private locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    this.locks.set(key, next)
    return next
  }

  async isGitRepo(dir: string): Promise<boolean> {
    if (!(await exists(dir))) return false
    // the folder must be a repo root: a folder nested in some other repo (like the demo
    // fixtures inside this one) is read as plain files
    const [top, real] = await Promise.all([
      this.git(dir, ['rev-parse', '--show-toplevel']).then((o) => o.trim(), () => ''),
      realpath(dir)
    ])
    return !!top && (await realpath(top).catch(() => top)) === real
  }

  async githubRemote(localPath: string, owner: string, repo: string): Promise<string | null> {
    if (!(await this.isGitRepo(localPath))) return null
    const names = (await this.git(localPath, ['remote'])).trim().split('\n').filter(Boolean)
    const expected = `${owner}/${repo}`.toLowerCase()
    for (const name of names) {
      const url = (await this.git(localPath, ['remote', 'get-url', '--', name]).catch(() => '')).trim()
      if (githubRemotePath(url) === expected) return name
    }
    return null
  }

  private async entries(localPath: string): Promise<Omit<LocalWorktree, 'changed'>[]> {
    if (!localPath || !(await exists(localPath))) return []
    if (!(await this.isGitRepo(localPath))) return [{ path: localPath, branch: null, head: null }]
    const list = await this.git(localPath, ['worktree', 'list', '--porcelain', '-z']).catch(() => '')
    const entries = list.split('\0\0').flatMap((entry) => {
      const fields = entry.split('\0')
      const path = fields[0]?.startsWith('worktree ') ? fields[0].slice(9) : null
      if (!path || fields.includes('bare')) return []
      return [{
        path,
        branch: fields.find((field) => field.startsWith('branch refs/heads/'))?.slice(18) ?? null,
        head: fields.find((field) => field.startsWith('HEAD '))?.slice(5) ?? null
      }]
    })
    return (await Promise.all(entries.map(async (entry) => (await exists(entry.path)) ? entry : null))).filter((entry) => entry !== null)
  }

  async paths(localPath: string): Promise<string[]> {
    return (await this.entries(localPath)).map(({ path }) => path)
  }

  async list(localPath: string): Promise<LocalWorktree[]> {
    return Promise.all((await this.entries(localPath)).map(async (entry) => {
      const status = entry.head ? await this.git(entry.path, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all']).catch(() => null) : null
      return { ...entry, changed: status?.split('\0').filter(Boolean).length ?? null }
    }))
  }

  /**
   * Fetches the PR head and destination into the user's clone and checks the head commit is
   * there. Null for a plain folder (no git, e.g. demo fixtures).
   */
  private async fetchHead(pr: PullRequest, localPath: string): Promise<{ remote: string; sha: string } | null> {
    if (!localPath || !(await exists(localPath))) throw new AgentError('no-local-clone')
    const github = isGitHubRepo(prRepoId(pr))
    const remote = github ? await this.githubRemote(localPath, pr.workspace, pr.repo) : 'origin'
    if (github && !remote) throw new Error('github-remote-mismatch')
    if (!github && !(await this.isGitRepo(localPath))) return null

    if (this.o.fetch !== false) {
      // The base repository exposes fork PR heads through refs/pull.
      const refs = github && remote
        ? [`refs/pull/${pr.id}/head`, `+refs/heads/${pr.destinationBranch}:refs/remotes/${remote}/${pr.destinationBranch}`]
        : [pr.sourceBranch, pr.destinationBranch]
      await this.git(localPath, ['fetch', '--quiet', '--', remote ?? 'origin', ...refs]).catch(() => '')
    }
    const sha = pr.headCommit
    if (!/^[\da-f]{7,64}$/i.test(sha)) throw new AgentError('commit-missing')
    const hasCommit = await this.git(localPath, ['cat-file', '-e', `${sha}^{commit}`]).then(
      () => true,
      () => false
    )
    if (!hasCommit) throw new AgentError('commit-missing', sha)
    return { remote: remote ?? 'origin', sha }
  }

  /** Creates or moves the PR worktree to the PR head. */
  ensure(pr: PullRequest, localPath: string): Promise<Workspace> {
    return this.locked(this.pathFor(pr), async () => {
      const head = await this.fetchHead(pr, localPath)
      if (!head) return { path: localPath, worktree: false }
      const { sha } = head
      const path = this.pathFor(pr)
      if (!(await exists(path))) {
        await mkdir(dirname(path), { recursive: true })
        await this.git(localPath, ['worktree', 'prune'])
        await this.git(localPath, ['worktree', 'add', '--detach', path, sha])
        return { path, worktree: true }
      }
      await touch(path)
      const current = (await this.git(path, ['rev-parse', 'HEAD']).catch(() => '')).trim()
      // Bitbucket reports 12-char hashes, rev-parse the full one
      if (current && current.startsWith(sha)) return { path, worktree: true }
      const dirty = (await this.git(path, ['status', '--porcelain', '--untracked-files=no'])).trim()
      if (dirty) throw new AgentError('worktree-dirty', path)
      await this.git(path, ['checkout', '--quiet', '--detach', sha])
      return { path, worktree: true }
    })
  }

  /**
   * The PR diff computed in the user's clone from git objects alone: nothing is checked out,
   * so looking at a PR's files writes nothing to disk. Null for a plain folder.
   */
  async diffInClone(pr: PullRequest, localPath: string): Promise<string | null> {
    const head = await this.fetchHead(pr, localPath)
    if (!head) return null
    for (const base of [`${head.remote}/${pr.destinationBranch}`, pr.destinationBranch]) {
      const out = await this.git(localPath, ['diff', '--no-color', '--no-ext-diff', `${base}...${head.sha}`]).catch(() => null)
      if (out !== null) return out
    }
    return null
  }

  /** Unified diff of the PR against its destination branch (merge-base, like Bitbucket shows it). */
  async diff(pr: PullRequest, ws: Workspace): Promise<string | null> {
    if (!ws.worktree) return null
    const remote = isGitHubRepo(prRepoId(pr)) ? await this.githubRemote(ws.path, pr.workspace, pr.repo) : 'origin'
    if (!remote) return null
    for (const base of [`${remote}/${pr.destinationBranch}`, pr.destinationBranch]) {
      const out = await this.git(ws.path, ['diff', '--no-color', '--no-ext-diff', `${base}...HEAD`]).catch(() => null)
      if (out !== null) return out
    }
    return null
  }

  // ---------- scratch copies for agent edits ----------

  editPathFor(pr: PullRequest): string {
    return `${this.pathFor(pr)}-edit`
  }

  /**
   * A scratch copy of the PR head where the agent may edit files, apart from both the
   * user's checkout and the read-only PR worktree. Reset to the head on every call; `patch`
   * (an earlier change) is applied on top for an "ask for changes" round.
   *
   * A git clone gets a second worktree; a plain folder (demo fixtures) is copied and
   * committed into a throwaway repo, so the diff works the same way for both.
   */
  sandbox(pr: PullRequest, localPath: string, patch?: string): Promise<string> {
    return this.locked(this.editPathFor(pr), async () => {
      if (!localPath || !(await exists(localPath))) throw new AgentError('no-local-clone')
      const path = this.editPathFor(pr)
      await mkdir(dirname(path), { recursive: true })
      if (await this.isGitRepo(localPath)) {
        if (this.o.fetch !== false) {
          await this.git(localPath, ['fetch', '--quiet', 'origin', pr.sourceBranch, pr.destinationBranch]).catch(() => '')
        }
        const sha = pr.headCommit
      if (!/^[\da-f]{7,64}$/i.test(sha)) throw new AgentError('commit-missing')
        const hasCommit = await this.git(localPath, ['cat-file', '-e', `${sha}^{commit}`]).then(
          () => true,
          () => false
        )
        if (!hasCommit) throw new AgentError('commit-missing', sha)
        if (!(await exists(path))) {
          await this.git(localPath, ['worktree', 'prune'])
          await this.git(localPath, ['worktree', 'add', '--detach', '--force', path, sha])
        } else {
          await this.git(path, ['checkout', '--quiet', '--force', '--detach', sha])
          await this.git(path, ['reset', '--quiet', '--hard'])
          await this.git(path, ['clean', '-fdq'])
        }
      } else {
        await rm(path, { recursive: true, force: true })
        await cp(localPath, path, { recursive: true, filter: (src) => !SKIP_COPY.has(basename(src)) })
        await this.git(path, ['init', '--quiet'])
        await this.git(path, ['add', '-A'])
        await this.git(path, ['commit', '--quiet', '--allow-empty', '-m', 'base'])
      }
      if (patch) await this.applyPatch(path, patch, [])
      await touch(path)
      return path
    })
  }

  /** Everything changed in a scratch copy, as one diff against its base (new files included). */
  async sandboxDiff(path: string): Promise<string> {
    await this.git(path, ['add', '-A'])
    return this.git(path, ['diff', '--cached', '--no-color', '--no-ext-diff', '--binary', '-M', 'HEAD'])
  }

  private async applyPatch(cwd: string, patch: string, files: string[], check = false): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'vg-patch-'))
    const file = join(dir, 'change.patch')
    try {
      await writeFile(file, patch.endsWith('\n') ? patch : `${patch}\n`)
      const include = files.map((f) => `--include=${f.replace(/[*?[\]\\]/g, '\\$&')}`)
      await this.git(cwd, ['apply', ...(check ? ['--check'] : []), '--whitespace=nowarn', ...include, file])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  /** What "Apply" would write into: the local clone's branch and its uncommitted files. */
  async checkout(localPath: string): Promise<{ git: boolean; branch: string | null; dirty: string[] }> {
    if (!localPath || !(await this.isGitRepo(localPath))) return { git: false, branch: null, dirty: [] }
    const branch = (await this.git(localPath, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '')).trim()
    const status = await this.git(localPath, ['status', '--porcelain', '--untracked-files=no']).catch(() => '')
    const dirty = status
      .split('\n')
      .filter(Boolean)
      .map((l) => l.slice(3).replace(/^.* -> /, ''))
    return { git: true, branch: branch && branch !== 'HEAD' ? branch : null, dirty }
  }

  /**
   * Writes the selected files of a change into the user's checkout as uncommitted edits
   * (plain `git apply`: nothing is staged or committed). All or nothing: a file that does
   * not apply cleanly stops the whole change.
   */
  async applyToCheckout(localPath: string, patch: string, files: string[]): Promise<void> {
    try {
      await this.applyPatch(localPath, patch, files, true)
    } catch (e) {
      throw new AgentError('apply-conflict', e instanceof Error ? e.message : String(e))
    }
    await this.applyPatch(localPath, patch, files)
  }

  /**
   * Commits the given files in the user's checkout, as the user: their name, hooks and signing,
   * not the VibeGuard identity of the scratch copies. Other edits in the checkout stay uncommitted.
   */
  async commitInCheckout(localPath: string, files: string[], message: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'vg-commit-'))
    const file = join(dir, 'message.txt')
    try {
      await writeFile(file, message.endsWith('\n') ? message : `${message}\n`)
      await this.userGit(localPath, ['add', '-A', '--', ...files])
      await this.userGit(localPath, ['commit', '-F', file, '--', ...files])
    } catch (e) {
      throw new AgentError('commit-failed', gitError(e))
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
    return (await this.userGit(localPath, ['rev-parse', 'HEAD'])).trim()
  }

  /** Pushes the checkout's branch; sets the upstream to origin when it has none yet. */
  async pushCheckout(localPath: string): Promise<void> {
    const upstream = await this.userGit(localPath, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).catch(() => '')
    try {
      await this.userGit(localPath, upstream.trim() ? ['push'] : ['push', '-u', 'origin', 'HEAD'])
    } catch (e) {
      throw new AgentError('push-failed', gitError(e))
    }
  }

  /** git as the user would run it, without prompts that would hang (no terminal to answer them) */
  private userGit(cwd: string, args: string[]): Promise<string> {
    return run(this.o.git ?? 'git', ['-C', cwd, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 5 * 60_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }
    }).then((r) => r.stdout)
  }

  /** Removes a PR worktree, e.g. after merge. */
  async remove(pr: PullRequest, localPath: string): Promise<void> {
    for (const path of [this.pathFor(pr), this.editPathFor(pr)]) await this.drop(localPath, path)
  }

  /** Removes the scratch copy once its change is applied or discarded; the patch is kept with the change. */
  dropSandbox(pr: PullRequest, localPath: string): Promise<void> {
    return this.locked(this.editPathFor(pr), () => this.drop(localPath, this.editPathFor(pr)))
  }

  private async drop(localPath: string, path: string): Promise<void> {
    if (!(await exists(path))) return
    if (localPath && (await exists(localPath))) await this.git(localPath, ['worktree', 'remove', '--force', path]).catch(() => '')
    await rm(path, { recursive: true, force: true })
  }

  // ---------- disk use and cleanup ----------

  /** The worktrees VibeGuard made for a clone: registered with it and inside the base folder. */
  async owned(localPath: string): Promise<OwnedWorktree[]> {
    if (!localPath || !(await this.isGitRepo(localPath))) return []
    const base = await realpath(this.o.baseDir).catch(() => null)
    if (!base) return []
    const out: OwnedWorktree[] = []
    for (const entry of await this.entries(localPath)) {
      const real = await realpath(entry.path).catch(() => null)
      if (!real || !real.startsWith(base + sep)) continue
      const lastUsed = (await stat(entry.path).catch(() => null))?.mtimeMs ?? 0
      out.push({ path: entry.path, real, edit: entry.path.endsWith('-edit'), lastUsed, bytes: await this.size(entry.path) })
    }
    return out
  }

  /**
   * Bytes of the files checked out in a worktree: the sizes of the tracked blobs at its head,
   * read from git in one call instead of walking a folder that can hold 100k files.
   */
  private async size(path: string): Promise<number> {
    const out = await this.git(path, ['ls-tree', '-r', '-l', '--full-tree', '-z', 'HEAD']).catch(() => '')
    let bytes = 0
    for (const line of out.split('\0')) {
      const n = Number(/^\S+ blob \S+\s+(\d+)\t/.exec(line)?.[1])
      if (n) bytes += n
    }
    return bytes
  }

  async usage(localPath: string): Promise<{ count: number; bytes: number }> {
    const list = await this.owned(localPath)
    return { count: list.length, bytes: list.reduce((n, w) => n + w.bytes, 0) }
  }

  /**
   * Removes the worktrees nobody needs. A read worktree with local edits is never touched, nor
   * is anything used within `recentMs` (an agent may still be reading it). Scratch copies hold
   * nothing of value: their changes are stored as patches. Then the oldest go until the total
   * fits `maxBytes`. `all` (the Clean up button) removes everything else too.
   */
  async sweep(clones: string[], o: SweepOptions): Promise<SweepResult> {
    const out: SweepResult = { removed: 0, freedBytes: 0, kept: 0, keptBytes: 0 }
    const left: (OwnedWorktree & { localPath: string })[] = []
    // compared as real paths: git may list /private/var/… for a /var/… folder on macOS
    const open = o.open ? new Set(await Promise.all([...o.open].map((p) => realpath(p).catch(() => p)))) : null
    for (const localPath of new Set(clones.filter(Boolean))) {
      const list = await this.owned(localPath)
      if (list.length) await this.git(localPath, ['worktree', 'prune']).catch(() => '')
      for (const w of list) {
        const age = o.now - w.lastUsed
        const busy = age < o.recentMs || (!w.edit && (await this.dirty(w.path)))
        const closed = open ? !open.has(w.real) : false
        if (!busy && (o.all || age > o.idleMs || (closed && age > o.closedIdleMs))) {
          await this.dropOwned(localPath, w, out)
          continue
        }
        left.push({ ...w, localPath })
      }
    }
    let total = left.reduce((n, w) => n + w.bytes, 0)
    for (const w of [...left].sort((a, b) => a.lastUsed - b.lastUsed)) {
      if (total <= o.maxBytes) break
      if (o.now - w.lastUsed < o.recentMs || (!w.edit && (await this.dirty(w.path)))) continue
      await this.dropOwned(w.localPath, w, out)
      total -= w.bytes
      left.splice(left.indexOf(w), 1)
    }
    out.kept = left.length
    out.keptBytes = left.reduce((n, w) => n + w.bytes, 0)
    return out
  }

  private async dropOwned(localPath: string, w: OwnedWorktree, out: SweepResult): Promise<void> {
    await this.locked(w.path, () => this.drop(localPath, w.path))
    out.removed++
    out.freedBytes += w.bytes
  }

  private async dirty(path: string): Promise<boolean> {
    const status = await this.git(path, ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=no']).catch(() => '')
    return status.trim() !== ''
  }
}

export interface OwnedWorktree {
  path: string
  /** the path with links resolved */
  real: string
  /** a scratch copy where the agent proposed a change */
  edit: boolean
  /** ms; set each time VibeGuard uses it */
  lastUsed: number
  bytes: number
}

export interface SweepOptions {
  now: number
  /** worktree paths of PRs that are still open; without it nothing counts as closed */
  open?: Set<string>
  /** a closed PR's worktree goes once unused this long */
  closedIdleMs: number
  /** any worktree goes once unused this long */
  idleMs: number
  /** in use: never removed */
  recentMs: number
  /** total size to stay under, oldest first */
  maxBytes: number
  /** remove everything not in use or edited (the Clean up button) */
  all?: boolean
}

export interface SweepResult {
  removed: number
  freedBytes: number
  kept: number
  keptBytes: number
}

/** Marks a folder as used now: its mtime is the "last used" the cleanup reads. */
async function touch(path: string): Promise<void> {
  const now = new Date()
  await utimes(path, now, now).catch(() => undefined)
}

/** The last lines git wrote to stderr: what a hook or the remote said. */
function gitError(e: unknown): string {
  const err = e as { stderr?: string; message?: string }
  const text = (err.stderr || err.message || String(e)).trim()
  return text.split('\n').slice(-6).join('\n')
}

export function githubRemotePath(remote: string): string | null {
  const scp = /^git@github\.com:([\w.-]+\/[\w.-]+)\/?$/i.exec(remote)
  const url = URL.parse(remote)
  let path = scp?.[1]
  if (!path && url && !url.search && !url.hash && !url.password) {
    const https = url.protocol === 'https:' && url.hostname === 'github.com' && !url.port
    const ssh = url.protocol === 'ssh:' && url.username === 'git' &&
      ((url.hostname === 'github.com' && (!url.port || url.port === '22')) || (url.hostname === 'ssh.github.com' && url.port === '443'))
    if (https || ssh) path = /^\/([\w.-]+\/[\w.-]+)\/?$/.exec(url.pathname)?.[1]
  }
  return path?.replace(/\.git$/i, '').toLowerCase() ?? null
}

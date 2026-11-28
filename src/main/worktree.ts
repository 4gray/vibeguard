import { execFile } from 'node:child_process'
import { access, mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { PullRequest } from '@shared/types'
import { AgentError } from './providers/agent/errors'

const run = promisify(execFile)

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
    return run(this.o.git ?? 'git', ['-C', cwd, ...args], { maxBuffer: 32 * 1024 * 1024 }).then((r) => r.stdout)
  }

  pathFor(pr: PullRequest): string {
    return join(this.o.baseDir, `${pr.workspace}-${pr.repo}-${pr.id}`.replace(/[^\w.-]+/g, '_'))
  }

  /** Serialises work per PR: two clicks must not race two `git worktree add`. */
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

  /** Creates or moves the PR worktree to the PR head. */
  ensure(pr: PullRequest, localPath: string): Promise<Workspace> {
    return this.locked(pr.key, async () => {
      if (!localPath || !(await exists(localPath))) throw new AgentError('no-local-clone')
      if (!(await this.isGitRepo(localPath))) return { path: localPath, worktree: false }

      if (this.o.fetch !== false) {
        // best effort: offline or a deleted branch still works if the commit is already local
        await this.git(localPath, ['fetch', '--quiet', 'origin', pr.sourceBranch, pr.destinationBranch]).catch(() => '')
      }
      const sha = pr.headCommit
      const hasCommit = await this.git(localPath, ['cat-file', '-e', `${sha}^{commit}`]).then(
        () => true,
        () => false
      )
      if (!hasCommit) throw new AgentError('commit-missing', sha)

      const path = this.pathFor(pr)
      if (!(await exists(path))) {
        await mkdir(this.o.baseDir, { recursive: true })
        await this.git(localPath, ['worktree', 'prune'])
        await this.git(localPath, ['worktree', 'add', '--detach', path, sha])
        return { path, worktree: true }
      }
      const head = (await this.git(path, ['rev-parse', 'HEAD']).catch(() => '')).trim()
      // Bitbucket reports 12-char hashes, rev-parse the full one
      if (head && head.startsWith(sha)) return { path, worktree: true }
      const dirty = (await this.git(path, ['status', '--porcelain', '--untracked-files=no'])).trim()
      if (dirty) throw new AgentError('worktree-dirty', path)
      await this.git(path, ['checkout', '--quiet', '--detach', sha])
      return { path, worktree: true }
    })
  }

  /** Unified diff of the PR against its destination branch (merge-base, like Bitbucket shows it). */
  async diff(pr: PullRequest, ws: Workspace): Promise<string | null> {
    if (!ws.worktree) return null
    for (const base of [`origin/${pr.destinationBranch}`, pr.destinationBranch]) {
      const out = await this.git(ws.path, ['diff', '--no-color', '--no-ext-diff', `${base}...HEAD`]).catch(() => null)
      if (out !== null) return out
    }
    return null
  }

  /** Removes a PR worktree, e.g. after merge. */
  async remove(pr: PullRequest, localPath: string): Promise<void> {
    const path = this.pathFor(pr)
    if (!(await exists(path))) return
    await this.git(localPath, ['worktree', 'remove', '--force', path]).catch(() => '')
  }
}

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PullRequest } from '@shared/types'
import { WorktreeManager } from './worktree'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
  }).trim()
}

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-repo-'))
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'base')
  git(dir, 'checkout', '-qb', 'feature')
  writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n')
  git(dir, 'commit', '-qam', 'feature 1')
  const c1 = git(dir, 'rev-parse', 'HEAD')
  writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n')
  git(dir, 'commit', '-qam', 'feature 2')
  const c2 = git(dir, 'rev-parse', 'HEAD')
  git(dir, 'checkout', '-q', 'main')
  return { dir, c1, c2 }
}

const pr = (headCommit: string): PullRequest => ({
  key: 'acme/repo#7',
  workspace: 'acme',
  repo: 'repo',
  id: 7,
  title: 't',
  description: '',
  state: 'OPEN',
  draft: false,
  author: { id: 'u', displayName: 'u' },
  sourceBranch: 'feature',
  destinationBranch: 'main',
  headCommit,
  createdOn: '',
  updatedOn: '',
  url: '',
  reviewers: [],
  commentCount: 0
})

describe('WorktreeManager', () => {
  it('creates a detached worktree at the PR head, moves it on a new commit and diffs against the base', async () => {
    const { dir, c1, c2 } = repo()
    const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
    // Bitbucket gives 12-char hashes
    const ws = await wt.ensure(pr(c1.slice(0, 12)), dir)
    expect(ws.worktree).toBe(true)
    expect(ws.path).toBe(wt.pathFor(pr(c1)))
    expect(readFileSync(join(ws.path, 'a.txt'), 'utf8')).toBe('one\ntwo\n')
    // the user's own checkout is untouched
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')

    const moved = await wt.ensure(pr(c2.slice(0, 12)), dir)
    expect(moved.path).toBe(ws.path)
    expect(git(ws.path, 'rev-parse', 'HEAD')).toBe(c2)
    const diff = await wt.diff(pr(c2), moved)
    expect(diff).toContain('+two')
    expect(diff).toContain('+three')
  })

  it('lists registered worktrees, including detached heads and changes inside paths with spaces', async () => {
    const { dir, c1 } = repo()
    const baseDir = mkdtempSync(join(tmpdir(), 'vg worktrees '))
    const wt = new WorktreeManager({ baseDir, fetch: false })
    try {
      const ws = await wt.ensure(pr(c1), dir)
      writeFileSync(join(ws.path, 'a.txt'), 'edited')
      writeFileSync(join(ws.path, 'untracked file.txt'), 'new')
      const trees = await wt.list(dir)
      expect(trees.map(({ branch, head, changed }) => ({ branch, head, changed }))).toEqual([
        { branch: 'main', head: git(dir, 'rev-parse', 'HEAD'), changed: 0 },
        { branch: null, head: c1, changed: 2 }
      ])
      expect(trees[1]?.path).toContain('vg worktrees ')
      expect(await wt.paths(dir)).toEqual(trees.map((tree) => tree.path))
    } finally {
      rmSync(dir, { recursive: true, force: true })
      rmSync(baseDir, { recursive: true, force: true })
    }
  })

  it('refuses to move a worktree with local edits', async () => {
    const { dir, c1, c2 } = repo()
    const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
    const ws = await wt.ensure(pr(c1), dir)
    writeFileSync(join(ws.path, 'a.txt'), 'edited\n')
    await expect(wt.ensure(pr(c2), dir)).rejects.toThrow('worktree-dirty')
  })

  it('reports a commit that is not fetched yet', async () => {
    const { dir } = repo()
    const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
    await expect(wt.ensure(pr('0123456789ab'), dir)).rejects.toThrow('commit-missing')
  })

  it('uses a plain folder as is, also one nested inside another repo', async () => {
    const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
    const plain = mkdtempSync(join(tmpdir(), 'vg-plain-'))
    expect(await wt.ensure(pr('abc'), plain)).toEqual({ path: plain, worktree: false })
    const nested = join(__dirname, '../../fixtures/sample-repos/payments-api')
    expect(await wt.ensure(pr('abc'), nested)).toEqual({ path: nested, worktree: false })
    expect(await wt.diff(pr('abc'), { path: plain, worktree: false })).toBeNull()
    await expect(wt.ensure(pr('abc'), '')).rejects.toThrow('no-local-clone')
  })

  describe('scratch copies for agent edits', () => {
    it('edits a second worktree at the PR head, diffs new files too, and resets on the next call', async () => {
      const { dir, c2 } = repo()
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      const box = await wt.sandbox(pr(c2), dir)
      expect(box).toBe(wt.editPathFor(pr(c2)))
      expect(readFileSync(join(box, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
      writeFileSync(join(box, 'a.txt'), 'one\nTWO\nthree\n')
      writeFileSync(join(box, 'b.txt'), 'new\n')
      const patch = await wt.sandboxDiff(box)
      expect(patch).toContain('-two')
      expect(patch).toContain('+TWO')
      expect(patch).toContain('new file mode')
      // the user's checkout is untouched
      expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('one\n')

      const again = await wt.sandbox(pr(c2), dir)
      expect(existsSync(join(again, 'b.txt'))).toBe(false)
      expect(await wt.sandboxDiff(again)).toBe('')
      // a revision starts from the earlier change
      const rev = await wt.sandbox(pr(c2), dir, patch)
      expect(readFileSync(join(rev, 'b.txt'), 'utf8')).toBe('new\n')
      expect(await wt.sandboxDiff(rev)).toBe(patch)
    })

    it('copies a plain folder into a throwaway repo, without node_modules', async () => {
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      const plain = mkdtempSync(join(tmpdir(), 'vg-plain-'))
      writeFileSync(join(plain, 'x.md'), 'x\n')
      mkdirSync(join(plain, 'node_modules'))
      writeFileSync(join(plain, 'node_modules', 'junk.js'), '')
      const box = await wt.sandbox(pr('abc'), plain)
      expect(existsSync(join(box, 'node_modules'))).toBe(false)
      writeFileSync(join(box, 'x.md'), 'y\n')
      expect(await wt.sandboxDiff(box)).toContain('+y')
      expect(readFileSync(join(plain, 'x.md'), 'utf8')).toBe('x\n')
      expect(await wt.checkout(plain)).toEqual({ git: false, branch: null, dirty: [] })
    })

    it('applies selected files to the checkout uncommitted, all or nothing', async () => {
      const { dir, c2 } = repo()
      git(dir, 'checkout', '-q', 'feature')
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      const box = await wt.sandbox(pr(c2), dir)
      writeFileSync(join(box, 'a.txt'), 'one\nTWO\nthree\n')
      writeFileSync(join(box, 'b.txt'), 'new\n')
      const patch = await wt.sandboxDiff(box)

      expect(await wt.checkout(dir)).toEqual({ git: true, branch: 'feature', dirty: [] })
      await wt.applyToCheckout(dir, patch, ['b.txt'])
      expect(readFileSync(join(dir, 'b.txt'), 'utf8')).toBe('new\n')
      expect(readFileSync(join(dir, 'a.txt'), 'utf8')).toBe('one\ntwo\nthree\n')
      // not staged, not committed
      expect(git(dir, 'status', '--porcelain')).toBe('?? b.txt')
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(c2)

      rmSync(join(dir, 'b.txt'))
      writeFileSync(join(dir, 'a.txt'), 'something else entirely\n')
      expect((await wt.checkout(dir)).dirty).toEqual(['a.txt'])
      await expect(wt.applyToCheckout(dir, patch, [])).rejects.toThrow('apply-conflict')
      expect(existsSync(join(dir, 'b.txt'))).toBe(false)
    })

    it('commits only the applied files as the user, then pushes and sets the upstream', async () => {
      const { dir, c2 } = repo()
      git(dir, 'checkout', '-q', 'feature')
      git(dir, 'config', 'user.name', 'Sam B.')
      git(dir, 'config', 'user.email', 'sam@example.com')
      const remote = mkdtempSync(join(tmpdir(), 'vg-remote-'))
      git(remote, 'init', '-q', '--bare')
      git(dir, 'remote', 'add', 'origin', remote)
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      writeFileSync(join(dir, 'a.txt'), 'one\nTWO\nthree\n')
      writeFileSync(join(dir, 'b.txt'), 'new\n')
      // an edit of my own that the change did not make
      writeFileSync(join(dir, 'mine.txt'), 'wip\n')

      const sha = await wt.commitInCheckout(dir, ['a.txt', 'b.txt'], 'Fix the race\n\nPR: https://example.com/pr/7')
      expect(git(dir, 'rev-parse', 'HEAD')).toBe(sha)
      expect(git(dir, 'rev-parse', 'HEAD~1')).toBe(c2)
      expect(git(dir, 'show', '--name-only', '--format=%an|%s', 'HEAD').split('\n').filter(Boolean)).toEqual(['Sam B.|Fix the race', 'a.txt', 'b.txt'])
      expect(git(dir, 'status', '--porcelain')).toBe('?? mine.txt')

      await wt.pushCheckout(dir)
      expect(git(remote, 'rev-parse', 'feature')).toBe(sha)
      expect(git(dir, 'rev-parse', '--abbrev-ref', '@{u}')).toBe('origin/feature')

      // nothing to commit: git says so and nothing changes
      await expect(wt.commitInCheckout(dir, ['a.txt'], 'again')).rejects.toThrow('commit-failed')
      rmSync(remote, { recursive: true, force: true })
      await expect(wt.pushCheckout(dir)).rejects.toThrow('push-failed')
    })
  })

  describe('disk use', () => {
    const DAY = 86_400_000
    const policy = { closedIdleMs: DAY, idleMs: 14 * DAY, recentMs: 3_600_000, maxBytes: Infinity }
    const prN = (id: number, headCommit: string): PullRequest => ({ ...pr(headCommit), key: `acme/repo#${id}`, id })
    const age = (path: string, days: number) => {
      const t = new Date(Date.now() - days * DAY)
      utimesSync(path, t, t)
    }

    it('diffs a PR from the clone without checking anything out', async () => {
      const { dir, c2 } = repo()
      const baseDir = mkdtempSync(join(tmpdir(), 'vg-wt-'))
      const wt = new WorktreeManager({ baseDir, fetch: false })
      const diff = await wt.diffInClone(pr(c2.slice(0, 12)), dir)
      expect(diff).toContain('+two')
      expect(diff).toContain('+three')
      expect(existsSync(wt.pathFor(pr(c2)))).toBe(false)
      expect(git(dir, 'worktree', 'list').split('\n')).toHaveLength(1)
    })

    it('reports the worktrees it made and their size, not the user’s own', async () => {
      const { dir, c1 } = repo()
      const baseDir = mkdtempSync(join(tmpdir(), 'vg-wt-'))
      const wt = new WorktreeManager({ baseDir, fetch: false })
      expect(await wt.usage(dir)).toEqual({ count: 0, bytes: 0 })
      git(dir, 'worktree', 'add', '-q', '--detach', mkdtempSync(join(tmpdir(), 'vg-own-')) + '/own', c1)
      await wt.ensure(pr(c1), dir)
      expect(await wt.usage(dir)).toEqual({ count: 1, bytes: 'one\ntwo\n'.length })
    })

    it('removes closed and long-unused worktrees, and keeps recent ones and ones with edits', async () => {
      const { dir, c1, c2 } = repo()
      const baseDir = mkdtempSync(join(tmpdir(), 'vg-wt-'))
      const wt = new WorktreeManager({ baseDir, fetch: false })
      const open = (await wt.ensure(prN(1, c1), dir)).path
      const closed = (await wt.ensure(prN(2, c1), dir)).path
      const closedToday = (await wt.ensure(prN(3, c1), dir)).path
      const stale = (await wt.ensure(prN(4, c2), dir)).path
      const edited = (await wt.ensure(prN(5, c2), dir)).path
      const box = await wt.sandbox(prN(6, c2), dir)
      writeFileSync(join(box, 'a.txt'), 'agent edit\n')
      for (const p of [open, closed, stale, edited, box]) age(p, 20)
      age(closed, 2)
      writeFileSync(join(edited, 'a.txt'), 'mine\n')
      age(edited, 20)

      const r = await wt.sweep([dir], { ...policy, now: Date.now(), open: new Set([open, wt.pathFor(prN(5, c2))].concat([wt.editPathFor(prN(6, c2))])) })
      expect(existsSync(closed)).toBe(false)
      expect(existsSync(stale)).toBe(false)
      // a scratch copy holds nothing of value: idle, it goes even with changes in it
      expect(existsSync(box)).toBe(false)
      expect(existsSync(closedToday)).toBe(true)
      expect(existsSync(edited)).toBe(true)
      // unused 20 days but open: the idle rule still removes it
      expect(existsSync(open)).toBe(false)
      expect(r).toMatchObject({ removed: 4, kept: 2 })
      expect(git(dir, 'worktree', 'list').split('\n')).toHaveLength(3)
    })

    it('without a listing nothing counts as closed', async () => {
      const { dir, c1 } = repo()
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      const path = (await wt.ensure(prN(2, c1), dir)).path
      age(path, 3)
      expect((await wt.sweep([dir], { ...policy, now: Date.now() })).removed).toBe(0)
      expect(existsSync(path)).toBe(true)
    })

    it('removes the oldest first to fit the size cap', async () => {
      const { dir, c1 } = repo()
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      const paths = []
      for (const id of [1, 2, 3]) paths.push((await wt.ensure(prN(id, c1), dir)).path)
      age(paths[0] as string, 5)
      age(paths[1] as string, 3)
      age(paths[2] as string, 2)
      const size = 'one\ntwo\n'.length
      const r = await wt.sweep([dir], { ...policy, now: Date.now(), maxBytes: size })
      expect(paths.map((p) => existsSync(p))).toEqual([false, false, true])
      expect(r).toMatchObject({ removed: 2, freedBytes: 2 * size, kept: 1, keptBytes: size })
    })

    it('cleans up everything on request except what is in use or edited, and drops a scratch copy', async () => {
      const { dir, c1, c2 } = repo()
      const wt = new WorktreeManager({ baseDir: mkdtempSync(join(tmpdir(), 'vg-wt-')), fetch: false })
      const old = (await wt.ensure(prN(1, c1), dir)).path
      const fresh = (await wt.ensure(prN(2, c1), dir)).path
      const edited = (await wt.ensure(prN(3, c1), dir)).path
      writeFileSync(join(edited, 'a.txt'), 'mine\n')
      age(old, 2)
      age(edited, 2)
      const r = await wt.sweep([dir], { ...policy, now: Date.now(), all: true })
      expect([old, fresh, edited].map((p) => existsSync(p))).toEqual([false, true, true])
      expect(r).toMatchObject({ removed: 1, kept: 2 })

      const box = await wt.sandbox(prN(4, c2), dir)
      await wt.dropSandbox(prN(4, c2), dir)
      expect(existsSync(box)).toBe(false)
      expect(git(dir, 'worktree', 'list')).not.toContain(box)
    })
  })
})

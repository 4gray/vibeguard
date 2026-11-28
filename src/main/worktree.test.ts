import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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
})

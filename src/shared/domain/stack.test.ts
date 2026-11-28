import { describe, expect, it } from 'vitest'
import type { PullRequest } from '../types'
import { commonBranchPrefix, countStackedAbove, detectStacks } from './stack'

let n = 0
function pr(id: number, source: string, destination: string, extra: Partial<PullRequest> = {}): PullRequest {
  n++
  return {
    key: `acme/${extra.repo ?? 'api'}#${id}`,
    workspace: 'acme',
    repo: 'api',
    id,
    title: `PR ${id}`,
    description: '',
    state: 'OPEN',
    draft: false,
    author: { id: 'me', displayName: 'Me' },
    sourceBranch: source,
    destinationBranch: destination,
    headCommit: `c${n}`,
    createdOn: '',
    updatedOn: '',
    url: '',
    reviewers: [],
    commentCount: 0,
    ...extra
  }
}

describe('detectStacks', () => {
  it('links a PR whose destination is another open PR source, bottom → top', () => {
    const prs = [pr(414, 'refunds/3-api', 'refunds/2-service'), pr(412, 'refunds/1-model', 'main'), pr(413, 'refunds/2-service', 'refunds/1-model')]
    const stacks = detectStacks(prs)
    expect(stacks).toHaveLength(1)
    expect(stacks[0]?.prKeys).toEqual(['acme/api#412', 'acme/api#413', 'acme/api#414'])
  })

  it('treats a lone PR as a stack of one', () => {
    const stacks = detectStacks([pr(1, 'fix/a', 'main'), pr(2, 'fix/b', 'main')])
    expect(stacks.map((s) => s.prKeys)).toEqual([['acme/api#1'], ['acme/api#2']])
  })

  it('does not link across repositories', () => {
    const a = pr(1, 'feat/x', 'main')
    const b = pr(2, 'feat/y', 'feat/x', { repo: 'web', key: 'acme/web#2' })
    expect(detectStacks([a, b])).toHaveLength(2)
  })

  it('ignores merged PRs when linking, keeping them as their own stacks', () => {
    const merged = pr(1, 'feat/base', 'main', { state: 'MERGED' })
    const top = pr(2, 'feat/top', 'feat/base')
    const stacks = detectStacks([merged, top])
    expect(stacks.map((s) => s.prKeys)).toEqual([['acme/api#2'], ['acme/api#1']])
  })

  it('flattens a branching stack depth-first, lower id first', () => {
    const stacks = detectStacks([pr(1, 'a', 'main'), pr(3, 'c', 'a'), pr(2, 'b', 'a'), pr(4, 'd', 'b')])
    expect(stacks[0]?.prKeys).toEqual(['acme/api#1', 'acme/api#2', 'acme/api#4', 'acme/api#3'])
  })

  it('survives a cycle without looping forever', () => {
    const stacks = detectStacks([pr(1, 'a', 'b'), pr(2, 'b', 'a')])
    expect(stacks.flatMap((s) => s.prKeys).sort()).toEqual(['acme/api#1', 'acme/api#2'])
  })

  it('counts PRs stacked above', () => {
    const [st] = detectStacks([pr(1, 'a', 'main'), pr(2, 'b', 'a'), pr(3, 'c', 'b')])
    expect(countStackedAbove('acme/api#1', st!)).toBe(2)
    expect(countStackedAbove('acme/api#3', st!)).toBe(0)
  })
})

describe('commonBranchPrefix', () => {
  it('returns the shared folder of stacked branches', () => {
    expect(commonBranchPrefix(['refunds/1-model', 'refunds/2-service'])).toBe('refunds')
    expect(commonBranchPrefix(['a/x', 'b/y'])).toBeUndefined()
    expect(commonBranchPrefix(['solo'])).toBeUndefined()
  })
})

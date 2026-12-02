import { prRepoId } from './repoIdentity'
import type { PullRequest, Stack } from '../types'

/**
 * A PR whose destination branch equals another open PR's source branch (same repo)
 * is stacked on it. Every PR belongs to exactly one stack; a lone PR is a stack of one.
 * Stacks are returned bottom → top. Branching stacks (two PRs on the same parent)
 * are flattened depth-first so the drawn line stays a single rail.
 */
export function detectStacks(prs: readonly PullRequest[]): Stack[] {
  const open = prs.filter((p) => p.state === 'OPEN')
  const bySource = new Map<string, PullRequest>()
  for (const pr of open) {
    if (pr.headRepository !== undefined && pr.headRepository.toLowerCase() !== `${pr.workspace}/${pr.repo}`.toLowerCase()) continue
    bySource.set(repoBranch(pr, pr.sourceBranch), pr)
  }

  const parentOf = new Map<string, PullRequest>()
  const children = new Map<string, PullRequest[]>()
  for (const pr of open) {
    const parent = bySource.get(repoBranch(pr, pr.destinationBranch))
    if (parent && parent.key !== pr.key) {
      parentOf.set(pr.key, parent)
      const list = children.get(parent.key) ?? []
      list.push(pr)
      children.set(parent.key, list)
    }
  }

  const stacks: Stack[] = []
  const seen = new Set<string>()
  // Roots first; anything left unseen afterwards sits in a cycle (A→B→A) and starts its own walk.
  const roots = [...open.filter((p) => !parentOf.has(p.key)), ...open.slice().sort((a, b) => a.id - b.id)]

  for (const root of roots) {
    if (seen.has(root.key)) continue
    const keys: string[] = []
    const walk = (p: PullRequest): void => {
      if (seen.has(p.key)) return
      seen.add(p.key)
      keys.push(p.key)
      const kids = (children.get(p.key) ?? []).slice().sort((a, b) => a.id - b.id)
      for (const k of kids) walk(k)
    }
    walk(root)
    stacks.push({ id: `stack:${root.key}`, prKeys: keys })
  }
  // non-open PRs are their own single stacks (merged / declined lists)
  for (const pr of prs) {
    if (pr.state !== 'OPEN') stacks.push({ id: `stack:${pr.key}`, prKeys: [pr.key] })
  }
  return stacks
}

/** Number of open PRs that sit on top of the given one (transitively). */
export function countStackedAbove(prKey: string, stack: Stack): number {
  const idx = stack.prKeys.indexOf(prKey)
  return idx < 0 ? 0 : stack.prKeys.length - idx - 1
}

/** Longest common "/"-separated branch prefix, e.g. refunds/1-model + refunds/2-service → "refunds". */
export function commonBranchPrefix(branches: readonly string[]): string | undefined {
  if (branches.length < 2) return undefined
  const parts = branches.map((b) => b.split('/'))
  const first = parts[0] as string[]
  const out: string[] = []
  for (let i = 0; i < first.length - 1; i++) {
    const seg = first[i] as string
    if (parts.every((p) => p[i] === seg)) out.push(seg)
    else break
  }
  return out.length ? out.join('/') : undefined
}

function repoBranch(pr: PullRequest, branch: string): string {
  return `${prRepoId(pr)}:${branch}`
}

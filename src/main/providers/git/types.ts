import type { PullRequest, Stack } from '@shared/types'

export interface PlanRef {
  path: string
  title: string
}

/** Local git knowledge: stacks and plan files. GitButler metadata is a later addition. */
export interface GitProvider {
  detectStacks(prs: readonly PullRequest[]): Stack[]
  /** Finds a plan file for a stack, by branch prefix (e.g. "refunds" → plans/refunds-v2.md). */
  findPlan(repoDir: string, plansGlob: string, hint: string): Promise<PlanRef | null>
}

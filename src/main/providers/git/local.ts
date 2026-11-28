import { readdir, readFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import type { PullRequest, Stack } from '@shared/types'
import { detectStacks } from '@shared/domain/stack'
import { globToRegExp } from '@shared/domain/glob'
import type { GitProvider, PlanRef } from './types'

export class LocalGitProvider implements GitProvider {
  detectStacks(prs: readonly PullRequest[]): Stack[] {
    return detectStacks(prs)
  }

  async findPlan(repoDir: string, plansGlob: string, hint: string): Promise<PlanRef | null> {
    if (!repoDir || !hint) return null
    const dir = posix.dirname(plansGlob)
    const re = globToRegExp(plansGlob)
    let names: string[]
    try {
      names = await readdir(join(repoDir, dir))
    } catch {
      return null
    }
    const h = hint.toLowerCase()
    const match = names
      .map((n) => (dir === '.' ? n : `${dir}/${n}`))
      .filter((p) => re.test(p))
      .find((p) => posix.basename(p).toLowerCase().startsWith(h))
    if (!match) return null
    const text = await readFile(join(repoDir, match), 'utf8').catch(() => '')
    const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? posix.basename(match, '.md')
    return { path: match, title }
  }
}

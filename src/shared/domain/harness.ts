import type { RepoSettings } from '../types'

export const HARNESS_PATH = '.agents/harness.yaml'

/** Repo-level patterns that make up the "repo" rules layer. */
export const REPO_RULE_PATTERNS = ['.cursor/rules/*.mdc', 'AGENTS.md', '.agents/rules/*.md']

const TRIGGER_YAML: Record<RepoSettings['evalTrigger'], string> = {
  'commit-no-draft': 'commit-except-draft',
  commit: 'commit',
  manual: 'manual'
}

export function triggerFromYaml(v: unknown): RepoSettings['evalTrigger'] | undefined {
  const hit = (Object.entries(TRIGGER_YAML) as [RepoSettings['evalTrigger'], string][]).find(([, y]) => y === v)
  return hit?.[0]
}

/**
 * Shared, committable part of the repo settings. Personal things (local path, budget spent,
 * tokens) never go here. Hand-written so the file reads like the mockup, not like a dump.
 */
export function toHarnessYaml(s: RepoSettings): string {
  const q = (v: string) => JSON.stringify(v)
  const lines: string[] = [`# ${HARNESS_PATH}`, 'models:', `  review: ${s.reviewModel}`, `  chat: ${s.chatModel}`]
  lines.push(`assess_on: ${TRIGGER_YAML[s.evalTrigger]}`)
  const rules: string[] = []
  const on = (level: string) => s.ruleLayers.filter((l) => l.enabled && l.level === level)
  if (on('repo').length) rules.push(...REPO_RULE_PATTERNS.map((p) => `  - ${p}`))
  if (on('company').length) rules.push('  - confluence: company')
  for (const l of on('team')) if (l.ref) rules.push(`  - confluence: ${l.ref}`)
  if (on('skills').length) rules.push('  - skills: [.agents/skills/, .cursor/skills/]')
  if (rules.length) lines.push('rules:', ...rules)
  lines.push(`jira: { key: ${q(s.jiraKeyPattern)}${s.jiraAcceptanceField ? `, acceptance_field: ${s.jiraAcceptanceField}` : ''} }`)
  lines.push('bugbot:', `  author: ${s.bugbotAuthor}`, `  blocking: [${s.bugbotBlocking.join(', ')}]`)
  if (s.criticalPaths.length) {
    lines.push('critical_paths:', ...s.criticalPaths.map((c) => `  - { glob: ${q(c.glob)}, label: ${q(c.label)} }`))
  }
  if (s.migrationGlobs.length) lines.push(`migrations: [${s.migrationGlobs.map(q).join(', ')}]`)
  lines.push(`plans: ${s.plansGlob}`)
  lines.push(`budget: { daily_usd: ${s.dailyBudgetUsd} }`)
  return lines.join('\n') + '\n'
}

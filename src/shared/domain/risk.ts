import type { AgentRiskFactor, BugbotNote, CriticalPath, DiffStat, Risk, RiskFactor, RiskLevel, Severity } from '../types'
import { matchesAny } from './glob'
import { worstSeverity } from './bugbot'

export interface RiskInput {
  diff: DiffStat
  stackedAbove: number
  bugbot: readonly BugbotNote[]
  criticalPaths: readonly CriticalPath[]
  migrationGlobs: readonly string[]
  agentFactors: readonly AgentRiskFactor[]
}

export const RISK_POINTS = {
  criticalPath: 20,
  criticalPathCap: 30,
  bugbot: { critical: 20, high: 14, medium: 7, low: 2 } satisfies Record<Severity, number>,
  diff: { small: 0, medium: 12, large: 20, huge: 28 },
  diffThresholds: { small: 200, medium: 1000, large: 2000 },
  stackedAbove: 12,
  stackedAboveCap: 24,
  migrations: 15,
  agentCap: 20
} as const

/** Merge risk 0–100 as a plain sum of explainable factors. Pure; no LLM involved except the agent's own listed factors. */
export function computeRisk(input: RiskInput): Risk {
  const factors: RiskFactor[] = []
  const paths = input.diff.files.map((f) => f.path)

  let criticalTotal = 0
  for (const cp of input.criticalPaths) {
    const hit = paths.filter((p) => matchesAny(p, [cp.glob]))
    if (!hit.length) continue
    const existing = factors.find((f) => f.kind === 'critical-path' && f.label === cp.label)
    if (existing && existing.kind === 'critical-path') {
      for (const h of hit) if (!existing.files.includes(h)) existing.files.push(h)
      for (const s of shownFor(cp.glob, hit)) if (!existing.shown.includes(s)) existing.shown.push(s)
      continue
    }
    const points = Math.min(RISK_POINTS.criticalPath, RISK_POINTS.criticalPathCap - criticalTotal)
    if (points <= 0) continue
    criticalTotal += points
    factors.push({ kind: 'critical-path', points, label: cp.label, files: hit, shown: shownFor(cp.glob, hit) })
  }

  const worst = worstSeverity(input.bugbot.filter((n) => n.open).map((n) => n.severity))
  if (worst) factors.push({ kind: 'bugbot', points: RISK_POINTS.bugbot[worst], severity: worst })

  const lines = input.diff.linesAdded + input.diff.linesRemoved
  const t = RISK_POINTS.diffThresholds
  const size = lines <= t.small ? 'small' : lines <= t.medium ? 'medium' : lines <= t.large ? 'large' : 'huge'
  if (size !== 'small') {
    factors.push({ kind: 'diff-size', points: RISK_POINTS.diff[size], lines, files: input.diff.files.length, size })
  }

  if (input.stackedAbove > 0) {
    // first dependent PR weighs most; each further one adds half as much
    const points = Math.min(
      RISK_POINTS.stackedAbove + (input.stackedAbove - 1) * (RISK_POINTS.stackedAbove / 2),
      RISK_POINTS.stackedAboveCap
    )
    factors.push({ kind: 'stacked-above', points, count: input.stackedAbove })
  }

  const migrations = paths.filter((p) => matchesAny(p, input.migrationGlobs))
  if (migrations.length) factors.push({ kind: 'migrations', points: RISK_POINTS.migrations, files: migrations })
  else factors.push({ kind: 'no-migrations', points: 0 })

  for (const a of input.agentFactors) {
    const points = Math.max(-RISK_POINTS.agentCap, Math.min(RISK_POINTS.agentCap, Math.round(a.points)))
    factors.push({ kind: 'agent', points, text: a.text })
  }

  factors.sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
  const sum = factors.reduce((s, f) => s + f.points, 0)
  const score = Math.max(0, Math.min(100, sum))
  return { score, level: riskLevel(score), factors }
}

export function riskLevel(score: number): RiskLevel {
  return score < 35 ? 'low' : score < 65 ? 'medium' : 'high'
}

/** What to show for a critical-path hit: the folder for "dir/**" globs, file names otherwise. */
function shownFor(glob: string, files: string[]): string[] {
  const m = /^(.*?)\/\*\*(?:\/\*)?$/.exec(glob)
  if (m?.[1] && !/[*?{]/.test(m[1])) return [m[1].split('/').slice(-2).join('/')]
  return [...new Set(files.map((f) => f.split('/').pop() ?? f))]
}

import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { parse as parseYaml } from 'yaml'
import type { RepoRule, RuleSourceKind, RulesLoadResult } from '@shared/types'

const SKIP_DIRS = new Set(['node_modules', '.git', 'out', 'dist', 'build', '.next', 'coverage'])

/** Order in which sources win when the same rule appears twice. Earlier wins. */
const SOURCE_PRIORITY: Record<RuleSourceKind, number> = { 'cursor-mdc': 0, 'agents-dir': 1, 'agents-md': 2, confluence: 3 }

export interface RuleFile {
  path: string
  kind: RuleSourceKind
}

/**
 * Loads repo-level rules from `.cursor/rules/**\/*.mdc`, every `AGENTS.md` (nested too)
 * and `.agents/**` (Markdown, except `.agents/skills/`). Rules with the same meaning
 * (same normalised text) are shown once; the hidden copies are listed on the kept rule.
 */
export async function loadRepoRules(repoDir: string): Promise<RulesLoadResult> {
  const files = await listFiles(repoDir)
  const ruleFiles: RuleFile[] = []
  const skills: string[] = []

  for (const rel of files) {
    const kind = classify(rel)
    if (kind) ruleFiles.push({ path: rel, kind })
    const skill = /^(?:\.agents|\.cursor)\/skills\/([^/]+)\/SKILL\.md$/i.exec(rel)
    if (skill?.[1]) skills.push(skill[1])
  }

  ruleFiles.sort(
    (a, b) =>
      SOURCE_PRIORITY[a.kind] - SOURCE_PRIORITY[b.kind] ||
      // deeper AGENTS.md is more specific and wins over the root one
      depth(b.path) - depth(a.path) ||
      a.path.localeCompare(b.path)
  )

  const candidates: RepoRule[] = []
  for (const f of ruleFiles) {
    const text = await readFile(join(repoDir, f.path), 'utf8')
    candidates.push(...parseRuleFile(f, text))
  }
  return dedupeRules(candidates, skills.sort())
}

export function dedupeRules(candidates: readonly RepoRule[], skills: string[] = []): RulesLoadResult {
  const byKey = new Map<string, RepoRule>()
  let duplicatesHidden = 0
  for (const rule of candidates) {
    const key = normalise(rule.title)
    const kept = byKey.get(key)
    if (kept) {
      duplicatesHidden++
      if (!kept.duplicateSources.includes(rule.source.path)) kept.duplicateSources.push(rule.source.path)
      continue
    }
    byKey.set(key, { ...rule, duplicateSources: [...rule.duplicateSources] })
  }
  return { rules: [...byKey.values()], duplicatesHidden, skills }
}

export function classify(rel: string): RuleSourceKind | null {
  if (/(^|\/)\.cursor\/rules\/.+\.mdc$/i.test(rel)) return 'cursor-mdc'
  if (/(^|\/)AGENTS\.md$/.test(rel)) return 'agents-md'
  if (/^\.agents\/(?!skills\/).+\.(md|mdc)$/i.test(rel)) return 'agents-dir'
  return null
}

export function parseRuleFile(file: RuleFile, text: string): RepoRule[] {
  const { meta, body } = splitFrontmatter(text)
  const source = { kind: file.kind, path: file.path }

  if (file.kind === 'cursor-mdc') {
    const description = typeof meta.description === 'string' ? meta.description.trim() : ''
    const title = description || firstHeading(body) || firstLine(body) || file.path
    const globs = toList(meta.globs)
    return [
      {
        id: ruleId(title),
        title,
        body: body.trim(),
        source,
        ...(globs.length ? { globs } : {}),
        ...(typeof meta.alwaysApply === 'boolean' ? { alwaysApply: meta.alwaysApply } : {}),
        duplicateSources: []
      }
    ]
  }

  const bullets = topLevelBullets(body)
  if (bullets.length) {
    return bullets.map((b) => ({ id: ruleId(b), title: b, body: b, source, duplicateSources: [] }))
  }
  const title = firstHeading(body) || firstLine(body)
  if (!title) return []
  return [{ id: ruleId(title), title, body: body.trim(), source, duplicateSources: [] }]
}

function splitFrontmatter(text: string): { meta: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!m) return { meta: {}, body: text }
  let meta: Record<string, unknown> = {}
  try {
    const parsed: unknown = parseYaml(m[1] ?? '')
    if (parsed && typeof parsed === 'object') meta = parsed as Record<string, unknown>
  } catch {
    // Cursor accepts loose frontmatter like `globs: src/**/*.ts, test/**`; fall back to key: value lines
    for (const line of (m[1] ?? '').split('\n')) {
      const kv = /^(\w+)\s*:\s*(.*)$/.exec(line)
      if (kv?.[1]) meta[kv[1]] = kv[2]
    }
  }
  return { meta, body: text.slice(m[0].length) }
}

function toList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean)
  if (typeof v === 'string')
    return v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  return []
}

function topLevelBullets(body: string): string[] {
  const out: string[] = []
  let inFence = false
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence
    if (inFence) continue
    const m = /^(?:[-*+]|\d+[.)])\s+(.+)$/.exec(line)
    if (m?.[1]) out.push(stripMd(m[1]))
  }
  return out.filter(Boolean)
}

function firstHeading(body: string): string {
  const m = /^#{1,6}\s+(.+)$/m.exec(body)
  return m?.[1] ? stripMd(m[1]) : ''
}

function firstLine(body: string): string {
  return stripMd(body.split('\n').find((l) => l.trim()) ?? '')
}

function stripMd(s: string): string {
  return s
    .replace(/\*\*|__|`/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .trim()
}

export function normalise(s: string): string {
  return s
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function ruleId(title: string): string {
  return createHash('sha1').update(normalise(title)).digest('hex').slice(0, 10)
}

function depth(p: string): number {
  return p.split('/').length
}

async function listFiles(root: string): Promise<string[]> {
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) await walk(join(dir, e.name))
      } else if (e.isFile()) {
        out.push(relative(root, join(dir, e.name)).split(sep).join('/'))
      }
    }
  }
  await walk(root)
  return out.sort()
}

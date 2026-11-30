// Reads the facts for the free health checks from a local clone: plain git commands, no network,
// nothing written. Every command is bounded so a large monorepo stays quick.
import { execFile } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { healthPathExcluded, hotspotsOf, isEnvFile, type RepoFacts } from '@shared/domain/health'

const run = promisify(execFile)

/** credential shapes worth a look; the generic one needs a quoted value of 16+ characters */
export const SECRET_PATTERNS: { kind: string; re: string; flags?: string[] }[] = [
  { kind: 'AWS access key', re: 'AKIA[0-9A-Z]{16}' },
  { kind: 'private key', re: '-----BEGIN [A-Z ]*PRIVATE KEY-----' },
  { kind: 'GitHub token', re: 'gh[pousr]_[A-Za-z0-9]{36}' },
  { kind: 'Slack token', re: 'xox[baprs]-[A-Za-z0-9-]{10,}' },
  { kind: 'Atlassian token', re: 'ATATT3[A-Za-z0-9_=-]{20,}' },
  { kind: 'password or key', re: '(api[_-]?key|secret|passw(or)?d|token)["\']?[[:space:]]*[:=][[:space:]]*["\'][A-Za-z0-9_/+=-]{16,}["\']', flags: ['-i'] }
]

/** never searched: generated, vendored and lock files */
const EXCLUDE = [':!*.lock', ':!*lock.json', ':!*lock.yaml', ':!**/node_modules/**', ':!**/dist/**', ':!**/vendor/**', ':!*.min.js', ':!*.snap']
const MAX_FILES_WITH_LINES = 400
const MAX_TODO_BLAME = 40
const MAX_HITS = 50

export interface GitRunner {
  (cwd: string, args: string[]): Promise<string>
}

const defaultGit: GitRunner = (cwd, args) =>
  run('git', ['-C', cwd, '-c', 'core.quotepath=off', ...args], { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 }).then((r) => r.stdout)

/** git grep exits 1 when nothing matched: that is an empty answer, not an error */
async function grep(git: GitRunner, cwd: string, args: string[]): Promise<string> {
  try {
    return await git(cwd, ['grep', '-n', '-I', '--no-color', ...args])
  } catch (e) {
    if ((e as { code?: number }).code === 1) return ''
    throw e
  }
}

function hits(out: string): { path: string; line: number; text: string }[] {
  return out
    .split('\n')
    .filter(Boolean)
    .slice(0, MAX_HITS)
    .map((l) => {
      const m = /^(.*?):(\d+):(.*)$/.exec(l)
      return m ? { path: m[1] as string, line: Number(m[2]), text: (m[3] as string).trim() } : null
    })
    .filter((x): x is { path: string; line: number; text: string } => !!x)
}

export async function readRepoFacts(dir: string, opts: { git?: GitRunner; exclusions?: string[]; credentialKey?: Buffer } = {}): Promise<RepoFacts> {
  const git = opts.git ?? defaultGit
  const head = (await git(dir, ['rev-parse', 'HEAD'])).trim()
  const files = (await git(dir, ['ls-files', '-z'])).split('\0').filter(Boolean)

  const excluded = healthPathExcluded(opts.exclusions)
  const churn: Record<string, number> = Object.create(null)
  const log = await git(dir, ['log', '--since=90.days.ago', '--no-merges', '--format=', '--name-only', '-z', head])
  for (const path of log.split('\0')) {
    if (path && !excluded(path)) churn[path] = (churn[path] ?? 0) + 1
  }

  // line counts only where it matters: the files that changed lately
  const changed = files.filter((f) => churn[f]).sort((a, b) => (churn[b] ?? 0) - (churn[a] ?? 0)).slice(0, MAX_FILES_WITH_LINES)
  const lines = new Map<string, number>()
  await Promise.all(
    changed.map(async (f) => {
      const text = await readFile(join(dir, f), 'utf8').catch(() => null)
      if (text != null && !text.includes('\0')) lines.set(f, text.split('\n').length)
    })
  )

  const envFiles: RepoFacts['envFiles'] = []
  for (const f of files.filter(isEnvFile).slice(0, 10)) {
    const last = (await git(dir, ['log', '-1', '--format=%H%x09%aI', '--', f]).catch(() => '')).trim()
    const [commit = '', at = ''] = last.split('\t')
    envFiles.push({ path: f, commit, at })
  }

  const secrets: RepoFacts['secrets'] = []
  for (const p of SECRET_PATTERNS) {
    const out = await grep(git, dir, ['-z', '-o', ...(p.flags ?? []), '-E', '-e', p.re, head, '--', '.', ...EXCLUDE]).catch(() => '')
    const records = out.matchAll(/([^\0]+)\0(\d+)\0([^\n]*)\n/g)
    const seen = new Set<string>()
    for (const [, name, line, match] of records) {
      if (!name || !match || /example|sample|dummy|fake|xxxx|<[^>]+>|process\.env|\$\{/i.test(match)) continue
      const path = name.slice(head.length + 1)
      // Match the same value once when both a provider-specific and a generic rule find it.
      const value = p.kind === 'password or key' ? /["']([^"']+)["']$/.exec(match)?.[1] : match
      // A private key match contains only its header, so it cannot distinguish two keys.
      const fingerprint = opts.credentialKey && value && p.kind !== 'private key'
        ? createHmac('sha256', opts.credentialKey).update(JSON.stringify([path, value])).digest('hex')
        : null
      const key = fingerprint ?? path
      if (seen.has(key)) continue
      seen.add(key)
      secrets.push({ path, line: Number(line), kind: p.kind, ...(fingerprint ? { fingerprint } : {}) })
      if (seen.size >= MAX_HITS) break
    }
  }

  const facts: RepoFacts = { head, files: files.map((path) => ({ path, ...(lines.has(path) ? { lines: lines.get(path) as number } : {}) })), churn, envFiles, secrets, todos: [] }

  // TODOs: only in hot files, and blame only those lines
  const hot = hotspotsOf(facts).map((h) => h.path)
  if (hot.length) {
    const out = await grep(git, dir, ['-w', '-E', '-e', '(TODO|FIXME|HACK)', '--', ...hot]).catch(() => '')
    for (const h of hits(out).slice(0, MAX_TODO_BLAME)) {
      const blame = await git(dir, ['blame', '--porcelain', '-L', `${h.line},${h.line}`, 'HEAD', '--', h.path]).catch(() => '')
      const t = /^author-time (\d+)$/m.exec(blame)?.[1]
      if (t) facts.todos.push({ path: h.path, line: h.line, text: h.text.replace(/^.*?\b(TODO|FIXME|HACK)\b[:\s]*/, '$1: ').slice(0, 200), at: new Date(Number(t) * 1000).toISOString() })
    }
  }
  return facts
}

/** Files changed between `commit` and HEAD that still exist; null when the commit is unknown here. */
export async function changedSince(dir: string, commit: string, git: GitRunner = defaultGit): Promise<string[] | null> {
  try {
    const out = await git(dir, ['diff', '--name-only', '-z', '--diff-filter=AMR', `${commit}..HEAD`])
    return out.split('\0').filter(Boolean)
  } catch {
    return null
  }
}

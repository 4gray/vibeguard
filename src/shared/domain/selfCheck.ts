import type { PrComment, SelfCheckResult, SelfCheckStatus } from '../types'

/**
 * How the SDK streams assistant text: each message a new piece ('deltas'), each message the
 * whole text so far ('cumulative'), one message ('single') or none. The chat preview assumes deltas.
 */
export function streamKind(chunks: readonly string[]): 'none' | 'single' | 'deltas' | 'cumulative' {
  const parts = chunks.filter((c) => c.length > 0)
  if (!parts.length) return 'none'
  if (parts.length === 1) return 'single'
  const cumulative = parts.every((c, i) => i === 0 || c.startsWith(parts[i - 1] ?? ''))
  return cumulative ? 'cumulative' : 'deltas'
}

/** Catalog ids that look like the one that is missing: same family before the first "-" or ".". */
export function similarModels(missing: string, catalog: readonly string[], max = 3): string[] {
  const family = missing.toLowerCase().split(/[-.]/)[0] ?? ''
  if (!family) return []
  return catalog.filter((id) => id.toLowerCase().startsWith(family)).slice(0, max)
}

/** Comment authors that look like bots, other than the configured Bugbot author, by how often they comment. */
export function botAuthors(comments: readonly PrComment[], configured: string): string[] {
  const counts = new Map<string, number>()
  const conf = configured.toLowerCase()
  for (const c of comments) {
    const names = [c.author.nickname, c.author.displayName].filter((n): n is string => !!n)
    if (names.some((n) => n.toLowerCase() === conf)) continue
    const name = names.find((n) => /bot\b|bot$|\[bot\]|cursor/i.test(n))
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)
}

/** Takes e-mail addresses and anything that looks like a token or key out of a message. */
export function redact(text: string): string {
  return text
    .replace(/\/\/[^/@\s]+@/g, '//')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<email>')
    .replace(/\b(key|crsr|ATATT|ATCTT)[_-]?[A-Za-z0-9_-]{16,}/g, '<token>')
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '<token>')
    .slice(0, 300)
}

/** "https://user:pass@bitbucket.org/acme/pay.git" or "git@bitbucket.org:acme/pay.git" → "acme/pay" */
export function remoteSlug(url: string): string | null {
  const m = /[:/]([^/:]+)\/([^/]+?)(\.git)?\/?$/.exec(url.trim())
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null
}

export function worstStatus(results: readonly Pick<SelfCheckResult, 'status'>[]): SelfCheckStatus {
  for (const s of ['fail', 'warn', 'ok'] as const) if (results.some((r) => r.status === s)) return s
  return 'skip'
}

export function countByStatus(results: readonly Pick<SelfCheckResult, 'status'>[]): Record<SelfCheckStatus, number> {
  const out: Record<SelfCheckStatus, number> = { ok: 0, warn: 0, fail: 0, skip: 0 }
  for (const r of results) out[r.status]++
  return out
}

import type { CompanyRules, CompanyRulesOverview, ConfluenceSource, JiraCreated, JiraIssue, JiraProjectMeta, RepoRule, RepoSettings } from '@shared/types'
import { formatConfluenceRef, parseConfluenceRef } from '@shared/domain/atlassianText'
import type { AtlassianProvider, ConfluencePage } from './providers/atlassian/types'
import type { Store } from './store/types'

const ISSUE_TTL = 10 * 60_000
const PAGES_TTL = 30 * 60_000
const META_TTL = 30 * 60_000
const SPRINT_TTL = 10 * 60_000
const COUNT_TTL = 30 * 60_000

interface Cached<T> {
  at: number
  value: T
}

export function pageRule(p: ConfluencePage, level: 'company' | 'team'): RepoRule {
  return {
    id: `cf-${p.id}`,
    title: p.title,
    body: p.text,
    source: { kind: 'confluence', path: `${p.title} · Confluence` },
    level,
    url: p.url,
    duplicateSources: []
  }
}

/**
 * Jira issues and Confluence rule pages for the harness, cached in the store so a list
 * refresh or a reassess does not refetch them. A failed fetch falls back to the cache.
 */
export class AtlassianContext {
  constructor(
    private readonly provider: AtlassianProvider,
    private readonly store: Store,
    private readonly company: () => CompanyRules,
    private readonly now: () => number = Date.now
  ) {}

  get configured(): boolean {
    return this.provider.kind !== 'none'
  }

  private async cached<T>(key: string, ttl: number, load: () => Promise<T>, force = false): Promise<T> {
    const hit = this.store.getJson<Cached<T>>(key)
    if (hit && !force && this.now() - hit.at < ttl) return hit.value
    try {
      const value = await load()
      this.store.setJson(key, { at: this.now(), value })
      return value
    } catch (e) {
      if (hit) return hit.value
      throw e
    }
  }

  /** null without a key, without a connection, or when Jira does not know the issue */
  async issue(key: string | null, settings: RepoSettings, force = false): Promise<JiraIssue | null> {
    if (!key || !this.configured) return null
    const field = settings.jiraAcceptanceField?.trim()
    return this.cached(`jira:${key}${field ? `:${field}` : ''}`, ISSUE_TTL, () => this.provider.getIssue(key, field ? { acceptanceField: field } : {}), force)
  }

  /** Create fields of a project's issue type; they change rarely, so they are cached for half an hour. */
  async createMeta(project: string, issueType?: string, force = false): Promise<JiraProjectMeta> {
    if (!this.configured) throw new Error('atlassian-not-configured')
    const p = project.trim().toUpperCase()
    return this.cached(`jira.meta:${p}:${issueType ?? ''}`, META_TTL, () => this.provider.createMeta(p, issueType), force)
  }

  async activeSprint(boardId: number, force = false): Promise<{ id: number; name: string } | null> {
    if (!this.configured) throw new Error('atlassian-not-configured')
    return this.cached(`jira.sprint:${boardId}`, SPRINT_TTL, () => this.provider.activeSprint(boardId), force)
  }

  /** Issue counts for the health checks; null without a connection. */
  async countIssues(jql: string, force = false): Promise<number | null> {
    if (!this.configured) return null
    return this.cached(`jira.count:${jql}`, COUNT_TTL, () => this.provider.countIssues(jql), force)
  }

  /** Writes, never cached: only after the user pressed Create. */
  createIssue(fields: Record<string, unknown>): Promise<JiraCreated> {
    return this.provider.createIssue(fields)
  }

  addRemoteLink(key: string, url: string, title: string): Promise<void> {
    return this.provider.addRemoteLink(key, url, title)
  }

  addToSprint(sprintId: number, key: string): Promise<void> {
    return this.provider.addToSprint(sprintId, key)
  }

  async pages(src: ConfluenceSource, force = false): Promise<ConfluencePage[]> {
    if (!this.configured) throw new Error('atlassian-not-configured')
    return this.cached(`confluence:${formatConfluenceRef(src)}`, PAGES_TTL, () => this.provider.listPages(src), force)
  }

  /** The sources of each enabled Confluence layer for a repo. */
  layerSources(settings: RepoSettings): { level: 'company' | 'team'; src: ConfluenceSource }[] {
    const on = (level: string) => settings.ruleLayers.some((l) => l.level === level && l.enabled)
    const out: { level: 'company' | 'team'; src: ConfluenceSource }[] = []
    if (on('company')) for (const src of this.company().sources) out.push({ level: 'company', src })
    const team = settings.ruleLayers.find((l) => l.level === 'team' && l.enabled)
    const ref = parseConfluenceRef(team?.ref)
    if (team && ref) out.push({ level: 'team', src: ref })
    return out
  }

  /** Confluence rules for a repo; a page in two sources counts once, at the higher level. */
  async rules(settings: RepoSettings): Promise<{ rules: RepoRule[]; failed: boolean }> {
    if (!this.configured) return { rules: [], failed: false }
    const seen = new Set<string>()
    const rules: RepoRule[] = []
    let failed = false
    for (const { level, src } of this.layerSources(settings)) {
      try {
        for (const p of await this.pages(src)) {
          if (seen.has(p.id)) continue
          seen.add(p.id)
          rules.push(pageRule(p, level))
        }
      } catch {
        failed = true
      }
    }
    return { rules, failed }
  }

  async overview(force = false): Promise<CompanyRulesOverview> {
    const { sources } = this.company()
    const found: CompanyRulesOverview['found'] = []
    for (const src of sources) {
      if (!this.configured) {
        found.push({ error: 'atlassian-not-configured' })
        continue
      }
      try {
        const pages = await this.pages(src, force)
        found.push({ pages: pages.map(({ id, title, url, space, version }) => ({ id, title, url, space, ...(version ? { version } : {}) })) })
      } catch (e) {
        found.push({ error: e instanceof Error ? e.message : String(e) })
      }
    }
    return { sources, found, available: this.configured }
  }
}

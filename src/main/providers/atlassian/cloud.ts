import type { ConfluenceSource, JiraIssue, JiraStatusCategory } from '@shared/types'
import { acceptanceFrom, adfToText, decisionFirst, storageToText } from '@shared/domain/atlassianText'
import type { AtlassianProvider, ConfluencePage } from './types'

export type HttpFetch = (
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: string }
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

export interface AtlassianCloudOptions {
  /** "acme", "acme.atlassian.net" or "https://acme.atlassian.net" */
  site: string
  email: string
  /** Atlassian API token without scopes (scoped tokens only work through api.atlassian.com) */
  token: string
  fetch?: HttpFetch
  /** safety stop for Confluence pagination */
  maxPages?: number
}

export class AtlassianHttpError extends Error {
  constructor(
    readonly status: number,
    readonly path: string
  ) {
    super(status === 401 || status === 403 ? 'atlassian-unauthorized' : `Atlassian ${status} for ${path}`)
  }
}

/** "acme" → "https://acme.atlassian.net"; anything else keeps its host. */
export function siteUrl(site: string): string {
  let s = site.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  if (s && !s.includes('.')) s = `${s}.atlassian.net`
  return `https://${s.toLowerCase()}`
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function category(v: unknown): JiraStatusCategory {
  const k = str(obj(v).key)
  return k === 'done' || k === 'new' ? k : 'indeterminate'
}

/** CQL string literal. */
const lit = (s: string) => `"${s.replace(/["\\]/g, '\\$&')}"`

export class CloudAtlassianProvider implements AtlassianProvider {
  readonly kind = 'cloud' as const
  readonly base: string
  private readonly auth: string
  private readonly fetchImpl: HttpFetch
  private readonly maxPages: number

  constructor(o: AtlassianCloudOptions) {
    this.base = siteUrl(o.site)
    this.auth = 'Basic ' + Buffer.from(`${o.email}:${o.token}`).toString('base64')
    this.fetchImpl = o.fetch ?? (globalThis.fetch as unknown as HttpFetch)
    this.maxPages = o.maxPages ?? 4
  }

  private async call<T>(path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.base}${path}`, {
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
      headers: {
        Authorization: this.auth,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
      }
    })
    if (!res.ok) throw new AtlassianHttpError(res.status, path.split('?')[0] as string)
    return (await res.json()) as T
  }

  async whoAmI(): Promise<{ displayName: string; email?: string }> {
    const me = obj(await this.call('/rest/api/3/myself'))
    const email = str(me.emailAddress)
    return { displayName: str(me.displayName), ...(email ? { email } : {}) }
  }

  async getIssue(key: string, opts: { acceptanceField?: string } = {}): Promise<JiraIssue | null> {
    const af = opts.acceptanceField?.trim()
    const fields = ['summary', 'status', 'issuetype', 'description', 'parent', ...(af ? [af] : [])].join(',')
    let raw: Obj
    try {
      raw = obj(await this.call(`/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields}`))
    } catch (e) {
      if (e instanceof AtlassianHttpError && e.status === 404) return null
      throw e
    }
    const f = obj(raw.fields)
    let acceptance: string[] = []
    if (af && f[af] != null) {
      const text = adfToText(f[af])
      acceptance = acceptanceFrom(text)
      if (!acceptance.length) acceptance = acceptanceFrom(`# Acceptance criteria\n${text}`)
    }
    if (!acceptance.length) acceptance = acceptanceFrom(adfToText(f.description))
    const status = obj(f.status)
    const issue: JiraIssue = {
      key: str(raw.key) || key,
      url: `${this.base}/browse/${str(raw.key) || key}`,
      summary: str(f.summary),
      status: str(status.name),
      statusCategory: category(status.statusCategory),
      type: str(obj(f.issuetype).name),
      acceptance,
      fetchedAt: new Date().toISOString()
    }
    const parent = obj(f.parent)
    const pf = obj(parent.fields)
    const ptype = obj(pf.issuetype)
    if (str(parent.key) && (ptype.hierarchyLevel === 1 || /^(epic|эпик)$/i.test(str(ptype.name)))) {
      const epicKey = str(parent.key)
      const progress = await this.children(epicKey).catch(() => null)
      issue.epic = {
        key: epicKey,
        title: str(pf.summary),
        done: progress?.done ?? 0,
        total: progress?.total ?? 0,
        url: `${this.base}/browse/${epicKey}`
      }
    }
    return issue
  }

  /** Children of an epic, counted by status category (first 100 are enough for a progress line). */
  private async children(epic: string): Promise<{ done: number; total: number }> {
    const r = obj(await this.call('/rest/api/3/search/jql', { jql: `parent = ${epic}`, fields: ['status'], maxResults: 100 }))
    const issues = Array.isArray(r.issues) ? r.issues.map(obj) : []
    const done = issues.filter((i) => category(obj(obj(i.fields).status).statusCategory) === 'done').length
    return { done, total: issues.length }
  }

  async listPages(src: ConfluenceSource): Promise<ConfluencePage[]> {
    const cql = [`type=page`, `space=${lit(src.space)}`, ...(src.label ? [`label=${lit(src.label)}`] : [])].join(' AND ')
    let path: string | null = `/wiki/rest/api/content/search?cql=${encodeURIComponent(cql)}&expand=body.storage,version,space&limit=25`
    const out: ConfluencePage[] = []
    for (let i = 0; path && i < this.maxPages; i++) {
      const r: Obj = obj(await this.call(path))
      for (const p of Array.isArray(r.results) ? r.results.map(obj) : []) {
        const links = obj(p._links)
        out.push({
          id: str(p.id),
          title: str(p.title),
          url: `${this.base}/wiki${str(links.webui)}`,
          space: str(obj(p.space).key) || src.space,
          version: Number(obj(p.version).number) || undefined,
          text: decisionFirst(storageToText(str(obj(obj(p.body).storage).value)))
        } as ConfluencePage)
      }
      const next = str(obj(r._links).next)
      path = next ? (next.startsWith('/wiki') ? next : `/wiki${next}`) : null
    }
    return out
  }
}

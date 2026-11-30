import type { ConfluenceSource, JiraCreated, JiraFieldInfo, JiraIssue, JiraProjectMeta, JiraStatusCategory } from '@shared/types'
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
    readonly path: string,
    /** what Jira said was wrong, e.g. "Team: Team is required." */
    readonly detail = ''
  ) {
    super(status === 401 || status === 403 ? 'atlassian-unauthorized' : `Atlassian ${status} for ${path}`)
  }
}

/** Jira's error body → one line: `errorMessages` plus `field: message` pairs. */
export function jiraErrorText(body: unknown): string {
  const b = obj(body)
  const msgs = Array.isArray(b.errorMessages) ? b.errorMessages.map(str).filter(Boolean) : []
  const fields = Object.entries(obj(b.errors)).map(([k, v]) => `${k}: ${str(v)}`)
  return [...msgs, ...fields].join('; ').slice(0, 500)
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
    if (!res.ok) {
      const detail = body === undefined ? '' : jiraErrorText(await res.json().catch(() => null))
      throw new AtlassianHttpError(res.status, path.split('?')[0] as string, detail)
    }
    // 204: Jira answers some writes (sprint moves) with no body
    if (res.status === 204) return undefined as T
    return (await res.json().catch(() => undefined)) as T
  }

  async countIssues(jql: string): Promise<number> {
    const r = obj(await this.call('/rest/api/3/search/approximate-count', { jql }))
    return typeof r.count === 'number' ? r.count : 0
  }

  async whoAmI(): Promise<{ displayName: string; email?: string }> {
    const me = obj(await this.call('/rest/api/3/myself'))
    const email = str(me.emailAddress)
    return { displayName: str(me.displayName), ...(email ? { email } : {}) }
  }

  async getIssue(key: string, opts: { acceptanceField?: string; full?: boolean } = {}): Promise<JiraIssue | null> {
    const af = opts.acceptanceField?.trim()
    const fields = ['summary', 'status', 'issuetype', 'description', 'parent', ...(opts.full ? ['updated'] : []), ...(af ? [af] : [])].join(',')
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
      const limit = opts.full ? Number.MAX_SAFE_INTEGER : undefined
      acceptance = acceptanceFrom(text, limit)
      if (!acceptance.length) acceptance = acceptanceFrom(`# Acceptance criteria\n${text}`, limit)
    }
    const description = adfToText(f.description)
    if (!acceptance.length) acceptance = acceptanceFrom(description, opts.full ? Number.MAX_SAFE_INTEGER : undefined)
    const status = obj(f.status)
    const issue: JiraIssue = {
      key: str(raw.key) || key,
      url: `${this.base}/browse/${str(raw.key) || key}`,
      summary: str(f.summary),
      status: str(status.name),
      statusCategory: category(status.statusCategory),
      type: str(obj(f.issuetype).name),
      acceptance,
      ...(opts.full ? { description, updatedOn: str(f.updated) } : {}),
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

  async createMeta(project: string, issueType?: string): Promise<JiraProjectMeta> {
    const p = encodeURIComponent(project.trim().toUpperCase())
    let types: Obj[]
    try {
      const r = obj(await this.call(`/rest/api/3/issue/createmeta/${p}/issuetypes?maxResults=100`))
      types = list(r.issueTypes ?? r.values)
    } catch (e) {
      if (e instanceof AtlassianHttpError && (e.status === 404 || e.status === 400)) throw new Error('jira-project-unknown', { cause: e })
      throw e
    }
    const usable = types.filter((t) => !t.subtask && str(t.name))
    const want = issueType?.trim().toLowerCase()
    const chosen = usable.find((t) => str(t.name).toLowerCase() === want) ?? usable.find((t) => !/epic/i.test(str(t.name))) ?? usable[0]
    if (!chosen) throw new Error('jira-project-unknown')
    const r = obj(await this.call(`/rest/api/3/issue/createmeta/${p}/issuetypes/${encodeURIComponent(str(chosen.id))}?maxResults=200`))
    const raw = list(r.fields ?? r.values)
    const fields = raw.map(fieldInfo).filter((f) => f.id)
    const prio = raw.find((f) => str(f.fieldId ?? f.key) === 'priority')
    return {
      project: project.trim().toUpperCase(),
      issueTypes: usable.map((t) => str(t.name)),
      issueType: str(chosen.name),
      fields,
      priorities: prio ? list(prio.allowedValues).map((v) => str(v.name)).filter(Boolean) : []
    }
  }

  async createIssue(fields: Record<string, unknown>): Promise<JiraCreated> {
    const r = obj(await this.call('/rest/api/3/issue', { fields }))
    const key = str(r.key)
    if (!key) throw new Error('jira-create-failed')
    return { key, url: `${this.base}/browse/${key}` }
  }

  async addRemoteLink(key: string, url: string, title: string): Promise<void> {
    await this.call(`/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`, { object: { url, title: title.slice(0, 255) } })
  }

  async activeSprint(boardId: number): Promise<{ id: number; name: string } | null> {
    const r = obj(await this.call(`/rest/agile/1.0/board/${boardId}/sprint?state=active&maxResults=5`))
    const s = list(r.values)[0]
    return s && Number(s.id) ? { id: Number(s.id), name: str(s.name) } : null
  }

  async addToSprint(sprintId: number, key: string): Promise<void> {
    await this.call(`/rest/agile/1.0/sprint/${sprintId}/issue`, { issues: [key] })
  }
}

const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])

/** One createmeta field → what the draft form can fill: text, number, a single option, or nothing. */
function fieldInfo(f: Obj): JiraFieldInfo {
  const schema = obj(f.schema)
  const type = str(schema.type)
  const options = list(f.allowedValues).map((v) => str(v.value) || str(v.name)).filter(Boolean)
  const kind: JiraFieldInfo['kind'] =
    type === 'option' && options.length ? 'option' : type === 'number' ? 'number' : type === 'string' || type === 'date' ? 'string' : 'unsupported'
  return {
    id: str(f.fieldId) || str(f.key),
    name: str(f.name),
    required: f.required === true,
    kind,
    ...(kind === 'option' ? { options } : {}),
    ...(f.hasDefaultValue === true ? { hasDefault: true } : {})
  }
}

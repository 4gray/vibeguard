import type { SelfCheckCall, ShapeIssue } from '../types'

/**
 * Live Bitbucket responses against what the mapping reads (`providers/bitbucket/raw.ts`).
 * Phase 1 saw only recorded JSON, so the self-check records every response it gets and lists
 * the fields that were missing and the enum values the mapping does not know. Only field names
 * and enum values leave this module, never other content.
 */

export interface RecordedResponse {
  url: string
  status: number
  /** parsed JSON; absent for text bodies and failed calls */
  body?: unknown
}

interface ShapeSpec {
  name: string
  match: RegExp
  /** a page with `values`, or one object */
  list: boolean
  required: string[]
  enums?: Record<string, readonly (string | null)[]>
  /** each item has at least one of these */
  oneOf?: string[]
}

const PR_STATES = ['OPEN', 'MERGED', 'DECLINED', 'SUPERSEDED'] as const
const PIPELINE_STATES = ['PENDING', 'READY', 'IN_PROGRESS', 'COMPLETED', 'PAUSED', 'HALTED', 'NOT_RUN'] as const
const PIPELINE_RESULTS = ['SUCCESSFUL', 'FAILED', 'ERROR', 'STOPPED', 'EXPIRED', 'NOT_RUN', 'SKIPPED'] as const

const PR_FIELDS = [
  'id',
  'title',
  'state',
  'author.uuid',
  'author.display_name',
  'source.branch.name',
  'source.commit.hash',
  'destination.branch.name',
  'created_on',
  'updated_on',
  'links.html.href',
  'participants',
  'participants[].role',
  'participants[].approved',
  'participants[].user.uuid'
]
const PR_ENUMS = {
  state: PR_STATES,
  'participants[].role': ['PARTICIPANT', 'REVIEWER'],
  'participants[].state': ['approved', 'changes_requested', null]
} as const

const PIPELINE_ENUMS = { 'state.name': PIPELINE_STATES, 'state.result.name': PIPELINE_RESULTS }

export const SHAPE_SPECS: readonly ShapeSpec[] = [
  { name: 'user', match: /^\/user$/, list: false, required: ['uuid', 'display_name'] },
  { name: 'pull requests', match: /\/pullrequests$/, list: true, required: PR_FIELDS, enums: PR_ENUMS },
  { name: 'pull request', match: /\/pullrequests\/:id$/, list: false, required: PR_FIELDS.filter((f) => !f.startsWith('participants')), enums: PR_ENUMS },
  {
    name: 'diffstat',
    match: /\/diffstat$/,
    list: true,
    required: ['status', 'lines_added', 'lines_removed'],
    enums: { status: ['added', 'removed', 'modified', 'renamed', 'merge conflict', 'local deleted', 'remote deleted'] }
  },
  { name: 'comments', match: /\/comments$/, list: true, required: ['id', 'content.raw', 'user.uuid', 'created_on'] },
  { name: 'activity', match: /\/activity$/, list: true, required: [], oneOf: ['update', 'approval', 'comment', 'changes_requested'] },
  { name: 'pipelines', match: /\/pipelines\/$/, list: true, required: ['uuid', 'build_number', 'state.name', 'created_on'], enums: PIPELINE_ENUMS },
  { name: 'steps', match: /\/steps\/$/, list: true, required: ['uuid', 'name', 'state.name'], enums: PIPELINE_ENUMS },
  { name: 'branch restrictions', match: /\/branch-restrictions$/, list: true, required: ['kind'] }
]

/** "https://api.bitbucket.org/2.0/repositories/acme/pay/pullrequests/12?q=…" → "/repositories/:ws/:repo/pullrequests/:id" */
export function endpointOf(url: string): string {
  let path = url.replace(/^https?:\/\/[^/]+/, '').replace(/^\/2\.0/, '')
  path = path.split('?')[0] ?? ''
  const parts = path.split('/')
  if (parts[1] === 'repositories' && parts.length > 3) {
    parts[2] = ':ws'
    parts[3] = ':repo'
  }
  return parts
    .map((seg, i) => {
      if (i < 4 && parts[1] === 'repositories') return seg
      const d = decodeURIComponent(seg)
      if (/^\d+$/.test(d)) return ':id'
      if (/^\{[0-9a-f-]+\}$/i.test(d)) return ':uuid'
      return seg
    })
    .join('/')
}

/** values at a dotted path; `a[].b` walks into an array. `undefined` marks a missing value. */
function at(v: unknown, path: string): unknown[] {
  let cur: unknown[] = [v]
  for (const raw of path.split('.')) {
    const arr = raw.endsWith('[]')
    const key = arr ? raw.slice(0, -2) : raw
    const next: unknown[] = []
    for (const c of cur) {
      const val = c && typeof c === 'object' ? (c as Record<string, unknown>)[key] : undefined
      if (arr) {
        // a missing array is reported by its own path; here it just has no items
        if (Array.isArray(val)) next.push(...val)
      } else next.push(val)
    }
    cur = next
  }
  return cur
}

function itemsOf(spec: ShapeSpec, body: unknown): unknown[] {
  if (!spec.list) return [body]
  const values = body && typeof body === 'object' ? (body as Record<string, unknown>).values : undefined
  return Array.isArray(values) ? values : []
}

/** Missing fields and unknown enum values across all recorded responses, grouped by endpoint and field. */
export function checkShapes(records: readonly RecordedResponse[]): ShapeIssue[] {
  const out = new Map<string, ShapeIssue>()
  const add = (endpoint: string, field: string, kind: ShapeIssue['kind'], seen: number, of: number, value?: string) => {
    const k = `${endpoint}|${field}|${kind}`
    const cur = out.get(k) ?? { endpoint, field, kind, seen: 0, of: 0 }
    cur.seen += seen
    cur.of += of
    if (value !== undefined) {
      const values = cur.values ?? []
      if (!values.includes(value) && values.length < 5) values.push(value)
      cur.values = values
    }
    out.set(k, cur)
  }
  for (const r of records) {
    if (r.status < 200 || r.status >= 300 || r.body === undefined) continue
    const endpoint = endpointOf(r.url)
    const spec = SHAPE_SPECS.find((s) => s.match.test(endpoint))
    if (!spec) continue
    const items = itemsOf(spec, r.body)
    if (spec.list && !Array.isArray((r.body as Record<string, unknown> | null)?.values)) add(spec.name, 'values', 'missing', 1, 1)
    for (const field of spec.required) {
      const vals = items.flatMap((it) => (field.includes('[]') ? at(it, field) : [at(it, field)[0]]))
      const missing = vals.filter((v) => v === undefined).length
      add(spec.name, field, 'missing', missing, vals.length)
    }
    for (const [field, allowed] of Object.entries(spec.enums ?? {})) {
      const vals = items.flatMap((it) => at(it, field)).filter((v) => v !== undefined)
      let bad = 0
      for (const v of vals) {
        if ((allowed as readonly unknown[]).includes(v)) continue
        bad++
        add(spec.name, field, 'unknown-value', 0, 0, String(v).slice(0, 40))
      }
      add(spec.name, field, 'unknown-value', bad, vals.length)
    }
    if (spec.oneOf) {
      const none = items.filter((it) => !spec.oneOf?.some((k) => at(it, k)[0] !== undefined)).length
      add(spec.name, spec.oneOf.join(' | '), 'missing', none, items.length)
    }
  }
  return [...out.values()].filter((i) => i.seen > 0)
}

/** Calls grouped by endpoint and status, most frequent first. */
export function summarizeCalls(records: readonly RecordedResponse[]): SelfCheckCall[] {
  const m = new Map<string, SelfCheckCall>()
  for (const r of records) {
    const endpoint = endpointOf(r.url)
    const k = `${endpoint}|${r.status}`
    const cur = m.get(k) ?? { endpoint, status: r.status, count: 0 }
    cur.count++
    m.set(k, cur)
  }
  return [...m.values()].sort((a, b) => a.endpoint.localeCompare(b.endpoint) || a.status - b.status)
}

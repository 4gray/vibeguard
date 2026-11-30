import type { CompanyRules, ConfluenceSource, JiraCreated, JiraFieldInfo, JiraIssue, JiraProjectMeta } from '@shared/types'
import type { AtlassianProvider, ConfluencePage } from '../providers/atlassian/types'

const SITE = 'https://acme.atlassian.net'

export const DEMO_COMPANY_RULES: CompanyRules = {
  sources: [
    { space: 'ENG', label: 'adr' },
    { space: 'ENG', label: 'guideline' }
  ]
}

const issue = (
  key: string,
  summary: string,
  status: string,
  statusCategory: JiraIssue['statusCategory'],
  acceptance: string[],
  epic?: JiraIssue['epic']
): JiraIssue => ({
  key,
  url: `${SITE}/browse/${key}`,
  summary,
  status,
  statusCategory,
  type: 'Story',
  acceptance,
  ...(epic ? { epic } : {}),
  fetchedAt: '2026-11-28T09:00:00.000Z'
})

const REFUNDS = { key: 'PAY-1200', title: 'Refunds v2', done: 4, total: 7, url: `${SITE}/browse/PAY-1200` }
const CHECKOUT = { key: 'WEB-880', title: 'Checkout A/B', done: 2, total: 5, url: `${SITE}/browse/WEB-880` }

const ISSUES: Record<string, JiraIssue> = {
  'DEMO-101': issue('DEMO-101', 'Restore saved drafts', 'In Progress', 'indeterminate', [
    'Restore the draft after restart', 'Delete the draft on sign-out', 'Drafts are stored locally'
  ]),
  'DEMO-102': issue('DEMO-102', 'Keep draft history', 'In Progress', 'indeterminate', [
    'Restore the draft after restart', 'Keep the draft on sign-out'
  ]),
  'PAY-1201': issue('PAY-1201', 'Refund domain model', 'In Review', 'indeterminate', [
    'The refunds table is created by a migration that leaves payments untouched',
    'The refund amount is stored in minor units'
  ], REFUNDS),
  'PAY-1202': issue('PAY-1202', 'Idempotent refund service', 'In Review', 'indeterminate', [
    'A repeated request with the same key does not create a second refund',
    'A partial refund never exceeds the payment amount',
    'The RefundCreated event is published to the outbox'
  ], REFUNDS),
  'PAY-1203': issue('PAY-1203', 'Refund API endpoint', 'In Progress', 'indeterminate', [
    'POST /refunds returns 201 with the refund',
    'A refund over the payment amount returns 422 refund_exceeds_payment'
  ], REFUNDS),
  'PAY-1188': issue('PAY-1188', 'Upgrade the pg driver', 'In Progress', 'indeterminate', ['The connection pool works on pg 9.1']),
  'WEB-861': issue('WEB-861', 'Order summary shows the wrong total for some currencies', 'In Review', 'indeterminate', [
    'The summary total matches the charged amount',
    "Banker's rounding for every currency"
  ], CHECKOUT),
  'WEB-884': issue('WEB-884', 'Lazy-load the payment widgets', 'In Review', 'indeterminate', [
    'The payment widgets are not in the initial bundle',
    'The checkout page shows a placeholder while a widget loads'
  ], CHECKOUT)
}

const page = (id: string, space: string, title: string, text: string, version = 3): ConfluencePage => ({
  id,
  title,
  space,
  url: `${SITE}/wiki/spaces/${space}/pages/${id}`,
  version,
  text
})

const PAGES: Record<string, ConfluencePage[]> = {
  'ENG/adr': [
    page('3301', 'ENG', 'ADR-017 · Idempotency', '# Decision\nIdempotent operations keep a unique row per idempotency key, written in the same transaction as the effect. No distributed locks (Redis, advisory locks) for idempotency.\n\n# Context\nLocks released before commit let two requests both pass the check.'),
    page('3302', 'ENG', 'ADR-009 · Domain errors', '# Decision\nErrors that reach an API extend DomainError and carry a stable `code` and an HTTP `status`. No bare `Error` in services.'),
    page('3303', 'ENG', 'ADR-021 · Time', '# Decision\nTimes are stored and compared in UTC, as ISO 8601 strings or epoch milliseconds. Local time only in the UI.')
  ],
  'ENG/guideline': [
    page('3310', 'ENG', 'Logging guideline', 'No personal data, card data or amounts in logs. Log ids and codes. Debug logs are off in production.'),
    page('3311', 'ENG', 'Dependency guideline', 'A new runtime dependency needs an ADR or a note in the PR description on why the standard library is not enough.')
  ],
  'PAY/guidelines': [
    page('4101', 'PAY', 'Payments guidelines', '- Public endpoints are covered by contract tests.\n- Every money movement publishes an event to the outbox in the same transaction.\n- Amounts are integers in minor units.')
  ],
  'WEB/guidelines': [
    page('4201', 'WEB', 'Frontend guidelines', '- Amounts are formatted with formatMoney(), never toFixed().\n- Payment components load lazily.')
  ],
  'UI/guidelines': [page('4301', 'UI', 'Design system guidelines', '- Colours come from the tokens in src/tokens.ts, never hex literals in components.')]
}

const BASE_FIELDS: JiraFieldInfo[] = [
  { id: 'summary', name: 'Summary', required: true, kind: 'string' },
  { id: 'description', name: 'Description', required: false, kind: 'string' },
  { id: 'priority', name: 'Priority', required: false, kind: 'option', options: ['Highest', 'High', 'Medium', 'Low', 'Lowest'], hasDefault: true },
  { id: 'labels', name: 'Labels', required: false, kind: 'unsupported' },
  { id: 'parent', name: 'Parent', required: false, kind: 'unsupported' },
  { id: 'reporter', name: 'Reporter', required: true, kind: 'unsupported', hasDefault: true }
]

/** PAY asks for a team on every ticket: the demo shows how a required field appears in the form. */
const PROJECTS: Record<string, { types: string[]; extra: JiraFieldInfo[]; board: number; sprint: string; next: number }> = {
  PAY: {
    types: ['Task', 'Bug', 'Story', 'Epic'],
    extra: [
      { id: 'customfield_10050', name: 'Team', required: true, kind: 'option', options: ['Payments core', 'Refunds', 'Platform'] },
      { id: 'customfield_10040', name: 'Definition of done', required: false, kind: 'unsupported' }
    ],
    board: 12,
    sprint: 'PAY Sprint 48',
    next: 1310
  },
  WEB: { types: ['Task', 'Bug', 'Story', 'Epic'], extra: [], board: 21, sprint: 'Checkout 31', next: 905 },
  UI: { types: ['Task', 'Bug'], extra: [], board: 30, sprint: 'DS 14', next: 220 }
}

/** Demo Jira and Confluence, matching the demo PRs and the canned assessments. Creating an issue stays local. */
export class FixtureAtlassianProvider implements AtlassianProvider {
  readonly kind = 'fixture' as const
  /** what the demo "created", for tests and for getIssue */
  readonly created: { key: string; fields: Record<string, unknown>; links: string[]; sprint?: number }[] = []
  private readonly next = Object.fromEntries(Object.entries(PROJECTS).map(([k, v]) => [k, v.next]))
  async countIssues(jql: string): Promise<number> {
    // open bugs per demo project; "Highest" narrows it
    const project = /project\s*=\s*"?([A-Z][A-Z0-9]*)/.exec(jql)?.[1] ?? ''
    const open = ({ PAY: 9, WEB: 4, UI: 1 } as Record<string, number>)[project] ?? 0
    return /Highest/.test(jql) ? Math.min(open, project === 'PAY' ? 2 : 0) : open
  }
  async whoAmI() {
    return { displayName: 'Demo user', email: 'demo@acme.example' }
  }
  async getIssue(key: string): Promise<JiraIssue | null> {
    if (ISSUES[key]) return structuredClone(ISSUES[key])
    const c = this.created.find((x) => x.key === key)
    if (!c) return null
    const type = (c.fields.issuetype as { name?: string } | undefined)?.name ?? 'Task'
    return { key, url: `${SITE}/browse/${key}`, summary: String(c.fields.summary ?? ''), status: 'To Do', statusCategory: 'new', type, acceptance: [], fetchedAt: new Date().toISOString() }
  }
  async listPages(src: ConfluenceSource): Promise<ConfluencePage[]> {
    const hit = PAGES[`${src.space}/${src.label ?? ''}`] ?? (src.label ? [] : Object.entries(PAGES).filter(([k]) => k.startsWith(`${src.space}/`)).flatMap(([, v]) => v))
    return structuredClone(hit)
  }
  async createMeta(project: string, issueType?: string): Promise<JiraProjectMeta> {
    const p = PROJECTS[project.trim().toUpperCase()]
    if (!p) throw new Error('jira-project-unknown')
    const want = issueType?.toLowerCase()
    const type = p.types.find((t) => t.toLowerCase() === want) ?? (p.types[0] as string)
    // an epic has no parent and no team in the demo
    const fields = type === 'Epic' ? BASE_FIELDS.filter((f) => f.id !== 'parent') : [...BASE_FIELDS, ...p.extra]
    return structuredClone({ project: project.trim().toUpperCase(), issueTypes: p.types, issueType: type, fields, priorities: ['Highest', 'High', 'Medium', 'Low', 'Lowest'] })
  }

  async createIssue(fields: Record<string, unknown>): Promise<JiraCreated> {
    const project = String((fields.project as { key?: string } | undefined)?.key ?? '')
    if (!PROJECTS[project]) throw new Error('jira-project-unknown')
    const n = this.next[project] as number
    this.next[project] = n + 1
    const key = `${project}-${n}`
    this.created.push({ key, fields: structuredClone(fields), links: [] })
    return { key, url: `${SITE}/browse/${key}` }
  }

  async addRemoteLink(key: string, url: string): Promise<void> {
    this.created.find((c) => c.key === key)?.links.push(url)
  }

  async activeSprint(boardId: number): Promise<{ id: number; name: string } | null> {
    const p = Object.values(PROJECTS).find((x) => x.board === boardId)
    return p ? { id: boardId * 100 + 48, name: p.sprint } : null
  }

  async addToSprint(sprintId: number, key: string): Promise<void> {
    const c = this.created.find((x) => x.key === key)
    if (c) c.sprint = sprintId
  }
}

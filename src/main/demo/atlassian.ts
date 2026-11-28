import type { CompanyRules, ConfluenceSource, JiraIssue } from '@shared/types'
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

/** Demo Jira and Confluence, matching the demo PRs and the canned assessments. */
export class FixtureAtlassianProvider implements AtlassianProvider {
  readonly kind = 'fixture' as const
  async whoAmI() {
    return { displayName: 'Demo user', email: 'demo@acme.example' }
  }
  async getIssue(key: string): Promise<JiraIssue | null> {
    return ISSUES[key] ? structuredClone(ISSUES[key]) : null
  }
  async listPages(src: ConfluenceSource): Promise<ConfluencePage[]> {
    const hit = PAGES[`${src.space}/${src.label ?? ''}`] ?? (src.label ? [] : Object.entries(PAGES).filter(([k]) => k.startsWith(`${src.space}/`)).flatMap(([, v]) => v))
    return structuredClone(hit)
  }
}

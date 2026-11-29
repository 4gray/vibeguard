import type { Assessment, ChatMessage } from '@shared/types'

type Canned = Omit<Assessment, 'prKey' | 'commit' | 'createdOn' | 'model'>

const pass = (title: string, source: string, level: Assessment['rules'][number]['level'] = 'repo') => ({
  title,
  verdict: 'pass' as const,
  source,
  level
})

/** Canned assessments keyed by "<repo>#<id>". */
export const CANNED_ASSESSMENTS: Record<string, Canned> = {
  'payments-api#413': {
    summary:
      'The integration test fails, and it confirms the race Bugbot flagged. ADR-017 is broken in the same place.',
    rules: [
      {
        title: 'Idempotency via a keys table, not a Redis lock',
        verdict: 'fail',
        source: 'ADR-017 · Confluence · company level',
        level: 'company',
        evidence: 'refund.service.ts:84  redis.lock(key, 5000)'
      },
      {
        title: 'Domain errors extend DomainError',
        verdict: 'warn',
        source: '.agents/rules/errors.md · repo level',
        level: 'repo',
        evidence: 'refund.errors.ts:12  class RefundFailed extends Error'
      },
      pass('Migrations are additive only', '.cursor/rules/db.mdc'),
      pass('Public endpoints are covered by contract tests', 'Payments guidelines · team level', 'team'),
      pass('Money is stored in minor units, never as float', '.cursor/rules/money.mdc'),
      pass('No personal data in logs', '.cursor/rules/logging.mdc'),
      pass('External calls only through clients from src/clients', '.cursor/rules/clients.mdc'),
      pass('A refund always references the original payment', 'src/refunds/AGENTS.md'),
      pass('Time only in UTC', '.agents/rules/time.md')
    ],
    jiraKey: 'PAY-1202',
    acceptance: [
      { text: 'A repeated request with the same key does not create a second refund', met: true },
      { text: 'A partial refund never exceeds the payment amount', met: true },
      { text: 'The RefundCreated event is published to the outbox', met: false, note: 'not found in the diff' }
    ],
    riskFactors: [],
    context: [
      { label: 'PAY-1202', meta: 'In Review', kind: 'jira' },
      { label: 'Epic PAY-1200', meta: '4 of 7', kind: 'epic' },
      { label: 'ADR-017 · Idempotency', kind: 'doc' },
      { label: 'Payments guidelines', kind: 'doc' }
    ],
    epic: { key: 'PAY-1200', title: 'Refunds v2', done: 4, total: 7 },
    followUps: [
      {
        title: 'Refund webhook retries have no backoff',
        body: 'On a 5xx from the PSP the webhook handler retries immediately, up to five times. During an outage that is five calls in a second, and the same refund can be logged as failed twice.',
        category: 'bugfix',
        priority: 1,
        where: [{ path: 'src/refunds/refund.webhook.ts', line: 31, endLine: 58 }],
        done: ['Retries use exponential backoff with jitter', 'A test covers two 503 responses followed by a 200']
      },
      {
        title: 'RefundAmount duplicates the rounding in Money',
        body: '`RefundAmount.round()` repeats `Money.round()` with a different tie rule. One of them will drift.',
        category: 'refactor',
        priority: 3,
        where: [{ path: 'src/refunds/refund.model.ts', line: 12 }]
      }
    ],
    tokens: 41_000,
    costUsd: 0.03
  },
  'payments-api#412': {
    summary: 'The model and migration follow the plan. The migration is additive and the model has tests.',
    rules: [
      pass('Migrations are additive only', '.cursor/rules/db.mdc'),
      pass('Money is stored in minor units, never as float', '.cursor/rules/money.mdc'),
      pass('A refund always references the original payment', 'src/refunds/AGENTS.md'),
      pass('Time only in UTC', '.agents/rules/time.md'),
      pass('Every public service function has a unit test', 'AGENTS.md')
    ],
    jiraKey: 'PAY-1201',
    acceptance: [
      { text: 'The refunds table is created by a migration that leaves payments untouched', met: true },
      { text: 'The refund amount is stored in minor units', met: true }
    ],
    riskFactors: [],
    context: [
      { label: 'PAY-1201', meta: 'In Review', kind: 'jira' },
      { label: 'Epic PAY-1200', meta: '4 of 7', kind: 'epic' }
    ],
    epic: { key: 'PAY-1200', title: 'Refunds v2', done: 4, total: 7 },
    tokens: 28_000,
    costUsd: 0.02
  },
  'payments-api#409': {
    summary: 'A driver upgrade with no API changes. The lock-file conflict needs a rebase on main.',
    rules: [pass('No new dependencies without an ADR', 'AGENTS.md'), pass('No personal data in logs', '.cursor/rules/logging.mdc')],
    jiraKey: 'PAY-1188',
    acceptance: [{ text: 'The connection pool works on pg 9.1', met: true }],
    riskFactors: [{ points: 16, text: 'Major database driver upgrade: connection pooling behaves differently' }],
    context: [{ label: 'PAY-1188', meta: 'In Progress', kind: 'jira' }],
    tokens: 19_000,
    costUsd: 0.01
  },
  'web-checkout#866': {
    summary: 'Rounding is fixed, but with toFixed: Bugbot is right that 1.005 gives 1.00. The reviewer asks for formatMoney().',
    rules: [
      {
        title: 'Amounts are formatted with formatMoney()',
        verdict: 'warn',
        source: 'AGENTS.md · repo level',
        level: 'repo',
        evidence: 'OrderSummary.tsx:41  total.toFixed(2)'
      },
      pass('Payment components load lazily', 'AGENTS.md')
    ],
    jiraKey: 'WEB-861',
    acceptance: [
      { text: 'The summary total matches the charged amount', met: true },
      { text: "Banker's rounding for every currency", met: false, note: 'no test for JPY' }
    ],
    riskFactors: [{ points: 8, text: 'Changes how the amount the customer sees is displayed' }],
    context: [
      { label: 'WEB-861', meta: 'In Review', kind: 'jira' },
      { label: 'Epic WEB-880', meta: '2 of 5', kind: 'epic' }
    ],
    epic: { key: 'WEB-880', title: 'Checkout A/B', done: 2, total: 5 },
    followUps: [
      {
        title: 'Orders over 10 000 skip the fraud check on the summary step',
        body: '`OrderSummary` calls `submitOrder` directly when the amount comes back formatted with a thousands separator: `Number("10 000")` is `NaN`, and `NaN > limit` is false.',
        category: 'bugfix',
        priority: 0,
        where: [{ path: 'src/checkout/OrderSummary.tsx', line: 58 }],
        done: ['Amounts are compared in minor units, never parsed back from display strings', 'A test covers 10 000.00 in EUR and JPY']
      },
      {
        title: 'Summary re-renders on every keystroke in the coupon field',
        body: 'The coupon input lifts its state into `OrderSummary`, so the whole price table re-renders while typing.',
        category: 'optimization',
        priority: 2,
        where: [{ path: 'src/checkout/OrderSummary.tsx', line: 22 }]
      }
    ],
    tokens: 22_000,
    costUsd: 0.02
  },
  'shared-ui#97': {
    summary: 'The loading state is added and has a story. The spinner uses a colour that is not from the tokens.',
    rules: [
      pass('Every component has a Storybook story', 'AGENTS.md'),
      {
        title: 'Colours only from tokens',
        verdict: 'warn',
        source: 'AGENTS.md · repo level',
        level: 'repo',
        evidence: 'Spinner.tsx:9  stroke="#2846a8"'
      }
    ],
    acceptance: [],
    riskFactors: [],
    context: [],
    tokens: 12_000,
    costUsd: 0.01
  }
}

/** Epic membership for PRs that have no assessment yet (Jira is read by the agent). */
export const DEMO_EPICS: Record<string, { key: string; title: string }> = {
  'payments-api#414': { key: 'PAY-1200', title: 'Refunds v2' },
  'web-checkout#871': { key: 'WEB-880', title: 'Checkout A/B' }
}

export function demoChat(prRef: string, now = Date.now()): ChatMessage[] {
  if (prRef !== 'payments-api#413') return []
  const t = (m: number) => new Date(now - m * 60_000).toISOString()
  return [
    {
      id: 'demo-1',
      role: 'agent',
      model: 'composer-2.5',
      createdOn: t(20),
      text: 'The test fails because of the same race Bugbot found on line 88: the lock is released before the transaction commits. Moving to a keys table per ADR-017 closes both findings.'
    },
    // a question about diff lines opens a thread; its follow-up comes later and stays in it
    {
      id: 'demo-l1',
      role: 'user',
      createdOn: t(18),
      text: 'Is the lock released before the transaction commits here?',
      ref: {
        path: 'src/refunds/refund.service.ts',
        side: 'new',
        from: 39,
        to: 41,
        snippet: '+    } finally {\n+      await lock.release()\n+    }'
      }
    },
    {
      id: 'demo-l2',
      role: 'agent',
      model: 'composer-2.5',
      createdOn: t(17),
      text: '`finally` runs once `db.transaction` resolves, so the release waits for the commit. The race is earlier: `findByIdempotencyKey` reads outside the transaction, and a retry that arrives after the lock times out (5 s) sees no row yet.'
    },
    {
      id: 'demo-p1',
      role: 'user',
      createdOn: t(14),
      text: 'Why does this test fail only in integration and not in test:unit?',
      ref: {
        path: 'test:integration',
        side: 'new',
        from: 31,
        to: 32,
        snippet: '  $ pnpm vitest run --project integration\n>   × RefundService › retries with same key 203ms\n>     → expected 1 refund, received 2',
        log: { pipelineId: '{pipe-1873}', stepId: '{step-test-integration}', build: 1873, status: 'failed' }
      }
    },
    {
      id: 'demo-p2',
      role: 'agent',
      model: 'composer-2.5',
      createdOn: t(13),
      text: 'The unit test mocks Redis, so `lock()` never contends. Integration runs two requests against a real Redis and Postgres: the second one waits past the 5 s lock TTL and both insert a refund.'
    },
    {
      id: 'demo-l3',
      role: 'user',
      createdOn: t(13),
      text: 'Would moving the lookup into the transaction be enough?',
      threadId: 'demo-l1'
    },
    {
      id: 'demo-l4',
      role: 'agent',
      model: 'composer-2.5',
      createdOn: t(12),
      threadId: 'demo-l1',
      text: 'Only with a unique index on `idempotency_key`; without it two transactions can still both miss the row. The keys table from ADR-017 gives you that index and lets you drop the Redis lock.'
    },
    { id: 'demo-2', role: 'user', createdOn: t(12), text: 'What is the smallest fix that unblocks the merge?' },
    {
      id: 'demo-3',
      role: 'agent',
      model: 'composer-2.5',
      createdOn: t(11),
      text: 'Claim the idempotency key in a keys table inside the refund transaction, as ADR-017 says, instead of `redis.lock` in `refund.service.ts`. That fixes the failing test and the Bugbot finding. While there, `RefundFailed` should extend `DomainError` for the warning.',
      offers: ['Draft a reply to Bugbot'],
      next: [
        { kind: 'question', text: 'Is the keys table cleaned up anywhere?' },
        { kind: 'task', text: 'Expire idempotency keys after 24 hours', category: 'bugfix', priority: 2 },
        { kind: 'task', text: 'Drop the unused RefundLock type', category: 'style', priority: 3 }
      ]
    }
  ]
}

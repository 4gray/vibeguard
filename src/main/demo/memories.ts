import type { LearnedDraft } from '@shared/domain/memory'
import { memoryKey } from '@shared/domain/memory'
import type { LearnRun } from '@shared/ipc'
import type { Memory, MemoryEvidence } from '@shared/types'
import { WORKSPACE } from './data'

const PAY = `${WORKSPACE}/payments-api`
const WEB = `${WORKSPACE}/web-checkout`

/** What the fake agent "learns" in demo mode, when a demo comment matches. */
export const CANNED_LEARNING: (Omit<LearnedDraft, 'evidence'> & { match: RegExp })[] = [
  { match: /contract test/i, text: 'New endpoints need a contract test in test/contract', kind: 'convention', scope: 'repo', globs: ['src/**/*.controller.ts', 'src/api/**'] },
  { match: /jira key|PAY key/i, text: 'Anna K. asks for the Jira key in every commit message', kind: 'reviewer', scope: 'repo' },
  { match: /storybook|story for/i, text: 'New components need a Storybook story, the empty state included', kind: 'convention', scope: 'repo', globs: ['src/**/*.tsx'] }
]

const ago = (now: number, days: number, hours = 0) => new Date(now - days * 86_400_000 - hours * 3_600_000).toISOString()

function mem(now: number, m: Omit<Memory, 'dedupeKey' | 'createdOn' | 'updatedOn'> & { days: number }): Memory {
  const { days, ...rest } = m
  return {
    ...rest,
    dedupeKey: memoryKey(rest),
    createdOn: ago(now, days),
    updatedOn: ago(now, days)
  }
}

function said(now: number, prId: number, author: string, quote: string, days: number, path?: string, line?: number): MemoryEvidence {
  const repo = prId >= 800 ? 'web-checkout' : 'payments-api'
  return {
    kind: 'comment',
    prKey: `${WORKSPACE}/${repo}#${prId}`,
    prId,
    author,
    quote,
    ...(path ? { path, ...(line ? { line } : {}) } : {}),
    at: ago(now, days)
  }
}

/** The demo memory: three to review, three in use, one rejected. */
export function demoMemories(now = Date.now()): Memory[] {
  return [
    mem(now, {
      id: 'mem-demo-contract',
      scope: 'repo',
      repoId: PAY,
      globs: ['src/**/*.controller.ts', 'src/api/**'],
      kind: 'convention',
      text: 'New endpoints need a contract test in test/contract',
      status: 'proposed',
      source: 'learned',
      evidence: [
        said(now, 413, 'Anna K.', "Fine for now, but let's add a contract test for POST /refunds/:id/cancel in a follow-up.", 0, 'src/refunds/refund.controller.ts', 22),
        said(now, 363, 'Dmitri P.', 'New endpoint without a contract test in test/contract. Please add one.', 5, 'src/api/reports.routes.ts', 1),
        said(now, 360, 'Anna K.', 'Every new route gets a contract test, please.', 2, 'src/api/ledger.routes.ts', 1)
      ],
      uses: 0,
      days: 0
    }),
    mem(now, {
      id: 'mem-demo-jira-key',
      scope: 'repo',
      repoId: PAY,
      kind: 'reviewer',
      text: 'Anna K. asks for the Jira key in every commit message',
      status: 'proposed',
      source: 'learned',
      evidence: [
        said(now, 369, 'Anna K.', 'Commit messages again: PAY key first, please.', 11),
        said(now, 366, 'Anna K.', 'Please put the Jira key in the commit message, the changelog bot needs it.', 8)
      ],
      uses: 0,
      days: 1
    }),
    mem(now, {
      id: 'mem-demo-style-tests',
      scope: 'user',
      globs: ['**/*.test.*', '**/test/**'],
      kind: 'preference',
      text: 'You dismiss style follow-ups in test files',
      status: 'proposed',
      source: 'learned',
      evidence: [
        { kind: 'decision', prKey: `${PAY}#412`, prId: 412, quote: 'Rename the helper in refund.fixtures.ts', path: 'test/refunds/refund.fixtures.ts', at: ago(now, 1) },
        { kind: 'decision', prKey: `${WEB}#866`, prId: 866, quote: 'Sort imports in summary.test.tsx', path: 'src/summary/summary.test.tsx', at: ago(now, 3) },
        { kind: 'decision', prKey: `${PAY}#409`, prId: 409, quote: 'Inline the pool mock', path: 'test/db/pool.test.ts', at: ago(now, 6) }
      ],
      uses: 0,
      days: 1
    }),
    mem(now, {
      id: 'mem-demo-money',
      scope: 'repo',
      repoId: PAY,
      kind: 'convention',
      text: 'Money is always Money, never number',
      status: 'active',
      source: 'user',
      evidence: [{ kind: 'chat', prKey: `${PAY}#413`, prId: 413, quote: 'remember: Money is always Money, never number', at: ago(now, 9) }],
      uses: 9,
      lastUsedOn: ago(now, 0, 2),
      days: 9
    }),
    mem(now, {
      id: 'mem-demo-dod',
      scope: 'repo',
      repoId: PAY,
      jiraProject: 'PAY',
      kind: 'requirement',
      text: 'PAY tickets keep acceptance criteria in a "Definition of done" list',
      status: 'active',
      source: 'learned',
      evidence: [{ kind: 'jira', prKey: `${PAY}#412`, prId: 412, author: 'PAY-1201', quote: 'Definition of done: refund row is created · amount is Money · migration is reversible', at: ago(now, 12) }],
      uses: 4,
      lastUsedOn: ago(now, 2),
      days: 12
    }),
    mem(now, {
      id: 'mem-demo-outbox',
      scope: 'repo',
      repoId: PAY,
      globs: ['src/**/*.events.ts', 'events/**'],
      kind: 'convention',
      text: 'Outbox events have a versioned schema in events/',
      status: 'active',
      source: 'learned',
      evidence: [
        said(now, 401, 'Dmitri P.', 'New event without a schema in events/. Consumers need it.', 22, 'src/refunds/refund.events.ts', 8),
        said(now, 405, 'Anna K.', 'Please add `version: 1` to the event and its schema file.', 14, 'src/payments/payment.events.ts', 15),
        said(now, 410, 'Anna K.', 'Schema for RefundCancelled in events/, same as the others.', 4, 'src/refunds/refund.events.ts', 31)
      ],
      uses: 5,
      lastUsedOn: ago(now, 1),
      days: 20
    }),
    mem(now, {
      id: 'mem-demo-redis',
      scope: 'repo',
      repoId: PAY,
      kind: 'convention',
      text: 'Idempotency uses a Redis lock',
      status: 'archived',
      source: 'learned',
      rejected: true,
      evidence: [said(now, 413, 'Anna K.', 'Why a Redis lock and not a keys table? We have ADR-017.', 0, 'src/refunds/refund.service.ts', 84)],
      uses: 0,
      days: 4
    })
  ]
}

/** payments-api learned once already, after #369 merged; web-checkout never did. */
export function demoLearnRuns(now = Date.now()): LearnRun[] {
  return [{ at: ago(now, 10, 20), repoId: PAY, after: { id: 369, state: 'MERGED' }, proposed: 2 }]
}

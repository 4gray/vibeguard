import type { Assessment, RuleDecision, RuleResult } from '@shared/types'
import type { RuleReply } from '@shared/domain/ruleSuggestions'
import { WORKSPACE } from './data'

const PAY = `${WORKSPACE}/payments-api`

const pass = (title: string, source: string): RuleResult => ({ title, verdict: 'pass', source: `${source} · repo level`, level: 'repo' })
const out = (title: string, source: string): RuleResult => ({ ...pass(title, source), outOfScope: true })

/** Older payments-api PRs: the errors rule keeps warning on wrapped client errors, the flags rule never applies. */
const HISTORY: { id: number; days: number; errors?: string }[] = [
  { id: 398, days: 27 },
  { id: 399, days: 25 },
  { id: 400, days: 24 },
  { id: 401, days: 22, errors: 'clients/psp.client.ts:40  throw new AxiosError(…) passes through' },
  { id: 402, days: 20 },
  { id: 403, days: 18, errors: 'clients/bank.client.ts:18  rethrows the pg error as is' },
  { id: 404, days: 16 },
  { id: 405, days: 14, errors: 'clients/fx.client.ts:52  AxiosError reaches the service' },
  { id: 406, days: 11, errors: 'refund.service.ts:61  throw new Error("refund failed")' },
  { id: 407, days: 9 },
  { id: 408, days: 6, errors: 'clients/psp.client.ts:77  timeout error is not wrapped' },
  { id: 410, days: 4 }
]

/** Their latest assessments, for rule statistics; no PR in the demo lists shows them. */
export function demoRuleHistory(now = Date.now()): Assessment[] {
  return HISTORY.map(({ id, days, errors }) => ({
    prKey: `${PAY}#${id}`,
    commit: `${id}`.padEnd(40, '0'),
    model: 'grok-4.20',
    createdOn: new Date(now - days * 86_400_000).toISOString(),
    summary: '',
    rules: [
      errors ? { title: 'Domain errors extend DomainError', verdict: 'warn', source: '.agents/rules/errors.md · repo level', level: 'repo', evidence: errors } : pass('Domain errors extend DomainError', '.agents/rules/errors.md'),
      pass('Money is stored in minor units, never as float', '.cursor/rules/money.mdc'),
      pass('External calls only through clients from src/clients', '.cursor/rules/clients.mdc'),
      pass('Every public service function has a unit test', 'AGENTS.md'),
      pass('Service functions are covered by unit tests', '.agents/rules/tests.md'),
      out('Feature flags via LaunchDarkly', '.cursor/rules/flags.mdc'),
      out('Migrations are additive only', '.cursor/rules/db.mdc')
    ],
    acceptance: [],
    riskFactors: [],
    context: [],
    tokens: 21_000,
    costUsd: 0.012
  }))
}

/** "Not relevant" on four of the errors warnings: all of them wrapped client errors but one. */
export function demoRuleDecisions(now = Date.now()): RuleDecision[] {
  return HISTORY.filter((h) => h.errors && h.id !== 406).map((h) => ({
    prKey: `${PAY}#${h.id}`,
    prId: h.id,
    rule: 'Domain errors extend DomainError',
    verdict: 'warn' as const,
    evidence: h.errors as string,
    at: new Date(now - h.days * 86_400_000 + 3_600_000).toISOString()
  }))
}

/** What the demo agent writes for the demo suggestions. */
export const CANNED_RULE_WORDING: Record<string, Omit<RuleReply, never>> = {
  'sharpen|Domain errors extend DomainError': {
    changes: [
      {
        path: '.agents/rules/errors.md',
        content: [
          '# Domain errors extend DomainError',
          '',
          'Errors thrown by our services extend DomainError, so the HTTP handler turns them into a 4xx with a code, not a 500.',
          '',
          'Errors from third-party libraries (axios, pg, the PSP SDK) are wrapped once, in the client under `src/clients/`, into a DomainError subclass. Code outside `src/clients/` does not see them, and a client passing one through is the only thing to flag.',
          ''
        ].join('\n')
      }
    ],
    summary: 'Says that third-party errors are wrapped in the client, so only a client that passes one through is flagged.'
  },
  'merge|Every public service function has a unit test': {
    changes: [{ path: '.agents/rules/tests.md', content: null }],
    summary: 'Keeps the AGENTS.md line and removes .agents/rules/tests.md, which says the same.'
  }
}

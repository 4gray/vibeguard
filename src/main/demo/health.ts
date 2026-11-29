// Demo git facts for the free health checks: the fixtures are not git clones, so the facts are
// canned here, relative to "now". Pipelines, Bugbot and Jira come from the other demo data.
import type { RepoFacts } from '@shared/domain/health'
import { WORKSPACE } from './data'

const DAY = 86_400_000
const ago = (now: number, days: number) => new Date(now - days * DAY).toISOString()

type FileSpec = [path: string, churn: number, lines: number]

function facts(now: number, head: string, specs: FileSpec[], extra: Partial<RepoFacts> = {}): RepoFacts {
  const churn: Record<string, number> = {}
  for (const [p, c] of specs) if (c) churn[p] = c
  return {
    head,
    files: specs.map(([path, c, lines]) => ({ path, ...(c ? { lines } : {}) })),
    churn,
    envFiles: [],
    secrets: [],
    todos: [],
    ...extra
  }
}

export function demoRepoFacts(repoId: string, now = Date.now()): RepoFacts | null {
  switch (repoId) {
    case `${WORKSPACE}/payments-api`:
      return facts(
        now,
        '7c41e09a52b4d1f0c3e8a9b6d2f417c05e3a9b11',
        [
          ['src/refunds/refund.service.ts', 41, 412],
          ['src/refunds/refund.service.test.ts', 22, 380],
          ['src/payments/charge.ts', 31, 288],
          ['src/payments/charge.test.ts', 12, 240],
          ['src/payouts/batch.ts', 25, 236],
          ['src/payouts/fees.ts', 9, 118],
          ['src/webhooks/psp.controller.ts', 19, 164],
          ['src/webhooks/psp.controller.test.ts', 6, 120],
          ['src/statements/export.ts', 13, 198],
          ['src/refunds/refund.webhook.ts', 8, 96],
          ['src/refunds/refund.errors.ts', 4, 40],
          ['src/shared/domain-error.ts', 1, 20],
          ['scripts/payouts/backfill.py', 5, 140],
          ['scripts/payouts/reconcile.py', 3, 210],
          ['migrations/0042_refund_keys.sql', 1, 18],
          ['deploy/staging.env', 2, 14],
          ['pnpm-lock.yaml', 30, 9000],
          ['README.md', 4, 120],
          ['AGENTS.md', 2, 60]
        ],
        {
          envFiles: [{ path: 'deploy/staging.env', commit: 'b81c2e04d9a7f3c1e6d5a2b0c9f8e7d6a5b4c3d2', at: ago(now, 23) }],
          todos: [
            { path: 'src/payments/charge.ts', line: 57, text: 'TODO: drop the legacy PSP fallback once all merchants are migrated', at: ago(now, 410) },
            { path: 'src/payouts/batch.ts', line: 133, text: 'FIXME: batch size is hardcoded to 500', at: ago(now, 260) },
            { path: 'src/refunds/refund.service.ts', line: 18, text: 'TODO: idempotency keys table', at: ago(now, 21) }
          ]
        }
      )
    case `${WORKSPACE}/web-checkout`:
      return facts(now, '3f9a1c27e8b04d65a1c3e5f7092b4d6e8a0c1e35', [
        ['src/checkout/OrderSummary.tsx', 14, 220],
        ['src/checkout/OrderSummary.test.tsx', 6, 140],
        ['src/checkout/CouponField.tsx', 9, 160],
        ['src/lib/money.ts', 5, 80],
        ['src/lib/money.test.ts', 3, 60],
        ['src/wallet/WalletButtons.tsx', 7, 190]
      ])
    case `${WORKSPACE}/shared-ui`:
      return facts(now, 'c0ffee12a9b84d7e6f5a4b3c2d1e0f9a8b7c6d5e', [
        ['src/Spinner.tsx', 3, 40],
        ['src/tokens.ts', 6, 120],
        ['src/Table.tsx', 4, 210],
        ['src/Table.test.tsx', 2, 90]
      ])
    default:
      return null
  }
}

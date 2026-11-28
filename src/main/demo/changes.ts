import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** A canned edit for demo mode: what the fake agent does to the scratch copy. */
interface CannedChange {
  summary: string
  /** revision summary, for "ask for changes" */
  revised?: string
  apply(cwd: string, revision: number): Promise<void>
}

async function edit(cwd: string, file: string, fn: (s: string) => string): Promise<void> {
  const p = join(cwd, file)
  await writeFile(p, fn(await readFile(p, 'utf8')))
}

async function create(cwd: string, file: string, text: string): Promise<void> {
  const p = join(cwd, file)
  await mkdir(dirname(p), { recursive: true })
  await writeFile(p, text)
}

const KEYS_REPO = `import type { Tx } from '../db'

/**
 * Idempotency per ADR-017: a unique row per key, written in the same transaction as the
 * refund, so a repeated request finds the first result instead of racing a lock.
 */
export class IdempotencyKeys {
  async claim(tx: Tx, key: string): Promise<{ refundId: string | null }> {
    const row = await tx.idempotencyKeys.insertOrGet({ key, createdAt: new Date().toISOString() })
    return { refundId: row.refundId ?? null }
  }

  async complete(tx: Tx, key: string, refundId: string): Promise<void> {
    await tx.idempotencyKeys.update({ key }, { refundId })
  }
}
`

const refundService = (log: boolean): string => `import type { Db } from '../db'
${log ? "import type { Logger } from '../log'\n" : ''}import type { PaymentsClient } from '../clients/payments'
import { IdempotencyKeys } from './idempotency.repository'
import { RefundExceedsPayment, RefundFailed } from './refund.errors'
import type { Refund, RefundRequest } from './refund.model'

export class RefundService {
  constructor(
    private readonly db: Db,
    private readonly payments: PaymentsClient,
${log ? '    private readonly log: Logger,\n' : ''}    private readonly keys = new IdempotencyKeys()
  ) {}

  async create(req: RefundRequest): Promise<Refund> {
    const payment = await this.payments.get(req.paymentId)

    return this.db.transaction(async (tx) => {
      const claimed = await this.keys.claim(tx, req.idempotencyKey)
      if (claimed.refundId) return tx.refunds.get(claimed.refundId)
${log ? "      this.log.debug('refund key claimed', { key: req.idempotencyKey, paymentId: req.paymentId })\n" : ''}
      const refunded = await tx.refunds.sumForPayment(req.paymentId)
      if (refunded + req.amountMinor > payment.amountMinor) {
        throw new RefundExceedsPayment(req.paymentId)
      }

      const refund = await tx.refunds.insert({
        paymentId: req.paymentId,
        amountMinor: req.amountMinor,
        currency: payment.currency,
        idempotencyKey: req.idempotencyKey,
        createdAt: new Date().toISOString()
      })
      await this.keys.complete(tx, req.idempotencyKey, refund.id)
      const ok = await this.payments.refund(payment.id, req.amountMinor)
      if (!ok) throw new RefundFailed('provider declined')
      return refund
    })
  }
}
`

export const CANNED_CHANGES: Record<string, CannedChange> = {
  'payments-api#413': {
    summary:
      'Replaced the Redis lock in `RefundService.create` with an idempotency keys table claimed inside the refund transaction (ADR-017), and made the refund errors extend `DomainError`.',
    revised: 'Also logged the claimed key at debug level, without the payment amount, so repeated requests are visible in traces.',
    async apply(cwd, revision) {
      await create(cwd, 'src/refunds/idempotency.repository.ts', KEYS_REPO)
      await create(cwd, 'src/refunds/refund.service.ts', refundService(revision > 1))
      await edit(cwd, 'src/refunds/refund.errors.ts', (s) =>
        s.startsWith('import')
          ? s
          : `import { DomainError } from '../shared/domain-error'\n\n` +
            s
              .replace('export class RefundExceedsPayment extends Error {', "export class RefundExceedsPayment extends DomainError {\n  readonly code = 'refund_exceeds_payment'\n  readonly status = 422")
              .replace('export class RefundFailed extends Error {', "export class RefundFailed extends DomainError {\n  readonly code = 'refund_failed'\n  readonly status = 409")
      )
    }
  },
  'web-checkout#866': {
    summary: 'Switched `OrderSummary` from `toFixed(2)` to `formatMoney()`, which rounds per currency, so 1.005 no longer shows as 1.00.',
    revised: 'Also kept the amounts in minor units until formatting, so no float division happens before rounding.',
    async apply(cwd) {
      await edit(cwd, 'src/checkout/OrderSummary.tsx', (s) =>
        s
          .replace("import type { Order } from '../types'", "import { formatMoney } from '../lib/money'\nimport type { Order } from '../types'")
          .replace('  const total = (subtotal + order.shippingMinor - order.discountMinor) / 100', '  const total = subtotal + order.shippingMinor - order.discountMinor')
          .replace('<dd>{(subtotal / 100).toFixed(2)} {order.currency}</dd>', '<dd>{formatMoney(subtotal, order.currency)}</dd>')
          .replace('<dd>{(order.shippingMinor / 100).toFixed(2)} {order.currency}</dd>', '<dd>{formatMoney(order.shippingMinor, order.currency)}</dd>')
          .replace('<dd className="total">{total.toFixed(2)} {order.currency}</dd>', '<dd className="total">{formatMoney(total, order.currency)}</dd>')
      )
    }
  },
  'shared-ui#97': {
    summary: 'The spinner now takes its stroke from `color.accent` in the tokens instead of a hard-coded `#2846a8`.',
    async apply(cwd) {
      await edit(cwd, 'src/Spinner.tsx', (s) =>
        `import { color } from './tokens'\n\n` + s.replace('stroke="#2846a8"', 'stroke={color.accent}')
      )
    }
  }
}

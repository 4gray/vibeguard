import type { Db } from '../db'
import type { Redis } from '../clients/redis'
import type { PaymentsClient } from '../clients/payments'
import { RefundExceedsPayment, RefundFailed } from './refund.errors'
import type { Refund, RefundRequest } from './refund.model'

export class RefundService {
  constructor(
    private readonly db: Db,
    private readonly redis: Redis,
    private readonly payments: PaymentsClient
  ) {}

  async create(req: RefundRequest): Promise<Refund> {
    const key = `refund:${req.idempotencyKey}`
    const lock = await this.redis.lock(key, 5000)
    try {
      const existing = await this.db.refunds.findByIdempotencyKey(req.idempotencyKey)
      if (existing) return existing

      const payment = await this.payments.get(req.paymentId)
      const refunded = await this.db.refunds.sumForPayment(req.paymentId)
      if (refunded + req.amountMinor > payment.amountMinor) {
        throw new RefundExceedsPayment(req.paymentId)
      }

      return await this.db.transaction(async (tx) => {
        const refund = await tx.refunds.insert({
          paymentId: req.paymentId,
          amountMinor: req.amountMinor,
          currency: payment.currency,
          idempotencyKey: req.idempotencyKey,
          createdAt: new Date().toISOString()
        })
        const ok = await this.payments.refund(payment.id, req.amountMinor)
        if (!ok) throw new RefundFailed('provider declined')
        return refund
      })
    } finally {
      await lock.release()
    }
  }
}

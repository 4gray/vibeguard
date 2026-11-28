export class RefundExceedsPayment extends Error {
  constructor(readonly paymentId: string) {
    super(`Refund exceeds the amount of payment ${paymentId}`)
  }
}

export class RefundFailed extends Error {
  constructor(readonly reason: string) {
    super(`Refund failed: ${reason}`)
  }
}

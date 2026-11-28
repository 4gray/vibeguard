import type { Order } from '../types'

export function OrderSummary({ order }: { order: Order }) {
  const subtotal = order.items.reduce((sum, i) => sum + i.priceMinor * i.qty, 0)
  const total = (subtotal + order.shippingMinor - order.discountMinor) / 100

  return (
    <section className="summary">
      <dl>
        <dt>Subtotal</dt>
        <dd>{(subtotal / 100).toFixed(2)} {order.currency}</dd>
        <dt>Shipping</dt>
        <dd>{(order.shippingMinor / 100).toFixed(2)} {order.currency}</dd>
        <dt>Total</dt>
        <dd className="total">{total.toFixed(2)} {order.currency}</dd>
      </dl>
    </section>
  )
}

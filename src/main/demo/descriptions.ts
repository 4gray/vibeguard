// Longer PR descriptions for the demo, written the way Bitbucket stores them (Markdown),
// and the summaries the fake agent "makes" from them.
import type { UiLanguage } from '@shared/types'

export const DEMO_DESCRIPTIONS: Record<string, string> = {
  'payments-api#413': [
    'PAY-1202. Step 2 of `plans/refunds-v2.md`: the refund service on top of the model from #412.',
    '',
    '## What changes',
    '',
    '* `RefundService.create()` validates the amount against what is left to refund on the payment and stores the refund in one transaction.',
    '* Idempotency by key: a repeated request with the same `Idempotency-Key` returns the first refund instead of creating a second one. Keys live 24 h in `refund_idempotency`.',
    '* Emits `RefundCreated` through the outbox, so the ledger and notifications pick it up after commit.',
    '',
    '## Why',
    '',
    'Support retries refunds by hand when the provider times out, and today that can refund twice. See the incident review linked in [PAY-1180](https://acme.atlassian.net/browse/PAY-1180).',
    '',
    '## How to test',
    '',
    '1. `pnpm test src/refunds`',
    '2. Create a refund twice with the same key: the second call returns the same id and HTTP 200.',
    '',
    '## Notes for reviewers',
    '',
    '* No endpoints yet; those come in #414.',
    '* The migration for `refund_idempotency` is in #412, so merge in stack order.',
    '* Provider calls are still stubbed; the real client lands with PAY-1210.'
  ].join('\n'),
  'payments-api#414': [
    'PAY-1203. Step 3 of `plans/refunds-v2.md`.',
    '',
    'Adds `POST /payments/:id/refunds` and `GET /refunds/:id` on top of the service from #413. Both require the `refunds:write` / `refunds:read` scopes.',
    '',
    'The POST handler reads `Idempotency-Key` from the header and rejects requests without one with 400.'
  ].join('\n'),
  'web-checkout#866': [
    'WEB-861',
    '',
    'Order totals were rounded per line and then summed, so a basket of three 0.335 items showed 1.02 instead of 1.01. Now we sum in minor units and round once, with the currency’s own exponent (JPY has none).',
    '',
    'Screens touched: order summary, payment step, confirmation e-mail preview.'
  ].join('\n')
}

export const CANNED_SUMMARIES: Record<string, Record<UiLanguage, string>> = {
  'payments-api#413': {
    en: [
      '- Adds `RefundService.create()`: checks the amount against what is left to refund and saves the refund in one transaction.',
      '- Repeated requests with the same `Idempotency-Key` return the first refund, so manual retries no longer refund twice.',
      '- Emits `RefundCreated` via the outbox for the ledger and notifications.',
      '- No endpoints yet (#414); merge after #412, which has the `refund_idempotency` migration.'
    ].join('\n'),
    ru: [
      '- Добавляет `RefundService.create()`: сверяет сумму с остатком к возврату и сохраняет возврат в одной транзакции.',
      '- Повторный запрос с тем же `Idempotency-Key` возвращает первый возврат, так что ручные повторы больше не возвращают деньги дважды.',
      '- Публикует `RefundCreated` через outbox для леджера и уведомлений.',
      '- Эндпоинтов пока нет (#414); мержить после #412, где миграция `refund_idempotency`.'
    ].join('\n')
  }
}

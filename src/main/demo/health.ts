// Demo git facts for the free health checks: the fixtures are not git clones, so the facts are
// canned here, relative to "now". Pipelines, Bugbot and Jira come from the other demo data.
import type { RepoFacts } from '@shared/domain/health'
import type { ScanFinding, ScanSuggestion } from '@shared/domain/healthScan'
import type { UiLanguage } from '@shared/types'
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

// ---------- the demo agent's scans ----------

type L = { en: string; ru: string }
interface CannedFinding extends Omit<ScanFinding, 'title' | 'body' | 'done'> {
  title: L
  body: L
  done: L[]
}
interface CannedSuggestion extends Omit<ScanSuggestion, 'title' | 'why'> {
  title: L
  why: L
}

const QUICK: CannedFinding[] = [
  {
    lens: 'security', category: 'security', priority: 0, effort: 'hour', impact: 'high', confidence: 'high',
    title: { en: 'PSP webhook is accepted without a signature check', ru: 'Вебхук PSP принимается без проверки подписи' },
    body: {
      en: 'The controller parses the body and updates the payment before it verifies the `X-PSP-Signature` header. Anyone who knows the URL can mark a payment as paid.',
      ru: 'Контроллер разбирает тело и обновляет платёж до проверки заголовка `X-PSP-Signature`. Любой, кто знает URL, может отметить платёж оплаченным.'
    },
    where: [{ path: 'src/webhooks/psp.controller.ts', line: 22, endLine: 31 }],
    done: [{ en: 'A request with a wrong signature gets 401 and changes nothing', ru: 'Запрос с неверной подписью получает 401 и ничего не меняет' }]
  },
  {
    lens: 'bug', category: 'bugfix', priority: 0, effort: 'day', impact: 'high', confidence: 'high',
    title: { en: 'Double refund when a retry follows a DB timeout', ru: 'Двойной возврат при повторе после таймаута БД' },
    body: {
      en: 'The Redis lock expires after 5 s while the transaction can still commit; a retry then finds no row and refunds again. Bugbot flagged the same race in #398 and #413.',
      ru: 'Блокировка в Redis истекает через 5 с, а транзакция ещё может закоммититься; повтор не находит строку и возвращает деньги второй раз. Bugbot отмечал ту же гонку в #398 и #413.'
    },
    where: [{ path: 'src/refunds/refund.service.ts', line: 84, endLine: 131 }],
    done: [{ en: 'Two concurrent refunds with one key create one refund', ru: 'Два одновременных возврата с одним ключом создают один возврат' }]
  },
  {
    lens: 'security', category: 'security', priority: 1, effort: 'hour', impact: 'high', confidence: 'high',
    title: { en: 'Charge log line contains the full card number', ru: 'В лог списания попадает полный номер карты' },
    body: {
      en: '`logger.info` gets the whole charge request, PAN included. The logging rule asks for masked card data.',
      ru: '`logger.info` получает весь запрос списания вместе с PAN. Правило про логи требует маскировать данные карты.'
    },
    where: [{ path: 'src/payments/charge.ts', line: 40 }],
    done: [{ en: 'Logs show only the last four digits', ru: 'В логах только последние четыре цифры' }]
  },
  {
    lens: 'improvement', category: 'optimization', priority: 2, effort: 'hour', impact: 'medium', confidence: 'medium',
    title: { en: 'N+1 query in the statement export', ru: 'N+1 запрос при выгрузке выписки' },
    body: {
      en: 'Each statement line loads its payment separately; a month for a big merchant is ~40k queries. One join or an `IN` query does it.',
      ru: 'Каждая строка выписки отдельно загружает свой платёж; месяц крупного мерчанта даёт ~40 тыс. запросов. Хватит одного join или запроса с `IN`.'
    },
    where: [{ path: 'src/statements/export.ts', line: 57 }],
    done: [{ en: 'The export runs a constant number of queries', ru: 'Выгрузка делает постоянное число запросов' }]
  },
  {
    lens: 'quick-win', category: 'refactor', priority: 3, effort: 'hour', impact: 'low', confidence: 'medium',
    title: { en: 'Fee rounding is written twice', ru: 'Округление комиссии написано дважды' },
    body: {
      en: '`fees.ts` and `batch.ts` round fees on their own, one with banker\'s rounding. Use the Money helper in both.',
      ru: '`fees.ts` и `batch.ts` округляют комиссию каждый по-своему, один из них банковским округлением. Возьмите хелпер Money в обоих.'
    },
    where: [{ path: 'src/payouts/fees.ts', line: 12 }],
    done: [{ en: 'One rounding function, covered by a test', ru: 'Одна функция округления, покрытая тестом' }]
  },
  {
    lens: 'bug', category: 'bugfix', priority: 2, effort: 'day', impact: 'medium', confidence: 'low',
    title: { en: 'Settlement cutoff may use the server time zone', ru: 'Время отсечки расчётов может зависеть от часового пояса сервера' },
    body: {
      en: '`new Date().setHours(23, 0)` reads like a UTC cutoff but runs in local time. Not confirmed: the container may run in UTC.',
      ru: '`new Date().setHours(23, 0)` выглядит как отсечка в UTC, но работает в локальном времени. Не подтверждено: контейнер может работать в UTC.'
    },
    where: [{ path: 'src/payouts/batch.ts', line: 88 }],
    done: [{ en: 'The cutoff is computed in UTC explicitly', ru: 'Отсечка явно считается в UTC' }]
  }
]

const DEEPER: CannedSuggestion[] = [
  {
    lens: 'security', files: ['src/webhooks/**'],
    title: { en: 'Signature checks on every webhook', ru: 'Проверка подписи во всех вебхуках' },
    why: { en: 'psp.controller.ts skips it; the other handlers in webhooks/ were copied from it.', ru: 'psp.controller.ts её пропускает, а остальные обработчики в webhooks/ скопированы с него.' }
  },
  {
    lens: 'bug', files: ['src/payouts/**'],
    title: { en: 'Transactions around money writes in payouts/', ru: 'Транзакции вокруг записей денег в payouts/' },
    why: { en: 'batch.ts writes ledger rows and payout rows in two separate calls.', ru: 'batch.ts пишет строки ledger и выплаты двумя отдельными вызовами.' }
  },
  {
    lens: 'security', files: ['src/**/*.logger.ts', 'src/payments/**'],
    title: { en: 'Personal data in logs across services', ru: 'Персональные данные в логах по всем сервисам' },
    why: { en: 'The charge logger leaks the PAN; the same logger is used in four places.', ru: 'Логгер списаний отдаёт PAN, а этот логгер используется ещё в четырёх местах.' }
  }
]

/** what each suggested scan "finds" in the demo, by the suggestion's English title */
const FOCUSED: Record<string, CannedFinding[]> = {
  'Signature checks on every webhook': [
    {
      lens: 'security', category: 'security', priority: 1, effort: 'hour', impact: 'high', confidence: 'high',
      title: { en: 'Chargeback webhook compares signatures with ===', ru: 'Вебхук чарджбэков сравнивает подписи через ===' },
      body: { en: 'A plain string compare leaks timing; use `timingSafeEqual`.', ru: 'Обычное сравнение строк выдаёт тайминг; нужен `timingSafeEqual`.' },
      where: [{ path: 'src/webhooks/chargeback.controller.ts', line: 18 }],
      done: [{ en: 'Signatures are compared in constant time', ru: 'Подписи сравниваются за постоянное время' }]
    }
  ],
  'Transactions around money writes in payouts/': [
    {
      lens: 'bug', category: 'bugfix', priority: 1, effort: 'day', impact: 'high', confidence: 'medium',
      title: { en: 'Payout and ledger rows are written outside one transaction', ru: 'Выплата и строки ledger пишутся не в одной транзакции' },
      body: { en: 'A crash between the two writes leaves a payout without ledger entries.', ru: 'Падение между двумя записями оставляет выплату без проводок.' },
      where: [{ path: 'src/payouts/batch.ts', line: 140, endLine: 162 }],
      done: [{ en: 'Both writes run in `db.transaction`', ru: 'Обе записи идут в `db.transaction`' }]
    }
  ],
  'Personal data in logs across services': []
}

const lang = (l: L, language: UiLanguage) => l[language]
const toScan = (f: CannedFinding, language: UiLanguage): ScanFinding => ({ ...f, title: lang(f.title, language), body: lang(f.body, language), done: f.done.map((d) => lang(d, language)) })

/** The demo agent's answer for a scan: quick, changes since the last one, or one suggested focus. */
export function cannedScan(repoId: string, input: { files: string[]; focus?: { title: string }; suggest: boolean; language: UiLanguage }): { findings: ScanFinding[]; deeper: ScanSuggestion[] } {
  if (repoId !== `${WORKSPACE}/payments-api`) return { findings: [], deeper: [] }
  if (input.focus) {
    const en = DEEPER.find((d) => d.title.en === input.focus?.title || d.title.ru === input.focus?.title)?.title.en ?? ''
    return { findings: (FOCUSED[en] ?? []).map((f) => toScan(f, input.language)), deeper: [] }
  }
  const files = new Set(input.files)
  const findings = QUICK.filter((f) => f.where.some((w) => files.has(w.path))).map((f) => toScan(f, input.language))
  const deeper = input.suggest ? DEEPER.map((d) => ({ ...d, title: lang(d.title, input.language), why: lang(d.why, input.language) })) : []
  return { findings, deeper }
}

/** files changed in main since the demo's last scan */
export const DEMO_CHANGED_FILES = ['src/payouts/fees.ts', 'src/payouts/batch.ts', 'src/statements/export.ts', 'src/refunds/refund.errors.ts']

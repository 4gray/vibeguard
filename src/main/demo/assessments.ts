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
      'Интеграционный тест падает, и он же подтверждает гонку, которую отметил Bugbot. Правило ADR-017 нарушено в том же месте.',
    rules: [
      {
        title: 'Идемпотентность через таблицу ключей, не через Redis-lock',
        verdict: 'fail',
        source: 'ADR-017 · Confluence · уровень компании',
        level: 'company',
        evidence: 'refund.service.ts:84  redis.lock(key, 5000)'
      },
      {
        title: 'Доменные ошибки наследуют DomainError',
        verdict: 'warn',
        source: '.agents/rules/errors.md · уровень репо',
        level: 'repo',
        evidence: 'refund.errors.ts:12  class RefundFailed extends Error'
      },
      pass('Миграции только аддитивные', '.cursor/rules/db.mdc'),
      pass('Публичные эндпоинты покрыты контрактными тестами', 'Payments guidelines · уровень команды', 'team'),
      pass('Деньги храним в минорных единицах, не во float', '.cursor/rules/money.mdc'),
      pass('Логи без персональных данных', '.cursor/rules/logging.mdc'),
      pass('Внешние вызовы только через клиентов из src/clients', '.cursor/rules/clients.mdc'),
      pass('Refund всегда ссылается на исходный платёж', 'src/refunds/AGENTS.md'),
      pass('Время только в UTC', '.agents/rules/time.md')
    ],
    jiraKey: 'PAY-1202',
    acceptance: [
      { text: 'Повторный запрос с тем же ключом не создаёт второй refund', met: true },
      { text: 'Частичный refund не превышает сумму платежа', met: true },
      { text: 'Событие RefundCreated публикуется в outbox', met: false, note: 'в диффе не найдено' }
    ],
    riskFactors: [],
    context: [
      { label: 'PAY-1202', meta: 'In Review', kind: 'jira' },
      { label: 'Эпик PAY-1200', meta: '4 из 7', kind: 'epic' },
      { label: 'ADR-017 · Идемпотентность', kind: 'doc' },
      { label: 'Payments guidelines', kind: 'doc' }
    ],
    epic: { key: 'PAY-1200', title: 'Refunds v2', done: 4, total: 7 },
    tokens: 41_000,
    costUsd: 0.03
  },
  'payments-api#412': {
    summary: 'Модель и миграция соответствуют плану. Миграция аддитивная, тесты на модель есть.',
    rules: [
      pass('Миграции только аддитивные', '.cursor/rules/db.mdc'),
      pass('Деньги храним в минорных единицах, не во float', '.cursor/rules/money.mdc'),
      pass('Refund всегда ссылается на исходный платёж', 'src/refunds/AGENTS.md'),
      pass('Время только в UTC', '.agents/rules/time.md'),
      pass('Каждая публичная функция сервиса покрыта unit-тестом', 'AGENTS.md')
    ],
    jiraKey: 'PAY-1201',
    acceptance: [
      { text: 'Таблица refunds создаётся миграцией без изменения payments', met: true },
      { text: 'Сумма refund хранится в минорных единицах', met: true }
    ],
    riskFactors: [],
    context: [
      { label: 'PAY-1201', meta: 'In Review', kind: 'jira' },
      { label: 'Эпик PAY-1200', meta: '4 из 7', kind: 'epic' }
    ],
    epic: { key: 'PAY-1200', title: 'Refunds v2', done: 4, total: 7 },
    tokens: 28_000,
    costUsd: 0.02
  },
  'payments-api#409': {
    summary: 'Обновление драйвера без изменений API. Конфликт в lock-файле нужно разрешить ребейзом на main.',
    rules: [pass('Не добавлять зависимости без ADR', 'AGENTS.md'), pass('Логи без персональных данных', '.cursor/rules/logging.mdc')],
    jiraKey: 'PAY-1188',
    acceptance: [{ text: 'Пул соединений работает на pg 9.1', met: true }],
    riskFactors: [{ points: 16, text: 'Мажорное обновление драйвера БД: меняется работа пула соединений' }],
    context: [{ label: 'PAY-1188', meta: 'In Progress', kind: 'jira' }],
    tokens: 19_000,
    costUsd: 0.01
  },
  'web-checkout#866': {
    summary: 'Округление исправлено, но через toFixed: Bugbot прав, 1.005 даст 1.00. Ревьюер просит formatMoney().',
    rules: [
      {
        title: 'Суммы форматируем через formatMoney()',
        verdict: 'warn',
        source: 'AGENTS.md · уровень репо',
        level: 'repo',
        evidence: 'OrderSummary.tsx:41  total.toFixed(2)'
      },
      pass('Компоненты оплаты грузятся лениво', 'AGENTS.md')
    ],
    jiraKey: 'WEB-861',
    acceptance: [
      { text: 'Итог в сводке совпадает с суммой списания', met: true },
      { text: 'Округление банковское для всех валют', met: false, note: 'нет теста для JPY' }
    ],
    riskFactors: [{ points: 8, text: 'Меняет отображение суммы, которую видит покупатель' }],
    context: [
      { label: 'WEB-861', meta: 'In Review', kind: 'jira' },
      { label: 'Эпик WEB-880', meta: '2 из 5', kind: 'epic' }
    ],
    epic: { key: 'WEB-880', title: 'Checkout A/B', done: 2, total: 5 },
    tokens: 22_000,
    costUsd: 0.02
  },
  'shared-ui#97': {
    summary: 'Состояние загрузки добавлено, story есть. Spinner использует цвет не из токенов.',
    rules: [
      pass('Каждый компонент имеет story в Storybook', 'AGENTS.md'),
      {
        title: 'Цвета только из токенов',
        verdict: 'warn',
        source: 'AGENTS.md · уровень репо',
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
      text: 'Тест падает из-за той же гонки, что нашёл Bugbot в строке 88: lock снимается до коммита транзакции. Переход на таблицу ключей по ADR-017 закрывает оба замечания.'
    },
    { id: 'demo-2', role: 'user', createdOn: t(12), text: 'А outbox по критериям — это в этом PR или в #414?' },
    {
      id: 'demo-3',
      role: 'agent',
      model: 'composer-2.5',
      createdOn: t(11),
      text: 'По `plans/refunds-v2.md` outbox входит в шаг 2, то есть в этот PR. В #414 его тоже нет, так что критерий сейчас не закрыт ни одним PR стека.',
      offers: ['Предложить патч в worktree', 'Черновик ответа Bugbot']
    }
  ]
}

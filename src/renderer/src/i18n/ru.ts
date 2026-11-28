// All user-visible strings. To add English, copy this file to en.ts with the same shape
// and switch the export in i18n/index.ts.
import type { GateId, RiskLevel, Severity } from '@shared/types'

/** Russian plural: one (1, 21), few (2–4, 22–24), many (0, 5–20, 25…). */
export function plural(n: number, one: string, few: string, many: string): string {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

const blockers = (n: number) => `${n} ${plural(n, 'блокер', 'блокера', 'блокеров')}`

export const ru = {
  app: 'VibeGuard',
  search: 'PR, тикет или ветка',
  modelsReview: 'Оценка',
  modelsChat: 'Чат',
  settingsTitle: 'Настройки',
  demoBadge: 'демо',

  rail: {
    work: 'Работа',
    mine: 'Мои PR',
    review: 'Ждут моего ревью',
    blocking: 'Блокирует меня',
    repos: 'Репозитории',
    epics: 'Эпики',
    updatedAt: 'Обновлено в',
    today: 'Сегодня',
    tokensWord: 'токенов',
    myPrs: 'Мои PR',
    prContext: 'Контекст этого PR',
    worktree: 'Worktree',
    head: 'HEAD',
    addRepo: 'Добавить репозиторий',
    account: 'Аккаунт',
    connections: 'Подключения',
    modelsBudget: 'Модели и бюджет',
    companyRules: 'Правила компании',
    phase2: 'фаза 2'
  },

  list: {
    titles: {
      mine: 'Мои pull requests',
      review: 'Ждут моего ревью',
      blocking: 'Блокирует меня'
    },
    tabs: { OPEN: 'Открытые', MERGED: 'Смерженные', DECLINED: 'Отклонённые' },
    sort: { readiness: 'Сортировка: готовность', updated: 'Сортировка: обновление' },
    assessChanged: (n: number) => `Оценить изменённые (${n})`,
    assessing: 'Оцениваю…',
    refresh: 'Обновить',
    cols: {
      pr: 'Pull request',
      readiness: 'Готовность',
      risk: 'Риск',
      pipeline: 'Pipeline',
      review: 'Ревью',
      bugbot: 'Bugbot',
      jira: 'Jira',
      updated: 'Обновлён'
    },
    stack: (title: string) => `Стек ${title}`,
    stackCount: (n: number) => `${n} PR`,
    plan: 'план',
    singles: 'Отдельные PR',
    legend: 'Готовность, по порядку: pipeline · ревью · Bugbot · правила репо · мерж без конфликтов',
    legendColour: 'Цвет только у того, что требует действия',
    noTicket: 'нет тикета',
    merged: 'Смержен',
    declined: 'Отклонён',
    draft: 'черновик',
    empty: 'Здесь пусто',
    emptyFiltered: 'Ничего не нашлось',
    noRepos: 'Добавьте репозиторий, чтобы увидеть свои PR.',
    notConfigured: 'Подключите Bitbucket Cloud: email и API-токен Atlassian.',
    openSettings: 'Открыть настройки',
    errors: 'Не всё загрузилось'
  },

  readiness: {
    ready: 'Готов',
    blockers,
    fail: {
      pipeline: 'Pipeline упал',
      review: 'Просят изменения',
      bugbot: 'Замечание Bugbot',
      rules: 'Нарушено правило',
      merge: 'Конфликт'
    } satisfies Record<GateId, string>,
    pending: {
      pipeline: 'Идёт сборка',
      review: 'Ждёт ревью',
      bugbot: 'Ждёт Bugbot',
      rules: 'Не оценён',
      merge: 'Проверка мержа'
    } satisfies Record<GateId, string>,
    short: {
      ready: 'готов',
      blockers,
      fail: { pipeline: 'pipeline', review: 'изменения', bugbot: 'bugbot', rules: 'правила', merge: 'конфликт' },
      pending: { pipeline: 'сборка', review: 'ревью', bugbot: 'bugbot', rules: 'оценка', merge: 'мерж' }
    }
  },

  gates: {
    names: {
      pipeline: 'Pipeline',
      review: 'Ревью',
      bugbot: 'Bugbot',
      rules: 'Правила',
      merge: 'Мерж'
    } satisfies Record<GateId, string>,
    pipeline: {
      passed: 'прошёл',
      failed: (step?: string) => (step ? `упал ${step}` : 'упал'),
      running: 'собирается',
      pending: 'в очереди',
      stopped: 'остановлен',
      none: 'нет сборки'
    },
    review: (a: number, r: number) => `${a} из ${r}`,
    reviewChanges: 'просят изменения',
    bugbotNotReviewed: 'ещё не смотрел',
    bugbotOpen: (n: number, sev: string) => `${n} ${sev} ${plural(n, 'открыт', 'открыты', 'открыты')}`,
    bugbotNone: 'замечаний нет',
    rulesNone: 'не оценены',
    rulesStale: 'оценка устарела',
    rulesCounts: (fail: number, warn: number) =>
      fail || warn ? [fail ? `${fail} fail` : '', warn ? `${warn} warn` : ''].filter(Boolean).join(', ') : 'соблюдены',
    mergeOk: 'без конфликтов',
    mergeConflict: (n: number) => `конфликт в ${n} ${plural(n, 'файле', 'файлах', 'файлах')}`
  },

  pipelineCol: {
    passed: 'Прошёл',
    failed: (step?: string) => (step ? `Упал: ${step.split(':')[0]}` : 'Упал'),
    running: 'Собирается',
    pending: 'В очереди',
    stopped: 'Остановлен',
    none: '—'
  } as const,
  reviewChanges: 'Изменения',

  risk: {
    level: { low: 'Низкий', medium: 'Средний', high: 'Высокий' } satisfies Record<RiskLevel, string>,
    levelLower: { low: 'низкий', medium: 'средний', high: 'высокий' } satisfies Record<RiskLevel, string>,
    title: (lvl: string) => `Риск мержа: ${lvl}`,
    of100: (n: number) => `${n} из 100`,
    criticalPath: (label: string) => `Меняет ${label}: `,
    bugbot: (sev: Severity) => `Открытое замечание Bugbot с severity ${sev}`,
    diff: {
      small: 'Небольшой размер',
      medium: 'Средний размер',
      large: 'Большой размер',
      huge: 'Очень большой размер'
    },
    diffDetail: (lines: number, files: number) =>
      `: ${lines} ${plural(lines, 'строка', 'строки', 'строк')}, ${files} ${plural(files, 'файл', 'файла', 'файлов')}`,
    stackedAbove: (n: number) =>
      `Под ним в стеке ещё ${n} PR, ${plural(n, 'который зависит', 'которые зависят', 'которые зависят')} от этого`,
    migrations: 'Есть миграции: ',
    noMigrations: 'Миграций нет'
  },

  detail: {
    openInCursor: 'Открыть в Cursor',
    cursorLater: 'Интеграция с Cursor появится в фазе 2',
    bitbucket: 'Bitbucket',
    demoLink: 'В демо-режиме ссылки ведут на несуществующий репозиторий',
    diffSummary: (files: number) => ` в ${files} ${plural(files, 'файле', 'файлах', 'файлах')}`,
    opened: (ago: string) => `Открыт ${ago}`,
    verdictReady: 'Готов к мержу',
    verdictBlocked: (n: number) => `Пока не готов к мержу: ${blockers(n)}`,
    verdictWaiting: (what: string) => `Пока не готов к мержу: ${what.toLowerCase()}`,
    by: 'Оценил',
    byRules: (n: number) => `по ${n} ${plural(n, 'правилу', 'правилам', 'правилам')}`,
    commit: 'коммит',
    tokens: (k: string) => `${k} токенов`,
    reassess: 'переоценить',
    assess: 'оценить',
    assessing: 'оцениваю…',
    staleAssessment: (sha: string) => `оценка для ${sha}, с тех пор есть новый коммит`,
    notAssessed: 'Агент ещё не оценивал этот PR',
    noSummary: 'Факты собраны из Bitbucket. Оценка агента добавит правила репозитория и критерии тикета.',
    pipeline: 'Pipeline',
    pipelineNone: 'Сборок для этой ветки нет',
    stepFailed: 'упал',
    stepRunning: 'идёт',
    stepPending: 'ждёт',
    stepStopped: 'остановлен',
    review: 'Ревью',
    needApprovals: (n: number) => `нужно ${n} ${plural(n, 'апрув', 'апрува', 'апрувов')}`,
    approved: 'апрув',
    changesRequested: 'просит изменения',
    notLooked: 'не смотрел',
    openDiscussions: 'Открытых обсуждений',
    noReviewers: 'Ревьюеры не назначены',
    bugbot: 'Bugbot',
    notes: (n: number) => `${n} ${plural(n, 'замечание', 'замечания', 'замечаний')}`,
    bugbotWaiting: 'Bugbot ещё не смотрел этот коммит',
    bugbotClean: 'Замечаний нет',
    rules: 'Правила репозитория',
    rulesSummary: (pass: number, warn: number, fail: number) =>
      [
        `${pass} ${plural(pass, 'соблюдено', 'соблюдены', 'соблюдены')}`,
        warn ? `${warn} ${plural(warn, 'предупреждение', 'предупреждения', 'предупреждений')}` : '',
        fail ? `${fail} ${plural(fail, 'нарушение', 'нарушения', 'нарушений')}` : ''
      ]
        .filter(Boolean)
        .join(' · '),
    verdict: { pass: 'Pass', warn: 'Warn', fail: 'Fail' },
    morePassed: (n: number) => `Ещё ${n} ${plural(n, 'правило соблюдено', 'правила соблюдены', 'правил соблюдены')}`,
    collapse: 'Свернуть',
    noAssessmentRules: 'Агент проверит PR по правилам репозитория, когда вы запустите оценку.',
    acceptance: (key?: string) => (key ? `Критерии приёмки ${key}` : 'Критерии приёмки'),
    acceptanceCount: (met: number, total: number) => `${met} из ${total}`,
    noAcceptance: 'Критериев приёмки в тикете не найдено',
    chatTitle: (id: number) => `Вопрос по #${id}`,
    agent: 'Агент',
    you: 'Вы',
    askPlaceholder: 'Спросите про этот PR',
    readOnly: 'Только чтение · правки после подтверждения',
    send: 'Отправить',
    thinking: 'думает…',
    chatUnavailable: 'Чат заработает после подключения Cursor (фаза 2).',
    chatError: 'Не удалось отправить сообщение'
  },

  settings: {
    repoSub: (ws: string, slug: string, path: string) => `bitbucket.org/${ws}/${slug}${path ? ` · ${path}` : ''}`,
    agent: 'Агент',
    reviewModel: 'Модель для оценки PR',
    reviewModelHelp: 'Входит в пул подписки. Список моделей берётся из вашего аккаунта Cursor.',
    chatModel: 'Модель для чата',
    chatModelHelp: 'Можно переключить прямо в чате.',
    trigger: 'Когда оценивать',
    triggers: {
      'commit-no-draft': 'На новый коммит, кроме draft',
      commit: 'На каждый новый коммит',
      manual: 'Только вручную'
    },
    budget: 'Дневной лимит',
    spent: (usd: string) => `потрачено ${usd}`,
    rulesFrom: 'Откуда брать правила',
    layersCols: { level: 'Уровень', source: 'Источник', found: 'Найдено' },
    levels: { company: 'Компания', team: 'Команда', repo: 'Репозиторий', skills: 'Скиллы' },
    foundRules: (n: number, dup: number) =>
      `${n} ${plural(n, 'правило', 'правила', 'правил')}${dup ? `, ${dup} ${plural(dup, 'дубль скрыт', 'дубля скрыты', 'дублей скрыто')}` : ''}`,
    foundSkills: (n: number) => `${n} ${plural(n, 'скилл', 'скилла', 'скиллов')}`,
    foundPages: (n: number) => `${n} ${plural(n, 'страница', 'страницы', 'страниц')} · 18:02`,
    phase2: 'Confluence — в фазе 2',
    layersHelp: 'Правило нижнего уровня перекрывает верхнее с тем же смыслом. В оценке у каждого правила виден источник.',
    signals: 'Сигналы статуса',
    bugbotAccount: 'Аккаунт Bugbot',
    bugbotHelp: (sevs: string[]) =>
      sevs.length ? `Severity ${sevs.join(' и ')} считаются блокерами готовности.` : 'Замечания Bugbot не блокируют готовность.',
    blocking: 'Блокируют готовность',
    jiraKey: 'Ключ Jira в ветке или заголовке',
    badRegex: 'Некорректное регулярное выражение',
    riskSection: 'Риск мержа',
    criticalPaths: 'Критичные пути',
    criticalPathsHelp: 'По строке на путь: glob — что это. Например: src/payments/** — платёжное ядро',
    migrations: 'Где лежат миграции',
    plans: 'Планы стеков',
    harnessTitle: 'Файл для репозитория',
    harnessHelp: 'Закоммитьте его, и коллеги получат ту же настройку при добавлении репо.',
    export: 'Экспортировать',
    save: 'Сохранить',
    saved: 'Сохранено',
    exported: (p: string) => `Сохранено в ${p}`,
    meterDemo: 'Демо-режим',
    meterDemoData: 'данные из фикстур',
    meterBitbucket: 'Bitbucket Cloud',
    meterCursor: 'Cursor API key',
    connected: 'подключён',
    notConnected: 'не подключён',
    keySet: 'задан',
    keyNotSet: 'не задан',
    addTitle: 'Новый репозиторий',
    addSub: 'Репозиторий Bitbucket Cloud и его локальная копия. Если в ней есть .agents/harness.yaml, настройки возьмутся оттуда.',
    workspace: 'Workspace',
    slug: 'Репозиторий',
    localPath: 'Локальная папка',
    pick: 'Выбрать…',
    add: 'Добавить',
    noRepos: 'Репозиториев пока нет'
  },

  account: {
    title: 'Подключения',
    sub: 'Токены хранятся в связке ключей macOS через Electron safeStorage и не покидают этот компьютер.',
    demo: 'Демо-режим',
    demoHelp:
      'Все данные — из фикстур: Bitbucket и Cursor не вызываются. Выключите на рабочем Mac, когда подключите Bitbucket.',
    bitbucket: 'Bitbucket Cloud',
    bitbucketHelp:
      'Нужен API-токен Atlassian со «API token with scopes» для приложения Bitbucket: read:repository:bitbucket, read:pullrequest:bitbucket, read:pipeline:bitbucket, read:user:bitbucket. Доступ только на чтение.',
    createToken: 'Создать токен',
    email: 'Email аккаунта Atlassian',
    workspace: 'Workspace',
    token: 'API-токен',
    tokenSaved: 'сохранён — введите новый, чтобы заменить',
    test: 'Проверить',
    testOk: (u: string) => `Работает: ${u}`,
    testFail: (e: string) => `Не получилось: ${e}`,
    save: 'Сохранить',
    disconnect: 'Отключить',
    cursor: 'Cursor',
    cursorHelp: 'Ключ API Cursor. Оценка и чат через Cursor SDK появятся в фазе 2; ключ можно сохранить заранее.',
    cursorKey: 'API key',
    secureOff: 'Шифрование недоступно: сохранять токены нельзя.',
    saved: 'Сохранено'
  },

  errors: {
    generic: 'Что-то пошло не так',
    budget: 'Дневной лимит исчерпан',
    agentUnavailable: 'Агент недоступен без Cursor'
  }
}

export type Strings = typeof ru

// Russian strings. en.ts has the same shape (typed as Strings); i18n/index.ts picks one at startup.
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
  locale: 'ru-RU',
  app: 'VibeGuard',
  search: 'PR, тикет или ветка',
  modelsReview: 'Оценка',
  modelsChat: 'Чат',
  settingsTitle: 'Настройки',
  demoBadge: 'демо',
  agentVia: {
    cursor: 'через Cursor',
    fake: 'демо-агент',
    unavailable: 'Cursor не подключён',
    help: 'Кто отвечает: Cursor SDK с вашим ключом или демо-агент с готовыми ответами'
  },

  time: {
    justNow: 'только что',
    minutes: (n: number) => `${n} мин`,
    hours: (n: number) => `${n} ч`,
    yesterday: 'вчера',
    days: (n: number) => `${n} ${plural(n, 'день', 'дня', 'дней')}`,
    ago: (rel: string) => `${rel} назад`,
    seconds: (n: number) => `${n} с`,
    minSec: (m: number, s: number) => (s ? `${m} мин ${s} с` : `${m} мин`),
    thousands: (n: number) => `${n} тыс.`,
    millions: (n: string) => `${n} млн`
  },

  language: {
    title: 'Язык интерфейса',
    help: 'На этом же языке агент пишет оценки и отвечает в чате.',
    names: { en: 'English', ru: 'Русский' }
  },

  appearance: {
    title: 'Внешний вид',
    sub: 'Тема меняет только цвета: плотность и шрифты везде одинаковые.',
    mode: 'Светлая или тёмная',
    modes: { system: 'Как в системе', light: 'Светлая', dark: 'Тёмная' },
    modeHelp: (dark: boolean) => `Сейчас ${dark ? 'тёмная' : 'светлая'}, вслед за настройками macOS.`,
    modeHelpPinned: 'Не меняется вместе с системой.',
    theme: 'Тема',
    themeHelp: 'В каждой теме есть светлый и тёмный вариант. Слева светлый, справа тёмный.',
    themes: {
      paper: { name: 'Бумага', note: 'Тёплая бумага днём, графит вечером. Основная тема.' },
      slate: { name: 'Сланец', note: 'Холодные серые и индиго вместо кобальта.' },
      daltonized: { name: 'Для дальтоников', note: 'Синий и оранжевый вместо зелёного и красного, в диффах тоже.' },
      contrast: { name: 'Контрастная', note: 'Чистые белый и чёрный, чёткие линии, насыщенные диффы.' }
    },
    sample: { del: 'retries: 3', add: 'retries: 5', blockers: '2 блокера', ready: 'Готов' }
  },

  budget: {
    title: 'Модели и бюджет',
    sub: 'Модели из вашего аккаунта Cursor, какие из них выбраны в репозиториях и сколько потрачено.',
    agent: 'Сейчас отвечает',
    agentLink: 'Подключения',
    catalog: 'Каталог моделей',
    catalogHelp: 'Список приходит из вашего аккаунта Cursor. Модель для оценки и чата выбирается в настройках репозитория.',
    catalogDemo: 'Демо-каталог. Подключите Cursor, чтобы увидеть модели своего плана.',
    catalogEmpty: 'Каталог появится, когда вы подключите Cursor.',
    cols: { model: 'Модель', review: 'Оценка в', chat: 'Чат в' },
    notInCatalog: 'нет в каталоге',
    spend: 'Расход за 14 дней',
    spendHelp: 'Токены и стоимость оценок и чата по данным Cursor. Входящий в план расход тоже считается, чтобы лимит работал.',
    noCost: 'В некоторые дни Cursor не сообщил стоимость, хотя токены были. Так бывает с использованием, включённым в план Teams, и с моделями, у которых оплата за запросы. Долларовый лимит такие дни не останавливает.',
    spendCols: { day: 'День', tokens: 'Токены', cost: 'Стоимость' },
    today: 'сегодня',
    noSpend: 'Пока ничего не потрачено',
    total: 'Итого',
    limits: 'Дневные лимиты',
    limitsHelp: 'Оценка не запускается, когда расход за день дошёл до лимита репозитория. Автооценка ждёт до завтра.',
    limitCols: { repo: 'Репозиторий', limit: 'Лимит в день', left: 'Осталось сегодня' },
    save: 'Сохранить',
    saved: 'Сохранено'
  },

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
    appearance: 'Внешний вид',
    phase2: 'позже'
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
  },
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
    cursorNoClone: 'Укажите локальную папку репозитория в настройках, чтобы открыть PR в Cursor',
    cursorOpening: 'Готовлю worktree…',
    cursorOpened: (p: string) => `Открыто в Cursor: ${p}`,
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
    costUnknown: 'Cursor не сообщил стоимость',
    costUnknownHint: 'Cursor считает стоимость на сервере с опозданием, а для использования, включённого в план Teams, или моделей с оплатой за запросы может не отдать её совсем. Дневной бюджет в долларах такие запуски не учитывает.',
    tokenParts: (input: string, cache: string, output: string) => `вход ${input} · из кеша ${cache} · выход ${output}`,
    toolCalls: (n: number) => `${n} ${plural(n, 'вызов', 'вызова', 'вызовов')} инструментов`,
    outOfScope: 'не касается изменённых файлов, агенту не отправлялось',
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
    rules: 'Правила',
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
    noTicket: 'В ветке, названии и описании нет ключа Jira',
    ticketUnread: (key: string) => `${key}: подключите Jira и Confluence в настройках, чтобы прочитать тикет`,
    acceptanceUnchecked: 'Агент проверит их при оценке PR',
    openJira: 'Открыть в Jira',
    openPage: 'Открыть в Confluence',
    skipped: (what: string) => `${what} не прочитался, его правила в этот раз не проверены`,
    chatTitle: (id: number) => `Вопрос по #${id}`,
    agent: 'Агент',
    you: 'Вы',
    askPlaceholder: 'Спросите про этот PR',
    readOnly: 'Агент только читает код и ничего не меняет',
    send: 'Отправить',
    thinking: 'думает…',
    chatUnavailable: 'Чат заработает, когда вы подключите Cursor в настройках.',
    agentFake: 'демо-агент',
    agentCursor: 'Cursor',
    autoAssessing: (n: number) => `Оцениваю новые коммиты: ${n}`,
    cachedAssessment: 'Оценка для этого коммита уже есть',
    chatError: 'Не удалось отправить сообщение'
  },

  settings: {
    connectionsCount: (n: number) => `Подключено ${n} из 3: Bitbucket, Cursor, Jira и Confluence`,
    repoSub: (ws: string, slug: string, path: string) => `bitbucket.org/${ws}/${slug}${path ? ` · ${path}` : ''}`,
    agent: 'Агент',
    reviewModel: 'Модель для оценки PR',
    reviewModelHelp: 'Входит в пул подписки. Список моделей берётся из вашего аккаунта Cursor.',
    notInCatalog: 'Этой модели нет в вашем каталоге Cursor',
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
    foundPages: (n: number) => `${n} ${plural(n, 'страница', 'страницы', 'страниц')}`,
    phase2: 'Confluence — в следующей фазе',
    noAtlassian: 'Подключите Jira и Confluence',
    noSources: 'Источников компании пока нет',
    noRef: 'Укажите пространство',
    readError: 'Не прочиталось',
    companySource: 'Правила компании',
    companySourceHelp: 'Одни для всех репозиториев',
    teamRefLabel: 'Пространство Confluence для слоя команды',
    teamRefPlaceholder: 'SPACE или SPACE/label:guidelines',
    jiraAcceptanceField: 'Поле с критериями приёмки',
    jiraAcceptancePlaceholder: 'раздел описания',
    jiraAcceptanceHelp: 'Пусто: раздел «Acceptance criteria» или «Критерии приёмки» в описании. Или id поля, например customfield_10042.',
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
    meterCursor: 'Cursor',
    meterAgent: 'Агент',
    meterAtlassian: 'Jira и Confluence',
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
      'PR, сборки и комментарии — из фикстур, Bitbucket не вызывается. Cursor вызывается, только если ниже включена оценка настоящим Cursor. Выключите на рабочем Mac, когда подключите Bitbucket.',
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
    cursorHelp:
      'Оценка PR и чат идут через Cursor SDK на модели из вашего каталога Cursor. Нужен план Pro, Business или Teams: на бесплатном SDK не работает.',
    cursorLogin: 'Войти через Cursor',
    cursorLoginWaiting: 'Жду вход в браузере…',
    cursorLoginLink: 'Браузер не открылся? Откройте ссылку',
    cursorCancel: 'Отменить',
    cursorOr: 'или вставьте API-ключ из Cursor Dashboard → API Keys',
    cursorKey: 'API key',
    cursorVia: { login: 'Вход через браузер', key: 'API-ключ' },
    cursorExpires: (date: string) => `ключ действует до ${date}`,
    cursorTestOk: (u: string, n: number) => `Работает: ${u}, ${n} ${plural(n, 'модель', 'модели', 'моделей')} в каталоге`,
    demoWithCursor: 'Оценивать демо-PR настоящим Cursor',
    demoWithCursorHelp:
      'PR и сборки остаются из фикстур, а оценку и чат делает Cursor SDK с вашим ключом. Так можно проверить агента до подключения Bitbucket. Расход идёт из вашей подписки.',
    secureOff: 'Шифрование недоступно: сохранять токены нельзя.',
    atlassian: 'Jira и Confluence',
    atlassianHelp:
      'Тикеты, критерии приёмки, эпики и страницы правил в Confluence. Нужен API-токен Atlassian без скоупов (классический) для того же аккаунта: он читает только то, что видите вы.',
    site: 'Сайт',
    sitePlaceholder: 'acme.atlassian.net',
    atlassianDemo: 'В демо-режиме Jira и Confluence берутся из фикстур.',
    saved: 'Сохранено'
  },



  company: {
    title: 'Правила компании',
    sub: 'Страницы Confluence, по которым проверяется каждый репозиторий: ADR, инженерные гайдлайны. Каждая страница становится правилом с вердиктом в оценке.',
    sources: 'Источники',
    space: 'Ключ пространства',
    label: 'Метка',
    labelPlaceholder: 'любая страница',
    add: 'Добавить источник',
    remove: 'Убрать',
    save: 'Сохранить',
    saved: 'Сохранено',
    refresh: 'Перечитать',
    pages: (n: number) => `${n} ${plural(n, 'страница', 'страницы', 'страниц')}`,
    none: 'Страниц с таким пространством и меткой нет',
    error: (e: string) => `Не прочиталось: ${e}`,
    empty: 'Источников пока нет. Добавьте ключ пространства и, если нужно, метку, например adr.',
    noAtlassian: 'Сначала подключите Jira и Confluence.',
    connect: 'Открыть подключения',
    help: 'Страницы перечитываются раз в 30 минут или по кнопке «Перечитать». Репозиторий включает или выключает этот слой в своих настройках.',
    demo: 'Демо-режим: страницы берутся из фикстур.'
  },

  chat: {
    resize: 'Изменить ширину чата',
    show: 'Показать чат',
    hide: 'Скрыть чат',
    toFull: 'На весь экран',
    toPanel: 'Вернуть в боковую панель',
    emptyTitle: 'Спросите агента об этом PR или переключитесь на «Правку» и опишите исправление.',
    suggestions: ['Что мешает смержить этот PR?', 'Объясни замечания Bugbot', 'Какие правила нарушены и почему?']
  },


  tree: {
    filter: 'Фильтр файлов',
    none: 'Нет таких файлов',
    collapse: 'Свернуть',
    expand: 'Развернуть',
    collapseAll: 'Свернуть все папки',
    expandAll: 'Развернуть все папки',
    questions: (n: number) => `${n} ${plural(n, 'вопрос', 'вопроса', 'вопросов')} по строкам`
  },
  prDiff: {
    overview: 'Обзор',
    files: 'Изменения',
    hint: 'Нажмите на номер строки или +, чтобы спросить про строки',
    summary: 'сводка',
    toSummary: 'К сводке',
    demo: 'Демо: записанный diff этого PR.',
    none: 'Diff нет: головы PR ещё нет в локальной копии, или папка не git-репозиторий.',
    noClone: 'Укажите папку локальной копии в настройках репозитория, чтобы видеть diff здесь.'
  },
  lines: {
    askAbout: 'Спросить про строку (протяните или shift-клик, чтобы выбрать больше)',
    hint: 'Спросить или изменить только эти строки',
    placeholder: 'Зачем это здесь? Что сломается, если…?',
    ask: 'Спросить',
    change: 'Изменить это',
    changeTag: 'правка',
    cancel: 'Отмена',
    openRevision: 'Открыть правку',
    inChat: (path: string, label: string) => `${path} ${label}`
  },
  change: {
    modeAsk: 'Вопрос',
    modeChange: 'Правка',
    changePlaceholder: 'Опишите правку, например: замени лок на таблицу ключей',
    changeHint: 'Правит отдельную копию · diff вы смотрите сами',
    composeHint: 'Сначала правит копию',
    makeThis: 'Внести эту правку',
    makeThisRequest: 'Внеси правку, которую ты описал выше.',
    making: 'вносит правку…',
    revising: 'переделывает правку…',
    label: (rev: number) => (rev > 1 ? `правка · версия ${rev}` : 'правка'),
    files: (n: number) => `${n} ${plural(n, 'файл', 'файла', 'файлов')}`,
    status: { added: 'новый', modified: 'изменён', deleted: 'удалён', renamed: 'переименован' },
    letter: { added: 'A', modified: 'M', deleted: 'D', renamed: 'R' },
    review: 'Посмотреть и применить',
    open: 'Открыть diff',
    discard: 'Отклонить',
    discarded: 'Отклонена',
    superseded: 'Заменена новой версией',
    applied: (n: number, branch: string | null) =>
      `Применено: ${n} ${plural(n, 'файл', 'файла', 'файлов')}${branch ? ` в ${branch}` : ''}, без коммита`,
    appliedDemo: (n: number) => `Отмечено как применённое (${n} ${plural(n, 'файл', 'файла', 'файлов')}): демо-файлы не меняются`,
    title: (rev: number) => (rev > 1 ? `Правка, версия ${rev}` : 'Правка'),
    crumb: (rev: number) => (rev > 1 ? `Правка v${rev}` : 'Правка'),
    request: 'Вы попросили',
    apply: (n: number) => `Применить ${n} ${plural(n, 'файл', 'файла', 'файлов')}`,
    applying: 'Применяю…',
    copyPatch: 'Скопировать патч',
    copied: 'Патч скопирован',
    backToPr: 'Назад к PR',
    selectAll: 'Все',
    selectNone: 'Ни одного',
    target: (path: string, branch: string) => `Попадёт в ${path} на ветке ${branch} как несохранённые правки. Коммит и пуш делаете вы.`,
    targetWrongBranch: (current: string | null, want: string) =>
      `Ваш checkout на ${current ?? 'detached HEAD'}. Переключитесь на ${want} (или откройте workspace GitButler), чтобы применить.`,
    targetDemo: 'Демо: папки фикстур не git-checkout, поэтому «Применить» только отмечает правку применённой.',
    targetNoClone: 'Для репозитория не задана локальная копия: скопируйте патч.',
    dirty: (files: string) => `Несохранённые правки в ${files}: правка ляжет поверх них.`,
    stale: (from: string, to: string) => `PR сдвинулся с ${from} на ${to} после этой правки: может не примениться чисто.`,
    reviseTitle: 'Попросить доработать',
    revisePlaceholder: 'Что сделать иначе? Агент доработает эту правку и сделает новую версию.',
    revise: 'Доработать',
    binary: 'Бинарный файл, не показан',
    foldedGenerated: 'Сгенерированный файл (lock, сборка или снапшот), свёрнут.',
    foldedLarge: (n: number) => `Большой diff, ${n} ${plural(n, 'изменённая строка', 'изменённые строки', 'изменённых строк')}, свёрнут.`,
    showDiff: 'Показать diff',
    renamedFrom: (p: string) => `из ${p}`,
    hunkGap: 'строки без изменений',
    noLines: 'Строки не менялись',
    collapse: 'Свернуть',
    expand: 'Показать',
    notFound: 'Этой правки больше нет.',
    notApplied: 'не применён',
    base: 'Сделана на'
  },
  notices: {
    title: 'Оценки',
    recent: 'Недавние оценки',
    markRead: 'отметить прочитанными',
    empty: 'Здесь появятся законченные оценки, ручные и автоматические.',
    readyTitle: 'Оценка готова',
    failedTitle: 'Оценка не удалась',
    found: (fail: number, warn: number) =>
      fail || warn
        ? [fail ? `${fail} ${plural(fail, 'правило нарушено', 'правила нарушены', 'правил нарушено')}` : '', warn ? `${warn} под вопросом` : ''].filter(Boolean).join(', ')
        : 'правила соблюдены',
    failed: (e: string) => `не удалась: ${e}`,
    dismiss: 'Закрыть'
  },

  progress: {
    phase: {
      workspace: 'Готовлю worktree и diff',
      jira: 'Читаю задачу в Jira',
      agent: 'Агент проверяет PR',
      repair: 'Агент исправляет формат ответа',
      saving: 'Сохраняю оценку'
    },
    rules: (n: number, skipped: number) =>
      `${n} ${plural(n, 'правило', 'правила', 'правил')}${skipped ? `, ещё ${skipped} ${plural(skipped, 'не касается', 'не касаются', 'не касаются')} изменённых файлов` : ''}`,
    tools: (n: number) => `${n} ${plural(n, 'вызов', 'вызова', 'вызовов')} инструментов`,
    tokens: (k: string) => `${k} токенов`,
    quiet: (s: string) => `агент молчит ${s}`,
    doing: {
      read: 'читает',
      grep: 'ищет',
      glob: 'ищет файлы',
      ls: 'смотрит папку',
      tool: 'вызывает'
    } as Record<string, string>,
    writing: (k: string) => `пишет ответ, ${k} символов`,
    thinking: 'размышляет',
    show: 'показать ход работы',
    hide: 'скрыть ход работы',
    stop: 'остановить',
    stopping: 'останавливаю…',
    empty: 'Агент ещё ничего не прочитал. Thinking появится здесь, если модель его отдаёт.',
    cancelled: 'Оценка остановлена, ничего не сохранено',
    failed: (e: string) => `Оценка не удалась: ${e}`,
    dismiss: 'скрыть',
    status: { running: '…', completed: '', error: 'ошибка' } as Record<string, string>
  },

  errors: {
    generic: 'Что-то пошло не так',
    budget: 'Дневной лимит исчерпан',
    agentUnavailable: 'Агент недоступен без Cursor',
    codes: {
      'agent-unavailable': 'Агент недоступен: подключите Cursor',
      'cursor-plan-required': 'Cursor SDK недоступен на бесплатном плане: нужен Pro, Business или Teams',
      'cursor-auth': 'Cursor не принял ключ: войдите заново или вставьте новый',
      'cursor-rate-limit': 'Cursor просит подождать: слишком много запросов',
      'cursor-network': 'Нет связи с Cursor',
      'cursor-model': 'Этой модели нет в вашем каталоге Cursor: выберите другую в настройках репозитория',
      'cursor-bad-output': 'Агент ответил не по формату, даже со второй попытки',
      'cursor-busy': 'Агент ещё отвечает на прошлое сообщение',
      'cursor-login-cancelled': 'Вход отменён',
      'cursor-not-installed': 'Не нашёл приложение Cursor',
      'budget-exceeded': 'Дневной лимит исчерпан',
      'no-local-clone': 'Нет локальной копии репозитория: укажите папку в настройках репозитория',
      'commit-missing': 'Head-коммита PR нет в локальной копии: сделайте git fetch',
      'change-empty': 'Выберите хотя бы один файл',
      'change-not-found': 'Этой правки больше нет',
      'change-closed': 'Эта правка уже применена, отклонена или заменена',
      'apply-wrong-branch': 'Ваш checkout не на ветке PR',
      'apply-conflict': 'Правка не применяется чисто к вашему checkout: скопируйте патч и примените вручную',
      'assess-cancelled': 'Оценка остановлена',
      'worktree-dirty': 'В worktree этого PR есть несохранённые правки: закоммитьте или откатите их',
      'secure-storage-unavailable': 'Шифрование недоступно: сохранять ключи нельзя',
      'not-configured': 'Ключ не сохранён',
      'bitbucket-not-configured': 'Bitbucket не подключён',
      'atlassian-not-configured': 'Jira и Confluence не подключены',
      'atlassian-unauthorized': 'Atlassian не принял email и токен',
      'atlassian-bad-site': 'Это не похоже на сайт Atlassian',
      'confluence-bad-ref': 'Укажите ключ пространства, можно с /label:имя'
    }
  }
}

export type Strings = typeof ru

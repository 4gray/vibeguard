// Repo health, layer 1: checks that cost no tokens. Git facts from the local clone, flaky steps and
// recurring Bugbot notes from the metrics history, open bugs from Jira. Pure: main gathers the inputs.
import type {
  FollowUpCategory,
  FollowUpPriority,
  HealthCheck,
  HealthCheckId,
  HealthEffort,
  HealthFinding,
  HealthLens,
  HealthLevel,
  HealthSource,
  Hotspot,
  PipelineRun,
  PrFlow,
  RepoRule,
  UiLanguage
} from '../types'
import { followUpKey } from './followups'
import { flakySteps } from './metrics'
import { globToRegExp, matchesAny } from './glob'

/** What the local clone says, read by main (git) or canned for the demo. */
export interface RepoFacts {
  /** main's head commit */
  head: string
  /** tracked files; `lines` only for files that changed lately (reading every file is not needed) */
  files: { path: string; lines?: number }[]
  /** commits touching each file in the last 90 days */
  churn: Record<string, number>
  /** env-like files tracked in git, with the last commit that touched them */
  envFiles: { path: string; commit: string; at: string }[]
  /** lines that look like a credential */
  secrets: { path: string; line: number; kind: string; fingerprint?: string }[]
  /** TODO / FIXME in hot files, with the day the line was written */
  todos: { path: string; line: number; text: string; at: string }[]
}

export const HOTSPOT_LIMIT = 8
/** a TODO older than this in a hot file is worth a look */
export const OLD_TODO_DAYS = 180
/** a file Bugbot flagged in this many merged PRs */
export const BUGBOT_REPEAT = 3
/** a folder with this many commits and no rule glob over it */
export const UNCOVERED_CHURN = 6

const DAY = 86_400_000
const SKIP_HOT = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|CHANGELOG\.md)$|\.(md|snap|lock|svg|png|jpg)$/i
const TEST_FILE = /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/

/** An initial "=" treats the path literally. A trailing slash includes the whole folder. */
export function healthPathExcluded(patterns: readonly string[] = []): (path: string) => boolean {
  const matches = patterns.map((pattern) => {
    if (pattern.startsWith('=')) {
      const literal = pattern.slice(1)
      return (path: string) => literal.endsWith('/') ? path.startsWith(literal) : path === literal
    }
    const glob = globToRegExp(pattern.endsWith('/') ? pattern + '**' : pattern)
    return (path: string) => glob.test(path)
  })
  return (path) => matches.some((match) => match(path))
}

/** "env-like": .env, .env.production, secrets.env; not the .example / .sample / .template ones */
export function isEnvFile(path: string): boolean {
  const name = path.split('/').pop() ?? ''
  if (/\.(example|sample|template|dist)$/i.test(name)) return false
  return /^\.env(\..+)?$/i.test(name) || /\.env$/i.test(name)
}

export function isTestFile(path: string): boolean {
  return TEST_FILE.test(path)
}

/** A test whose name starts with the file's base name, anywhere in the repo. */
export function hasTestNear(path: string, tests: readonly string[]): boolean {
  const base = (path.split('/').pop() ?? '').replace(/\.[^.]+$/, '')
  if (!base) return false
  return tests.some((t) => {
    const name = t.split('/').pop() ?? ''
    return name.startsWith(`${base}.`) || name.startsWith(`${base}_test`) || name === `test_${base}.py`
  })
}

/** Files that change most, weighted by size: churn × lines. Tests, docs and lock files are left out. */
export function hotspotsOf(facts: RepoFacts, limit = HOTSPOT_LIMIT): Hotspot[] {
  const tests = facts.files.map((f) => f.path).filter(isTestFile)
  return facts.files
    .filter((f) => (facts.churn[f.path] ?? 0) >= 2 && !isTestFile(f.path) && !SKIP_HOT.test(f.path))
    .map((f) => ({ path: f.path, changes: facts.churn[f.path] ?? 0, lines: f.lines ?? 0, tested: hasTestNear(f.path, tests) }))
    .sort((a, b) => b.changes * Math.max(1, b.lines) - a.changes * Math.max(1, a.lines) || a.path.localeCompare(b.path))
    .slice(0, limit)
}

/** Folders that keep changing with no rule glob over any of their files. Rules without globs do not count. */
export function uncoveredFolders(facts: RepoFacts, rules: readonly Pick<RepoRule, 'globs'>[]): { folder: string; changes: number }[] {
  const globs = rules.flatMap((r) => r.globs ?? [])
  const byFolder = new Map<string, { changes: number; files: string[] }>()
  for (const [path, n] of Object.entries(facts.churn)) {
    if (isTestFile(path) || SKIP_HOT.test(path) || !path.includes('/')) continue
    const folder = path.slice(0, path.lastIndexOf('/'))
    if (folder.startsWith('.')) continue
    const e = byFolder.get(folder) ?? { changes: 0, files: [] }
    e.changes += n
    e.files.push(path)
    byFolder.set(folder, e)
  }
  return [...byFolder.entries()]
    .filter(([, e]) => e.changes >= UNCOVERED_CHURN && !e.files.some((f) => matchesAny(f, globs)))
    .map(([folder, e]) => ({ folder, changes: e.changes }))
    .sort((a, b) => b.changes - a.changes || a.folder.localeCompare(b.folder))
    .slice(0, 4)
}

export function isQuickWin(f: Pick<HealthFinding, 'lens' | 'impact' | 'effort'>): boolean {
  return f.lens === 'quick-win' || (f.effort === 'hour' && f.impact !== 'low')
}

/** P0–P1 with medium or high confidence go to the Inbox without a click. */
export function autoInbox(f: Pick<HealthFinding, 'priority' | 'confidence'>): boolean {
  return f.priority <= 1 && f.confidence !== 'low'
}

const IMPACT_RANK: Record<HealthLevel, number> = { high: 0, medium: 1, low: 2 }
const EFFORT_RANK: Record<HealthEffort, number> = { hour: 0, day: 1, more: 2 }

export function sortFindings<T extends Pick<HealthFinding, 'priority' | 'impact' | 'effort' | 'title'>>(list: T[]): T[] {
  return [...list].sort(
    (a, b) => a.priority - b.priority || IMPACT_RANK[a.impact] - IMPACT_RANK[b.impact] || EFFORT_RANK[a.effort] - EFFORT_RANK[b.effort] || a.title.localeCompare(b.title)
  )
}

export interface FreeInput {
  repoId: string
  /** null without a local clone: the git checks are skipped */
  facts: RepoFacts | null
  rules: readonly Pick<RepoRule, 'globs'>[]
  /** merged PRs and pipeline runs from the metrics cache */
  flows: readonly PrFlow[]
  runs: readonly PipelineRun[]
  /** open bugs in the repo's Jira project; null without Jira */
  jira: { project: string; open: number; highest: number } | null
  language: UiLanguage
  now: number
}

export type FreeFinding = Omit<HealthFinding, 'firstSeen' | 'followUp'>

export interface FreeResult {
  findings: FreeFinding[]
  checks: HealthCheck[]
  hotspots: Hotspot[]
}

/** Runs every free check over what main gathered. */
export function freeChecks(i: FreeInput): FreeResult {
  const T = TEXT[i.language]
  const out: FreeFinding[] = []
  const checks: HealthCheck[] = []
  const add = (
    f: {
      lens: HealthLens
      category: FollowUpCategory
      priority: FollowUpPriority
      title: string
      body: string
      where?: { path: string; line?: number }[]
      done: string[]
      effort: HealthEffort
      impact: HealthLevel
      confidence: HealthLevel
      source: HealthSource
      evidence?: string
      fingerprint?: string
    }
  ) => {
    const where = f.where ?? []
    const draft = { title: f.title, body: f.body, category: f.category, priority: f.priority, where }
    const { fingerprint, ...finding } = f
    const key = fingerprint ? `${i.repoId}|credential|${fingerprint}` : followUpKey(i.repoId, draft)
    out.push({ ...finding, where, id: key, dedupeKey: key, ...(fingerprint ? { canMarkFalsePositive: true } : {}) })
  }
  const checked = (id: HealthCheckId, count: number, note?: string) => checks.push({ id, status: count ? 'found' : 'clean', count, ...(note ? { note } : {}) })
  const skipped = (id: HealthCheckId, note: string) => checks.push({ id, status: 'skipped', count: 0, note })

  const facts = i.facts
  const hotspots = facts ? hotspotsOf(facts) : []
  if (!facts) {
    for (const id of ['secrets', 'env', 'hotspots', 'uncovered', 'todos'] as const) skipped(id, 'no-clone')
  } else {
    const credentials = new Map<string, (typeof facts.secrets)[number]>()
    for (const secret of facts.secrets) {
      const key = secret.fingerprint ?? secret.path
      if (!credentials.has(key)) credentials.set(key, secret)
    }
    for (const { path, line, kind, fingerprint } of credentials.values()) {
      add({
        lens: 'security', category: 'security', priority: 0, title: T.secret.title(path), body: T.secret.body(kind),
        where: [{ path, line }], done: T.secret.done, effort: 'hour', impact: 'high', confidence: 'medium', source: 'git',
        ...(fingerprint ? { fingerprint } : {})
      })
    }
    checked('secrets', credentials.size)

    for (const env of facts.envFiles) {
      add({
        lens: 'security', category: 'security', priority: 1, title: T.env.title(env.path), body: T.env.body(env.commit.slice(0, 7)),
        where: [{ path: env.path }], done: T.env.done, effort: 'hour', impact: 'high', confidence: 'high', source: 'git', evidence: env.commit.slice(0, 10)
      })
    }
    checked('env', facts.envFiles.length)

    const untested = hotspots.filter((h) => !h.tested)
    for (const h of untested.slice(0, 3)) {
      add({
        lens: 'improvement', category: 'tests', priority: 2, title: T.hot.title(h.path), body: T.hot.body(h.changes, h.lines),
        where: [{ path: h.path }], done: T.hot.done, effort: 'day', impact: 'medium', confidence: 'high', source: 'git'
      })
    }
    checked('hotspots', untested.length, String(hotspots.length))

    const uncovered = uncoveredFolders(facts, i.rules)
    for (const u of uncovered) {
      add({
        lens: 'improvement', category: 'docs', priority: 3, title: T.uncovered.title(u.folder), body: T.uncovered.body(u.changes),
        where: [{ path: u.folder }], done: T.uncovered.done, effort: 'hour', impact: 'low', confidence: 'high', source: 'rules'
      })
    }
    checked('uncovered', uncovered.length)

    const hot = new Set(hotspots.map((h) => h.path))
    const old = facts.todos.filter((t) => hot.has(t.path) && i.now - Date.parse(t.at) > OLD_TODO_DAYS * DAY)
    for (const t of old.slice(0, 4)) {
      const months = Math.floor((i.now - Date.parse(t.at)) / (30 * DAY))
      add({
        lens: 'quick-win', category: 'refactor', priority: 3, title: T.todo.title(t.path, t.text), body: T.todo.body(months, t.text),
        where: [{ path: t.path, line: t.line }], done: T.todo.done, effort: 'hour', impact: 'low', confidence: 'medium', source: 'git'
      })
    }
    checked('todos', old.length)
  }

  // pipelines: a step that fails and then passes on the same commit
  const flaky = flakySteps(i.runs).filter((f) => f.rerunHelped >= 2)
  for (const f of flaky) {
    add({
      lens: 'bug', category: 'tests', priority: 1, title: T.flaky.title(f.step), body: T.flaky.body(f.failed, f.rerunHelped),
      done: T.flaky.done, effort: 'day', impact: 'high', confidence: 'high', source: 'pipelines', evidence: T.flaky.evidence(f.rerunHelped)
    })
  }
  if (i.runs.length) checked('flaky', flaky.length)
  else skipped('flaky', 'no-runs')

  // Bugbot: one file flagged in several merged PRs
  const byPath = new Map<string, Set<number>>()
  for (const fl of i.flows) for (const b of fl.bugbot) if (b.path) byPath.set(b.path, (byPath.get(b.path) ?? new Set()).add(fl.id))
  const repeated = [...byPath.entries()].filter(([, prs]) => prs.size >= BUGBOT_REPEAT).sort((a, b) => b[1].size - a[1].size)
  for (const [path, prs] of repeated.slice(0, 3)) {
    const ids = [...prs].sort((a, b) => b - a)
    add({
      lens: 'bug', category: 'bugfix', priority: 2, title: T.bugbot.title(path), body: T.bugbot.body(prs.size),
      where: [{ path }], done: T.bugbot.done, effort: 'day', impact: 'medium', confidence: 'medium', source: 'bugbot',
      evidence: ids.slice(0, 5).map((n) => `#${n}`).join(', ')
    })
  }
  if (i.flows.length) checked('bugbot', repeated.length)
  else skipped('bugbot', 'no-history')

  if (i.jira) checks.push({ id: 'jira', status: i.jira.open ? 'found' : 'clean', count: i.jira.open, note: T.jira(i.jira.project, i.jira.highest) })
  else skipped('jira', 'no-jira')

  return { findings: sortFindings(out), checks, hotspots }
}

interface Texts {
  secret: { title: (p: string) => string; body: (kinds: string) => string; done: string[] }
  env: { title: (p: string) => string; body: (c: string) => string; done: string[] }
  hot: { title: (p: string) => string; body: (n: number, lines: number) => string; done: string[] }
  uncovered: { title: (f: string) => string; body: (n: number) => string; done: string[] }
  todo: { title: (p: string, text: string) => string; body: (months: number, text: string) => string; done: string[] }
  flaky: { title: (s: string) => string; body: (failed: number, helped: number) => string; evidence: (n: number) => string; done: string[] }
  bugbot: { title: (p: string) => string; body: (n: number) => string; done: string[] }
  jira: (project: string, highest: number) => string
}

const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Finding text in the UI language: it is shown and sent to the Inbox as is. */
const TEXT: Record<UiLanguage, Texts> = {
  en: {
    secret: {
      title: (p) => `Possible credential in ${p}`,
      body: (k) => `A line matches a credential pattern (${k}). If it is real, it is in git history: rotate it, then move it to the secret store.`,
      done: ['The credential is rotated or confirmed fake', 'The value is read from the environment or a secret store']
    },
    env: {
      title: (p) => `${p} is tracked in git`,
      body: (c) => `An env file is committed (last change ${c}). Env files usually hold secrets and per-machine settings.`,
      done: ['The file is removed from git and listed in .gitignore', 'Any secret it held is rotated']
    },
    hot: {
      title: (p) => `Add tests next to ${p}`,
      body: (n, l) => `Changed in ${n} commits over 90 days, ${l} lines, and no test file with its name. A safety net here pays off on every change.`,
      done: ['A test file covers the main paths of this module']
    },
    uncovered: {
      title: (f) => `No rule covers ${f}/`,
      body: (n) => `${n} commits in 90 days, and no rule glob matches its files, so assessments check it against general rules only.`,
      done: ['A rule with a glob over this folder, or a note that none is needed']
    },
    todo: {
      title: (p, t) => `Old TODO in ${p.split('/').pop()}: ${short(t, 50)}`,
      body: (m, t) => `Written about ${m} months ago in a file that changes often:\n\n> ${t}`,
      done: ['The TODO is done, or turned into a ticket and removed']
    },
    flaky: {
      title: (s) => `Flaky pipeline step ${s}`,
      body: (f, h) => `The step failed ${f} times; ${h} of those passed on a rerun of the same commit. Reruns cost time and hide real failures.`,
      evidence: (n) => `${n} reruns passed`,
      done: ['The step passes 20 runs in a row on one commit', 'The cause is written in the PR']
    },
    bugbot: {
      title: (p) => `Bugbot keeps flagging ${p}`,
      body: (n) => `Bugbot left notes on this file in ${n} merged PRs. A recurring finding often points at a design problem, not a typo.`,
      done: ['The pattern behind the notes is fixed or documented as a rule']
    },
    jira: (p, h) => `${p}${h ? ` · ${h} Highest` : ''}`
  },
  ru: {
    secret: {
      title: (p) => `Похоже на секрет в ${p}`,
      body: (k) => `Строка похожа на ключ или токен (${k}). Если он настоящий, он уже в истории git: замените его и перенесите в хранилище секретов.`,
      done: ['Ключ заменён или подтверждено, что он ненастоящий', 'Значение читается из окружения или хранилища секретов']
    },
    env: {
      title: (p) => `${p} хранится в git`,
      body: (c) => `В репозитории лежит env-файл (последнее изменение ${c}). В таких файлах обычно секреты и локальные настройки.`,
      done: ['Файл удалён из git и добавлен в .gitignore', 'Секреты из него заменены']
    },
    hot: {
      title: (p) => `Добавить тесты для ${p}`,
      body: (n, l) => `${n} коммитов за 90 дней, ${l} строк, и рядом нет теста с таким именем. Здесь тесты окупаются на каждом изменении.`,
      done: ['Есть тест на основные сценарии модуля']
    },
    uncovered: {
      title: (f) => `Нет правил для ${f}/`,
      body: (n) => `${n} коммитов за 90 дней, и ни один glob правил не подходит к файлам папки: оценки проверяют её только общими правилами.`,
      done: ['Правило с glob на эту папку или пометка, что оно не нужно']
    },
    todo: {
      title: (p, t) => `Старый TODO в ${p.split('/').pop()}: ${short(t, 50)}`,
      body: (m, t) => `Написан около ${m} мес. назад в файле, который часто меняют:\n\n> ${t}`,
      done: ['TODO сделан или перенесён в задачу и удалён']
    },
    flaky: {
      title: (s) => `Нестабильный шаг пайплайна ${s}`,
      body: (f, h) => `Шаг упал ${f} раз, из них ${h} прошли при перезапуске на том же коммите. Перезапуски съедают время и прячут настоящие падения.`,
      evidence: (n) => `повтор помог ${n} раз`,
      done: ['Шаг проходит 20 запусков подряд на одном коммите', 'Причина описана в PR']
    },
    bugbot: {
      title: (p) => `Bugbot снова и снова находит проблемы в ${p}`,
      body: (n) => `Замечания Bugbot к этому файлу были в ${n} смерженных PR. Повторяющаяся находка часто говорит о проблеме в устройстве кода, а не об опечатке.`,
      done: ['Причина замечаний исправлена или записана как правило']
    },
    jira: (p, h) => `${p}${h ? ` · ${h} Highest` : ''}`
  }
}

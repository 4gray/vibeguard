// Demo dataset that mirrors docs/design/mockups-v2.html. Times are relative to "now" so the
// list always reads "2 h", "yesterday", … regardless of when the app is opened.
import type {
  DiffFile,
  DiffStat,
  MergeChecks,
  Pipeline,
  PipelineStep,
  PrComment,
  PrRole,
  PrState,
  PullRequest,
  RepoSettings,
  Reviewer,
  UserRef
} from '@shared/types'
import { DEMO_DESCRIPTIONS } from './descriptions'

export interface DemoPr {
  role: PrRole
  pr: PullRequest
  diff: DiffStat
  comments: PrComment[]
  pipelines: Pipeline[]
  mergeChecks: MergeChecks
}

export const WORKSPACE = 'acme'

export const ME: UserRef = { id: '{demo-me}', displayName: 'Sam B.', nickname: 'sbrook' }
const ANNA: UserRef = { id: '{demo-anna}', displayName: 'Anna K.', nickname: 'anna.k' }
const DMITRI: UserRef = { id: '{demo-dmitri}', displayName: 'Dmitri P.', nickname: 'dpetrov' }
const LENA: UserRef = { id: '{demo-lena}', displayName: 'Lena S.', nickname: 'lena.s' }
const BUGBOT: UserRef = { id: '{demo-bugbot}', displayName: 'Cursor Bugbot', nickname: 'cursor-bugbot' }

export const DEMO_MODELS = ['grok-4.20', 'composer-2.5', 'gpt-5.5', 'claude-sonnet-5-5']

export function demoRepoSettings(fixturesDir: string): RepoSettings[] {
  const base = {
    reviewModel: 'grok-4.20',
    chatModel: 'composer-2.5',
    evalTrigger: 'commit-no-draft' as const,
    dailyBudgetUsd: 2,
    bugbotAuthor: 'cursor-bugbot',
    bugbotBlocking: ['high' as const, 'medium' as const],
    migrationGlobs: ['migrations/**', '**/migrations/**'],
    plansGlob: 'plans/*.md'
  }
  const layers = (company: string, team: string, teamRef: string) => [
    { level: 'company' as const, source: company, enabled: true },
    { level: 'team' as const, source: team, ref: teamRef, enabled: true },
    { level: 'repo' as const, source: '.cursor/rules/*.mdc · AGENTS.md · .agents/', enabled: true },
    { level: 'skills' as const, source: '.agents/skills/ · .cursor/skills/', enabled: false }
  ]
  return [
    {
      ...base,
      id: `${WORKSPACE}/payments-api`,
      workspace: WORKSPACE,
      slug: 'payments-api',
      localPath: `${fixturesDir}/payments-api`,
      ruleLayers: layers('Company rules', 'Confluence PAY · label:guidelines', 'PAY/label:guidelines'),
      jiraKeyPattern: 'PAY-\\d+',
      jiraAcceptanceField: 'customfield_10040',
      jiraCreate: { boardId: 12, sprint: true },
      criticalPaths: [
        { glob: 'src/refunds/*.service.ts', label: 'payment core' },
        { glob: 'src/payments/locks/**', label: 'payment core' },
        { glob: 'pnpm-lock.yaml', label: 'dependencies' }
      ]
    },
    {
      ...base,
      id: `${WORKSPACE}/web-checkout`,
      workspace: WORKSPACE,
      slug: 'web-checkout',
      localPath: `${fixturesDir}/web-checkout`,
      ruleLayers: layers('Company rules', 'Confluence WEB · label:guidelines', 'WEB/label:guidelines'),
      jiraKeyPattern: 'WEB-\\d+',
      criticalPaths: [
        { glob: 'src/checkout/payment/**', label: 'payments' },
        { glob: 'src/lib/money.ts', label: 'money logic' }
      ]
    },
    {
      ...base,
      id: `${WORKSPACE}/shared-ui`,
      workspace: WORKSPACE,
      slug: 'shared-ui',
      localPath: `${fixturesDir}/shared-ui`,
      ruleLayers: layers('Company rules', 'Confluence UI · label:guidelines', 'UI/label:guidelines'),
      jiraKeyPattern: 'UI-\\d+',
      criticalPaths: []
    }
  ]
}

// ---------- helpers ----------

function ago(now: number, minutes: number): string {
  return new Date(now - minutes * 60_000).toISOString()
}

function sha(seed: string): string {
  let h = 2166136261
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0
  let out = ''
  let x = h
  for (let i = 0; i < 40; i++) {
    x = Math.imul(x ^ (x >>> 15), 2246822507) >>> 0
    out += (x % 16).toString(16)
  }
  return out
}

function diff(files: [string, number, number, DiffFile['status']?][]): DiffStat {
  const list: DiffFile[] = files.map(([path, a, r, status]) => ({
    path,
    linesAdded: a,
    linesRemoved: r,
    status: status ?? 'modified'
  }))
  return {
    files: list,
    linesAdded: list.reduce((s, f) => s + f.linesAdded, 0),
    linesRemoved: list.reduce((s, f) => s + f.linesRemoved, 0)
  }
}

const rv = (user: UserRef, state: Reviewer['state']): Reviewer => ({ user, state })

type StepIn = Omit<PipelineStep, 'id' | 'startedOn' | 'completedOn'>
/** a stage is one step, or several that run side by side */
type Stage = StepIn | StepIn[]

const stepId = (name: string) => `{step-${name.replace(/[^\w]+/g, '-')}}`

/**
 * Lays the stages out on a clock the way Bitbucket runs them: a stage starts when the one before it
 * has finished, parallel steps start together. The build's duration is wall-clock, as Bitbucket reports it.
 */
function pipeline(now: number, commit: string, build: number, status: Pipeline['status'], stages: Stage[], minutesAgo: number): Pipeline {
  const created = now - minutesAgo * 60_000
  let clock = created + 9_000
  const steps: PipelineStep[] = []
  for (const stage of stages) {
    const group = Array.isArray(stage) ? stage : [stage]
    let end = clock
    for (const s of group) {
      const step: PipelineStep = { id: stepId(s.name), ...s }
      if (s.status !== 'pending' && s.status !== 'stopped') step.startedOn = new Date(clock).toISOString()
      if (s.durationSec != null) {
        const done = clock + s.durationSec * 1000
        step.completedOn = new Date(done).toISOString()
        end = Math.max(end, done)
      } else if (s.status === 'running') end = Math.max(end, now)
      steps.push(step)
    }
    clock = end + 3_000
  }
  const finished = status === 'passed' || status === 'failed'
  const last = Math.max(...steps.map((x) => (x.completedOn ? Date.parse(x.completedOn) : created)))
  return {
    id: `{pipe-${build}}`,
    buildNumber: build,
    status,
    commit,
    ...(finished ? { durationSec: Math.round((last - created) / 1000), completedOn: new Date(last).toISOString() } : {}),
    createdOn: new Date(created).toISOString(),
    steps
  }
}

const greenSteps: Stage[] = [
  { name: 'install', status: 'passed', durationSec: 44 },
  [
    { name: 'lint and typecheck', status: 'passed', durationSec: 69 },
    { name: 'test', status: 'passed', durationSec: 151 }
  ],
  { name: 'build image', status: 'passed', durationSec: 58 }
]

let commentSeq = 1000
function comment(
  now: number,
  author: UserRef,
  body: string,
  minutesAgo: number,
  extra: Partial<PrComment> = {}
): PrComment {
  return { id: commentSeq++, author, body, createdOn: ago(now, minutesAgo), resolved: false, deleted: false, ...extra }
}

function bugbot(now: number, severity: string, title: string, path: string, line: number, body: string): PrComment {
  return comment(
    now,
    BUGBOT,
    `### Bug: ${title}\n\n<!-- **${severity} Severity** -->\n\n<!-- DESCRIPTION START -->\n${body}\n<!-- DESCRIPTION END -->`,
    30,
    { inline: { path, line } }
  )
}

const bugbotClean = (now: number): PrComment =>
  comment(now, BUGBOT, 'Bugbot reviewed your changes and found no bugs!', 50)

interface PrSpec {
  repo: string
  id: number
  title: string
  description?: string
  source: string
  destination: string
  author?: UserRef
  state?: PrState
  draft?: boolean
  updatedMin: number
  createdMin?: number
  reviewers: Reviewer[]
}

function makePr(s: PrSpec): PullRequest {
  return {
    key: `${WORKSPACE}/${s.repo}#${s.id}`,
    workspace: WORKSPACE,
    repo: s.repo,
    id: s.id,
    title: s.title,
    description: s.description ?? '',
    state: s.state ?? 'OPEN',
    draft: s.draft ?? false,
    author: s.author ?? ME,
    sourceBranch: s.source,
    destinationBranch: s.destination,
    // 413 keeps the commit from the mockup so "HEAD a91f3c2" reads the same
    headCommit: s.id === 413 ? 'a91f3c2d7e5b40c19a8e6f2d3b4c5a6e7f8091ab' : sha(`${s.repo}#${s.id}`),
    createdOn: '',
    updatedOn: '',
    url: `https://bitbucket.org/${WORKSPACE}/${s.repo}/pull-requests/${s.id}`,
    reviewers: s.reviewers,
    commentCount: 0
  }
}

function stamp(pr: PullRequest, now: number, s: PrSpec): PullRequest {
  return { ...pr, updatedOn: ago(now, s.updatedMin), createdOn: ago(now, s.createdMin ?? s.updatedMin + 30) }
}

/** Review comments on a few merged PRs: what "Learn now" learns from in demo mode. */
const HISTORY_COMMENTS: Record<number, [UserRef, string, string?]> = {
  0: [ANNA, 'Every new route gets a contract test, please.', 'src/api/ledger.routes.ts'],
  1: [LENA, 'New components need a Storybook story before review.', 'src/widgets/Receipt.tsx'],
  3: [DMITRI, 'New endpoint without a contract test in test/contract. Please add one.', 'src/api/reports.routes.ts'],
  4: [LENA, 'A story for the empty state too, please.', 'src/widgets/PaymentsList.tsx'],
  6: [ANNA, 'Please put the Jira key in the commit message, the changelog bot needs it.'],
  9: [ANNA, 'Commit messages again: PAY key first, please.']
}

// ---------- dataset ----------

export function buildDemoDataset(now = Date.now()): DemoPr[] {
  commentSeq = 1000
  const out: DemoPr[] = []
  const add = (s: PrSpec, rest: (pr: PullRequest) => Omit<DemoPr, 'pr' | 'role'>, role: PrRole = 'author'): void => {
    const pr = stamp(makePr(s), now, s)
    const r = rest(pr)
    out.push({ role, pr: { ...pr, commentCount: r.comments.length }, ...r })
  }
  const noConflicts: MergeChecks = { requiredApprovals: 2, hasConflicts: false, conflictedFiles: [] }

  // ----- stack: Refunds v2 (payments-api) -----
  add(
    {
      repo: 'payments-api',
      id: 412,
      title: 'Refund domain model and migration',
      description: 'PAY-1201. Step 1 of plans/refunds-v2.md.',
      source: 'refunds/1-model',
      destination: 'main',
      updatedMin: 120,
      createdMin: 26 * 60,
      reviewers: [rv(ANNA, 'approved'), rv(DMITRI, 'approved')]
    },
    (pr) => ({
      diff: diff([
        ['src/refunds/refund.model.ts', 74, 0, 'added'],
        ['src/refunds/refund.types.ts', 38, 0, 'added'],
        ['migrations/2026_11_20_refunds.sql', 29, 0, 'added'],
        ['src/refunds/refund.model.test.ts', 21, 0, 'added'],
        ['src/db/schema.ts', 6, 12]
      ]),
      comments: [bugbotClean(now), comment(now, ANNA, 'Model is fine, the migration is additive 👍', 140)],
      pipelines: [pipeline(now, pr.headCommit, 1869, 'passed', greenSteps, 125)],
      mergeChecks: noConflicts
    })
  )

  add(
    {
      repo: 'payments-api',
      id: 413,
      title: 'Refund service and idempotency',
      description: DEMO_DESCRIPTIONS['payments-api#413'],
      source: 'refunds/2-service',
      destination: 'refunds/1-model',
      updatedMin: 60,
      createdMin: 62,
      reviewers: [rv(ANNA, 'approved'), rv(DMITRI, 'none')]
    },
    (pr) => ({
      diff: diff([
        ['src/refunds/refund.service.ts', 214, 9],
        ['src/refunds/refund.repo.ts', 96, 4],
        ['src/refunds/refund.errors.ts', 31, 0, 'added'],
        ['src/refunds/refund.controller.ts', 12, 3],
        ['src/refunds/index.ts', 4, 1],
        ['src/payments/locks/redis-lock.ts', 58, 17],
        ['src/payments/locks/index.ts', 3, 1],
        ['src/payments/payment.repo.ts', 22, 6],
        ['src/clients/ledger.client.ts', 18, 2],
        ['src/config/refunds.ts', 9, 0, 'added'],
        ['test/refunds/refund.service.test.ts', 88, 0, 'added'],
        ['test/refunds/refund.integration.test.ts', 41, 0, 'added'],
        ['test/fixtures/payments.ts', 12, 5],
        ['package.json', 4, 0]
      ]),
      comments: [
        bugbot(
          now,
          'High',
          'The lock is released before the insert commits',
          'src/refunds/refund.service.ts',
          88,
          '`lock.release()` is called before `tx.commit()`. Two parallel requests with the same key create two refunds.'
        ),
        bugbot(now, 'Low', 'Unused parameter `tx`', 'src/refunds/refund.repo.ts', 31, 'The `tx` parameter is not used in `findByKey`.'),
        comment(now, ANNA, 'Why a Redis lock and not a keys table? We have ADR-017.', 55, {
          inline: { path: 'src/refunds/refund.service.ts', line: 84 }
        }),
        comment(now, DMITRI, 'Will look tomorrow. One question for now: what about the outbox?', 52),
        comment(now, ANNA, 'RefundFailed should extend DomainError', 50, {
          inline: { path: 'src/refunds/refund.errors.ts', line: 12 }
        }),
        comment(now, ANNA, 'Fixed the amount type', 58, { resolved: true }),
        comment(now, ANNA, "Fine for now, but let's add a contract test for POST /refunds/:id/cancel in a follow-up.", 48, {
          inline: { path: 'src/refunds/refund.controller.ts', line: 22 },
          resolved: true
        })
      ],
      pipelines: [
        pipeline(
          now,
          pr.headCommit,
          1873,
          'failed',
          [
            { name: 'Install dependencies and detect affected projects', status: 'passed', durationSec: 48 },
            [
              { name: 'lint and typecheck', status: 'passed', durationSec: 72 },
              { name: 'test:unit', status: 'passed', durationSec: 131 },
              {
                name: 'test:integration',
                status: 'failed',
                durationSec: 220,
                failureExcerpt: 'RefundService › retries with same key\nexpected 1 refund, received 2'
              },
              { name: 'Semgrep security scan', status: 'passed', durationSec: 41 }
            ],
            { name: 'Push PR image', status: 'stopped' }
          ],
          58
        )
      ],
      mergeChecks: noConflicts
    })
  )

  add(
    {
      repo: 'payments-api',
      id: 414,
      title: 'REST endpoints for refunds',
      description: DEMO_DESCRIPTIONS['payments-api#414'],
      source: 'refunds/3-api',
      destination: 'refunds/2-service',
      updatedMin: 40,
      createdMin: 45,
      reviewers: [rv(ANNA, 'none'), rv(DMITRI, 'none')]
    },
    (pr) => ({
      diff: diff([
        ['src/refunds/refund.routes.ts', 88, 0, 'added'],
        ['src/refunds/refund.dto.ts', 41, 0, 'added'],
        ['test/refunds/refund.routes.test.ts', 64, 0, 'added'],
        ['openapi.yaml', 37, 2]
      ]),
      comments: [],
      pipelines: [
        pipeline(
          now,
          pr.headCommit,
          1876,
          'running',
          [
            { name: 'install', status: 'passed', durationSec: 46 },
            [
              { name: 'lint and typecheck', status: 'running' },
              { name: 'test:integration', status: 'running' }
            ],
            { name: 'build image', status: 'pending' }
          ],
          3
        )
      ],
      mergeChecks: noConflicts
    })
  )

  // ----- singles -----
  add(
    {
      repo: 'web-checkout',
      id: 866,
      title: 'Currency rounding in the order summary',
      description: DEMO_DESCRIPTIONS['web-checkout#866'],
      source: 'fix/rounding',
      destination: 'main',
      updatedMin: 3 * 24 * 60,
      reviewers: [rv(LENA, 'changes_requested'), rv(ANNA, 'approved')]
    },
    (pr) => ({
      diff: diff([
        ['src/checkout/summary/OrderSummary.tsx', 34, 12],
        ['src/lib/money.ts', 22, 9],
        ['src/lib/money.test.ts', 40, 0]
      ]),
      comments: [
        bugbot(now, 'Medium', 'toFixed(2) rounds 1.005 down', 'src/lib/money.ts', 17, 'Round in minor units.'),
        comment(now, LENA, "Let's use formatMoney() instead of toFixed", 3 * 24 * 60 + 20)
      ],
      pipelines: [pipeline(now, pr.headCommit, 5402, 'passed', greenSteps, 3 * 24 * 60 + 5)],
      mergeChecks: noConflicts
    })
  )

  add(
    {
      repo: 'payments-api',
      id: 409,
      title: 'Upgrade the pg driver to 9.1',
      description: 'PAY-1188',
      source: 'chore/pg-9',
      destination: 'main',
      updatedMin: 6 * 24 * 60,
      reviewers: [rv(ANNA, 'none'), rv(DMITRI, 'none')]
    },
    (pr) => ({
      diff: diff([
        ['package.json', 2, 2, 'conflict'],
        ['pnpm-lock.yaml', 61, 48, 'conflict'],
        ['src/db/pool.ts', 8, 5]
      ]),
      comments: [bugbotClean(now)],
      pipelines: [pipeline(now, pr.headCommit, 1840, 'passed', greenSteps, 6 * 24 * 60 + 10)],
      mergeChecks: { requiredApprovals: 2, hasConflicts: true, conflictedFiles: ['package.json', 'pnpm-lock.yaml'] }
    })
  )

  add(
    {
      repo: 'web-checkout',
      id: 871,
      title: 'Lazy-load the payment widgets',
      description: 'WEB-884',
      source: 'feat/lazy-widgets',
      destination: 'main',
      updatedMin: 26 * 60,
      reviewers: [rv(LENA, 'approved'), rv(ANNA, 'none')]
    },
    (pr) => ({
      diff: diff([
        ['src/widgets/loader.ts', 46, 3, 'added'],
        ['src/widgets/PaymentWidgets.tsx', 21, 30],
        ['vite.config.ts', 6, 1]
      ]),
      comments: [bugbotClean(now)],
      pipelines: [pipeline(now, pr.headCommit, 5410, 'passed', greenSteps, 22 * 60 + 5)],
      mergeChecks: noConflicts
    })
  )

  add(
    {
      repo: 'shared-ui',
      id: 97,
      title: 'Loading state for Button',
      source: 'feat/btn-loading',
      destination: 'main',
      updatedMin: 5 * 24 * 60,
      reviewers: [rv(LENA, 'approved'), rv(DMITRI, 'approved')]
    },
    (pr) => ({
      diff: diff([
        ['src/Button/Button.tsx', 28, 6],
        ['src/Button/Button.stories.tsx', 19, 0],
        ['src/Button/Spinner.tsx', 24, 0, 'added']
      ]),
      comments: [bugbotClean(now)],
      pipelines: [pipeline(now, pr.headCommit, 311, 'passed', greenSteps, 5 * 24 * 60 + 5)],
      mergeChecks: noConflicts
    })
  )

  // ----- waiting for my review -----
  const reviewSpecs: PrSpec[] = [
    { repo: 'payments-api', id: 415, title: 'Provider webhook signatures', description: 'PAY-1210', source: 'feat/webhook-sig', destination: 'main', author: ANNA, updatedMin: 90, reviewers: [rv(ME, 'none'), rv(DMITRI, 'approved')] },
    { repo: 'payments-api', id: 411, title: 'Retry metrics for the ledger client', description: 'PAY-1195', source: 'chore/ledger-metrics', destination: 'main', author: DMITRI, updatedMin: 5 * 60, reviewers: [rv(ME, 'none'), rv(ANNA, 'none')] },
    { repo: 'web-checkout', id: 869, title: 'Apple Pay on the checkout page', description: 'WEB-870', source: 'feat/apple-pay', destination: 'main', author: LENA, updatedMin: 26 * 60, reviewers: [rv(ME, 'none'), rv(ANNA, 'approved')] },
    { repo: 'shared-ui', id: 95, title: 'Spacing tokens v2', description: 'UI-40', source: 'feat/spacing-v2', destination: 'main', author: LENA, updatedMin: 2 * 24 * 60, reviewers: [rv(ME, 'none'), rv(DMITRI, 'none')] }
  ]
  for (const s of reviewSpecs) {
    add(
      s,
      (pr) => ({
        diff: diff([
          [`src/${s.source.split('/')[1]}/index.ts`, 60 + s.id % 40, 10],
          [`src/${s.source.split('/')[1]}/index.test.ts`, 40, 0, 'added']
        ]),
        comments: [bugbotClean(now)],
        pipelines: [pipeline(now, pr.headCommit, 2000 + s.id, 'passed', greenSteps, s.updatedMin + 5)],
        mergeChecks: noConflicts
      }),
      'reviewer'
    )
  }

  // ----- history: 37 merged, 3 declined -----
  const repos = ['payments-api', 'web-checkout', 'shared-ui']
  const mergedTitles = [
    'Retries for the ledger client',
    'Mask PAN in logs',
    'Paginate the payments list',
    'Time zone in reports',
    'IBAN validation',
    'Upgrade Node to 22',
    'Cache exchange rates',
    'New receipt format',
    'Dark theme for the widget',
    'Remove the old payment SDK',
    'Flag for the A/B checkout',
    'Index on payment_id'
  ]
  for (let i = 0; i < 40; i++) {
    const repo = repos[i % 3] as string
    const state: PrState = i < 37 ? 'MERGED' : 'DECLINED'
    const id = (repo === 'payments-api' ? 360 : repo === 'web-checkout' ? 800 : 60) + i
    const s: PrSpec = {
      repo,
      id,
      title: `${mergedTitles[i % mergedTitles.length]}${i >= mergedTitles.length ? ` (${Math.floor(i / mergedTitles.length) + 1})` : ''}`,
      description: repo === 'payments-api' ? `PAY-${1100 + i}` : repo === 'web-checkout' ? `WEB-${780 + i}` : `UI-${10 + i}`,
      source: `feat/history-${i}`,
      destination: 'main',
      state,
      updatedMin: (i + 2) * 24 * 60,
      reviewers: [rv(ANNA, 'approved'), rv(DMITRI, 'approved')]
    }
    const said = HISTORY_COMMENTS[i]
    add(s, (pr) => ({
      diff: diff([[`src/history/${i}.ts`, 20 + i * 3, 4]]),
      comments: [bugbotClean(now), ...(said ? [comment(now, said[0], said[1], s.updatedMin + 60, { resolved: true, ...(said[2] ? { inline: { path: said[2], line: 1 } } : {}) })] : [])],
      pipelines: [pipeline(now, pr.headCommit, 1000 + i, 'passed', greenSteps, s.updatedMin + 30)],
      mergeChecks: noConflicts
    }))
  }

  return out
}

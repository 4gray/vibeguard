// English strings, the default UI language. Same shape as ru.ts.
import type { GateId, RiskLevel, Severity } from '@shared/types'
import type { Strings } from './ru'

/** English plural: one (1), many (everything else). */
const pl = (n: number, one: string, many: string) => (n === 1 ? one : many)

const blockers = (n: number) => `${n} ${pl(n, 'blocker', 'blockers')}`

export const en: Strings = {
  locale: 'en-GB',
  app: 'VibeGuard',
  search: 'PR, ticket or branch',
  modelsReview: 'Review',
  modelsChat: 'Chat',
  settingsTitle: 'Settings',
  demoBadge: 'demo',
  agentVia: {
    cursor: 'via Cursor',
    fake: 'demo agent',
    unavailable: 'Cursor not connected',
    help: 'Who answers: Cursor SDK with your key, or the demo agent with canned answers'
  },

  time: {
    justNow: 'just now',
    minutes: (n: number) => `${n} min`,
    hours: (n: number) => `${n} h`,
    yesterday: 'yesterday',
    days: (n: number) => `${n} ${pl(n, 'day', 'days')}`,
    ago: (rel: string) => `${rel} ago`,
    seconds: (n: number) => `${n} s`,
    minSec: (m: number, s: number) => (s ? `${m} min ${s} s` : `${m} min`),
    thousands: (n: number) => `${n}k`,
    millions: (n: string) => `${n}M`
  },

  language: {
    title: 'Interface language',
    help: 'The agent writes assessments and chat answers in the same language.',
    names: { en: 'English', ru: 'Русский' }
  },

  budget: {
    title: 'Models and budget',
    sub: 'Models from your Cursor account, which ones your repositories use, and what has been spent.',
    agent: 'Answering now',
    agentLink: 'Connections',
    catalog: 'Model catalog',
    catalogHelp: 'The list comes from your Cursor account. Pick the review and chat model in each repository’s settings.',
    catalogDemo: 'Demo catalog. Connect Cursor to see the models on your plan.',
    catalogEmpty: 'The catalog appears once you connect Cursor.',
    cols: { model: 'Model', review: 'Reviews in', chat: 'Chat in' },
    notInCatalog: 'not in catalog',
    spend: 'Spend, last 14 days',
    spendHelp: 'Tokens and cost of assessments and chat, as reported by Cursor. Usage included in your plan counts too, so the limit works.',
    spendCols: { day: 'Day', tokens: 'Tokens', cost: 'Cost' },
    today: 'today',
    noSpend: 'Nothing spent yet',
    total: 'Total',
    limits: 'Daily limits',
    limitsHelp: 'An assessment does not start once today’s spend reaches the repository’s limit. Auto-assess waits until tomorrow.',
    limitCols: { repo: 'Repository', limit: 'Limit per day', left: 'Left today' },
    save: 'Save',
    saved: 'Saved'
  },

  rail: {
    work: 'Work',
    mine: 'My PRs',
    review: 'Waiting for my review',
    blocking: 'Blocking me',
    repos: 'Repositories',
    epics: 'Epics',
    updatedAt: 'Updated at',
    today: 'Today',
    tokensWord: 'tokens',
    myPrs: 'My PRs',
    prContext: 'Context of this PR',
    worktree: 'Worktree',
    head: 'HEAD',
    addRepo: 'Add repository',
    account: 'Account',
    connections: 'Connections',
    modelsBudget: 'Models and budget',
    companyRules: 'Company rules',
    phase2: 'later'
  },

  list: {
    titles: {
      mine: 'My pull requests',
      review: 'Waiting for my review',
      blocking: 'Blocking me'
    },
    tabs: { OPEN: 'Open', MERGED: 'Merged', DECLINED: 'Declined' },
    sort: { readiness: 'Sort: readiness', updated: 'Sort: updated' },
    assessChanged: (n: number) => `Assess changed (${n})`,
    assessing: 'Assessing…',
    refresh: 'Refresh',
    cols: {
      pr: 'Pull request',
      readiness: 'Readiness',
      risk: 'Risk',
      pipeline: 'Pipeline',
      review: 'Review',
      bugbot: 'Bugbot',
      jira: 'Jira',
      updated: 'Updated'
    },
    stack: (title: string) => `Stack ${title}`,
    stackCount: (n: number) => `${n} ${pl(n, 'PR', 'PRs')}`,
    plan: 'plan',
    singles: 'Single PRs',
    legend: 'Readiness, in order: pipeline · review · Bugbot · repo rules · merge without conflicts',
    legendColour: 'Colour only for what needs action',
    noTicket: 'no ticket',
    merged: 'Merged',
    declined: 'Declined',
    draft: 'draft',
    empty: 'Nothing here',
    emptyFiltered: 'Nothing found',
    noRepos: 'Add a repository to see your PRs.',
    notConfigured: 'Connect Bitbucket Cloud: your Atlassian email and API token.',
    openSettings: 'Open settings',
    errors: 'Not everything loaded'
  },

  readiness: {
    ready: 'Ready',
    blockers,
    fail: {
      pipeline: 'Pipeline failed',
      review: 'Changes requested',
      bugbot: 'Bugbot finding',
      rules: 'Rule broken',
      merge: 'Conflict'
    } satisfies Record<GateId, string>,
    pending: {
      pipeline: 'Building',
      review: 'Awaiting review',
      bugbot: 'Awaiting Bugbot',
      rules: 'Not assessed',
      merge: 'Checking merge'
    } satisfies Record<GateId, string>,
    short: {
      ready: 'ready',
      blockers,
      fail: { pipeline: 'pipeline', review: 'changes', bugbot: 'bugbot', rules: 'rules', merge: 'conflict' },
      pending: { pipeline: 'build', review: 'review', bugbot: 'bugbot', rules: 'assess', merge: 'merge' }
    }
  },

  gates: {
    names: {
      pipeline: 'Pipeline',
      review: 'Review',
      bugbot: 'Bugbot',
      rules: 'Rules',
      merge: 'Merge'
    } satisfies Record<GateId, string>,
    pipeline: {
      passed: 'passed',
      failed: (step?: string) => (step ? `failed ${step}` : 'failed'),
      running: 'building',
      pending: 'queued',
      stopped: 'stopped',
      none: 'no build'
    },
    review: (a: number, r: number) => `${a} of ${r}`,
    reviewChanges: 'changes requested',
    bugbotNotReviewed: 'not reviewed yet',
    bugbotOpen: (n: number, sev: string) => `${n} ${sev} open`,
    bugbotNone: 'no findings',
    rulesNone: 'not assessed',
    rulesStale: 'assessment outdated',
    rulesCounts: (fail: number, warn: number) =>
      fail || warn ? [fail ? `${fail} fail` : '', warn ? `${warn} warn` : ''].filter(Boolean).join(', ') : 'all hold',
    mergeOk: 'no conflicts',
    mergeConflict: (n: number) => `conflict in ${n} ${pl(n, 'file', 'files')}`
  },

  pipelineCol: {
    passed: 'Passed',
    failed: (step?: string) => (step ? `Failed: ${step.split(':')[0]}` : 'Failed'),
    running: 'Building',
    pending: 'Queued',
    stopped: 'Stopped',
    none: '—'
  },
  reviewChanges: 'Changes',

  risk: {
    level: { low: 'Low', medium: 'Medium', high: 'High' } satisfies Record<RiskLevel, string>,
    levelLower: { low: 'low', medium: 'medium', high: 'high' } satisfies Record<RiskLevel, string>,
    title: (lvl: string) => `Merge risk: ${lvl}`,
    of100: (n: number) => `${n} of 100`,
    criticalPath: (label: string) => `Touches ${label}: `,
    bugbot: (sev: Severity) => `Open Bugbot finding with severity ${sev}`,
    diff: {
      small: 'Small change',
      medium: 'Medium-sized change',
      large: 'Large change',
      huge: 'Very large change'
    },
    diffDetail: (lines: number, files: number) => `: ${lines} ${pl(lines, 'line', 'lines')}, ${files} ${pl(files, 'file', 'files')}`,
    stackedAbove: (n: number) => `${n} more ${pl(n, 'PR is', 'PRs are')} stacked on top and ${pl(n, 'depends', 'depend')} on this one`,
    migrations: 'Has migrations: ',
    noMigrations: 'No migrations'
  },

  detail: {
    openInCursor: 'Open in Cursor',
    cursorNoClone: 'Set the repository’s local folder in its settings to open the PR in Cursor',
    cursorOpening: 'Preparing worktree…',
    cursorOpened: (p: string) => `Opened in Cursor: ${p}`,
    bitbucket: 'Bitbucket',
    demoLink: 'In demo mode links point to a repository that does not exist',
    diffSummary: (files: number) => ` in ${files} ${pl(files, 'file', 'files')}`,
    opened: (ago: string) => `Opened ${ago}`,
    verdictReady: 'Ready to merge',
    verdictBlocked: (n: number) => `Not ready to merge yet: ${blockers(n)}`,
    verdictWaiting: (what: string) => `Not ready to merge yet: ${what.toLowerCase()}`,
    by: 'Assessed by',
    byRules: (n: number) => `against ${n} ${pl(n, 'rule', 'rules')}`,
    commit: 'commit',
    tokens: (k: string) => `${k} tokens`,
    reassess: 'reassess',
    assess: 'assess',
    assessing: 'assessing…',
    staleAssessment: (sha: string) => `assessed at ${sha}, there is a newer commit`,
    notAssessed: 'The agent has not assessed this PR yet',
    noSummary: 'Facts come from Bitbucket. The agent’s assessment adds the repository rules and the ticket’s criteria.',
    pipeline: 'Pipeline',
    pipelineNone: 'No builds for this branch',
    stepFailed: 'failed',
    stepRunning: 'running',
    stepPending: 'waiting',
    stepStopped: 'stopped',
    review: 'Review',
    needApprovals: (n: number) => `${n} ${pl(n, 'approval', 'approvals')} needed`,
    approved: 'approved',
    changesRequested: 'requests changes',
    notLooked: 'not looked yet',
    openDiscussions: 'Open discussions',
    noReviewers: 'No reviewers assigned',
    bugbot: 'Bugbot',
    notes: (n: number) => `${n} ${pl(n, 'finding', 'findings')}`,
    bugbotWaiting: 'Bugbot has not looked at this commit yet',
    bugbotClean: 'No findings',
    rules: 'Repository rules',
    rulesSummary: (pass: number, warn: number, fail: number) =>
      [`${pass} hold`, warn ? `${warn} ${pl(warn, 'warning', 'warnings')}` : '', fail ? `${fail} ${pl(fail, 'violation', 'violations')}` : '']
        .filter(Boolean)
        .join(' · '),
    verdict: { pass: 'Pass', warn: 'Warn', fail: 'Fail' },
    morePassed: (n: number) => `${n} more ${pl(n, 'rule holds', 'rules hold')}`,
    collapse: 'Collapse',
    noAssessmentRules: 'The agent checks the PR against the repository rules when you run an assessment.',
    acceptance: (key?: string) => (key ? `Acceptance criteria ${key}` : 'Acceptance criteria'),
    acceptanceCount: (met: number, total: number) => `${met} of ${total}`,
    noAcceptance: 'No acceptance criteria found in the ticket',
    chatTitle: (id: number) => `Ask about #${id}`,
    agent: 'Agent',
    you: 'You',
    askPlaceholder: 'Ask about this PR',
    readOnly: 'Read-only · edits after confirmation',
    send: 'Send',
    thinking: 'thinking…',
    chatUnavailable: 'Chat works once you connect Cursor in Settings.',
    agentFake: 'demo agent',
    agentCursor: 'Cursor',
    autoAssessing: (n: number) => `Assessing new commits: ${n}`,
    cachedAssessment: 'This commit is already assessed',
    chatError: 'Could not send the message'
  },

  settings: {
    repoSub: (ws: string, slug: string, path: string) => `bitbucket.org/${ws}/${slug}${path ? ` · ${path}` : ''}`,
    agent: 'Agent',
    reviewModel: 'Model for PR assessment',
    reviewModelHelp: 'Included in your plan’s pool. The list comes from your Cursor account.',
    notInCatalog: 'This model is not in your Cursor catalog',
    chatModel: 'Model for chat',
    chatModelHelp: 'You can switch it right in the chat.',
    trigger: 'When to assess',
    triggers: {
      'commit-no-draft': 'On each new commit, except drafts',
      commit: 'On each new commit',
      manual: 'Only manually'
    },
    budget: 'Daily limit',
    spent: (usd: string) => `${usd} spent`,
    rulesFrom: 'Where rules come from',
    layersCols: { level: 'Level', source: 'Source', found: 'Found' },
    levels: { company: 'Company', team: 'Team', repo: 'Repository', skills: 'Skills' },
    foundRules: (n: number, dup: number) =>
      `${n} ${pl(n, 'rule', 'rules')}${dup ? `, ${dup} ${pl(dup, 'duplicate', 'duplicates')} hidden` : ''}`,
    foundSkills: (n: number) => `${n} ${pl(n, 'skill', 'skills')}`,
    foundPages: (n: number) => `${n} ${pl(n, 'page', 'pages')} · 18:02`,
    phase2: 'Confluence — next phase',
    layersHelp: 'A lower-level rule overrides a higher-level one with the same meaning. Each rule in an assessment shows its source.',
    signals: 'Status signals',
    bugbotAccount: 'Bugbot account',
    bugbotHelp: (sevs: string[]) =>
      sevs.length ? `Severity ${sevs.join(' and ')} block readiness.` : 'Bugbot findings do not block readiness.',
    blocking: 'Block readiness',
    jiraKey: 'Jira key in branch or title',
    badRegex: 'Invalid regular expression',
    riskSection: 'Merge risk',
    criticalPaths: 'Critical paths',
    criticalPathsHelp: 'One path per line: glob — what it is. For example: src/payments/** — payment core',
    migrations: 'Where migrations live',
    plans: 'Stack plans',
    harnessTitle: 'File for the repository',
    harnessHelp: 'Commit it and teammates get the same settings when they add the repo.',
    export: 'Export',
    save: 'Save',
    saved: 'Saved',
    exported: (p: string) => `Saved to ${p}`,
    meterDemo: 'Demo mode',
    meterDemoData: 'fixture data',
    meterBitbucket: 'Bitbucket Cloud',
    meterCursor: 'Cursor',
    meterAgent: 'Agent',
    connected: 'connected',
    notConnected: 'not connected',
    keySet: 'set',
    keyNotSet: 'not set',
    addTitle: 'New repository',
    addSub: 'A Bitbucket Cloud repository and its local clone. If the clone has .agents/harness.yaml, its settings are applied.',
    workspace: 'Workspace',
    slug: 'Repository',
    localPath: 'Local folder',
    pick: 'Choose…',
    add: 'Add',
    noRepos: 'No repositories yet'
  },

  account: {
    title: 'Connections',
    sub: 'Tokens are kept in the macOS Keychain through Electron safeStorage and never leave this computer.',
    demo: 'Demo mode',
    demoHelp:
      'PRs, builds and comments come from fixtures; Bitbucket is not called. Cursor is called only if real-Cursor assessment is switched on below. Turn it off on your work Mac once Bitbucket is connected.',
    bitbucket: 'Bitbucket Cloud',
    bitbucketHelp:
      'Needs an Atlassian “API token with scopes” for the Bitbucket app: read:repository:bitbucket, read:pullrequest:bitbucket, read:pipeline:bitbucket, read:user:bitbucket. Read-only access.',
    createToken: 'Create token',
    email: 'Atlassian account email',
    workspace: 'Workspace',
    token: 'API token',
    tokenSaved: 'saved — enter a new one to replace it',
    test: 'Test',
    testOk: (u: string) => `Works: ${u}`,
    testFail: (e: string) => `Did not work: ${e}`,
    save: 'Save',
    disconnect: 'Disconnect',
    cursor: 'Cursor',
    cursorHelp:
      'PR assessment and chat run through Cursor SDK on models from your Cursor catalog. Needs a Pro, Business or Teams plan: the SDK does not work on Free.',
    cursorLogin: 'Sign in with Cursor',
    cursorLoginWaiting: 'Waiting for sign-in in the browser…',
    cursorLoginLink: 'Browser did not open? Open the link',
    cursorCancel: 'Cancel',
    cursorOr: 'or paste an API key from Cursor Dashboard → API Keys',
    cursorKey: 'API key',
    cursorVia: { login: 'Browser sign-in', key: 'API key' },
    cursorExpires: (date: string) => `key valid until ${date}`,
    cursorTestOk: (u: string, n: number) => `Works: ${u}, ${n} ${pl(n, 'model', 'models')} in the catalog`,
    demoWithCursor: 'Assess demo PRs with real Cursor',
    demoWithCursorHelp:
      'PRs and builds stay from fixtures, while assessment and chat run on Cursor SDK with your key. A way to try the agent before Bitbucket is connected. Usage counts against your plan.',
    secureOff: 'Encryption is unavailable: tokens cannot be saved.',
    saved: 'Saved'
  },

  errors: {
    generic: 'Something went wrong',
    budget: 'Daily limit reached',
    agentUnavailable: 'The agent needs Cursor',
    codes: {
      'agent-unavailable': 'The agent is unavailable: connect Cursor',
      'cursor-plan-required': 'Cursor SDK does not work on the Free plan: it needs Pro, Business or Teams',
      'cursor-auth': 'Cursor rejected the key: sign in again or paste a new one',
      'cursor-rate-limit': 'Cursor asks to wait: too many requests',
      'cursor-network': 'Cannot reach Cursor',
      'cursor-model': 'This model is not in your Cursor catalog: pick another in the repository settings',
      'cursor-bad-output': 'The agent replied in the wrong format, even on a second try',
      'cursor-busy': 'The agent is still answering the previous message',
      'cursor-login-cancelled': 'Sign-in cancelled',
      'cursor-not-installed': 'Could not find the Cursor app',
      'budget-exceeded': 'Daily limit reached',
      'no-local-clone': 'No local clone of the repository: set its folder in the repository settings',
      'commit-missing': 'The PR head commit is not in the local clone: run git fetch',
      'worktree-dirty': 'This PR’s worktree has uncommitted edits: commit or revert them',
      'secure-storage-unavailable': 'Encryption is unavailable: keys cannot be saved',
      'not-configured': 'No key saved',
      'bitbucket-not-configured': 'Bitbucket is not connected'
    }
  }
}

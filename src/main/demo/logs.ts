// Demo step logs in the shape Bitbucket writes them: a setup preamble, then each script command
// echoed with "+ ", tool output with ANSI colours, and a teardown. Deterministic per step name.
import type { PipelineStep } from '@shared/types'

const E = '\x1b['
const c = {
  red: (s: string) => `${E}31m${s}${E}39m`,
  green: (s: string) => `${E}32m${s}${E}39m`,
  yellow: (s: string) => `${E}33m${s}${E}39m`,
  cyan: (s: string) => `${E}36m${s}${E}39m`,
  gray: (s: string) => `${E}90m${s}${E}39m`,
  bold: (s: string) => `${E}1m${s}${E}22m`,
  dim: (s: string) => `${E}2m${s}${E}22m`
}

function seeded(name: string): () => number {
  let h = 2166136261
  for (const ch of name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

const preamble = (image: string) => [
  'Runner matching labels:',
  '    - linux',
  '    - self.hosted',
  `Images used:`,
  `    build : docker.io/library/${image}`,
  `    docker : docker-public.packages.atlassian.com/sox/atlassian/bitbucket-pipelines-docker-daemon:v26`,
  '+ umask 000',
  '',
  '+ GIT_LFS_SKIP_SMUDGE=1 retry 6 git clone --branch="refunds/2-service" --depth 50 https://x-token-auth:$REPOSITORY_OAUTH_ACCESS_TOKEN@bitbucket.org/$BITBUCKET_REPO_FULL_NAME.git $BUILD_DIR',
  "Cloning into '/opt/atlassian/pipelines/agent/build'...",
  '',
  '+ git reset --hard a91f3c2d7e5b',
  'HEAD is now at a91f3c2 Refund service: idempotency keys and retries',
  '',
  '+ git config user.name bitbucket-pipelines',
  '',
  '+ git config remote.origin.fetch "+refs/heads/*:refs/remotes/origin/*"',
  '',
  'Cache "pnpm": Downloading',
  'Cache "pnpm": Downloaded 412.6 MiB in 6 seconds',
  'Cache "pnpm": Extracting',
  'Cache "pnpm": Extracted in 4 seconds',
  ''
]

const teardown = (ok: boolean) => [
  '',
  'Searching for files matching artifact pattern coverage/**',
  ok ? 'Artifact pattern coverage/** matched 14 files with a total size of 402.1 KiB' : 'Artifact pattern coverage/** matched no files',
  '',
  'Searching for test report files in directories named [test-results, failsafe-reports, test-reports, TestResults, surefire-reports] down to a depth of 4',
  'Finished scanning for test reports. Found 0 test report files.',
  ok ? 'Merged test suites, total number tests is 0, with 0 failures and 0 errors.' : 'Merged test suites, total number tests is 0, with 0 failures and 0 errors.',
  ''
]

function install(r: () => number): string[] {
  const out = ['+ corepack enable && pnpm install --frozen-lockfile', 'Lockfile is up to date, resolution step is skipped']
  for (let i = 1; i <= 6; i++) out.push(`Progress: resolved ${i * 214}, reused ${i * 214 - 3}, downloaded 3, added ${i * 190}`)
  out.push(
    `Packages: ${c.green('+1284')}`,
    c.green('++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++++'),
    `${c.yellow(' WARN ')} deprecated inflight@1.0.6: This module is not supported, and leaks memory.`,
    `${c.yellow(' WARN ')} deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported`,
    '',
    `dependencies:`,
    `+ fastify ${c.gray('5.2.1')}`,
    `+ pg ${c.gray('8.13.1')}`,
    `+ zod ${c.gray('4.1.12')}`,
    '',
    `Done in ${(20 + r() * 20).toFixed(1)}s`,
    '',
    '+ pnpm nx show projects --affected --base=origin/main',
    'payments-api',
    'refunds',
    'shared-money'
  )
  return out
}

function lint(): string[] {
  return [
    '+ pnpm lint',
    '',
    '> payments-api@4.12.0 lint /opt/atlassian/pipelines/agent/build',
    '> eslint . --max-warnings=0',
    '',
    '',
    '+ pnpm typecheck',
    '',
    '> payments-api@4.12.0 typecheck /opt/atlassian/pipelines/agent/build',
    '> tsc --noEmit -p tsconfig.json',
    '',
    `${c.green('✓')} No type errors`
  ]
}

const SUITES = [
  'refund.service',
  'refund.repo',
  'refund.routes',
  'money',
  'currency',
  'idempotency',
  'ledger',
  'outbox',
  'webhooks',
  'payouts',
  'customers',
  'invoices'
]

function tests(name: string, r: () => number, fail?: string): string[] {
  const kind = name.includes('integration') ? 'integration' : 'unit'
  const out = [`+ pnpm vitest run --project ${kind} --reporter=default`, '', ` ${c.bold(c.cyan('RUN'))}  ${c.cyan('v3.2.4')} /opt/atlassian/pipelines/agent/build`, '']
  let passed = 0
  for (const s of SUITES) {
    const n = 4 + Math.floor(r() * 14)
    passed += n
    const failing = fail && s === 'refund.service'
    const ms = Math.floor(40 + r() * 900)
    out.push(
      failing
        ? ` ${c.red('❯')} test/${kind}/${s}.test.ts ${c.dim(`(${n} tests | ${c.red('1 failed')}) ${ms}ms`)}`
        : ` ${c.green('✓')} test/${kind}/${s}.test.ts ${c.dim(`(${n} tests) ${ms}ms`)}`
    )
    if (failing) {
      out.push(
        `   ${c.green('✓')} RefundService › creates a refund for a captured payment ${c.dim('12ms')}`,
        `   ${c.green('✓')} RefundService › rejects a refund above the captured amount ${c.dim('4ms')}`,
        `   ${c.red('×')} RefundService › retries with same key ${c.dim('203ms')}`,
        `     ${c.red('→ expected 1 refund, received 2')}`
      )
      passed -= 1
    }
  }
  out.push('')
  if (fail) {
    out.push(
      c.red('⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯'),
      '',
      ` ${c.red(c.bold(' FAIL '))} test/${kind}/refund.service.test.ts > RefundService > retries with same key`,
      `${c.red(c.bold('AssertionError'))}: ${c.red('expected 1 refund, received 2')}`,
      '',
      `${c.green('- Expected')}`,
      `${c.red('+ Received')}`,
      '',
      `${c.green('- 1')}`,
      `${c.red('+ 2')}`,
      '',
      ` ${c.cyan('❯')} test/${kind}/refund.service.test.ts:84:31`,
      `     82|     await service.refund(payment.id, { amount: 1200, key: 'r-1' })`,
      `     83|     await service.refund(payment.id, { amount: 1200, key: 'r-1' })`,
      `     84|     expect(await repo.countFor(payment.id)).toBe(1)`,
      `       |                               ${c.red('^')}`,
      `     85|   })`,
      '',
      c.red('⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯'),
      '',
      ` ${c.dim('Test Files')}  ${c.red(c.bold('1 failed'))} | ${c.green(c.bold(`${SUITES.length - 1} passed`))} (${SUITES.length})`,
      `      ${c.dim('Tests')}  ${c.red(c.bold('1 failed'))} | ${c.green(c.bold(`${passed} passed`))} (${passed + 1})`,
      `   ${c.dim('Duration')}  ${(150 + r() * 70).toFixed(2)}s`,
      '',
      `${c.red(' ELIFECYCLE ')} Test failed. See above for more details.`
    )
  } else {
    out.push(
      ` ${c.dim('Test Files')}  ${c.green(c.bold(`${SUITES.length} passed`))} (${SUITES.length})`,
      `      ${c.dim('Tests')}  ${c.green(c.bold(`${passed} passed`))} (${passed})`,
      `   ${c.dim('Duration')}  ${(60 + r() * 90).toFixed(2)}s`
    )
  }
  return out
}

function semgrep(): string[] {
  return [
    '+ semgrep ci --config p/typescript --config p/secrets',
    'Scanning 412 files with 1,206 Code rules:',
    '  Language      Rules   Files          Origin      Rules',
    ' ─────────────────────────────        ───────────────────',
    '  <multilang>      58     412          Community    1,206',
    '  ts              211     318',
    '',
    `${c.bold('Ran 1,206 rules on 412 files: 0 findings.')}`,
    `${c.green('✔')} No blocking findings.`
  ]
}

function image(name: string): string[] {
  return [
    `+ docker build -t acme/payments-api:pr-413 .`,
    '#0 building with "default" instance using docker driver',
    '#1 [internal] load build definition from Dockerfile',
    '#1 transferring dockerfile: 1.21kB done',
    '#2 [internal] load metadata for docker.io/library/node:22-alpine',
    '#5 [build 2/6] WORKDIR /app',
    '#5 CACHED',
    '#9 [build 6/6] RUN pnpm build',
    '#9 DONE 21.4s',
    '#12 exporting to image',
    '#12 writing image sha256:6f1c2b0d0d7e0a3a24a1c1f0a8e6b4d9c3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8 done',
    '#12 naming to docker.io/acme/payments-api:pr-413 done',
    '',
    `+ pipe: atlassian/aws-ecr-push-image:2.4.2`,
    `${c.cyan('INFO:')} Executing the aws-ecr-push-image pipe...`,
    `${c.cyan('INFO:')} Successfully pushed ${name.toLowerCase().includes('push') ? 'acme/payments-api:pr-413' : 'image'}`
  ]
}

function body(step: PipelineStep, r: () => number): string[] {
  const n = step.name.toLowerCase()
  if (n.includes('install')) return install(r)
  if (n.includes('lint')) return lint()
  if (n.includes('semgrep')) return semgrep()
  if (n.includes('image') || n.includes('build')) return image(step.name)
  return tests(n, r, step.status === 'failed' ? step.failureExcerpt : undefined)
}

/** The log a demo step would have; null while it has not started. */
export function demoStepLog(step: PipelineStep): string | null {
  if (step.status === 'pending' || (step.status === 'stopped' && !step.startedOn)) return null
  const r = seeded(step.name)
  const lines = [...preamble('node:22-bookworm'), ...body(step, r)]
  if (step.status === 'running') {
    // a running step stops mid-output
    return lines.slice(0, Math.max(30, Math.floor(lines.length * 0.7))).join('\n') + '\n'
  }
  const ok = step.status === 'passed'
  lines.push(...teardown(ok))
  return lines.join('\n') + '\n'
}

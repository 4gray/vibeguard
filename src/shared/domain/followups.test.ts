import { describe, expect, it } from 'vitest'
import type { FollowUp, PrComment } from '../types'
import {
  doNowRequest,
  followUpKey,
  followUpsFromBugbot,
  followUpsFromComments,
  groupFollowUps,
  inboxTab,
  isActiveFollowUp,
  guessCategory,
  handoffMarkdown,
  isDeferredComment,
  sanitizeDrafts,
  slugify,
  sortFollowUps,
  splitNextSteps,
  titleFrom,
  wakeDue
} from './followups'

const fu = (over: Partial<FollowUp> = {}): FollowUp => ({
  id: 'f1',
  repoId: 'acme/payments-api',
  prKey: 'acme/payments-api#413',
  prId: 413,
  title: 'Add backoff to webhook retries',
  body: 'Retries hammer the PSP.',
  category: 'bugfix',
  priority: 1,
  status: 'new',
  origin: { kind: 'assessment' },
  dedupeKey: 'k',
  createdOn: '2026-11-28T10:00:00Z',
  updatedOn: '2026-11-28T10:00:00Z',
  ...over
})

const comment = (body: string, over: Partial<PrComment> = {}): PrComment => ({
  id: 1,
  author: { id: 'a', displayName: 'Anna K.' },
  body,
  createdOn: '2026-11-28T10:00:00Z',
  resolved: false,
  deleted: false,
  ...over
})

describe('follow-up keys', () => {
  it('ignores case, punctuation and spacing in the title', () => {
    const a = followUpKey('r', { category: 'bugfix', title: 'Add backoff to retries.', where: [{ path: 'a.ts' }] })
    const b = followUpKey('r', { category: 'bugfix', title: '  add `backoff`  to retries ', where: [{ path: 'a.ts', line: 3 }] })
    expect(a).toBe(b)
    expect(followUpKey('r', { category: 'tests', title: 'Add backoff to retries' })).not.toBe(a)
  })
})

describe('review comments that defer work', () => {
  it('recognises English and Russian wording', () => {
    expect(isDeferredComment("Fine for now, but let's add a contract test in a follow-up.")).toBe(true)
    expect(isDeferredComment('Can we do this in a separate PR?')).toBe(true)
    expect(isDeferredComment('nit: rename this')).toBe(true)
    expect(isDeferredComment('Давай это в отдельном PR')).toBe(true)
    expect(isDeferredComment('Сделаем потом')).toBe(true)
    expect(isDeferredComment('Why a Redis lock and not a keys table?')).toBe(false)
    expect(isDeferredComment('This is a follower count')).toBe(false)
  })

  it('turns them into drafts, skipping Bugbot and deleted comments', () => {
    const found = followUpsFromComments(
      [
        comment("Fine for now, but let's add a contract test in a follow-up. Thanks!", { inline: { path: 'src/a.ts', line: 22 } }),
        comment('nit: typo in the name, later'),
        comment('follow-up please', { deleted: true }),
        comment('follow-up from the bot', { author: { id: 'b', displayName: 'Cursor Bugbot' } })
      ],
      (c) => c.author.displayName.includes('Bugbot')
    )
    expect(found).toHaveLength(2)
    expect(found[0]?.draft).toMatchObject({ title: "Fine for now, but let's add a contract test in a follow-up.", category: 'tests', priority: 2, where: [{ path: 'src/a.ts', line: 22 }] })
    expect(found[0]?.origin).toMatchObject({ kind: 'comment', author: 'Anna K.' })
    expect(found[1]?.draft).toMatchObject({ category: 'style', priority: 3 })
  })

  it('makes a short title from the first sentence', () => {
    expect(titleFrom('**please** fix [this](http://x). More text')).toBe('Please fix this.')
    expect(titleFrom('a'.repeat(200)).length).toBe(90)
  })
})

describe('Bugbot notes', () => {
  it('keeps open notes the repo does not block on', () => {
    const notes = [
      { commentId: 1, severity: 'high' as const, title: 'Race in lock', path: 'a.ts', line: 3, open: true },
      { commentId: 2, severity: 'low' as const, title: 'Unused parameter `tx`', path: 'b.ts', line: 31, open: true },
      { commentId: 3, severity: 'low' as const, title: 'Old', open: false }
    ]
    const found = followUpsFromBugbot(notes, ['high', 'medium'])
    expect(found.map((f) => f.draft.title)).toEqual(['Unused parameter tx'])
    expect(found[0]?.draft.priority).toBe(3)
    expect(found[0]?.draft.where).toEqual([{ path: 'b.ts', line: 31 }])
  })
})

describe('agent output', () => {
  it('cleans follow-ups: categories, priorities, locations, limits', () => {
    const d = sanitizeDrafts([
      { title: ' Add backoff ', body: 'why', category: 'perf', priority: 'P1', where: ['src/a.ts:31-58'], done: ['x', 3] },
      { title: '', body: 'no title' },
      { title: 'Add a test', category: 'nonsense', priority: 9, where: { path: 'b.ts', line: 2 } },
      'junk'
    ])
    expect(d).toEqual([
      { title: 'Add backoff', body: 'why', category: 'optimization', priority: 1, where: [{ path: 'src/a.ts', line: 31, endLine: 58 }], done: ['x'] },
      { title: 'Add a test', body: '', category: 'tests', priority: 2, where: [{ path: 'b.ts', line: 2 }] }
    ])
    expect(sanitizeDrafts(Array.from({ length: 9 }, (_, i) => ({ title: `t${i}` })))).toHaveLength(5)
    expect(sanitizeDrafts(null)).toEqual([])
  })

  it('splits the Next block off a chat answer', () => {
    const r = splitNextSteps(
      'Do X.\n\n```next\n[{"kind":"question","text":"Why?"},{"kind":"task","text":"Add a test","category":"tests","priority":3},{"kind":"task","text":""}]\n```\n'
    )
    expect(r.text).toBe('Do X.')
    expect(r.next).toEqual([
      { kind: 'question', text: 'Why?' },
      { kind: 'task', text: 'Add a test', category: 'tests', priority: 3 }
    ])
    expect(splitNextSteps('No block')).toEqual({ text: 'No block', next: [] })
    expect(splitNextSteps('Text\n```next\nnot json\n```')).toEqual({ text: 'Text', next: [] })
  })

  it('guesses a category from words', () => {
    expect(guessCategory('Leaks a token to logs')).toBe('security')
    expect(guessCategory('Обновить README')).toBe('docs')
    expect(guessCategory('Something vague')).toBe('refactor')
  })
})

describe('the Inbox over time', () => {
  it('sorts by priority, then newest', () => {
    const list = sortFollowUps([
      fu({ id: 'a', priority: 2, createdOn: '2026-11-28T10:00:00Z' }),
      fu({ id: 'b', priority: 0 }),
      fu({ id: 'c', priority: 2, createdOn: '2026-11-28T12:00:00Z' })
    ])
    expect(list.map((f) => f.id)).toEqual(['b', 'c', 'a'])
  })

  it('wakes snoozed items on their day or when their PR merges', () => {
    const now = Date.parse('2026-11-30T10:00:00Z')
    const due = wakeDue(
      [
        fu({ id: 'date', status: 'later', later: { until: '2026-11-30T09:00:00Z' } }),
        fu({ id: 'future', status: 'later', later: { until: '2026-12-02T09:00:00Z' } }),
        fu({ id: 'merge', status: 'later', later: { untilMerged: true } }),
        fu({ id: 'open', status: 'queued' })
      ],
      now,
      (k) => k === 'acme/payments-api#413'
    )
    expect(due.map((f) => [f.id, f.status, f.later])).toEqual([
      ['date', 'new', undefined],
      ['merge', 'new', undefined]
    ])
  })
})

describe('handoff', () => {
  it('writes a self-contained task with rules and done-when checks', () => {
    const md = handoffMarkdown(
      fu({ where: [{ path: 'src/refund.webhook.ts', line: 31, endLine: 58 }], done: ['Backoff with jitter'], origin: { kind: 'comment', author: 'Anna K.', quote: 'later please' } }),
      { repo: 'payments-api', base: 'refunds/2-service', prId: 413, prTitle: 'Refund service', rules: ['Domain errors extend DomainError (.agents/rules/errors.md)'] }
    )
    expect(md).toContain('# Add backoff to webhook retries')
    expect(md).toContain('Repo payments-api · base `refunds/2-service` (#413 Refund service) · P1 · bugfix')
    expect(md).toContain('- `src/refund.webhook.ts:31-58`')
    expect(md).toContain('Anna K.: "later please"')
    expect(md).toContain('- Domain errors extend DomainError (.agents/rules/errors.md)')
    expect(md).toContain('## Done when\n- Backoff with jitter')
    expect(doNowRequest(fu({ done: ['A test'] }))).toBe('Add backoff to webhook retries\n\nRetries hammer the PSP.\nDone when:\n- A test')
  })

  it('makes file names from titles in any script', () => {
    expect(slugify('Add backoff to: webhook retries!')).toBe('add-backoff-to-webhook-retries')
    expect(slugify('Исправить округление')).toBe('исправить-округление')
    expect(slugify('***')).toBe('follow-up')
  })
})

describe('Inbox tabs and groups', () => {
  it('puts P0 and P1 in Now, P2 in Next, P3 in Some day', () => {
    expect([0, 1, 2, 3].map((p) => inboxTab(p as 0 | 1 | 2 | 3))).toEqual(['now', 'now', 'next', 'someday'])
  })

  it('treats only new and queued items as active', () => {
    expect(['new', 'queued', 'later', 'handed-off', 'done', 'dismissed'].map((status) => isActiveFollowUp({ status: status as FollowUp['status'] })))
      .toEqual([true, true, false, false, false, false])
  })

  it('groups by PR, repo-wide items per repository, most urgent group first', () => {
    const groups = groupFollowUps([
      fu({ id: 'a', priority: 2 }),
      fu({ id: 'b', priority: 1, prKey: 'acme/web-checkout#866', prId: 866, repoId: 'acme/web-checkout' }),
      fu({ id: 'c', priority: 0, prKey: 'acme/web-checkout#866', prId: 866, repoId: 'acme/web-checkout' }),
      fu({ id: 'd', priority: 1, prKey: undefined, prId: undefined, createdOn: '2026-11-27T10:00:00Z' }),
      fu({ id: 'e', priority: 1 })
    ])
    expect(groups.map((g) => g.key)).toEqual(['acme/web-checkout#866', 'acme/payments-api#413', 'repo:acme/payments-api'])
    expect(groups[0]?.items.map((f) => f.id)).toEqual(['c', 'b'])
    expect(groups[1]?.items.map((f) => f.id)).toEqual(['e', 'a'])
    expect(groups[2]).toMatchObject({ repoId: 'acme/payments-api', items: [{ id: 'd' }] })
  })
})

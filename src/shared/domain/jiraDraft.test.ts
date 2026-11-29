import { describe, expect, it } from 'vitest'
import type { FollowUp, JiraProjectMeta } from '../types'
import {
  defaultProject,
  draftFromFollowUp,
  extraFields,
  fitDraft,
  issueFields,
  issueTypeFor,
  missingRequired,
  parseTicket,
  projectFromPattern,
  ticketPrompt,
  toAdf
} from './jiraDraft'

const item = (over: Partial<FollowUp> = {}): FollowUp => ({
  id: 'fu-1',
  repoId: 'acme/payments-api',
  prKey: 'acme/payments-api#413',
  prId: 413,
  title: 'Add a contract test for POST /refunds/:id/cancel',
  body: 'The new endpoint has no contract test yet.',
  category: 'tests',
  priority: 1,
  where: [{ path: 'src/refunds/refund.controller.ts', line: 22, endLine: 30 }],
  done: ['test/contract/refunds.cancel.test.ts covers 200 and 409'],
  status: 'new',
  origin: { kind: 'comment', author: 'Anna K.', quote: "let's add a contract test\nin a follow-up" },
  dedupeKey: 'k',
  createdOn: '2026-11-29T09:00:00.000Z',
  updatedOn: '2026-11-29T09:00:00.000Z',
  ...over
})

const meta = (over: Partial<JiraProjectMeta> = {}): JiraProjectMeta => ({
  project: 'PAY',
  issueTypes: ['Task', 'Bug', 'Story', 'Epic'],
  issueType: 'Task',
  priorities: ['Highest', 'High', 'Medium', 'Low', 'Lowest'],
  fields: [
    { id: 'summary', name: 'Summary', required: true, kind: 'string' },
    { id: 'priority', name: 'Priority', required: false, kind: 'option', options: ['High'] },
    { id: 'labels', name: 'Labels', required: false, kind: 'unsupported' },
    { id: 'reporter', name: 'Reporter', required: true, kind: 'unsupported', hasDefault: true },
    { id: 'customfield_10050', name: 'Team', required: true, kind: 'option', options: ['Refunds'] },
    { id: 'customfield_10040', name: 'Definition of done', required: false, kind: 'unsupported' },
    { id: 'customfield_10060', name: 'Story points', required: true, kind: 'number', hasDefault: true }
  ],
  ...over
})

const ctx = { project: 'PAY', repo: 'payments-api', pr: { id: 413, title: 'Cancel refunds', url: 'https://bitbucket.org/acme/payments-api/pull-requests/413' }, epic: 'PAY-1200' }

describe('project', () => {
  it('comes from settings, then the PR key, then the key pattern', () => {
    expect(projectFromPattern('PAY-\\d+')).toBe('PAY')
    expect(projectFromPattern('^WEB-[0-9]+')).toBe('WEB')
    expect(projectFromPattern('[A-Z]+-\\d+')).toBeNull()
    expect(defaultProject({ jiraKeyPattern: 'PAY-\\d+', jiraCreate: { project: ' ops ' } }, 'PAY-1')).toBe('OPS')
    expect(defaultProject({ jiraKeyPattern: '[A-Z]+-\\d+' }, 'CORE-12')).toBe('CORE')
    expect(defaultProject({ jiraKeyPattern: 'PAY-\\d+' })).toBe('PAY')
    expect(defaultProject({ jiraKeyPattern: '' })).toBe('')
  })

  it('picks a bug for bugs, a task otherwise, from what the project has', () => {
    expect(issueTypeFor('bugfix', ['Task', 'Bug'])).toBe('Bug')
    expect(issueTypeFor('security', ['Task'])).toBe('Task')
    expect(issueTypeFor('tests', ['Epic', 'Story'])).toBe('Story')
    expect(issueTypeFor('tests', ['Epic', 'Sub-task', 'Ticket'])).toBe('Ticket')
    expect(issueTypeFor('docs')).toBe('Task')
  })
})

describe('draftFromFollowUp', () => {
  it('writes the body, where and context, with the PR and the reviewer', () => {
    const d = draftFromFollowUp(item(), ctx)
    expect(d).toMatchObject({ project: 'PAY', issueType: 'Task', priority: 'High', parent: 'PAY-1200', sprint: false, labels: ['vibeguard', 'tests'] })
    expect(d.summary).toBe('Add a contract test for POST /refunds/:id/cancel')
    expect(d.acceptance).toEqual(['test/contract/refunds.cancel.test.ts covers 200 and 409'])
    expect(d.description).toBe(
      [
        'The new endpoint has no contract test yet.',
        '',
        '## Where',
        '- `src/refunds/refund.controller.ts:22-30`',
        '',
        '## Context',
        'Found in payments-api PR #413 "Cancel refunds": https://bitbucket.org/acme/payments-api/pull-requests/413',
        '',
        `Anna K. wrote: "let's add a contract test in a follow-up"`
      ].join('\n')
    )
  })

  it('works without a PR, a body or an epic', () => {
    const d = draftFromFollowUp(item({ body: 'Same as title', title: 'Same as title', where: undefined, done: undefined, origin: { kind: 'bugbot' }, category: 'bugfix', priority: 0 }), {
      project: 'PAY',
      repo: 'payments-api',
      labels: ['from review', 'tests']
    })
    expect(d.description).toBe('## Context\nFound in payments-api.\n\nReported by Cursor Bugbot.')
    expect(d).toMatchObject({ issueType: 'Bug', priority: 'Highest', acceptance: [], labels: ['vibeguard', 'bugfix', 'from-review', 'tests'] })
    expect(d.parent).toBeUndefined()
  })
})

describe('fitting to the project', () => {
  it('keeps known values, fixes case, drops what the project lacks', () => {
    const d = draftFromFollowUp(item({ category: 'bugfix' }), ctx)
    expect(fitDraft({ ...d, issueType: 'bug', priority: 'high' }, meta())).toMatchObject({ issueType: 'Bug', priority: 'High' })
    expect(fitDraft({ ...d, issueType: 'Defect' }, meta({ issueTypes: ['Task', 'Bug'] })).issueType).toBe('Bug')
    expect(fitDraft({ ...d, priority: 'P1' }, meta()).priority).toBeUndefined()
    expect(fitDraft(d, meta({ fields: [] })).priority).toBeUndefined()
    expect(fitDraft(d, null)).toBe(d)
  })

  it('asks only for required fields without a default that the draft does not fill', () => {
    expect(extraFields(meta()).map((f) => f.name)).toEqual(['Team'])
    expect(extraFields(meta(), 'customfield_10050')).toEqual([])
    const d = { ...draftFromFollowUp(item(), ctx), summary: ' ' }
    expect(missingRequired(d, meta())).toEqual(['summary', 'Team'])
    expect(missingRequired({ ...d, project: '', summary: 'x', extra: { customfield_10050: 'Refunds' } }, meta())).toEqual(['project'])
  })
})

describe('issueFields', () => {
  it('builds the create body, criteria into their field', () => {
    const d = { ...draftFromFollowUp(item(), ctx), extra: { customfield_10050: 'Refunds', customfield_10060: '3' } }
    const f = issueFields(d, meta(), 'customfield_10040')
    expect(f).toMatchObject({
      project: { key: 'PAY' },
      issuetype: { name: 'Task' },
      summary: d.summary,
      priority: { name: 'High' },
      labels: ['vibeguard', 'tests'],
      parent: { key: 'PAY-1200' },
      customfield_10050: { value: 'Refunds' }
    })
    // a number field with a default is not asked for, so the draft does not send it
    expect(f.customfield_10060).toBeUndefined()
    expect(f.customfield_10040).toEqual({ type: 'doc', version: 1, content: [expect.objectContaining({ type: 'bulletList' })] })
    expect(JSON.stringify(f.description)).not.toContain('Acceptance criteria')
  })

  it('puts the criteria in the description when the project has no such field, and skips labels Jira cannot take', () => {
    const d = draftFromFollowUp(item(), ctx)
    const f = issueFields(d, meta({ fields: [] }), 'customfield_10040')
    expect(JSON.stringify(f.description)).toContain('Acceptance criteria')
    expect(f.customfield_10040).toBeUndefined()
    expect(f.labels).toBeUndefined()
    expect(issueFields(d, null).labels).toEqual(['vibeguard', 'tests'])
  })
})

describe('toAdf', () => {
  it('turns light Markdown into headings, lists, paragraphs, code and links', () => {
    const doc = toAdf('Intro line\nstill intro\n\n## Where\n- `a.ts:1`\n- see https://x.io/y\n\nTail')
    expect(doc).toEqual({
      type: 'doc',
      version: 1,
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Intro line still intro' }] },
        { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Where' }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a.ts:1', marks: [{ type: 'code' }] }] }] },
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'see ' }, { type: 'text', text: 'https://x.io/y', marks: [{ type: 'link', attrs: { href: 'https://x.io/y' } }] }] }]
            }
          ]
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Tail' }] }
      ]
    })
  })
})

describe('rewrite prompt', () => {
  it('sends the draft and the notes, and asks for JSON', () => {
    const p = ticketPrompt({ draft: draftFromFollowUp(item(), ctx), notes: ['PAY tickets keep acceptance criteria in a "Definition of done" list'] })
    expect(p).toContain('Jira project PAY')
    expect(p).toContain('- test/contract/refunds.cancel.test.ts covers 200 and 409')
    expect(p).toContain('# Notes about this team and its tickets\n- PAY tickets keep')
    expect(p).toContain('Reply with one JSON object')
  })

  it('reads the JSON reply, even with prose around it', () => {
    expect(parseTicket('Here:\n```json\n{"summary": "  Cover  cancel ", "description": "## Problem\\nx", "acceptance": ["a", "", 3, " b "]}\n```')).toEqual({
      summary: 'Cover cancel',
      description: '## Problem\nx',
      acceptance: ['a', 'b']
    })
    expect(parseTicket('no json')).toBeNull()
    expect(parseTicket('{"description": "x"}')).toBeNull()
    expect(parseTicket('{bad')).toBeNull()
  })
})

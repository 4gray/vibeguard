import { describe, expect, it } from 'vitest'
import { AtlassianHttpError, CloudAtlassianProvider, siteUrl, type HttpFetch } from './cloud'

interface Call {
  url: string
  method?: string
  body?: string
  auth?: string
}

function fake(routes: Record<string, unknown | ((body: unknown) => unknown)>, status: Record<string, number> = {}) {
  const calls: Call[] = []
  const fetch: HttpFetch = async (url, init) => {
    calls.push({ url, ...(init.method ? { method: init.method } : {}), ...(init.body ? { body: init.body } : {}), auth: init.headers.Authorization })
    const path = url.replace('https://acme.atlassian.net', '')
    const key = Object.keys(routes).find((k) => path.startsWith(k))
    const code = Object.entries(status).find(([k]) => path.startsWith(k))?.[1] ?? (key ? 200 : 404)
    const r = key ? routes[key] : {}
    const body = typeof r === 'function' ? (r as (b: unknown) => unknown)(init.body ? JSON.parse(init.body) : undefined) : r
    return { ok: code < 400, status: code, json: async () => body }
  }
  return { fetch, calls }
}

const provider = (f: HttpFetch) => new CloudAtlassianProvider({ site: 'acme', email: 'me@acme.io', token: 't0k', fetch: f })

describe('CloudAtlassianProvider', () => {
  it('normalises the site', () => {
    expect(siteUrl('acme')).toBe('https://acme.atlassian.net')
    expect(siteUrl('https://Acme.atlassian.net/jira/your-work')).toBe('https://acme.atlassian.net')
    expect(siteUrl('jira.acme.io')).toBe('https://jira.acme.io')
  })

  it('reads an issue with criteria from the description and the epic progress', async () => {
    const { fetch, calls } = fake({
      '/rest/api/3/issue/PAY-1202': {
        key: 'PAY-1202',
        fields: {
          summary: 'Idempotent refunds',
          status: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
          issuetype: { name: 'Story' },
          description: {
            type: 'doc',
            content: [
              { type: 'heading', content: [{ type: 'text', text: 'Acceptance criteria' }] },
              { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'No double refunds' }] }] }] }
            ]
          },
          parent: { key: 'PAY-1200', fields: { summary: 'Refunds v2', issuetype: { name: 'Epic', hierarchyLevel: 1 } } }
        }
      },
      '/rest/api/3/search/jql': (body: unknown) => {
        expect(body).toMatchObject({ jql: 'parent = PAY-1200' })
        const st = (key: string) => ({ fields: { status: { statusCategory: { key } } } })
        return { issues: [st('done'), st('done'), st('indeterminate')] }
      }
    })
    const issue = await provider(fetch).getIssue('PAY-1202')
    expect(issue).toMatchObject({
      key: 'PAY-1202',
      url: 'https://acme.atlassian.net/browse/PAY-1202',
      status: 'In Review',
      statusCategory: 'indeterminate',
      acceptance: ['No double refunds'],
      epic: { key: 'PAY-1200', title: 'Refunds v2', done: 2, total: 3 }
    })
    expect(calls[0]?.auth).toBe('Basic ' + Buffer.from('me@acme.io:t0k').toString('base64'))
    expect(calls[1]?.method).toBe('POST')
  })

  it('takes criteria from a configured field, and null for an unknown issue', async () => {
    const { fetch, calls } = fake({
      '/rest/api/3/issue/WEB-1': { key: 'WEB-1', fields: { summary: 's', status: { name: 'To Do', statusCategory: { key: 'new' } }, customfield_10042: '- one\n- two' } }
    })
    const p = provider(fetch)
    expect((await p.getIssue('WEB-1', { acceptanceField: 'customfield_10042' }))?.acceptance).toEqual(['one', 'two'])
    expect(calls[0]?.url).toContain('fields=summary,status,issuetype,description,parent,customfield_10042')
    expect(await p.getIssue('NOPE-1')).toBeNull()
  })

  it('says unauthorized in a code the UI knows', async () => {
    const { fetch } = fake({}, { '/rest/api/3/myself': 401 })
    await expect(provider(fetch).whoAmI()).rejects.toThrow(new AtlassianHttpError(401, '/rest/api/3/myself'))
    await expect(provider(fetch).whoAmI()).rejects.toThrow('atlassian-unauthorized')
  })

  it('lists Confluence pages by space and label, following next links', async () => {
    const page = (id: string, title: string) => ({
      id,
      title,
      space: { key: 'ENG' },
      version: { number: 4 },
      body: { storage: { value: '<h1>Context</h1><p>why</p><h1>Decision</h1><p>keys table</p>' } },
      _links: { webui: `/spaces/ENG/pages/${id}` }
    })
    let n = 0
    const { fetch, calls } = fake({
      '/wiki/rest/api/content/search': () =>
        n++ === 0 ? { results: [page('1', 'ADR-017')], _links: { next: '/rest/api/content/search?cursor=abc' } } : { results: [page('2', 'ADR-018')], _links: {} }
    })
    const pages = await provider(fetch).listPages({ space: 'ENG', label: 'adr' })
    expect(pages.map((p) => p.title)).toEqual(['ADR-017', 'ADR-018'])
    expect(pages[0]).toMatchObject({ url: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/1', version: 4, text: '# Decision\nkeys table\n\n# Context\nwhy' })
    expect(decodeURIComponent(calls[0]?.url ?? '')).toContain('cql=type=page AND space="ENG" AND label="adr"')
    expect(calls[1]?.url).toBe('https://acme.atlassian.net/wiki/rest/api/content/search?cursor=abc')
  })

  it('reads create fields of the wanted issue type, skipping sub-tasks', async () => {
    const { fetch, calls } = fake({
      '/rest/api/3/issue/createmeta/PAY/issuetypes/10002': {
        fields: [
          { fieldId: 'summary', name: 'Summary', required: true, schema: { type: 'string' } },
          { fieldId: 'priority', name: 'Priority', required: false, hasDefaultValue: true, schema: { type: 'priority' }, allowedValues: [{ name: 'High' }, { name: 'Low' }] },
          { fieldId: 'customfield_10050', name: 'Team', required: true, schema: { type: 'option', custom: 'select' }, allowedValues: [{ value: 'Refunds' }, { value: 'Core' }] },
          { fieldId: 'customfield_10060', name: 'Story points', required: false, schema: { type: 'number' } },
          { fieldId: 'components', name: 'Components', required: true, schema: { type: 'array', items: 'component' } }
        ]
      },
      '/rest/api/3/issue/createmeta/PAY/issuetypes': {
        issueTypes: [
          { id: '10001', name: 'Task' },
          { id: '10002', name: 'Bug' },
          { id: '10003', name: 'Sub-task', subtask: true }
        ]
      }
    })
    const meta = await provider(fetch).createMeta('pay', 'bug')
    expect(meta).toEqual({
      project: 'PAY',
      issueTypes: ['Task', 'Bug'],
      issueType: 'Bug',
      priorities: ['High', 'Low'],
      fields: [
        { id: 'summary', name: 'Summary', required: true, kind: 'string' },
        { id: 'priority', name: 'Priority', required: false, kind: 'unsupported', hasDefault: true },
        { id: 'customfield_10050', name: 'Team', required: true, kind: 'option', options: ['Refunds', 'Core'] },
        { id: 'customfield_10060', name: 'Story points', required: false, kind: 'number' },
        { id: 'components', name: 'Components', required: true, kind: 'unsupported' }
      ]
    })
    expect(calls.map((c) => c.url.replace('https://acme.atlassian.net', ''))).toEqual([
      '/rest/api/3/issue/createmeta/PAY/issuetypes?maxResults=100',
      '/rest/api/3/issue/createmeta/PAY/issuetypes/10002?maxResults=200'
    ])
  })

  it('says when the project does not exist', async () => {
    const { fetch } = fake({}, { '/rest/api/3/issue/createmeta/NOPE': 404 })
    await expect(provider(fetch).createMeta('NOPE')).rejects.toThrow('jira-project-unknown')
  })

  it('creates an issue, links the PR and moves it to the active sprint', async () => {
    const { fetch, calls } = fake({
      '/rest/api/3/issue/PAY-1310/remotelink': { id: 1 },
      '/rest/api/3/issue': { key: 'PAY-1310' },
      '/rest/agile/1.0/board/12/sprint': { values: [{ id: 1248, name: 'PAY Sprint 48', state: 'active' }] },
      '/rest/agile/1.0/sprint/1248/issue': undefined
    }, { '/rest/agile/1.0/sprint/1248/issue': 204 })
    const p = provider(fetch)
    expect(await p.createIssue({ summary: 'x' })).toEqual({ key: 'PAY-1310', url: 'https://acme.atlassian.net/browse/PAY-1310' })
    await p.addRemoteLink('PAY-1310', 'https://bitbucket.org/acme/payments-api/pull-requests/413', 'PR #413')
    expect(await p.activeSprint(12)).toEqual({ id: 1248, name: 'PAY Sprint 48' })
    await p.addToSprint(1248, 'PAY-1310')
    expect(calls.map((c) => [c.method ?? 'GET', c.url.replace('https://acme.atlassian.net', ''), c.body ? JSON.parse(c.body) : null])).toEqual([
      ['POST', '/rest/api/3/issue', { fields: { summary: 'x' } }],
      ['POST', '/rest/api/3/issue/PAY-1310/remotelink', { object: { url: 'https://bitbucket.org/acme/payments-api/pull-requests/413', title: 'PR #413' } }],
      ['GET', '/rest/agile/1.0/board/12/sprint?state=active&maxResults=5', null],
      ['POST', '/rest/agile/1.0/sprint/1248/issue', { issues: ['PAY-1310'] }]
    ])
  })

  it("keeps Jira's reason when it rejects an issue", async () => {
    const { fetch } = fake(
      { '/rest/api/3/issue': { errorMessages: ['Check the fields'], errors: { customfield_10050: 'Team is required.' } } },
      { '/rest/api/3/issue': 400 }
    )
    const err = await provider(fetch).createIssue({}).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AtlassianHttpError)
    expect((err as AtlassianHttpError).detail).toBe('Check the fields; customfield_10050: Team is required.')
  })
})

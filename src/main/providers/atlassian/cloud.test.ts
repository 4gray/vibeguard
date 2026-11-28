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
})

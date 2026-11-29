import { describe, expect, it } from 'vitest'
import { checkShapes, endpointOf, summarizeCalls } from './shapes'

const base = 'https://api.bitbucket.org/2.0'
const pr = (over: Record<string, unknown> = {}) => ({
  id: 1,
  title: 't',
  state: 'OPEN',
  author: { uuid: '{a}', display_name: 'A' },
  source: { branch: { name: 'f' }, commit: { hash: 'abc' } },
  destination: { branch: { name: 'main' } },
  created_on: '2026-11-01T00:00:00Z',
  updated_on: '2026-11-02T00:00:00Z',
  links: { html: { href: 'https://bitbucket.org/x' } },
  participants: [{ role: 'REVIEWER', approved: false, state: null, user: { uuid: '{b}' } }],
  ...over
})

describe('endpointOf', () => {
  it('replaces workspace, repo, ids and uuids and drops the query', () => {
    expect(endpointOf(`${base}/repositories/acme/pay/pullrequests/12/comments?pagelen=100`)).toBe('/repositories/:ws/:repo/pullrequests/:id/comments')
    expect(endpointOf(`${base}/repositories/acme/pay/pipelines/%7B1a2b-3c%7D/steps/`)).toBe('/repositories/:ws/:repo/pipelines/:uuid/steps/')
    expect(endpointOf(`${base}/user`)).toBe('/user')
  })
})

describe('checkShapes', () => {
  it('finds nothing when the response has every field the mapping reads', () => {
    expect(checkShapes([{ url: `${base}/repositories/a/b/pullrequests?q=x`, status: 200, body: { values: [pr(), pr()] } }])).toEqual([])
  })

  it('reports missing fields with counts, and unknown enum values', () => {
    const body = { values: [pr({ participants: undefined }), pr({ state: 'QUEUED', source: { branch: { name: 'f' } } })] }
    const issues = checkShapes([{ url: `${base}/repositories/a/b/pullrequests`, status: 200, body }])
    expect(issues).toContainEqual({ endpoint: 'pull requests', field: 'participants', kind: 'missing', seen: 1, of: 2 })
    expect(issues).toContainEqual({ endpoint: 'pull requests', field: 'source.commit.hash', kind: 'missing', seen: 1, of: 2 })
    expect(issues).toContainEqual({ endpoint: 'pull requests', field: 'state', kind: 'unknown-value', seen: 1, of: 2, values: ['QUEUED'] })
  })

  it('checks fields inside arrays and accepts null where the mapping does', () => {
    const body = { values: [pr({ participants: [{ role: 'OWNER', approved: true, state: 'approved', user: {} }] })] }
    const issues = checkShapes([{ url: `${base}/repositories/a/b/pullrequests`, status: 200, body }])
    expect(issues.map((i) => i.field).sort()).toEqual(['participants[].role', 'participants[].user.uuid'])
  })

  it('wants one of the known keys on every activity entry, and skips failed calls', () => {
    const issues = checkShapes([
      { url: `${base}/repositories/a/b/pullrequests/1/activity`, status: 200, body: { values: [{ update: { date: 'x' } }, { reaction: {} }] } },
      { url: `${base}/repositories/a/b/branch-restrictions`, status: 403 }
    ])
    expect(issues).toEqual([{ endpoint: 'activity', field: 'update | approval | comment | changes_requested', kind: 'missing', seen: 1, of: 2 }])
  })
})

describe('summarizeCalls', () => {
  it('groups by endpoint and status', () => {
    const calls = summarizeCalls([
      { url: `${base}/repositories/a/b/pullrequests/1`, status: 200 },
      { url: `${base}/repositories/a/b/pullrequests/2`, status: 200 },
      { url: `${base}/repositories/a/b/branch-restrictions`, status: 403 }
    ])
    expect(calls).toEqual([
      { endpoint: '/repositories/:ws/:repo/branch-restrictions', status: 403, count: 1 },
      { endpoint: '/repositories/:ws/:repo/pullrequests/:id', status: 200, count: 2 }
    ])
  })
})

import { describe, expect, it } from 'vitest'
import { href, parseRoute, type Route } from './route'

describe('account settings routes', () => {
  it.each([
    ['#/account', { screen: 'account' }],
    ['#/account/github', { screen: 'account', tab: 'github' }],
    ['#/account/bitbucket', { screen: 'account', tab: 'bitbucket' }],
    ['#/account/atlassian', { screen: 'account', tab: 'atlassian' }],
    ['#/agent', { screen: 'agent' }],
    ['#/models', { screen: 'models' }]
  ] satisfies [string, Route][])('round-trips %s', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route)
    expect(href(route)).toBe(hash)
  })

  it('falls back to the default integration for an unknown tab', () => {
    expect(parseRoute('#/account/unknown')).toEqual({ screen: 'account' })
  })
})

describe('inbox routes', () => {
  it.each([
    ['#/inbox/now', { screen: 'inbox', status: 'now' }],
    ['#/inbox/someday/f1', { screen: 'inbox', status: 'someday', id: 'f1' }],
    ['#/inbox/done', { screen: 'inbox', status: 'done' }],
    ['#/inbox/new/f2', { screen: 'inbox', status: 'new', id: 'f2' }]
  ] satisfies [string, Route][])('round-trips %s', (hash, route) => {
    expect(parseRoute(hash)).toEqual(route)
    expect(href(route)).toBe(hash)
  })

  it('opens Now for an unknown or missing tab', () => {
    expect(parseRoute('#/inbox')).toEqual({ screen: 'inbox', status: 'now' })
    expect(parseRoute('#/inbox/whatever')).toEqual({ screen: 'inbox', status: 'now' })
  })
})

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

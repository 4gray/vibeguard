import { describe, expect, it } from 'vitest'
import { globToRegExp, matchesAny } from './glob'
import { findJiraKey } from './jira'

describe('glob', () => {
  it('matches *, ** and braces', () => {
    expect(globToRegExp('src/*.ts').test('src/a.ts')).toBe(true)
    expect(globToRegExp('src/*.ts').test('src/x/a.ts')).toBe(false)
    expect(globToRegExp('**/migrations/**').test('db/migrations/001.sql')).toBe(true)
    expect(globToRegExp('**/migrations/**').test('migrations/001.sql')).toBe(true)
    expect(matchesAny('a.tsx', ['*.{ts,tsx}'])).toBe(true)
  })
})

describe('findJiraKey', () => {
  it('prefers branch, then title, then description', () => {
    expect(findJiraKey('PAY-\\d+', 'feature/PAY-12-x', 'PAY-99 title')).toBe('PAY-12')
    expect(findJiraKey('PAY-\\d+', 'refunds/1-model', 'title', 'PAY-1201. Step 1')).toBe('PAY-1201')
    expect(findJiraKey('UI-\\d+', 'feat/btn', 'Button')).toBeNull()
    expect(findJiraKey('([', 'x')).toBeNull()
  })
})

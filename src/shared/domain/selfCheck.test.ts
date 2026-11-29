import { describe, expect, it } from 'vitest'
import type { PrComment } from '../types'
import { botAuthors, countByStatus, redact, remoteSlug, similarModels, streamKind, worstStatus } from './selfCheck'

const comment = (nickname: string, displayName = nickname): PrComment => ({
  id: 1,
  author: { id: nickname, displayName, nickname },
  body: '',
  createdOn: '',
  resolved: false,
  deleted: false
})

describe('self-check helpers', () => {
  it('tells deltas from a cumulative stream', () => {
    expect(streamKind([])).toBe('none')
    expect(streamKind(['VIBEGUARD-OK'])).toBe('single')
    expect(streamKind(['VIBE', 'GUARD', '-OK'])).toBe('deltas')
    expect(streamKind(['VIBE', 'VIBEGUARD', 'VIBEGUARD-OK'])).toBe('cumulative')
  })

  it('suggests catalog models of the same family', () => {
    expect(similarModels('grok-4.20', ['gpt-5', 'grok-4', 'grok-code-fast-1', 'claude-4'])).toEqual(['grok-4', 'grok-code-fast-1'])
    expect(similarModels('x', [])).toEqual([])
  })

  it('lists bot-like authors other than the configured one, most active first', () => {
    const c = [comment('cursor-bugbot'), comment('cursor[bot]'), comment('cursor[bot]'), comment('jenkins-bot'), comment('anna')]
    expect(botAuthors(c, 'cursor-bugbot')).toEqual(['cursor[bot]', 'jenkins-bot'])
  })

  it('takes emails, tokens and credentials out of messages', () => {
    expect(redact('denied for sergey@acme.com')).toBe('denied for <email>')
    expect(redact('key_0123456789abcdef0123456789 rejected')).toBe('<token> rejected')
    expect(redact('https://user:pw@bitbucket.org/a/b')).toBe('https://bitbucket.org/a/b')
  })

  it('reads the workspace and slug of a remote', () => {
    expect(remoteSlug('git@bitbucket.org:Acme/payments-api.git')).toBe('acme/payments-api')
    expect(remoteSlug('https://x@bitbucket.org/acme/payments-api')).toBe('acme/payments-api')
    expect(remoteSlug('nonsense')).toBeNull()
  })

  it('sums statuses', () => {
    const r = [{ status: 'ok' as const }, { status: 'warn' as const }, { status: 'skip' as const }]
    expect(countByStatus(r)).toEqual({ ok: 1, warn: 1, fail: 0, skip: 1 })
    expect(worstStatus(r)).toBe('warn')
    expect(worstStatus([])).toBe('skip')
  })
})

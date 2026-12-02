import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SecretVault, type Cipher } from '../../secrets'
import { MemoryStore } from '../../store/memory'
import { GitHubSession, githubRegistration } from './session'

const registration = githubRegistration('Iv1.synthetic', 'https://github.com/apps/fixture-review/installations/new')!
const cipher: Cipher = {
  isEncryptionAvailable: () => true,
  encryptString: (plain) => Buffer.from([...Buffer.from(plain)].map((byte) => byte ^ 0x5a)),
  decryptString: (encrypted) => Buffer.from([...encrypted].map((byte) => byte ^ 0x5a)).toString()
}
const initial = { access_token: 'ghu_fixture_first', refresh_token: 'ghr_fixture_first', expires_in: 3600, refresh_token_expires_in: 86400 }
const rotated = { ...initial, access_token: 'ghu_fixture_next', refresh_token: 'ghr_fixture_next' }

let store: MemoryStore
let vault: SecretVault
let now: number
let waits: number[]
let polls: unknown[]

beforeEach(() => {
  store = new MemoryStore()
  vault = new SecretVault(store, cipher)
  now = 0
  waits = []
  polls = [initial]
})

function setup() {
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input))
    const form = init?.body as URLSearchParams
    if (url.pathname === '/login/device/code') {
      expect(form.get('client_id')).toBe(registration.clientId)
      expect(form.get('scope')).toBe('offline_access')
      expect(form.has('client_secret')).toBe(false)
      return Response.json({ device_code: 'internal-device-fixture', user_code: 'FGTX-FGTR', expires_in: 60, interval: 5 })
    }
    if (url.pathname === '/login/oauth/access_token') {
      expect(form.has('client_secret')).toBe(false)
      if (form.get('grant_type') === 'refresh_token') {
        expect(form.get('refresh_token')).toBe(initial.refresh_token)
        return Response.json(rotated)
      }
      expect(form.get('device_code')).toBe('internal-device-fixture')
      expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:device_code')
      return Response.json(polls.shift() ?? { error: 'authorization_pending' })
    }
    expect(new Headers(init?.headers).get('authorization')).toMatch(/^Bearer ghu_fixture_/)
    return Response.json({ id: 8, login: 'fixture-reviewer' })
  })
  const sleep = async <T>(ms?: number, result?: T) => {
    waits.push(ms ?? 0)
    now += ms ?? 0
    return result as T
  }
  return { fetcher, session: new GitHubSession(vault, registration, fetcher, () => now, sleep) }
}

describe('GitHub App device sessions', () => {
  it('exposes only the user code and slows polling before storing the session encrypted', async () => {
    const { session } = setup()
    polls = [{ error: 'authorization_pending' }, { error: 'slow_down' }, initial]
    expect(await session.begin()).toEqual({ code: 'FGTX-FGTR', expiresAt: 60_000 })
    await session.finish()
    expect(waits).toEqual([5000, 5000, 10_000])
    expect(session.status()).toEqual({ available: true, login: 'fixture-reviewer' })
    const encrypted = store.getSecret('github.session')
    expect(encrypted).toBeDefined()
    expect(encrypted!.toString()).not.toContain('ghr_fixture')
    expect(encrypted!.toString()).not.toContain('ghu_fixture')
  })

  it('coalesces concurrent refreshes, rotates both tokens and invalidates on disconnect', async () => {
    const { fetcher, session } = setup()
    await session.begin()
    await session.finish()
    now += 3600_000
    await Promise.all([session.request('/user'), session.request('/user')])
    const refreshCalls = fetcher.mock.calls.filter(([, init]) => (init?.body as URLSearchParams)?.get('grant_type') === 'refresh_token')
    expect(refreshCalls).toHaveLength(1)
    expect(vault.get('github.session')).toContain(rotated.refresh_token)
    expect(vault.get('github.session')).not.toContain(initial.refresh_token)
    session.disconnect()
    await expect(session.request('/user')).rejects.toThrow('github-sign-in-required')
    expect(store.getSecret('github.session')).toBeUndefined()
  })

  it('rejects denied, cancelled and expired device authorizations without a token', async () => {
    const { session } = setup()
    polls = [{ error: 'access_denied' }]
    await session.begin()
    await expect(session.finish()).rejects.toThrow('github-login-denied')
    await session.begin()
    const result = session.finish()
    session.cancel()
    await expect(result).rejects.toThrow('github-login-cancelled')
    await session.begin()
    await expect(session.finish()).rejects.toThrow('github-login-expired')
    expect(store.getSecret('github.session')).toBeUndefined()
  })

  it('requires safe storage and an official installation URL', async () => {
    const unencrypted = new SecretVault(store, { ...cipher, isEncryptionAvailable: () => false })
    const session = new GitHubSession(unencrypted, registration)
    await expect(session.begin()).rejects.toThrow('secure-storage-unavailable')
    expect(githubRegistration('fixture', 'https://github.com.example.com/apps/fake/installations/new')).toBeUndefined()
    expect(githubRegistration('fixture', 'https://github.com/settings')).toBeUndefined()
  })
})

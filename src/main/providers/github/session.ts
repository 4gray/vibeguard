import { setTimeout as delay } from 'node:timers/promises'
import type { GitHubConnection, GitHubDeviceCode } from '@shared/types'
import type { SecretVault } from '../../secrets'

export const DEVICE_URL = 'https://github.com/login/device'
const API = 'https://api.github.com'
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token'
const SESSION = 'github.session'
const DEVICE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code'
/** Conditional GET cache: GitHub answers 304 for free (no rate-limit cost) when the ETag still matches. */
const ETAG_ENTRIES = 600
const ETAG_MAX_BODY = 2_000_000

interface CachedBody {
  etag: string
  body: string
  headers: [string, string][]
}

export interface GitHubRegistration {
  clientId: string
  installUrl: string
}

export function githubRegistration(clientId = '', installUrl = ''): GitHubRegistration | undefined {
  clientId = clientId.trim()
  installUrl = installUrl.trim()
  if (!/^[\w.-]+$/.test(clientId) || !/^https:\/\/github\.com\/apps\/[\w-]+\/installations\/new\/?$/.test(installUrl)) return undefined
  return { clientId, installUrl }
}

interface Tokens {
  access: string
  refresh?: string
  expiresAt?: number
  refreshExpiresAt?: number
}
interface StoredSession extends Tokens {
  login: string
  clientId: string
}
interface OAuthReply {
  error?: string
  access_token?: string
  refresh_token?: string
  expires_in?: number
  refresh_token_expires_in?: number
  device_code?: string
  user_code?: string
  interval?: number
}
interface Device {
  secret: string
  display?: GitHubDeviceCode
  interval: number
  controller: AbortController
  result?: Promise<void>
}

export class GitHubHttpError extends Error {
  constructor(readonly status: number, limited: boolean) {
    super(limited ? 'github-rate-limit' : status === 403 || status === 404 ? 'github-access' : 'github-request')
  }
}

export class GitHubSession {
  private device: Device | undefined
  private rotating: Promise<StoredSession> | undefined
  private generation = 0
  private active = 0
  private readonly queue: Array<() => void> = []
  private readonly etags = new Map<string, CachedBody>()
  private limit: { remaining: number; reset: number } | undefined

  constructor(
    private readonly vault: SecretVault,
    readonly registration?: GitHubRegistration,
    private readonly fetcher: typeof fetch = globalThis.fetch,
    private readonly now = Date.now,
    private readonly sleep = delay
  ) {}

  status(): GitHubConnection {
    return { available: !!this.registration, login: this.read()?.login }
  }

  private read(): StoredSession | undefined {
    const value = this.vault.get(SESSION)
    if (!value) return undefined
    try {
      const session = JSON.parse(value) as StoredSession
      return session.clientId === this.registration?.clientId && session.access && session.login ? session : undefined
    } catch {
      return undefined
    }
  }

  private clientId(): string {
    if (!this.registration) throw new Error('github-registration-missing')
    return this.registration.clientId
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    const timeout = AbortSignal.timeout(20_000)
    try {
      return await this.fetcher(url, {
        ...init,
        redirect: init.redirect ?? 'error',
        signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
      })
    } catch {
      throw new Error(init.signal?.aborted ? 'github-login-cancelled' : 'github-network')
    }
  }

  private async oauth(url: string, args: Record<string, string>, signal?: AbortSignal): Promise<OAuthReply> {
    const response = await this.send(url, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({ client_id: this.clientId(), ...args }),
      signal
    })
    const reply = (await response.json().catch(() => ({}))) as OAuthReply
    if (reply.error) return reply
    if (!response.ok) throw new GitHubHttpError(response.status, response.status === 429)
    return reply
  }

  async begin(): Promise<GitHubDeviceCode> {
    this.clientId()
    if (!this.vault.available()) throw new Error('secure-storage-unavailable')
    this.cancel()
    const controller = new AbortController()
    const device: Device = { controller, secret: '', interval: 0 }
    this.device = device
    try {
      const r = await this.oauth('https://github.com/login/device/code', { scope: 'offline_access' }, controller.signal)
      if (controller.signal.aborted) throw new Error('github-login-cancelled')
      if (!r.device_code || !r.user_code || !r.expires_in || !r.interval) throw new Error('github-device-start')
      device.secret = r.device_code
      device.display = { code: r.user_code, expiresAt: this.now() + r.expires_in * 1000 }
      device.interval = r.interval * 1000
      return device.display
    } catch (e) {
      if (this.device === device) this.device = undefined
      throw e
    }
  }

  finish(): Promise<void> {
    const device = this.device
    if (!device?.display) throw new Error('github-login-expired')
    return device.result ??= this.poll(device, device.display).finally(() => {
      if (this.device === device) this.device = undefined
    })
  }

  private async poll(device: Device, display: GitHubDeviceCode): Promise<void> {
    const { signal } = device.controller
    while (this.now() + device.interval < display.expiresAt) {
      await this.sleep(device.interval, undefined, { signal }).catch(() => { throw new Error('github-login-cancelled') })
      if (signal.aborted) throw new Error('github-login-cancelled')
      const r = await this.oauth(ACCESS_TOKEN_URL, { device_code: device.secret, grant_type: DEVICE_GRANT }, signal)
      if (signal.aborted) throw new Error('github-login-cancelled')
      if (r.error === 'authorization_pending') continue
      if (r.error === 'slow_down') {
        device.interval += 5000
        continue
      }
      if (r.error === 'access_denied') throw new Error('github-login-denied')
      if (r.error === 'expired_token') break
      const tokens = this.tokens(r)
      const response = await this.api('/user', tokens.access, { signal })
      const user = (await response.json()) as { login?: string }
      if (signal.aborted) throw new Error('github-login-cancelled')
      if (!user.login) throw new Error('github-request')
      this.vault.set(SESSION, JSON.stringify({ ...tokens, login: user.login, clientId: this.clientId() }))
      this.generation++
      return
    }
    throw new Error('github-login-expired')
  }

  cancel(): void {
    this.device?.controller.abort()
    this.device = undefined
  }

  disconnect(): void {
    this.cancel()
    this.etags.clear()
    this.vault.set(SESSION, null)
    this.generation++
  }

  private tokens(r: OAuthReply): Tokens {
    if (!r.access_token || r.error) throw new Error('github-device-start')
    const now = this.now()
    return {
      access: r.access_token,
      refresh: r.refresh_token,
      expiresAt: r.expires_in ? now + r.expires_in * 1000 : undefined,
      refreshExpiresAt: r.refresh_token_expires_in ? now + r.refresh_token_expires_in * 1000 : undefined
    }
  }

  private reject(session: StoredSession): never {
    if (this.read()?.access === session.access) this.disconnect()
    throw new Error('github-sign-in-required')
  }

  private refresh(session: StoredSession): Promise<StoredSession> {
    const current = this.read()
    if (!current) throw new Error('github-sign-in-required')
    if (current.access !== session.access) return Promise.resolve(current)
    if (this.rotating) return this.rotating
    if (!session.refresh || (session.refreshExpiresAt && session.refreshExpiresAt <= this.now())) this.reject(session)
    const epoch = this.generation
    this.rotating = this.oauth(ACCESS_TOKEN_URL, { grant_type: 'refresh_token', refresh_token: session.refresh })
      .then((r) => {
        if (epoch !== this.generation) throw new Error('github-sign-in-required')
        if (r.error === 'bad_refresh_token' || r.error === 'expired_token' || r.error === 'incorrect_client_credentials') this.reject(session)
        const next = { ...session, ...this.tokens(r) }
        this.vault.set(SESSION, JSON.stringify(next))
        return next
      })
      .finally(() => { this.rotating = undefined })
    return this.rotating
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    // Limit bursts when a repository contains many open PRs.
    if (this.active >= 8) await new Promise<void>((ready) => this.queue.push(ready))
    else this.active++
    try {
      return await this.authorized(path, init)
    } finally {
      const queued = this.queue.shift()
      if (queued) queued()
      else this.active--
    }
  }

  async publicActions(path: string): Promise<Response> {
    try {
      return await this.request(path)
    } catch (e) {
      // Public workflow and job metadata can be read anonymously when an installation lacks Actions access.
      if (!(e instanceof GitHubHttpError) || e.message !== 'github-access') throw e
      return this.api(path, undefined, {})
    }
  }

  async actionLog(path: string, step: boolean): Promise<Response> {
    const response = await this.request(path, {
      redirect: 'manual',
      ...(step ? { headers: { 'X-GitHub-Api-Version': '2026-03-10' } } : {})
    })
    if (response.ok) return response
    const target = URL.parse(response.headers.get('location') ?? '')
    if (!target || target.protocol !== 'https:' || target.username || target.password || target.port ||
      !/(?:^|\.)(?:actions\.githubusercontent\.com|blob\.core\.windows\.net)$/.test(target.hostname)) {
      throw new Error('github-request')
    }
    // The short-lived download URL grants access on its own. Never forward the GitHub token.
    const download = await this.send(target.href, { credentials: 'omit' })
    if (!download.ok) throw new GitHubHttpError(download.status, download.status === 429)
    return download
  }

  private async authorized(path: string, init: RequestInit): Promise<Response> {
    const session = this.read()
    if (!session) throw new Error('github-sign-in-required')
    const active = session.expiresAt !== undefined && session.expiresAt - 60_000 <= this.now() ? await this.refresh(session) : session
    try {
      return await this.api(path, active.access, init)
    } catch (e) {
      if (!(e instanceof GitHubHttpError) || e.status !== 401) throw e
      const refreshed = await this.refresh(active)
      try {
        return await this.api(path, refreshed.access, init)
      } catch (retry) {
        if (retry instanceof GitHubHttpError && retry.status === 401) this.reject(refreshed)
        throw retry
      }
    }
  }

  /** The last rate-limit headers seen, for diagnostics and back-off. */
  rateLimit(): { remaining: number; reset: number } | undefined {
    return this.limit
  }

  private async api(path: string, token: string | undefined, init: RequestInit): Promise<Response> {
    const url = new URL(path, API)
    if (url.origin !== API || url.username || url.password) throw new Error('github-request')
    const headers = new Headers(init.headers)
    if (!headers.has('Accept')) headers.set('Accept', 'application/vnd.github+json')
    if (token) headers.set('Authorization', `Bearer ${token}`)
    if (!headers.has('X-GitHub-Api-Version')) headers.set('X-GitHub-Api-Version', '2022-11-28')
    const cacheable = (init.method ?? 'GET').toUpperCase() === 'GET' && init.redirect !== 'manual'
    const cacheKey = cacheable ? `${token ? this.read()?.login ?? '' : ''}\n${headers.get('Accept')}\n${url.href}` : ''
    const cached = cacheable ? this.etags.get(cacheKey) : undefined
    if (cached) headers.set('If-None-Match', cached.etag)
    const response = await this.send(url.href, { ...init, headers })
    const remaining = Number(response.headers.get('x-ratelimit-remaining'))
    const reset = Number(response.headers.get('x-ratelimit-reset'))
    if (response.headers.has('x-ratelimit-remaining') && Number.isFinite(remaining)) this.limit = { remaining, reset: reset * 1000 }
    if (cached && response.status === 304) {
      // Keep the entry fresh in the LRU order and answer from the stored body.
      this.etags.delete(cacheKey)
      this.etags.set(cacheKey, cached)
      return new Response(cached.body, { status: 200, headers: cached.headers })
    }
    if (!response.ok && !(init.redirect === 'manual' && response.status === 302)) {
      const limited = response.status === 429 || (response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')))
      throw new GitHubHttpError(response.status, limited)
    }
    const etag = cacheable && response.status === 200 ? response.headers.get('etag') : null
    if (!etag) return response
    const body = await response.text()
    const stored: [string, string][] = []
    response.headers.forEach((value, name) => { if (name === 'link' || name === 'content-type') stored.push([name, value]) })
    if (body.length <= ETAG_MAX_BODY) {
      this.etags.delete(cacheKey)
      this.etags.set(cacheKey, { etag, body, headers: stored })
      while (this.etags.size > ETAG_ENTRIES) this.etags.delete(this.etags.keys().next().value as string)
    }
    return new Response(body, { status: 200, headers: stored })
  }
}

import type { AgentErrorCode } from '@shared/types'

/** An error whose message is one of our stable codes, so it crosses IPC intact. */
export class AgentError extends Error {
  constructor(
    readonly code: AgentErrorCode,
    readonly detail?: string
  ) {
    super(code)
  }
}

interface SdkLikeError {
  name?: string
  code?: string
  status?: number
  message?: string
}

/**
 * Maps @cursor/sdk errors to our codes by name, code and HTTP status (duck-typed, so the
 * mock and a future SDK version map the same way).
 *
 * Known quirk (SDK ≤ 1.5.x): a Free plan gets 403 `plan_required` from GET /v1/models,
 * surfaced as `UnknownAgentError` instead of an auth error, on both `Cursor.models.list`
 * and local `Agent.create`.
 */
export function classifyAgentError(e: unknown): Error {
  if (e instanceof AgentError) return e
  const x = (e && typeof e === 'object' ? e : { message: String(e) }) as SdkLikeError
  const text = `${x.code ?? ''} ${x.message ?? ''}`.toLowerCase()
  const detail = x.message ?? String(e)
  if (x.code === 'plan_required' || text.includes('plan_required') || text.includes('upgrade to pro')) {
    return new AgentError('cursor-plan-required', detail)
  }
  if (x.name === 'AuthenticationError' || x.status === 401 || text.includes('unauthenticated') || text.includes('invalid api key')) {
    return new AgentError('cursor-auth', detail)
  }
  if (x.name === 'RateLimitError' || x.status === 429) return new AgentError('cursor-rate-limit', detail)
  if (x.name === 'AgentBusyError') return new AgentError('cursor-busy', detail)
  if (x.name === 'NetworkError' || /econnrefused|enotfound|etimedout|fetch failed|network/.test(text)) {
    return new AgentError('cursor-network', detail)
  }
  if (x.name === 'ConfigurationError' && text.includes('model')) return new AgentError('cursor-model', detail)
  if (x.name === 'AbortError' || text.includes('aborted')) return new AgentError('cursor-login-cancelled', detail)
  // unknown errors keep their own text instead of hiding behind a generic code
  return e instanceof Error ? e : new Error(detail)
}

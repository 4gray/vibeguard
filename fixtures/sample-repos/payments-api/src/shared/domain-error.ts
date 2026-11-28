/** Errors the HTTP layer turns into a 4xx with a stable code instead of a 500. */
export abstract class DomainError extends Error {
  abstract readonly code: string
  abstract readonly status: 400 | 404 | 409 | 422
}

import type { Assessment, ChatMessage, FollowUp, Usage } from '@shared/types'

/** Persistence for settings, snapshots and encrypted secrets. */
export interface Store {
  getJson<T>(key: string): T | undefined
  setJson(key: string, value: unknown): void
  putAssessment(a: Assessment): void
  latestAssessment(prKey: string): Assessment | undefined
  getChat(prKey: string): ChatMessage[]
  appendChat(prKey: string, messages: ChatMessage[]): void
  /** every follow-up, any status; the Inbox filters in memory (hundreds, not millions) */
  listFollowUps(): FollowUp[]
  putFollowUp(f: FollowUp): void
  addUsage(date: string, tokens: number, usd: number): Usage
  getUsage(date: string): Usage
  /** already-encrypted bytes; encryption happens in secrets.ts */
  getSecret(name: string): Buffer | undefined
  setSecret(name: string, value: Buffer | null): void
  close(): void
}

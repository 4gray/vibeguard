import type { Assessment, ChatMessage, FollowUp, Memory, Usage } from '@shared/types'
import type { Store } from './types'

export class MemoryStore implements Store {
  private json = new Map<string, string>()
  private assessments = new Map<string, Assessment[]>()
  private chats = new Map<string, ChatMessage[]>()
  private usage = new Map<string, Usage>()
  private secrets = new Map<string, Buffer>()
  private followUps = new Map<string, FollowUp>()
  private memories = new Map<string, Memory>()

  transaction<T>(write: () => T): T {
    const { json, followUps, memories, usage } = this
    this.json = new Map(json)
    this.followUps = new Map(followUps)
    this.memories = new Map(memories)
    this.usage = new Map(usage)
    try {
      return write()
    } catch (error) {
      Object.assign(this, { json, followUps, memories, usage })
      throw error
    }
  }

  getJson<T>(key: string): T | undefined {
    const v = this.json.get(key)
    return v === undefined ? undefined : (JSON.parse(v) as T)
  }
  setJson(key: string, value: unknown): void {
    this.json.set(key, JSON.stringify(value))
  }
  putAssessment(a: Assessment): void {
    const list = this.assessments.get(a.prKey) ?? []
    list.push(structuredClone(a))
    this.assessments.set(a.prKey, list)
  }
  latestAssessment(prKey: string): Assessment | undefined {
    const list = this.assessments.get(prKey)
    return list?.length ? structuredClone(list[list.length - 1]) : undefined
  }
  latestAssessments(repoId: string): Assessment[] {
    const out: Assessment[] = []
    for (const [k, list] of this.assessments) if (k.startsWith(`${repoId}#`) && list.length) out.push(structuredClone(list[list.length - 1] as Assessment))
    return out.sort((a, b) => b.createdOn.localeCompare(a.createdOn))
  }
  getChat(prKey: string): ChatMessage[] {
    return structuredClone(this.chats.get(prKey) ?? [])
  }
  appendChat(prKey: string, messages: ChatMessage[]): void {
    this.chats.set(prKey, [...(this.chats.get(prKey) ?? []), ...structuredClone(messages)])
  }
  listFollowUps(): FollowUp[] {
    return [...this.followUps.values()].map((f) => structuredClone(f))
  }
  putFollowUp(f: FollowUp): void {
    this.followUps.set(f.id, structuredClone(f))
  }
  listMemories(): Memory[] {
    return [...this.memories.values()].map((m) => structuredClone(m))
  }
  putMemory(m: Memory): void {
    this.memories.set(m.id, structuredClone(m))
  }
  deleteMemory(id: string): void {
    this.memories.delete(id)
  }
  addUsage(date: string, tokens: number, usd: number): Usage {
    const u = this.getUsage(date)
    const next = { date, tokens: u.tokens + tokens, usd: Math.round((u.usd + usd) * 10_000) / 10_000 }
    this.usage.set(date, next)
    return next
  }
  getUsage(date: string): Usage {
    return this.usage.get(date) ?? { date, tokens: 0, usd: 0 }
  }
  getSecret(name: string): Buffer | undefined {
    return this.secrets.get(name)
  }
  setSecret(name: string, value: Buffer | null): void {
    if (value) this.secrets.set(name, value)
    else this.secrets.delete(name)
  }
  close(): void {}
}

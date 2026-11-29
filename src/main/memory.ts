import type { FollowUp, Memory, MemoryEvidence, MemoryKind, MemoryScope, MemoryStatus, UiLanguage } from '@shared/types'
import { MEMORY_STATUSES } from '@shared/types'
import type { MemoryPatch } from '@shared/ipc'
import {
  addEvidence,
  findSame,
  MEMORY_LIMITS,
  memoryKey,
  preferenceCandidates,
  preferenceText,
  selectMemories,
  type MemoryContext
} from '@shared/domain/memory'
import type { Store } from './store/types'

export interface MemoryBoxDeps {
  /** a getter: the app swaps stores when demo mode is switched */
  store: () => Store
  now?: () => number
}

export interface MemoryDraft {
  text: string
  kind: MemoryKind
  scope: MemoryScope
  repoId?: string
  globs?: string[]
  jiraProject?: string
  evidence: MemoryEvidence[]
  /** set for memories the app derives itself, so a re-run in another language matches */
  key?: string
}

/**
 * Memory: notes learned from reviews, tickets and the user's decisions, plus what the user
 * asked the chat to remember. Learned notes wait in "To review" until accepted; only active
 * ones reach a prompt.
 */
export class MemoryBox {
  private seq = 0
  constructor(private readonly d: MemoryBoxDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private iso(): string {
    return new Date(this.now()).toISOString()
  }

  private id(): string {
    return `mem-${this.now().toString(36)}-${(++this.seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`
  }

  all(): Memory[] {
    const order: Record<MemoryStatus, number> = { proposed: 0, active: 1, archived: 2 }
    return this.d
      .store()
      .listMemories()
      .sort((a, b) => order[a.status] - order[b.status] || b.uses - a.uses || b.updatedOn.localeCompare(a.updatedOn))
  }

  get(id: string): Memory {
    const m = this.d.store().listMemories().find((x) => x.id === id)
    if (!m) throw new Error('memory-not-found')
    return m
  }

  counts(): Record<MemoryStatus, number> {
    const c = Object.fromEntries(MEMORY_STATUSES.map((s) => [s, 0])) as Record<MemoryStatus, number>
    for (const m of this.d.store().listMemories()) c[m.status]++
    return c
  }

  private create(d: MemoryDraft, status: MemoryStatus, source: Memory['source']): Memory {
    const at = this.iso()
    const text = d.text.trim().replace(/\s+/g, ' ').slice(0, MEMORY_LIMITS.text)
    return {
      id: this.id(),
      scope: d.scope,
      ...(d.scope === 'repo' && d.repoId ? { repoId: d.repoId } : {}),
      ...(d.globs?.length ? { globs: d.globs } : {}),
      ...(d.jiraProject ? { jiraProject: d.jiraProject } : {}),
      kind: d.kind,
      text,
      status,
      source,
      evidence: d.evidence.slice(0, MEMORY_LIMITS.evidence),
      uses: 0,
      dedupeKey: d.key ?? memoryKey({ scope: d.scope, ...(d.repoId ? { repoId: d.repoId } : {}), text }),
      createdOn: at,
      updatedOn: at
    }
  }

  private same(list: Memory[], d: MemoryDraft): Memory | undefined {
    if (d.key) return list.find((m) => m.dedupeKey === d.key)
    return findSame(list, { scope: d.scope, ...(d.repoId ? { repoId: d.repoId } : {}), text: d.text })
  }

  /**
   * Learned proposals. The same note seen again gets the new evidence instead of a copy; a
   * rejected one is never proposed again. Returns the proposals it added.
   */
  propose(drafts: MemoryDraft[]): Memory[] {
    const store = this.d.store()
    const list = store.listMemories()
    const added: Memory[] = []
    for (const d of drafts) {
      if (d.text.trim().length < 3 || !d.evidence.length) continue
      const cur = this.same(list, d)
      if (cur) {
        const next = addEvidence(cur, d.evidence)
        if (next !== cur) {
          next.updatedOn = this.iso()
          store.putMemory(next)
          list[list.indexOf(cur)] = next
        }
        continue
      }
      const m = this.create(d, 'proposed', 'learned')
      store.putMemory(m)
      list.push(m)
      added.push(m)
    }
    return added
  }

  /** "remember …" in the chat: active at once (the user said so), with an undo in the chat. */
  remember(d: MemoryDraft): Memory {
    const store = this.d.store()
    const cur = this.same(store.listMemories(), d)
    if (cur) {
      const next = { ...addEvidence(cur, d.evidence), status: 'active' as const, updatedOn: this.iso() }
      delete next.rejected
      store.putMemory(next)
      return next
    }
    const m = this.create(d, 'active', 'user')
    store.putMemory(m)
    return m
  }

  forget(id: string): void {
    this.get(id)
    this.d.store().deleteMemory(id)
  }

  update(id: string, patch: MemoryPatch): Memory {
    const cur = this.get(id)
    const next: Memory = { ...cur, updatedOn: this.iso() }
    if (patch.text !== undefined) {
      const text = patch.text.trim().replace(/\s+/g, ' ').slice(0, MEMORY_LIMITS.text)
      if (text.length < 3) throw new Error('memory-empty')
      next.text = text
    }
    if (patch.kind) next.kind = patch.kind
    if (patch.scope) next.scope = patch.scope
    if (next.scope === 'user') delete next.repoId
    else if (patch.repoId) next.repoId = patch.repoId
    if (next.scope === 'repo' && !next.repoId) throw new Error('memory-needs-repo')
    if (patch.globs) {
      const globs = patch.globs.map((g) => g.trim()).filter(Boolean).slice(0, 8)
      if (globs.length) next.globs = globs
      else delete next.globs
    }
    if (patch.jiraProject !== undefined) {
      const p = patch.jiraProject?.trim().toUpperCase()
      if (p && !/^[A-Z][A-Z0-9]+$/.test(p)) throw new Error('memory-bad-jira')
      if (p) next.jiraProject = p
      else delete next.jiraProject
    }
    switch (patch.action) {
      case 'accept':
      case 'restore':
        next.status = 'active'
        delete next.rejected
        break
      case 'reject':
        next.status = 'archived'
        next.rejected = true
        break
      case 'archive':
        next.status = 'archived'
        break
    }
    // the key stays: an edited learned note must still absorb the same evidence later
    this.d.store().putMemory(next)
    return next
  }

  /** Active memories for a prompt about this PR. */
  forPrompt(c: MemoryContext): Memory[] {
    return selectMemories(this.d.store().listMemories(), c)
  }

  /** The agent said it used these. */
  used(ids: string[]): void {
    if (!ids.length) return
    const at = this.iso()
    for (const m of this.d.store().listMemories()) {
      if (ids.includes(m.id)) this.d.store().putMemory({ ...m, uses: m.uses + 1, lastUsedOn: at })
    }
  }

  /** Free, local learning: categories of follow-ups the user keeps dismissing. */
  learnFromDecisions(items: FollowUp[], language: UiLanguage): Memory[] {
    return this.propose(
      preferenceCandidates(items).map((c) => ({
        text: preferenceText(c, language),
        kind: 'preference' as const,
        scope: 'repo' as const,
        repoId: c.repoId,
        ...(c.globs ? { globs: c.globs } : {}),
        evidence: c.evidence,
        key: `pref|${c.repoId}|${c.category}|${c.globs ? 'tests' : ''}`
      }))
    )
  }
}

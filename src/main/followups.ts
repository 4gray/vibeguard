import type { FollowUp, FollowUpDraft, FollowUpOrigin, FollowUpStatus } from '@shared/types'
import { FOLLOW_UP_STATUSES } from '@shared/types'
import { followUpKey, FOLLOW_UP_LIMITS, sortFollowUps, wakeDue, type FoundFollowUp } from '@shared/domain/followups'
import type { FollowUpPatch, NewFollowUp } from '@shared/ipc'
import type { Store } from './store/types'

export interface FollowUpBoxDeps {
  /** a getter: the app swaps stores when demo mode is switched */
  store: () => Store
  now?: () => number
}

/**
 * The Inbox: follow-ups from assessments, chat, review comments and Bugbot, plus ones added by
 * hand. Deduplicated by repo + category + title + first file, so a reassessment or a reload of
 * the same comments never brings back an item the user already handled.
 */
export class FollowUpBox {
  private seq = 0
  constructor(private readonly d: FollowUpBoxDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private id(): string {
    return `fu-${this.now().toString(36)}-${(++this.seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`
  }

  all(): FollowUp[] {
    return sortFollowUps(this.d.store().listFollowUps())
  }

  get(id: string): FollowUp {
    const f = this.d.store().listFollowUps().find((x) => x.id === id)
    if (!f) throw new Error('followup-not-found')
    return f
  }

  forPr(prKey: string): FollowUp[] {
    return this.all().filter((f) => f.prKey === prKey)
  }

  counts(): Record<FollowUpStatus, number> {
    const c = Object.fromEntries(FOLLOW_UP_STATUSES.map((s) => [s, 0])) as Record<FollowUpStatus, number>
    for (const f of this.d.store().listFollowUps()) c[f.status]++
    return c
  }

  private create(repoId: string, pr: { key: string; id: number } | null, draft: FollowUpDraft, origin: FollowUpOrigin, status: FollowUpStatus = 'new'): FollowUp {
    const at = new Date(this.now()).toISOString()
    return {
      ...draft,
      title: draft.title.trim().slice(0, FOLLOW_UP_LIMITS.title),
      body: draft.body.trim().slice(0, FOLLOW_UP_LIMITS.body),
      id: this.id(),
      repoId,
      ...(pr ? { prKey: pr.key, prId: pr.id } : {}),
      status,
      origin,
      dedupeKey: followUpKey(repoId, draft),
      createdOn: at,
      updatedOn: at
    }
  }

  /** Stores what is new; returns only the items it added. */
  ingest(repoId: string, pr: { key: string; id: number } | null, found: FoundFollowUp[]): FollowUp[] {
    const store = this.d.store()
    const known = new Set(store.listFollowUps().map((f) => f.dedupeKey))
    const added: FollowUp[] = []
    for (const { draft, origin, dedupeKey } of found) {
      const key = dedupeKey ?? followUpKey(repoId, draft)
      if (known.has(key)) continue
      known.add(key)
      const f = { ...this.create(repoId, pr, draft, origin), dedupeKey: key }
      store.putFollowUp(f)
      added.push(f)
    }
    return added
  }

  /** Added by hand or saved from a chat "Next" line: goes straight to Queued (the user chose it). */
  add(input: NewFollowUp, pr: { key: string; id: number } | null, sourceKey?: string): FollowUp {
    const draft: FollowUpDraft = {
      title: input.title,
      body: input.body ?? '',
      category: input.category,
      priority: input.priority,
      ...(input.done?.length ? { done: input.done } : {}),
      ...(input.where?.length ? { where: input.where } : {})
    }
    if (!draft.title.trim()) throw new Error('followup-empty')
    const key = sourceKey ?? followUpKey(input.repoId, draft)
    const existing = this.d.store().listFollowUps().find((f) => f.dedupeKey === key)
    if (existing) {
      // saving the same thing twice re-opens it instead of duplicating it
      if (existing.status === 'dismissed' || existing.status === 'done') return this.update(existing.id, { status: 'queued' })
      return existing
    }
    const origin: FollowUpOrigin = input.origin ?? { kind: 'manual' }
    const f = { ...this.create(input.repoId, pr, draft, origin, 'queued'), dedupeKey: key }
    this.d.store().putFollowUp(f)
    return f
  }

  update(id: string, patch: FollowUpPatch): FollowUp {
    const cur = this.get(id)
    const next: FollowUp = { ...cur, updatedOn: new Date(this.now()).toISOString() }
    if (patch.title !== undefined) {
      if (!patch.title.trim()) throw new Error('followup-empty')
      next.title = patch.title.trim().slice(0, FOLLOW_UP_LIMITS.title)
    }
    if (patch.body !== undefined) next.body = patch.body.trim().slice(0, FOLLOW_UP_LIMITS.body)
    if (patch.category) next.category = patch.category
    if (patch.priority !== undefined) next.priority = patch.priority
    if (patch.status) {
      next.status = patch.status
      if (patch.status === 'later') {
        const later = patch.later ?? cur.later
        if (!later?.until && !later?.untilMerged) throw new Error('followup-later-needs-time')
        next.later = later
      } else {
        delete next.later
      }
      if (patch.status === 'dismissed') {
        if (patch.dismissReason?.trim()) next.dismissReason = patch.dismissReason.trim().slice(0, 200)
      } else {
        delete next.dismissReason
      }
    }
    // the key stays the original one: after a rename the agent's wording must still match the item
    this.d.store().putFollowUp(next)
    return next
  }

  /** Records a "Do now" change, a handoff or a Jira ticket on the item. */
  mark(id: string, fields: Partial<Pick<FollowUp, 'changeId' | 'handoff' | 'status' | 'jira'>>): FollowUp {
    const cur = this.get(id)
    const next: FollowUp = { ...cur, ...fields, updatedOn: new Date(this.now()).toISOString() }
    if (next.status !== 'later') delete next.later
    this.d.store().putFollowUp(next)
    return next
  }

  /** Brings snoozed items back once their date passed or their PR merged. */
  wake(merged: (prKey: string) => boolean): number {
    const due = wakeDue(this.d.store().listFollowUps(), this.now(), merged)
    for (const f of due) this.d.store().putFollowUp(f)
    return due.length
  }

  /** A change made by "Do now" was applied: the follow-up is done. */
  changeApplied(changeId: string): void {
    for (const f of this.d.store().listFollowUps()) {
      if (f.status !== 'done' && f.changeId === changeId) this.mark(f.id, { status: 'done' })
    }
  }

  /** "Ask for changes" replaced the change: follow the newest revision. */
  changeRevised(oldId: string, newId: string): void {
    for (const f of this.d.store().listFollowUps()) if (f.changeId === oldId) this.mark(f.id, { changeId: newId })
  }
}

import { createHash, randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import type { PullRequest, RepoSettings, UiLanguage } from '@shared/types'
import {
  CAPTURE_TEXT_LIMIT, type LinkedRequirement, type RequirementAction, type RequirementDraft,
  type RequirementImport, type RequirementImportInput, type RequirementItem, type RequirementRevision,
  type RequirementSource
} from '@shared/requirements'
import { FollowUpBox } from './followups'
import { MemoryBox } from './memory'
import { BudgetExceededError, today } from './prService'
import type { AgentProvider } from './providers/agent/types'
import type { AtlassianProvider } from './providers/atlassian/types'
import type { Store } from './store/types'

const jiraKey = /^[A-Z][A-Z0-9_]+-[0-9]+$/i
const httpsUrl = z.url({ protocol: /^https$/ })
const inputSchema = z.object({
  repoId: z.string().min(1),
  jira: z.string().max(4000),
  text: z.string().max(CAPTURE_TEXT_LIMIT),
  url: httpsUrl.optional(),
  instruction: z.string().max(4000).optional()
})
const linkKey = (key: string): string => `requirements.pr:${key}`

export function linkedRequirements(store: Store, prKey: string): LinkedRequirement[] {
  return store.getJson<LinkedRequirement[]>(linkKey(prKey)) ?? []
}

export function requirementsHash(items: LinkedRequirement[]): string {
  return items.length ? createHash('sha256').update(JSON.stringify([...items].sort((a, b) => a.id.localeCompare(b.id)))).digest('hex') : ''
}

export function inside(folder: string, path: string): boolean {
  const rel = relative(folder, path)
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

function jiraRef(ref: string, origin: string): { key: string } | RequirementImport['failures'][number] {
  if (jiraKey.test(ref)) return { key: ref.toUpperCase() }
  const url = URL.parse(ref)
  const key = /^\/browse\/([^/]+)\/?$/.exec(url?.pathname ?? '')?.[1]
  if (!url || !key || !jiraKey.test(key)) return { ref, code: 'invalid' }
  if (url.origin !== origin) return { ref, code: 'wrong-site' }
  return { key: key.toUpperCase() }
}

function itemQuotes(item: RequirementDraft): string {
  return JSON.stringify(item.quotes.map((q) => JSON.stringify([q.sourceId, q.quote])).sort())
}

function snapshot(batch: RequirementImport, item: RequirementItem): LinkedRequirement {
  const revision = batch.revisions.find((r) => r.id === item.revisionId)
  return {
    id: item.id, importId: batch.id, revisionId: item.revisionId, text: item.decision?.text ?? item.text,
    sources: (item.acceptedQuotes ?? item.quotes).flatMap(({ sourceId, quote }) => {
      const source = revision?.sources.find((s) => s.id === sourceId)
      return source ? [{
        title: source.jiraKey ?? source.title, quote,
        ...(source.jiraKey ? { jiraKey: source.jiraKey } : {}),
        ...(source.url ? { url: source.url } : {})
      }] : []
    })
  }
}

interface Dependencies {
  store: Store
  repo: (id: string) => RepoSettings
  provider: AtlassianProvider
  jiraOrigin: string
  agent: AgentProvider
  prs: (repoId: string) => Promise<PullRequest[]>
  language: () => UiLanguage
  fallbackCwd: string
  onChange?: () => void
}

export class Requirements {
  private running = new Map<string, AbortController>()
  private readonly box: FollowUpBox
  private readonly memory: MemoryBox

  constructor(private readonly d: Dependencies) {
    this.box = new FollowUpBox({ store: () => d.store })
    this.memory = new MemoryBox({ store: () => d.store })
  }

  ids(repoId: string): string[] {
    return this.d.store.getJson<string[]>(`requirements.imports:${repoId}`) ?? []
  }

  get(id: string): RequirementImport {
    const batch = this.d.store.getJson<RequirementImport>(`requirements.import:${id}`)
    if (!batch) throw new Error('requirement-import-missing')
    return batch
  }

  private save(batch: RequirementImport): RequirementImport {
    this.d.store.setJson(`requirements.import:${batch.id}`, batch)
    return batch
  }

  create(raw: RequirementImportInput): RequirementImport {
    const validated = inputSchema.safeParse(raw)
    if (!validated.success) throw new Error('requirement-source-invalid')
    const input = validated.data as RequirementImportInput
    const id = randomUUID()
    this.d.repo(input.repoId)
    if (!input.jira.trim() && !input.text.trim()) throw new Error('requirement-source-empty')
    const origin = this.d.jiraOrigin
    const signature = (jira: string) => [...new Set(jira.split(/[\s,]+/).filter(Boolean).map((ref) => {
      const result = jiraRef(ref, origin)
      return 'key' in result ? result.key : ref
    }))].sort().join(' ')
    const ids = this.ids(input.repoId)
    const jira = signature(input.jira)
    const existing = ids.map((key) => this.get(key)).find((batch) =>
      batch.text === input.text && batch.url === input.url && signature(batch.jira) === jira &&
      (!jira || (batch.jiraOrigin ?? 'https://') === origin)
    )
    if (existing) return existing
    const sources: RequirementSource[] = input.text.trim() ? [{
      id: 'text', title: input.url ?? '', text: input.text, criteria: [], ...(input.url ? { url: input.url } : {})
    }] : []
    return this.d.store.transaction(() => {
      this.d.store.setJson(`requirements.imports:${input.repoId}`, [id, ...ids])
      return this.save({ ...input, id, ...(input.jira.trim() && origin !== 'https://' ? { jiraOrigin: origin } : {}), revisions: [{ id: randomUUID(), at: new Date().toISOString(), sources }], items: [], failures: [] })
    })
  }

  private async sources(batch: RequirementImport, settings: RepoSettings) {
    const prior = batch.revisions.at(-1)?.sources ?? []
    if (batch.jiraOrigin && batch.jiraOrigin !== this.d.jiraOrigin) throw new Error('requirement-site-changed')
    if (batch.jira.trim() && this.d.jiraOrigin !== 'https://') batch.jiraOrigin = this.d.jiraOrigin
    const sources = prior.filter((s) => !s.jiraKey)
    const failures: RequirementImport['failures'] = []
    const keys = new Set<string>()
    for (const ref of new Set(batch.jira.split(/[\s,]+/).filter(Boolean))) {
      const result = jiraRef(ref, this.d.jiraOrigin)
      if ('key' in result) keys.add(result.key)
      else failures.push(result)
    }
    if (keys.size > 20) throw new Error('requirement-too-many-tickets')
    const field = settings.jiraAcceptanceField?.trim()
    await Promise.all([...keys].map(async (key) => {
      const issue = await this.d.provider.getIssue(key, { full: true, ...(field ? { acceptanceField: field } : {}) }).catch(() => null)
      if (!issue) {
        failures.push({ ref: key, code: 'unavailable' })
        const previous = prior.find((s) => s.id === key)
        if (previous) sources.push(previous)
        return
      }
      sources.push({
        id: key, title: issue.summary, text: issue.description ?? '', criteria: issue.acceptance, jiraKey: issue.key, url: issue.url,
        ...(issue.updatedOn ? { updatedOn: issue.updatedOn } : {})
      })
    }))
    return { sources: sources.sort((a, b) => a.id.localeCompare(b.id)), failures }
  }

  async analyze(id: string, options: { itemId?: string; instruction?: string } = {}): Promise<RequirementImport> {
    if (this.running.has(id)) throw new Error('cursor-busy')
    const batch = this.get(id)
    const settings = this.d.repo(batch.repoId)
    const controller = new AbortController()
    this.running.set(id, controller)
    try {
      const previous = options.itemId ? this.item(batch, options.itemId) : undefined
      const latest = batch.revisions.at(-1) as RequirementRevision
      const { sources, failures } = previous
        ? { sources: batch.revisions.find((r) => r.id === previous.revisionId)?.sources ?? [], failures: batch.failures }
        : await this.sources(batch, settings)
      controller.signal.throwIfAborted()
      const revision = previous
        ? batch.revisions.find((r) => r.id === previous.revisionId) as RequirementRevision
        : JSON.stringify(sources) === JSON.stringify(latest.sources)
          ? latest
          : { id: randomUUID(), at: new Date().toISOString(), sources }
      if (revision !== latest && !previous) batch.revisions.push(revision)
      batch.failures = failures
      this.save(batch)
      if (!sources.length) return batch
      if (JSON.stringify(sources).length > 120_000) throw new Error('requirement-sources-too-large')
      const day = today(Date.now())
      if (this.d.store.getUsage(day).usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
      const [cwd, prs] = await Promise.all([
        stat(settings.localPath).then((info) => info.isDirectory() ? realpath(settings.localPath) : null).catch(() => null),
        this.d.prs(batch.repoId).catch(() => [])
      ])
      const instruction = (options.instruction ?? batch.instruction ?? '').slice(0, 4000)
      const reply = await this.d.agent.analyzeRequirements({
        sources, cwd, fallbackCwd: this.d.fallbackCwd, model: settings.reviewModel, language: this.d.language(),
        prs: prs.map(({ key, title, description }) => ({ key, title, description: description.slice(0, 1000) })).slice(0, 30),
        instruction: previous ? `Refine only the previous item. Return exactly one item. ${instruction}` : instruction,
        ...(previous ? { previous } : {}), signal: controller.signal,
        onLateCost: (usd) => this.addLateCost(id, revision.id, day, usd)
      })
      this.d.store.addUsage(day, reply.tokens, reply.costUsd)
      const drafts = await Promise.all(reply.items.map(async (draft) => {
        const evidence = (await Promise.all(draft.evidence.map(async (entry) => {
          if (entry.prKey) return prs.some((pr) => pr.key === entry.prKey) ? { prKey: entry.prKey } : null
          if (!cwd || !entry.path || isAbsolute(entry.path)) return null
          const path = await realpath(resolve(cwd, entry.path)).catch(() => null)
          if (!path || !inside(cwd, path) || !(await stat(path).catch(() => null))?.isFile()) return null
          return { path: relative(cwd, path), ...(entry.line ? { line: entry.line } : {}) }
        }))).filter((entry) => entry !== null)
        const verdict = draft.verdict === 'implemented' && !evidence.some((e) => 'prKey' in e || 'line' in e) ? 'unclear' : draft.verdict
        return { ...draft, verdict, evidence } satisfies RequirementDraft
      }))
      controller.signal.throwIfAborted()
      const current = this.get(id)
      const savedRevision = current.revisions.find((r) => r.id === revision.id) as RequirementRevision
      if (previous) {
        if (drafts.length !== 1) throw new Error('cursor-bad-output')
        Object.assign(this.item(current, previous.id), drafts[0])
      } else {
        const canonical = new Map(current.items.filter((item) => !item.replacedBy).map((item) => [itemQuotes(item), item]))
        const priorIds = new Set<string>()
        savedRevision.itemIds = drafts.map((draft) => {
          const key = itemQuotes(draft)
          const candidate = canonical.get(key)
          if (candidate && !priorIds.has(candidate.id)) {
            priorIds.add(candidate.id)
            Object.assign(candidate, draft)
            if (!candidate.decision) candidate.revisionId = revision.id
            return candidate.id
          }
          const item = { ...draft, id: randomUUID(), revisionId: revision.id }
          current.items.push(item)
          return item.id
        })
      }
      savedRevision.costUsd = reply.costUsd + (savedRevision.costUsd ?? 0)
      savedRevision.model = settings.reviewModel
      savedRevision.checkoutAvailable = !!cwd
      return this.save(current)
    } catch (error) {
      if (controller.signal.aborted) throw new Error('assess-cancelled', { cause: error })
      throw error
    } finally {
      this.running.delete(id)
    }
  }

  private addLateCost(id: string, revisionId: string, day: string, usd: number): void {
    const batch = this.get(id)
    const revision = batch.revisions.find((entry) => entry.id === revisionId)
    if (!revision) return
    this.d.store.transaction(() => {
      this.d.store.addUsage(day, 0, usd)
      revision.costUsd = (revision.costUsd ?? 0) + usd
      this.save(batch)
    })
    this.d.onChange?.()
  }

  cancel(id: string): void {
    this.running.get(id)?.abort()
  }

  cancelAll(): void {
    for (const run of this.running.values()) run.abort()
  }

  private item(batch: RequirementImport, id: string): RequirementItem {
    const item = batch.items.find((row) => row.id === id)
    if (!item) throw new Error('requirement-item-missing')
    return item
  }

  decide(id: string, actions: RequirementAction[]): RequirementImport {
    const batch = this.get(id)
    return this.d.store.transaction(() => {
      for (const action of actions) {
        const item = this.item(batch, action.itemId)
        const text = z.string().trim().min(1).max(500).parse(action.text)
        const old = action.replacesId ? this.item(batch, action.replacesId) : undefined
        if (item.replacedBy || (old && (old === item || old.replacedBy || !old.decision || !['task', 'accepted'].includes(action.kind)))) {
          throw new Error('requirement-invalid-decision')
        }
        item.acceptedQuotes = item.quotes
        if (action.kind === 'task') {
          const existing = action.followUpId ?? (item.decision?.kind === 'task' ? item.decision.followUpId : undefined)
            ?? (old?.decision?.kind === 'task' ? old.decision.followUpId : undefined)
          const f = existing ? this.box.get(existing) : this.box.add({
            repoId: batch.repoId, title: text, body: item.reason, category: 'refactor', priority: 2,
            done: [text], origin: { kind: 'manual', requirementImportId: batch.id }
          }, null, `requirements.item:${item.id}`)
          if (f.repoId !== batch.repoId) throw new Error('requirement-repo-mismatch')
          item.decision = { kind: 'task', text, followUpId: f.id }
        } else if (action.kind === 'memory') {
          const memory = this.memory.propose([{
            text, kind: 'requirement', scope: 'repo', repoId: batch.repoId, key: `import|${item.id}`,
            evidence: snapshot(batch, item).sources.map((s) => ({
              kind: 'import', quote: s.quote, at: new Date().toISOString(), ...(s.url ? { url: s.url } : {}),
              requirementImportId: id
            }))
          }])[0] ?? this.d.store.listMemories().find((m) => m.dedupeKey === `import|${item.id}`)
          if (!memory) throw new Error('requirement-invalid-decision')
          item.decision = { kind: 'memory', text, memoryId: memory.id }
        } else if (action.kind === 'closed') {
          item.decision = { kind: 'closed', text, reason: z.string().trim().min(1).max(1500).parse(action.reason) }
        } else {
          item.decision = item.decision?.kind === 'task' ? { ...item.decision, text } : { kind: 'accepted', text }
        }
        if (old) {
          item.prKeys = [...new Set([...(item.prKeys ?? []), ...(old.prKeys ?? [])])]
          old.replacedBy = item.id
          old.prKeys = []
        }
        for (const prKey of item.prKeys ?? []) {
          this.writeLink(prKey, batch, item, item.decision.kind === 'task' || item.decision.kind === 'accepted', old?.id)
        }
        if (item.decision.kind !== 'task' && item.decision.kind !== 'accepted') item.prKeys = []
      }
      return this.save(batch)
    })
  }

  forFollowUp(repoId: string, followUpId: string): LinkedRequirement[] {
    return this.ids(repoId).flatMap((id) => {
      const batch = this.get(id)
      return batch.items.filter((item) =>
        !item.replacedBy && item.decision?.kind === 'task' && item.decision.followUpId === followUpId
      ).map((item) => snapshot(batch, item))
    })
  }

  private writeLink(prKey: string, batch: RequirementImport, item: RequirementItem, linked: boolean, replacedId?: string): void {
    const items = linkedRequirements(this.d.store, prKey).filter((r) => r.id !== item.id && r.id !== replacedId)
    if (linked) items.push(snapshot(batch, item))
    this.d.store.setJson(linkKey(prKey), items)
  }

  link(prKey: string, repoId: string, id: string, itemIds: string[]): void {
    const batch = this.get(id)
    if (batch.repoId !== repoId) throw new Error('requirement-repo-mismatch')
    const selected = new Set(itemIds)
    for (const itemId of selected) {
      const item = this.item(batch, itemId)
      if (item.replacedBy || (item.decision?.kind !== 'task' && item.decision?.kind !== 'accepted')) throw new Error('requirement-invalid-decision')
    }
    this.d.store.transaction(() => {
      for (const item of batch.items) {
        const linked = selected.has(item.id)
        const before = item.prKeys ?? []
        if (before.includes(prKey) === linked) continue
        item.prKeys = linked ? [...before, prKey] : before.filter((key) => key !== prKey)
        this.writeLink(prKey, batch, item, linked)
      }
      this.save(batch)
    })
  }
}

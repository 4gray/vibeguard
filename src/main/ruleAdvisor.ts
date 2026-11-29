import { readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import type { Memory, RepoRule, RepoSettings, RuleDecision, RulePatch, RuleSuggestion, RuleSuggestionKind } from '@shared/types'
import type { RuleSuggestionList } from '@shared/ipc'
import {
  isRulePath,
  ownFile,
  patchesFrom,
  refOf,
  ruleCandidates,
  ruleFileFromMemory,
  ruleKey,
  rulePath,
  type RulePromptInput
} from '@shared/domain/ruleSuggestions'
import type { AgentProvider } from './providers/agent/types'
import type { MemoryBox } from './memory'
import type { Store } from './store/types'
import { BudgetExceededError, today } from './prService'

export interface RuleAdvisorDeps {
  /** getters: the app swaps them when demo mode is switched */
  store: () => Store
  agent: () => AgentProvider
  repos: () => RepoSettings[]
  rules: (s: RepoSettings) => Promise<{ rules: RepoRule[] }>
  memory: MemoryBox
  /** demo fixtures are never written to: Apply only marks the suggestion */
  demo: () => boolean
  now?: () => number
}

const KIND_ORDER: Record<RuleSuggestionKind, number> = { new: 0, sharpen: 1, merge: 2, unused: 3 }
/** applied and dismissed suggestions stay visible this long after the numbers stop backing them */
const KEEP_MS = 30 * 86_400_000

/**
 * Rule suggestions for a repo: counted locally, worded by the chat model on request, applied
 * into the local clone uncommitted. Confluence rules only get text to copy.
 */
export class RuleAdvisor {
  constructor(private readonly d: RuleAdvisorDeps) {}

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private settings(repoId: string): RepoSettings {
    const s = this.d.repos().find((r) => r.id === repoId)
    if (!s) throw new Error(`Unknown repo ${repoId}`)
    return s
  }

  // ---------- "not relevant" ----------

  decisions(repoId: string): RuleDecision[] {
    return this.d.store().getJson<RuleDecision[]>(`rules.notRelevant:${repoId}`) ?? []
  }

  /** Titles of the rules marked not relevant on this PR. */
  notRelevantOn(prKey: string): string[] {
    const repoId = prKey.split('#')[0] as string
    return this.decisions(repoId).filter((x) => x.prKey === prKey).map((x) => x.rule)
  }

  markNotRelevant(prKey: string, rule: string, on: boolean): string[] {
    const repoId = prKey.split('#')[0] as string
    const a = this.d.store().latestAssessment(prKey)
    const r = a?.rules.find((x) => ruleKey(x.title) === ruleKey(rule))
    if (!r) throw new Error('rule-not-found')
    const list = this.decisions(repoId).filter((x) => !(x.prKey === prKey && ruleKey(x.rule) === ruleKey(rule)))
    if (on) {
      list.push({
        prKey,
        prId: Number(prKey.split('#').pop()) || 0,
        rule: r.title,
        verdict: r.verdict,
        ...(r.evidence ? { evidence: r.evidence } : {}),
        at: new Date(this.now()).toISOString()
      })
    }
    this.d.store().setJson(`rules.notRelevant:${repoId}`, list)
    return this.notRelevantOn(prKey)
  }

  // ---------- suggestions ----------

  private saved(repoId: string): Record<string, RuleSuggestion> {
    return this.d.store().getJson<Record<string, RuleSuggestion>>(`rules.suggestions:${repoId}`) ?? {}
  }

  private save(s: RuleSuggestion): RuleSuggestion {
    const all = this.saved(s.repoId)
    all[s.id] = s
    this.d.store().setJson(`rules.suggestions:${s.repoId}`, all)
    return s
  }

  private pinned(repoId: string): string[] {
    return this.d.store().getJson<string[]>(`rules.pinned:${repoId}`) ?? []
  }

  private memoriesFor(repoId: string): Memory[] {
    return this.d.memory.all().filter((m) => m.status === 'active' && (m.scope === 'user' || m.repoId === repoId))
  }

  private async read(settings: RepoSettings, path: string): Promise<string | null> {
    const abs = this.inside(settings, path)
    return abs ? readFile(abs, 'utf8').catch(() => null) : null
  }

  /** The absolute path of a rule file inside the clone; null for anything else. */
  private inside(settings: RepoSettings, path: string): string | null {
    if (!settings.localPath || !isRulePath(path)) return null
    const root = resolve(settings.localPath)
    const abs = resolve(root, path)
    return abs.startsWith(root + sep) ? abs : null
  }

  async list(repoId: string): Promise<RuleSuggestionList> {
    const settings = this.settings(repoId)
    const { rules } = await this.d.rules(settings)
    const assessments = this.d.store().latestAssessments(repoId)
    const decisions = this.decisions(repoId)
    const pinned = this.pinned(repoId)
    const saved = this.saved(repoId)
    const fresh = ruleCandidates({ repoId, rules, assessments, decisions, memories: this.memoriesFor(repoId), pinned })
    const taken = [...new Set(rules.map((r) => r.source.path))]
    const items: RuleSuggestion[] = []
    for (const c of fresh) {
      const s = saved[c.id]
      if (s) {
        // keep what was written or decided, with today's numbers
        items.push({ ...s, facts: c.facts, rules: c.rules })
        continue
      }
      items.push(await this.withDefaultPatch(c, settings, rules, taken))
    }
    const cutoff = this.now() - KEEP_MS
    for (const s of Object.values(saved)) {
      if (items.some((x) => x.id === s.id) || s.status === 'open') continue
      const at = s.applied?.at ?? s.dismissedAt
      if (at && Date.parse(at) >= cutoff) items.push(s)
    }
    items.sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open') || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.localeCompare(b.title))
    const since = assessments.length ? assessments[assessments.length - 1]?.createdOn : undefined
    return {
      items,
      basis: { assessments: assessments.length, decisions: decisions.length, ...(since ? { since } : {}) },
      rules: rules.length,
      open: items.filter((x) => x.status === 'open').length,
      demo: this.d.demo()
    }
  }

  /** New rules and unused own-file rules need no model: their change is known. */
  private async withDefaultPatch(c: RuleSuggestion, settings: RepoSettings, rules: RepoRule[], taken: string[]): Promise<RuleSuggestion> {
    if (c.kind === 'new' && c.memory) {
      const m = this.d.memory.get(c.memory.id)
      return { ...c, patches: [{ path: rulePath(m.text, taken), before: null, after: ruleFileFromMemory(m) }] }
    }
    if (c.kind === 'unused') {
      const r = rules.find((x) => ruleKey(x.title) === ruleKey(c.title))
      if (r && ownFile(r, rules)) {
        const before = await this.read(settings, r.source.path)
        if (before !== null) return { ...c, patches: [{ path: r.source.path, before, after: null }] }
      }
    }
    return c
  }

  private async find(repoId: string, id: string): Promise<RuleSuggestion> {
    const s = (await this.list(repoId)).items.find((x) => x.id === id)
    if (!s) throw new Error('suggestion-not-found')
    return s
  }

  /** One chat-model run for the wording of one suggestion. Nothing is written to disk. */
  async write(repoId: string, id: string): Promise<RuleSuggestion> {
    const settings = this.settings(repoId)
    const s = await this.find(repoId, id)
    if (s.status === 'applied') throw new Error('suggestion-applied')
    const store = this.d.store()
    if (store.getUsage(today(this.now())).usd >= settings.dailyBudgetUsd) throw new BudgetExceededError()
    const { rules } = await this.d.rules(settings)
    const involved = s.rules.map((ref) => rules.find((r) => ruleKey(r.title) === ruleKey(ref.title))).filter((r): r is RepoRule => !!r)
    const confluence = involved.length > 0 && involved.every((r) => r.level === 'company' || r.level === 'team')
    const input: RulePromptInput = {
      kind: s.kind,
      repo: settings.slug,
      confluence,
      rules: await Promise.all(
        involved.map(async (r) => {
          const file = r.level === 'company' || r.level === 'team' ? null : await this.read(settings, r.source.path)
          return { ref: refOf(r), body: r.body, ...(file !== null ? { file } : {}) }
        })
      ),
      ...(s.kind === 'sharpen'
        ? { notRelevant: this.decisions(repoId).filter((x) => ruleKey(x.rule) === ruleKey(s.title)).map((x) => ({ prId: x.prId, ...(x.evidence ? { evidence: x.evidence } : {}) })) }
        : {}),
      taken: [...new Set(rules.map((r) => r.source.path))]
    }
    if (s.memory) {
      const m = this.d.memory.get(s.memory.id)
      input.memory = { text: m.text, quotes: m.evidence.map((e) => e.quote), ...(m.globs ? { globs: m.globs } : {}) }
    }
    const reply = await this.d.agent().writeRule({ ...input, model: settings.chatModel, cwd: settings.localPath || tmpdir() })
    store.addUsage(today(this.now()), reply.tokens, reply.costUsd)
    const writtenBy = { model: settings.chatModel, tokens: reply.tokens, costUsd: reply.costUsd, at: new Date(this.now()).toISOString() }
    if (confluence) {
      const text = reply.changes.find((c) => c.content)?.content?.trim()
      if (!text) throw new Error('suggestion-empty')
      return this.save({ ...s, text, summary: reply.summary, writtenBy })
    }
    const files = new Map<string, string | null>()
    for (const c of reply.changes) files.set(c.path, await this.read(settings, c.path))
    const patches = patchesFrom(reply, (p) => files.get(p) ?? null)
    if (!patches.length) throw new Error('suggestion-empty')
    return this.save({ ...s, patches, summary: reply.summary, writtenBy })
  }

  /**
   * Writes the patches into the local clone, uncommitted. A file that changed since the
   * suggestion read it is left alone. Demo fixtures are never written to.
   */
  async apply(repoId: string, id: string, edited?: RulePatch[]): Promise<RuleSuggestion> {
    const settings = this.settings(repoId)
    const s = await this.find(repoId, id)
    if (s.status === 'applied') throw new Error('suggestion-applied')
    const patches = edited?.length ? edited : s.patches
    if (!patches?.length) throw new Error('suggestion-empty')
    // an edit may change the text, never the file or what was there before
    for (const p of patches) if (!s.patches?.some((x) => x.path === p.path && x.before === p.before)) throw new Error('suggestion-bad-edit')
    const at = new Date(this.now()).toISOString()
    if (this.d.demo()) return this.save({ ...s, patches, status: 'applied', applied: { at, paths: patches.map((p) => p.path), demo: true } })
    if (!settings.localPath) throw new Error('no-local-clone')
    for (const p of patches) {
      if (!this.inside(settings, p.path)) throw new Error('suggestion-bad-path')
      if ((await this.read(settings, p.path)) !== p.before) throw new Error(p.before === null ? 'rule-file-exists' : 'rule-file-changed')
    }
    for (const p of patches) {
      const abs = this.inside(settings, p.path) as string
      if (p.after === null) await rm(abs)
      else {
        await mkdir(dirname(abs), { recursive: true })
        await writeFile(abs, p.after, 'utf8')
      }
    }
    return this.save({ ...s, patches, status: 'applied', applied: { at, paths: patches.map((p) => p.path) } })
  }

  async dismiss(repoId: string, id: string, on: boolean): Promise<RuleSuggestion> {
    const s = await this.find(repoId, id)
    if (s.status === 'applied') throw new Error('suggestion-applied')
    const { dismissedAt: _drop, ...rest } = s
    return this.save(on ? { ...rest, status: 'dismissed', dismissedAt: new Date(this.now()).toISOString() } : { ...rest, status: 'open' })
  }

  /** "Turn into a rule…" on a memory: a new-rule suggestion whatever its numbers. */
  async fromMemory(memoryId: string, repoId?: string): Promise<{ repoId: string; id: string }> {
    const m = this.d.memory.get(memoryId)
    if (m.status !== 'active') throw new Error('memory-not-active')
    const repo = m.repoId ?? repoId ?? this.evidenceRepo(m)
    if (!repo) throw new Error('memory-needs-repo')
    this.settings(repo)
    const pinned = this.pinned(repo)
    if (!pinned.includes(m.id)) this.d.store().setJson(`rules.pinned:${repo}`, [...pinned, m.id])
    const id = `new|mem:${m.id}`
    const cur = this.saved(repo)[id]
    // turning it into a rule again re-opens a dismissed one
    if (cur?.status === 'dismissed') await this.dismiss(repo, id, false)
    return { repoId: repo, id }
  }

  private evidenceRepo(m: Memory): string | undefined {
    const key = m.evidence.find((e) => e.prKey)?.prKey
    const repo = key?.split('#')[0]
    return repo && this.d.repos().some((r) => r.id === repo) ? repo : undefined
  }

  /** Open suggestions, for the settings rail; free. */
  async openCount(repoId: string): Promise<number> {
    return (await this.list(repoId)).open
  }
}


import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Assessment, RepoSettings } from '@shared/types'
import { RuleAdvisor } from './ruleAdvisor'
import { MemoryBox } from './memory'
import { MemoryStore } from './store/memory'
import { FakeAgentProvider } from './providers/agent/fake'
import { loadRepoRules } from './rules/loader'
import { defaultRepoSettings } from './app'

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-rules-'))
  mkdirSync(join(dir, '.cursor/rules'), { recursive: true })
  writeFileSync(join(dir, '.cursor/rules/flags.mdc'), '---\ndescription: Feature flags via LaunchDarkly\nglobs: src/flags/**\n---\nOnly flags.get().\n')
  writeFileSync(join(dir, 'AGENTS.md'), '# Agents\n\n- Time only in UTC\n')
  const store = new MemoryStore()
  const settings: RepoSettings = { ...defaultRepoSettings('acme', 'api', dir) }
  for (let n = 1; n <= 8; n++) {
    store.putAssessment({
      prKey: `acme/api#${n}`,
      commit: 'c',
      model: 'm',
      createdOn: new Date(2026, 10, n).toISOString(),
      summary: '',
      rules: [{ title: 'Feature flags via LaunchDarkly', verdict: 'pass', source: '.cursor/rules/flags.mdc · repo level', level: 'repo', outOfScope: true }],
      acceptance: [],
      riskFactors: [],
      context: [],
      tokens: 0,
      costUsd: 0
    } as Assessment)
  }
  const memory = new MemoryBox({ store: () => store })
  const advisor = new RuleAdvisor({
    store: () => store,
    agent: () => new FakeAgentProvider(0),
    repos: () => [settings],
    rules: async (s) => ({ rules: (await loadRepoRules(s.localPath)).rules }),
    memory,
    demo: () => false
  })
  return { dir, store, advisor, memory, repoId: settings.id }
}

describe('RuleAdvisor in a real clone', () => {
  it('deletes an unused rule file, uncommitted, only if it is unchanged', async () => {
    const { dir, advisor, repoId } = setup()
    const l = await advisor.list(repoId)
    expect(l.items.map((x) => x.kind)).toEqual(['unused'])
    const id = l.items[0]!.id
    const edited = '---\ndescription: Feature flags via LaunchDarkly\nglobs: src/flags/**\n---\nOnly flags.get(), edited.\n'
    writeFileSync(join(dir, '.cursor/rules/flags.mdc'), edited)
    // the suggestion read the old text: the list reads it again, so apply goes through on the new text
    const again = (await advisor.list(repoId)).items[0]!
    expect(again.patches?.[0]?.before).toBe(edited)
    const a = await advisor.apply(repoId, id)
    expect(a.applied).toMatchObject({ paths: ['.cursor/rules/flags.mdc'] })
    expect(a.applied?.demo).toBeUndefined()
    expect(existsSync(join(dir, '.cursor/rules/flags.mdc'))).toBe(false)
  })

  it('writes a new rule from a memory and refuses to overwrite a file that appeared since', async () => {
    const { dir, advisor, memory, repoId } = setup()
    const m = memory.remember({ text: 'Outbox events have a schema', kind: 'convention', scope: 'repo', repoId, evidence: [{ kind: 'chat', prKey: `${repoId}#3`, prId: 3, quote: 'remember: outbox', at: '2026-11-01T00:00:00Z' }] })
    const { id } = await advisor.fromMemory(m.id)
    const s = (await advisor.list(repoId)).items.find((x) => x.id === id)!
    expect(s.patches?.[0]?.path).toBe('.cursor/rules/outbox-events-have-a-schema.mdc')
    writeFileSync(join(dir, '.cursor/rules/outbox-events-have-a-schema.mdc'), 'mine\n')
    // the list now offers a fresh path, but the saved suggestion is not saved yet: apply uses the fresh one
    const fresh = (await advisor.list(repoId)).items.find((x) => x.id === id)!
    expect(fresh.patches?.[0]?.path).toBe('.cursor/rules/outbox-events-have-a-schema-2.mdc')
    await advisor.apply(repoId, id)
    expect(readFileSync(join(dir, '.cursor/rules/outbox-events-have-a-schema-2.mdc'), 'utf8')).toContain('description: Outbox events have a schema')
    expect(readFileSync(join(dir, '.cursor/rules/outbox-events-have-a-schema.mdc'), 'utf8')).toBe('mine\n')
  })

  it('refuses a written change when the file moved on since the model read it', async () => {
    const { dir, advisor, repoId } = setup()
    const id = (await advisor.list(repoId)).items[0]!.id
    const w = await advisor.write(repoId, id)
    expect(w.patches?.[0]).toMatchObject({ path: '.cursor/rules/flags.mdc', after: null })
    writeFileSync(join(dir, '.cursor/rules/flags.mdc'), '---\ndescription: Feature flags via LaunchDarkly\nglobs: src/flags/**\n---\nChanged.\n')
    await expect(advisor.apply(repoId, id)).rejects.toThrow('rule-file-changed')
  })
})

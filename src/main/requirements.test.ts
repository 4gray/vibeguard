import { describe, expect, it, vi } from 'vitest'
import { Requirements, linkedRequirements } from './requirements'
import { defaultRepoSettings } from './app'
import { MemoryStore } from './store/memory'
import { FixtureAtlassianProvider } from './demo/atlassian'
import { FakeAgentProvider } from './providers/agent/fake'

describe('requirement import versions', () => {
  it('preserves prior decisions and switches linked criteria only when a replacement is accepted', async () => {
    const store = new MemoryStore()
    const provider = new FixtureAtlassianProvider()
    const get = provider.getIssue.bind(provider)
    let wording = 'Keep the latest draft'
    vi.spyOn(provider, 'getIssue').mockImplementation(async (key) => {
      const issue = await get(key)
      return issue ? { ...issue, acceptance: [wording], description: wording } : null
    })
    const repo = defaultRepoSettings('demo', 'drafts', '')
    const requirements = new Requirements({
      store, repo: () => repo, provider, jiraOrigin: 'https://acme.atlassian.net',
      agent: new FakeAgentProvider(), prs: async () => [], fallbackCwd: '', language: () => 'en'
    })
    const input = { repoId: repo.id, jira: 'DEMO-101 https://other.atlassian.net/browse/DEMO-101', text: '' }
    const batch = requirements.create(input)
    const result = await requirements.analyze(batch.id)
    expect(result.failures).toEqual([{ ref: 'https://other.atlassian.net/browse/DEMO-101', code: 'wrong-site' }])
    expect(provider.getIssue).toHaveBeenCalledTimes(1)
    const old = result.items[0]!
    expect(() => requirements.decide(batch.id, [
      { itemId: old.id, kind: 'task', text: old.text },
      { itemId: 'missing', kind: 'accepted', text: 'This must roll back the whole batch' }
    ])).toThrow('requirement-item-missing')
    expect(store.listFollowUps()).toEqual([])
    requirements.decide(batch.id, [{ itemId: old.id, kind: 'task', text: 'Keep the newest local draft' }])
    const prKey = `${repo.id}#2`
    requirements.link(prKey, repo.id, batch.id, [old.id])

    wording = 'Keep the last two drafts'
    expect(requirements.create(input).id).toBe(batch.id)
    const refreshed = await requirements.analyze(batch.id)
    const updated = refreshed.items.find((item) => item.text === wording)!
    expect(refreshed.revisions.at(-2)?.sources[0]?.text).toBe(old.text)
    expect(linkedRequirements(store, prKey)[0]?.text).toBe('Keep the newest local draft')
    requirements.decide(batch.id, [{ itemId: updated.id, replacesId: old.id, kind: 'task', text: updated.text }])
    expect(linkedRequirements(store, prKey).map((item) => item.text)).toEqual([wording])
    expect(requirements.get(batch.id).items.find((item) => item.id === old.id)?.decision?.text).toBe('Keep the newest local draft')
    expect(store.listFollowUps()).toHaveLength(1)
  })
})

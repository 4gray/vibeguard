import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { classify, dedupeRules, loadRepoRules, parseRuleFile } from './loader'

const SAMPLE = join(__dirname, '../../../fixtures/sample-repos/payments-api')

describe('loadRepoRules on the sample repo', () => {
  it('finds 11 rules and hides 2 duplicates', async () => {
    const r = await loadRepoRules(SAMPLE)
    expect(r.rules).toHaveLength(11)
    expect(r.duplicatesHidden).toBe(2)
  })

  it('keeps the .mdc copy of a duplicated rule and records where the others were', async () => {
    const r = await loadRepoRules(SAMPLE)
    const mig = r.rules.find((x) => x.title === 'Migrations are additive only')
    expect(mig?.source).toEqual({ kind: 'cursor-mdc', path: '.cursor/rules/db.mdc' })
    expect(mig?.globs).toEqual(['migrations/**/*.sql'])
    expect(mig?.duplicateSources).toEqual(['src/refunds/AGENTS.md'])
    const money = r.rules.find((x) => x.source.path === '.cursor/rules/money.mdc')
    expect(money?.alwaysApply).toBe(true)
    expect(money?.duplicateSources).toEqual(['AGENTS.md'])
  })

  it('reads nested AGENTS.md and .agents/, skipping skills, code blocks and node_modules', async () => {
    const r = await loadRepoRules(SAMPLE)
    const sources = new Set(r.rules.map((x) => x.source.path))
    expect(sources).toEqual(
      new Set([
        '.cursor/rules/clients.mdc',
        '.cursor/rules/db.mdc',
        '.cursor/rules/flags.mdc',
        '.cursor/rules/logging.mdc',
        '.cursor/rules/money.mdc',
        '.agents/rules/errors.md',
        '.agents/rules/tests.md',
        '.agents/rules/time.md',
        'src/refunds/AGENTS.md',
        'AGENTS.md'
      ])
    )
    expect(r.rules.some((x) => x.title.includes('node_modules'))).toBe(false)
    expect(r.rules.some((x) => x.title.includes('an example inside a code block'))).toBe(false)
    expect(r.rules.find((x) => x.source.path === '.agents/rules/errors.md')?.title).toBe('Domain errors extend DomainError')
    expect(r.skills).toEqual(['migration-check', 'refund-debug', 'release-notes'])
  })

  it('returns nothing for a missing folder', async () => {
    expect(await loadRepoRules(join(SAMPLE, 'nope'))).toEqual({ rules: [], duplicatesHidden: 0, skills: [] })
  })
})

describe('rule file parsing', () => {
  it('classifies sources', () => {
    expect(classify('.cursor/rules/a.mdc')).toBe('cursor-mdc')
    expect(classify('pkg/.cursor/rules/a.mdc')).toBe('cursor-mdc')
    expect(classify('a/b/AGENTS.md')).toBe('agents-md')
    expect(classify('.agents/rules/x.md')).toBe('agents-dir')
    expect(classify('.agents/skills/x/SKILL.md')).toBeNull()
    expect(classify('.agents/harness.yaml')).toBeNull()
    expect(classify('README.md')).toBeNull()
  })

  it('accepts loose Cursor frontmatter that is not valid YAML', () => {
    const [rule] = parseRuleFile(
      { path: '.cursor/rules/x.mdc', kind: 'cursor-mdc' },
      '---\ndescription: Use: colons\nglobs: src/**/*.ts, test/**\n---\nBody'
    )
    expect(rule?.globs).toEqual(['src/**/*.ts', 'test/**'])
  })

  it('dedupes by meaning, ignoring case, punctuation and ё', () => {
    const mk = (title: string, path: string) => ({
      id: path,
      title,
      body: title,
      source: { kind: 'agents-md' as const, path },
      duplicateSources: []
    })
    const r = dedupeRules([mk('Всё в UTC.', 'a'), mk('все в utc', 'b'), mk('Другое', 'c')])
    expect(r.rules.map((x) => x.source.path)).toEqual(['a', 'c'])
    expect(r.duplicatesHidden).toBe(1)
  })
})

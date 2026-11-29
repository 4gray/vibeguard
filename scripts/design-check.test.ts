import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS module without types
import { checkFile } from './design-check.mjs'

type Problem = { file: string; line: number; rule: string; what: string }
const rules = (file: string, text: string) => (checkFile(file, text) as Problem[]).map((p) => p.rule)

describe('design-check', () => {
  it('flags raw colours in renderer code but not in the palette file', () => {
    expect(rules('src/renderer/src/styles.css', '.x { color: #b3261e; }')).toEqual(['colour'])
    expect(rules('src/renderer/src/styles.css', '.x { background: rgba(10, 20, 30, 0.4); }')).toEqual(['colour'])
    expect(rules('src/renderer/src/styles.css', '.x { border-color: white; }')).toEqual(['colour'])
    expect(rules('src/renderer/src/screens/X.tsx', "const s = { color: '#fff' }")).toEqual(['colour'])
    expect(rules('src/shared/themes.ts', "ink: '#16171a',")).toEqual([])
  })

  it('lets black shadows, alpha masks, tokens and hash routes through', () => {
    expect(rules('src/renderer/src/styles.css', '.x { box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06); color: var(--ink); }')).toEqual([])
    expect(rules('src/renderer/src/styles.css', '.x { mask-image: linear-gradient(#000 60%, transparent); }')).toEqual([])
    expect(rules('src/renderer/src/lib/route.ts', "location.hash = '#/pr/abc'")).toEqual([])
  })

  it('allows only Geist and Geist Mono', () => {
    expect(rules('src/renderer/src/styles.css', ".x { font: 600 12px Geist; }")).toEqual([])
    expect(rules('src/renderer/src/styles.css', ".x { font: 12px/1.65 var(--mono); }")).toEqual([])
    expect(rules('src/renderer/src/styles.css', ".x { font-family: Inter, sans-serif; }")).toEqual(['font'])
    expect(rules('src/renderer/src/screens/X.tsx', "<b style={{ fontFamily: 'Menlo' }} />")).toEqual(['font'])
  })

  it('wants user-facing words from i18n', () => {
    expect(rules('src/renderer/src/screens/X.tsx', '<button>Save changes</button>')).toEqual(['i18n'])
    expect(rules('src/renderer/src/screens/X.tsx', '<input placeholder="Search" />')).toEqual(['i18n'])
    expect(rules('src/renderer/src/screens/X.tsx', '<span>Готово</span>')).toContain('i18n')
    expect(rules('src/renderer/src/screens/X.tsx', '<button>{t.save}</button>')).toEqual([])
    expect(rules('src/renderer/src/screens/X.tsx', '<dt>Jira</dt>')).toEqual([])
    expect(rules('src/renderer/src/screens/X.tsx', 'const f = (a: Map<string, number>) => a.size > 1 && b < 2')).toEqual([])
    expect(rules('src/renderer/src/i18n/ru.ts', "save: 'Сохранить',")).toEqual([])
  })

  it('forbids chips, badges, pills, cards and status dots', () => {
    expect(rules('src/renderer/src/styles.css', '.status-chip { padding: 2px; }')).toEqual(['vocabulary'])
    expect(rules('src/renderer/src/screens/X.tsx', '<span className="badge">{n}</span>')).toEqual(['vocabulary'])
  })

  it('honours a design-allow with a reason, on the line or the one above', () => {
    expect(rules('src/renderer/src/styles.css', '.x { color: #fff; } /* design-allow: logo */')).toEqual([])
    expect(rules('src/renderer/src/styles.css', '/* design-allow: logo */\n.x { color: #fff; }')).toEqual([])
    expect(rules('src/renderer/src/styles.css', '.x { color: #fff; } /* design-allow: */')).toEqual(['colour'])
  })
})

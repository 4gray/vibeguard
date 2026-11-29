import { describe, expect, it } from 'vitest'
import { normalizeAppearance, palette, resolveScheme, THEME_IDS, THEMES, type Palette } from './themes'

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!
}

function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const
}
const distance = (a: string, b: string) => Math.hypot(...rgb(a).map((x, i) => x - rgb(b)[i]!))

type Key = keyof Palette
/** [foreground, background, floor]: WCAG ratios the UI depends on */
const FLOORS: [Key, Key, number][] = [
  // body text and code
  ['ink', 'paper', 12],
  ['ink', 'sheet', 12],
  ['ink', 'rail', 11],
  ['ink-2', 'paper', 6.5],
  ['ink-2', 'sheet', 6.5],
  // meta text: quiet, still AA
  ['ink-3', 'paper', 4.5],
  ['ink-3', 'sheet', 4.5],
  ['ink-3', 'rail', 4],
  // code on diff rows and word marks stays AAA
  ['ink', 'add-wash', 10],
  ['ink', 'del-wash', 10],
  ['ink', 'add-mark', 8],
  ['ink', 'del-mark', 8],
  ['ink', 'sel-wash', 10],
  // +/− signs on their rows
  ['ok', 'add-wash', 4],
  ['fail', 'del-wash', 4],
  // status words that need action
  ['fail', 'paper', 4.5],
  ['fail', 'sheet', 4.5],
  ['warn', 'paper', 4.5],
  ['warn', 'sheet', 4.5],
  ['ok', 'paper', 4.5],
  ['sel', 'paper', 4.5],
  ['sel', 'rail', 4.5],
  ['on-sel', 'sel', 4.5],
  ['fail-ink', 'fail-wash', 7],
  ['ink', 'warn-wash', 10],
  // shapes: field borders
  ['rule-strong', 'sheet', 1.5]
]

const ALL = THEME_IDS.flatMap((id) => (['light', 'dark'] as const).map((s) => [id, s, THEMES[id][s]] as const))

describe('theme palettes', () => {
  it.each(ALL)('%s %s meets every contrast floor', (_id, _scheme, p) => {
    const misses = FLOORS.filter(([fg, bg, min]) => contrast(p[fg], p[bg]) < min).map(
      ([fg, bg, min]) => `${fg} on ${bg}: ${contrast(p[fg], p[bg]).toFixed(2)} < ${min}`
    )
    expect(misses).toEqual([])
  })

  it.each(ALL)('%s %s diff rows and word marks stand apart', (_id, _scheme, p) => {
    // washes differ from the page in hue more than in lightness, so measure RGB distance
    expect(distance(p['add-wash'], p.paper)).toBeGreaterThanOrEqual(15)
    expect(distance(p['del-wash'], p.paper)).toBeGreaterThanOrEqual(15)
    expect(distance(p['add-mark'], p['add-wash'])).toBeGreaterThanOrEqual(30)
    expect(distance(p['del-mark'], p['del-wash'])).toBeGreaterThanOrEqual(30)
  })

  it('dark palettes are dark and light ones light', () => {
    for (const id of THEME_IDS) {
      expect(luminance(THEMES[id].light.paper)).toBeGreaterThan(0.8)
      expect(luminance(THEMES[id].dark.paper)).toBeLessThan(0.02)
    }
  })

  it('colour-blind theme never pairs red with green', () => {
    const { light, dark } = THEMES.daltonized
    for (const p of [light, dark]) {
      const hue = (hex: string) => {
        const [r, g, b] = rgb(hex)
        return { r, g, b }
      }
      // added and fine lean blue, removed and failing lean orange
      for (const k of ['ok', 'add-mark'] as const) expect(hue(p[k]).b).toBeGreaterThan(hue(p[k]).r)
      for (const k of ['fail', 'del-mark'] as const) expect(hue(p[k]).r).toBeGreaterThan(hue(p[k]).b)
    }
  })

  it('cream keeps failures apart from the clay selection', () => {
    for (const p of [THEMES.cream.light, THEMES.cream.dark]) expect(distance(p.fail, p.sel)).toBeGreaterThanOrEqual(60)
  })
})

describe('appearance', () => {
  it('follows the system unless a mode is pinned', () => {
    expect(resolveScheme('system', true)).toBe('dark')
    expect(resolveScheme('system', false)).toBe('light')
    expect(resolveScheme('light', true)).toBe('light')
    expect(palette({ theme: 'slate', mode: 'dark' }, false)).toBe(THEMES.slate.dark)
  })

  it('cleans up stored values', () => {
    expect(normalizeAppearance(null)).toEqual({ theme: 'midnight', mode: 'dark' })
    expect(normalizeAppearance({ theme: 'contrast', mode: 'dark' })).toEqual({ theme: 'contrast', mode: 'dark' })
    expect(normalizeAppearance({ theme: 'neon', mode: 'sepia' })).toEqual({ theme: 'midnight', mode: 'dark' })
  })
})

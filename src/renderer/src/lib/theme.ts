import { useSyncExternalStore } from 'react'
import { normalizeAppearance, palette, resolveScheme, type Appearance, type Palette } from '@shared/themes'

const KEY = 'vg.appearance'
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null

function stored(): Appearance {
  try {
    return normalizeAppearance(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return normalizeAppearance(null)
  }
}

let current = stored()
const listeners = new Set<() => void>()

export function systemDark(): boolean {
  return media?.matches ?? false
}

/** Inline custom properties for a palette: the whole page, or a preview swatch. */
export function paletteVars(p: Palette): Record<string, string> {
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [`--${k}`, v]))
}

function paint(): void {
  const root = document.documentElement
  const scheme = resolveScheme(current.mode, systemDark())
  for (const [k, v] of Object.entries(paletteVars(palette(current, systemDark())))) root.style.setProperty(k, v)
  root.dataset.theme = current.theme
  root.dataset.scheme = scheme
  root.style.colorScheme = scheme
}

/** Paints the stored theme and keeps following the system while the mode is "system". */
export function startTheme(tellMain: (a: Appearance) => Promise<unknown>): void {
  paint()
  media?.addEventListener('change', () => {
    paint()
    listeners.forEach((l) => l())
  })
  // main pins nativeTheme to the mode (scrollbars, title bar, window background)
  void tellMain(current).catch(() => undefined)
}

export function setAppearance(next: Appearance, tellMain: (a: Appearance) => Promise<unknown>): void {
  current = normalizeAppearance(next)
  try {
    localStorage.setItem(KEY, JSON.stringify(current))
  } catch {
    // storage blocked: the choice lasts until the window reloads
  }
  paint()
  listeners.forEach((l) => l())
  void tellMain(current).catch(() => undefined)
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

let snap = { appearance: current, dark: systemDark() }
function snapshot() {
  if (snap.appearance !== current || snap.dark !== systemDark()) snap = { appearance: current, dark: systemDark() }
  return snap
}

/** The chosen appearance and whether the system is dark right now. */
export function useAppearance(): { appearance: Appearance; dark: boolean } {
  return useSyncExternalStore(subscribe, snapshot)
}

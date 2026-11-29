import { useSyncExternalStore } from 'react'
import { t } from '../i18n'

export const SIDEBAR_OPTIONS = ['labels', 'icons', 'auto'] as const
export type Sidebar = (typeof SIDEBAR_OPTIONS)[number]
export const DENSITIES = ['comfortable', 'compact'] as const
export type Density = (typeof DENSITIES)[number]

export function readPreference<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem('vg.' + key) ?? 'null') as T ?? fallback
  } catch {
    return fallback
  }
}

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function usePreference<T>(key: string, fallback: T) {
  const storageKey = 'vg.' + key
  const raw = useSyncExternalStore(subscribe, () => localStorage.getItem(storageKey))
  const value = raw === null ? fallback : readPreference(key, fallback)
  const set = (next: T) => {
    localStorage.setItem(storageKey, JSON.stringify(next))
    for (const listener of listeners) listener()
  }
  return [value, set] as const
}

export const SHORTCUTS = [
  { keys: '⌘K', action: t.shell.palette },
  { keys: '⌘\\', action: t.shell.toggleSidebar },
  { keys: '⌘J', action: t.shell.toggleChat },
  { keys: '⇧⌘L', action: t.appearance.mode },
  { keys: '⌘,', action: t.shell.allSettings },
  { keys: '⌘/', action: t.shell.keys }
]

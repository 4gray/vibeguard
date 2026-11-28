import type { UiLanguage } from '@shared/types'
import { en } from './en'
import { ru, type Strings } from './ru'

const KEY = 'vg.language'
const STRINGS: Record<UiLanguage, Strings> = { en, ru }

function stored(): UiLanguage {
  try {
    const v = localStorage.getItem(KEY)
    if (v === 'en' || v === 'ru') return v
  } catch {
    // storage blocked: fall back to the default
  }
  return 'en'
}

/** Chosen once at startup; switching reloads the window so every screen re-renders in the new language. */
export const language: UiLanguage = stored()
export const t: Strings = STRINGS[language]

export async function switchLanguage(next: UiLanguage, tellMain: (l: UiLanguage) => Promise<unknown>): Promise<void> {
  try {
    localStorage.setItem(KEY, next)
  } catch {
    // keep going: main still learns the language for the agent
  }
  await tellMain(next)
  location.reload()
}

export type { Strings }

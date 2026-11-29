// Colour themes. One family has a light and a dark palette; the mode picks which one shows.
// Every palette fills the same tokens, so styles.css never names a colour itself.
// The contrast floors in themes.test.ts hold for every palette: add a theme there, not only here.

export const THEME_IDS = ['midnight', 'cream', 'paper', 'slate', 'daltonized', 'contrast'] as const
export type ThemeId = (typeof THEME_IDS)[number]
export type ThemeMode = 'system' | 'light' | 'dark'
export type Scheme = 'light' | 'dark'

export interface Appearance {
  theme: ThemeId
  mode: ThemeMode
}

/** Fresh installs open in Midnight, dark. A stored choice always wins. */
export const DEFAULT_APPEARANCE: Appearance = { theme: 'midnight', mode: 'dark' }

export interface Palette {
  /** content surface */
  paper: string
  /** side rail and title bar, a second neutral */
  rail: string
  /** raised reading surface: cards, the selected row, inputs */
  sheet: string
  ink: string
  'ink-2': string
  'ink-3': string
  rule: string
  'rule-strong': string
  /** selection and the primary action only */
  sel: string
  /** text on a --sel fill */
  'on-sel': string
  'sel-wash': string
  fail: string
  'fail-wash': string
  /** text inside a --fail-wash block (logs, error lines) */
  'fail-ink': string
  warn: string
  'warn-wash': string
  ok: string
  /** hover on rail items and tabs, laid over --rail */
  hover: string
  /** diffs: the only place colour appears in bulk, kept pale so the code stays the subject */
  'add-wash': string
  'add-mark': string
  'del-wash': string
  'del-mark': string
}

/** Light neutrals of the original timetable, shared by paper and daltonized. */
const PAPER_LIGHT_NEUTRALS = {
  paper: '#f4f3ef',
  rail: '#eae8e2',
  sheet: '#fbfaf7',
  ink: '#16171a',
  'ink-2': '#4a4d55',
  'ink-3': '#676a72',
  rule: '#d9d6ce',
  'rule-strong': '#bfbcb3',
  hover: 'rgba(255, 255, 255, 0.45)'
}

/** Warm graphite, the dark side of paper. Not black: long reading sessions. */
const PAPER_DARK_NEUTRALS = {
  paper: '#1c1c1a',
  rail: '#161615',
  sheet: '#252523',
  ink: '#ebe9e3',
  'ink-2': '#b5b2aa',
  'ink-3': '#8f8c84',
  rule: '#33322e',
  'rule-strong': '#4a4843',
  hover: 'rgba(255, 255, 255, 0.05)'
}

const PAPER: Record<Scheme, Palette> = {
  light: {
    ...PAPER_LIGHT_NEUTRALS,
    sel: '#2846a8',
    'on-sel': '#ffffff',
    'sel-wash': '#e3e8f6',
    fail: '#b3261e',
    'fail-wash': '#f7e4e1',
    'fail-ink': '#7a1a14',
    warn: '#8a5a00',
    'warn-wash': '#f5ecd6',
    ok: '#2f6b3a',
    'add-wash': '#e8f0e4',
    'add-mark': '#c8dfc0',
    'del-wash': '#f8e7e3',
    'del-mark': '#efc8c0'
  },
  dark: {
    ...PAPER_DARK_NEUTRALS,
    sel: '#8ea6f2',
    'on-sel': '#111a3a',
    'sel-wash': '#262e47',
    fail: '#f2867b',
    'fail-wash': '#3a2220',
    'fail-ink': '#f6c0b9',
    warn: '#ddb158',
    'warn-wash': '#342b19',
    ok: '#86c08d',
    'add-wash': '#1f2b20',
    'add-mark': '#30482f',
    'del-wash': '#33201e',
    'del-mark': '#57302b'
  }
}

/** Deep blue-black for long evenings, a cool morning grey by day. The default, dark side first. */
const MIDNIGHT: Record<Scheme, Palette> = {
  light: {
    paper: '#f1f3f7',
    rail: '#e5e8ee',
    sheet: '#fafbfd',
    ink: '#0f1420',
    'ink-2': '#444b5a',
    'ink-3': '#646d7f',
    rule: '#d5d9e1',
    'rule-strong': '#b5bbc7',
    sel: '#1f4fbf',
    'on-sel': '#ffffff',
    'sel-wash': '#e1e8f8',
    fail: '#b3261e',
    'fail-wash': '#f8e3e1',
    'fail-ink': '#7a1a14',
    warn: '#865800',
    'warn-wash': '#f4ebd5',
    ok: '#2c6a3f',
    hover: 'rgba(255, 255, 255, 0.5)',
    'add-wash': '#e4f0e8',
    'add-mark': '#c0dfca',
    'del-wash': '#f8e6e4',
    'del-mark': '#efc6c1'
  },
  dark: {
    paper: '#10141d',
    rail: '#0b0e15',
    sheet: '#171c27',
    ink: '#e4e8f0',
    'ink-2': '#a9b1c1',
    'ink-3': '#8590a3',
    rule: '#232a38',
    'rule-strong': '#364052',
    sel: '#8fb0ff',
    'on-sel': '#0b1633',
    'sel-wash': '#1d2944',
    fail: '#f4877f',
    'fail-wash': '#3a1f25',
    'fail-ink': '#f7c2bd',
    warn: '#e0b562',
    'warn-wash': '#2f2a1d',
    ok: '#85c79a',
    hover: 'rgba(255, 255, 255, 0.05)',
    'add-wash': '#15271f',
    'add-mark': '#22432f',
    'del-wash': '#301c22',
    'del-mark': '#542d35'
  }
}

/** Cream by day, soft graphite at night, a clay selection. Failures lean crimson so they never read as the selection. */
const CREAM: Record<Scheme, Palette> = {
  light: {
    paper: '#f5f1e8',
    rail: '#ebe5d8',
    sheet: '#faf8f2',
    ink: '#1e1d1a',
    'ink-2': '#4a4740',
    'ink-3': '#69655c',
    rule: '#ddd5c5',
    'rule-strong': '#c2b9a6',
    sel: '#9a5226',
    'on-sel': '#ffffff',
    'sel-wash': '#f3e3d8',
    fail: '#a8173f',
    'fail-wash': '#f6e0e2',
    'fail-ink': '#6e1426',
    warn: '#7a5c00',
    'warn-wash': '#f2e9cf',
    ok: '#3f6630',
    hover: 'rgba(255, 255, 255, 0.45)',
    'add-wash': '#e5edd6',
    'add-mark': '#cbdab4',
    'del-wash': '#f5dfdf',
    'del-mark': '#ecc4c6'
  },
  dark: {
    paper: '#252422',
    rail: '#1e1d1b',
    sheet: '#2c2b28',
    ink: '#f2ede3',
    'ink-2': '#bdb6a8',
    'ink-3': '#a29b8e',
    rule: '#3a3935',
    'rule-strong': '#55524b',
    sel: '#e0905a',
    'on-sel': '#2a1408',
    'sel-wash': '#3e2e25',
    fail: '#f27f9a',
    'fail-wash': '#3d2226',
    'fail-ink': '#f7c3c9',
    warn: '#d9b45a',
    'warn-wash': '#37301d',
    ok: '#9cc58a',
    hover: 'rgba(255, 255, 255, 0.05)',
    'add-wash': '#20311c',
    'add-mark': '#364030',
    'del-wash': '#3a2627',
    'del-mark': '#5c3639'
  }
}

/** Cool, neutral greys and an indigo selection: less paper, more instrument. */
const SLATE: Record<Scheme, Palette> = {
  light: {
    paper: '#f3f4f6',
    rail: '#e7e9ed',
    sheet: '#fbfcfd',
    ink: '#111318',
    'ink-2': '#464a54',
    'ink-3': '#6b707b',
    rule: '#d7dae0',
    'rule-strong': '#b8bcc5',
    sel: '#4b3fc4',
    'on-sel': '#ffffff',
    'sel-wash': '#e7e5f8',
    fail: '#b42318',
    'fail-wash': '#f8e3e1',
    'fail-ink': '#7a1a12',
    warn: '#875700',
    'warn-wash': '#f4ebd5',
    ok: '#2c6a3f',
    hover: 'rgba(255, 255, 255, 0.5)',
    'add-wash': '#e5f1e8',
    'add-mark': '#c2e0ca',
    'del-wash': '#f8e6e4',
    'del-mark': '#efc6c1'
  },
  dark: {
    paper: '#16181c',
    rail: '#111316',
    sheet: '#1e2127',
    ink: '#e5e7eb',
    'ink-2': '#a8adb7',
    'ink-3': '#868c98',
    rule: '#2a2e35',
    'rule-strong': '#3e434c',
    sel: '#a39bff',
    'on-sel': '#17123a',
    'sel-wash': '#272442',
    fail: '#f4877c',
    'fail-wash': '#3a2124',
    'fail-ink': '#f7c1ba',
    warn: '#dcb25e',
    'warn-wash': '#322a1a',
    ok: '#84c297',
    hover: 'rgba(255, 255, 255, 0.05)',
    'add-wash': '#1b2a22',
    'add-mark': '#2b4636',
    'del-wash': '#321f22',
    'del-mark': '#552f33'
  }
}

/** Paper neutrals; blue for added and fine, orange for removed and failing. Red and green never carry meaning alone. */
const DALTONIZED: Record<Scheme, Palette> = {
  light: {
    ...PAPER_LIGHT_NEUTRALS,
    sel: '#5a32a3',
    'on-sel': '#ffffff',
    'sel-wash': '#ece6f6',
    fail: '#b23c00',
    'fail-wash': '#f8e6d9',
    'fail-ink': '#7a2900',
    warn: '#735f00',
    'warn-wash': '#f3eecf',
    ok: '#1d5c9e',
    'add-wash': '#e3ecf6',
    'add-mark': '#bcd3ee',
    'del-wash': '#f8eadc',
    'del-mark': '#f0cca6'
  },
  dark: {
    ...PAPER_DARK_NEUTRALS,
    sel: '#c0a4f2',
    'on-sel': '#231340',
    'sel-wash': '#2f2740',
    fail: '#f7a061',
    'fail-wash': '#3a2617',
    'fail-ink': '#f8cba8',
    warn: '#e2cf68',
    'warn-wash': '#312c15',
    ok: '#7fb3f0',
    'add-wash': '#18283a',
    'add-mark': '#26456a',
    'del-wash': '#352516',
    'del-mark': '#5e3d1d'
  }
}

/** Pure white and black, firm rules, saturated diffs: bright rooms, projectors, tired eyes. */
const CONTRAST: Record<Scheme, Palette> = {
  light: {
    paper: '#ffffff',
    rail: '#f0f0f0',
    sheet: '#ffffff',
    ink: '#000000',
    'ink-2': '#262626',
    'ink-3': '#4f4f4f',
    rule: '#a6a6a6',
    'rule-strong': '#5c5c5c',
    sel: '#0038b8',
    'on-sel': '#ffffff',
    'sel-wash': '#d9e3ff',
    fail: '#a80000',
    'fail-wash': '#ffe1e1',
    'fail-ink': '#6b0000',
    warn: '#6b4500',
    'warn-wash': '#fff0c4',
    ok: '#145a1c',
    hover: 'rgba(0, 0, 0, 0.06)',
    'add-wash': '#dcf5dc',
    'add-mark': '#a6e0a6',
    'del-wash': '#ffdede',
    'del-mark': '#f5a8a8'
  },
  dark: {
    paper: '#000000',
    rail: '#0e0e0e',
    sheet: '#141414',
    ink: '#ffffff',
    'ink-2': '#e0e0e0',
    'ink-3': '#b8b8b8',
    rule: '#4f4f4f',
    'rule-strong': '#8f8f8f',
    sel: '#94b4ff',
    'on-sel': '#000000',
    'sel-wash': '#122a63',
    fail: '#ff7a7a',
    'fail-wash': '#3f0b0b',
    'fail-ink': '#ffc9c9',
    warn: '#ffd54f',
    'warn-wash': '#3a2f00',
    ok: '#80e08c',
    hover: 'rgba(255, 255, 255, 0.08)',
    'add-wash': '#0c3315',
    'add-mark': '#14521f',
    'del-wash': '#430e0e',
    'del-mark': '#7d1e1e'
  }
}

export const THEMES: Record<ThemeId, Record<Scheme, Palette>> = {
  midnight: MIDNIGHT,
  cream: CREAM,
  paper: PAPER,
  slate: SLATE,
  daltonized: DALTONIZED,
  contrast: CONTRAST
}

export function isThemeId(v: unknown): v is ThemeId {
  return typeof v === 'string' && (THEME_IDS as readonly string[]).includes(v)
}

export function isThemeMode(v: unknown): v is ThemeMode {
  return v === 'system' || v === 'light' || v === 'dark'
}

/** Anything stored or sent over IPC, cleaned up; unknown values fall back to the default. */
export function normalizeAppearance(v: unknown): Appearance {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return {
    theme: isThemeId(o.theme) ? o.theme : DEFAULT_APPEARANCE.theme,
    mode: isThemeMode(o.mode) ? o.mode : DEFAULT_APPEARANCE.mode
  }
}

export function resolveScheme(mode: ThemeMode, systemDark: boolean): Scheme {
  if (mode === 'system') return systemDark ? 'dark' : 'light'
  return mode
}

export function palette(a: Appearance, systemDark: boolean): Palette {
  return THEMES[a.theme][resolveScheme(a.mode, systemDark)]
}

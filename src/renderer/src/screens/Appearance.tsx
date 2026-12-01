import type { CSSProperties, ReactNode } from 'react'
import { resolveScheme, THEME_IDS, THEMES, type ThemeMode } from '@shared/themes'
import { language, switchLanguage, t } from '../i18n'
import { api } from '../lib/api'
import { paletteVars, setAppearance, useAppearance } from '../lib/theme'
import { DENSITIES, SHORTCUTS, SIDEBAR_OPTIONS, type Density, type Sidebar, usePreference } from '../lib/shellPreferences'
import { Crumb, Shell } from '../components/Shell'

const MODES: ThemeMode[] = ['light', 'dark', 'system']

export function AppearanceScreen({ onReplay }: { onReplay: () => void }) {
  const { appearance, dark } = useAppearance()
  const scheme = resolveScheme(appearance.mode, dark)
  const [sidebar, setSidebar] = usePreference<Sidebar | null>('sidebar', null)
  const [, setOverride] = usePreference<boolean | null>('sidebarOverride', null)
  const [density, setDensity] = usePreference<Density>('density', 'comfortable')
  return (
    <Shell crumb={<Crumb parts={[{ label: t.settingsTitle }, { label: t.appearance.title, bold: true }]} />}>
      <main className="main appearance-layout">
        <div className="form appearance-form">
          <h1>{t.appearance.title}</h1>
          <div className="sub">{t.appearance.sub}</div>
          <AppearanceRow label={t.appearance.theme}>
            <div className="themes" role="radiogroup" aria-label={t.appearance.theme}>
              {THEME_IDS.map((id) => (
                <button key={id} type="button" role="radio" aria-checked={appearance.theme === id} className={appearance.theme === id ? 'theme on' : 'theme'}
                  onClick={() => setAppearance({ ...appearance, theme: id }, api.setAppearance)}>
                  <span className="theme-sample" style={paletteVars(THEMES[id][scheme]) as CSSProperties} aria-hidden><i /><i /><i /></span>
                  <span className="name">{t.appearance.themes[id].name}</span>
                  <span className="desc">{t.appearance.themes[id].note}</span>
                </button>
              ))}
            </div>
          </AppearanceRow>
          <AppearanceRow label={t.appearance.mode}>
            <Choices values={MODES} value={appearance.mode} label={t.appearance.mode} names={t.appearance.modes}
              onChange={(mode) => setAppearance({ ...appearance, mode }, api.setAppearance)} />
          </AppearanceRow>
          <AppearanceRow label={t.shell.sidebar} help={t.shell.sidebarHelp}>
            <Choices values={SIDEBAR_OPTIONS} value={sidebar ?? 'labels'} label={t.shell.sidebar} names={t.shell}
              onChange={(option) => { setOverride(null); setSidebar(option) }} />
          </AppearanceRow>
          <AppearanceRow label={t.shell.density}>
            <Choices values={DENSITIES} value={density} label={t.shell.density} names={t.shell} onChange={setDensity} />
          </AppearanceRow>
          <AppearanceRow label={t.language.title}>
            <Choices values={['en', 'ru']} value={language} label={t.language.title} names={t.language.names}
              onChange={(lang) => { if (language !== lang) void switchLanguage(lang, api.setLanguage) }} />
          </AppearanceRow>
        </div>
        <aside className="aside appearance-aside">
          <button className="btn" type="button" onClick={onReplay}>{t.tour.replay}</button>
          <h2>{t.shell.appearanceAside}</h2><p>{t.shell.appearanceAsideHelp}</p>
          <h2>{t.shell.repoAside}</h2><p>{t.shell.repoAsideHelp}</p>
        </aside>
      </main>
    </Shell>
  )
}

function AppearanceRow({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <section className="appearance-row">
      <div><h2>{label}</h2>{help && <div className="help">{help}</div>}</div>
      {children}
    </section>
  )
}

function Choices<T extends string>({ values, value, label, names, onChange }: {
  values: readonly T[]; value: T; label: string; names: Record<T, string>; onChange: (v: T) => void
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {values.map((option) => (
        <button key={option} type="button" role="radio" aria-checked={value === option}
          className={value === option ? 'on' : ''} onClick={() => onChange(option)}>{names[option]}</button>
      ))}
    </div>
  )
}

export function ShortcutsScreen() {
  return (
    <Shell crumb={<Crumb parts={[{ label: t.settingsTitle }, { label: t.shell.keys, bold: true }]} />}>
      <main className="main">
        <div className="form"><h1>{t.shell.keys}</h1></div>
        <table className="tt shortcuts-table">
          <thead><tr><th>{t.shell.action}</th><th>{t.shell.shortcut}</th></tr></thead>
          <tbody>{SHORTCUTS.map(({ keys, action }) => <tr key={keys}><td>{action}</td><td><kbd>{keys}</kbd></td></tr>)}</tbody>
        </table>
      </main>
    </Shell>
  )
}

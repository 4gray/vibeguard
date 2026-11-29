import type { CSSProperties } from 'react'
import { resolveScheme, THEME_IDS, THEMES, type Palette, type ThemeId, type ThemeMode } from '@shared/themes'
import { language, switchLanguage, t } from '../i18n'
import { api } from '../lib/api'
import { paletteVars, setAppearance, useAppearance } from '../lib/theme'
import { Crumb, TitleBar } from '../components/TitleBar'
import { SettingsRail } from './Settings'

const MODES: ThemeMode[] = ['system', 'light', 'dark']
const tell = (a: Parameters<typeof api.setAppearance>[0]) => api.setAppearance(a)

export function AppearanceScreen() {
  const { appearance, dark } = useAppearance()
  const scheme = resolveScheme(appearance.mode, dark)
  return (
    <div className="screen">
      <TitleBar center={<Crumb parts={[{ label: t.settingsTitle }, { label: t.appearance.title, bold: true }]} />} />
      <SettingsRail current="appearance" />
      <main className="main">
        <div className="form">
          <h1>{t.appearance.title}</h1>
          <div className="sub">{t.appearance.sub}</div>

          <div className="sect">
            <h2>{t.appearance.mode}</h2>
            <div className="seg" role="radiogroup" aria-label={t.appearance.mode}>
              {MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={appearance.mode === m}
                  className={appearance.mode === m ? 'on' : ''}
                  onClick={() => setAppearance({ ...appearance, mode: m }, tell)}
                >
                  {t.appearance.modes[m]}
                </button>
              ))}
            </div>
            <div className="help">
              {appearance.mode === 'system' ? t.appearance.modeHelp(scheme === 'dark') : t.appearance.modeHelpPinned}
            </div>
          </div>

          <div className="sect">
            <h2>{t.appearance.theme}</h2>
            <div className="themes" role="radiogroup" aria-label={t.appearance.theme}>
              {THEME_IDS.map((id) => (
                <ThemeOption
                  key={id}
                  id={id}
                  on={appearance.theme === id}
                  onPick={() => setAppearance({ ...appearance, theme: id }, tell)}
                />
              ))}
            </div>
            <div className="help">{t.appearance.themeHelp}</div>
          </div>

          <div className="sect">
            <h2>{t.language.title}</h2>
            <div className="seg" role="radiogroup" aria-label={t.language.title}>
              {(['en', 'ru'] as const).map((l) => (
                <button
                  key={l}
                  type="button"
                  role="radio"
                  aria-checked={language === l}
                  className={language === l ? 'on' : ''}
                  onClick={() => language !== l && void switchLanguage(l, (x) => api.setLanguage(x))}
                >
                  {t.language.names[l]}
                </button>
              ))}
            </div>
            <div className="help">{t.language.help}</div>
          </div>
        </div>
      </main>
    </div>
  )
}

function ThemeOption({ id, on, onPick }: { id: ThemeId; on: boolean; onPick: () => void }) {
  const copy = t.appearance.themes[id]
  return (
    <button type="button" role="radio" aria-checked={on} className={'theme' + (on ? ' on' : '')} onClick={onPick}>
      <span className="pair">
        <Sample p={THEMES[id].light} />
        <Sample p={THEMES[id].dark} />
      </span>
      <span className="name">{copy.name}</span>
      <span className="desc">{copy.note}</span>
    </button>
  )
}

/** A strip of the real UI in one palette: a status line and a two-line diff with word marks. */
function Sample({ p }: { p: Palette }) {
  const s = t.appearance.sample
  const [delKey, delVal] = s.del.split(': ')
  const [addKey, addVal] = s.add.split(': ')
  return (
    <span className="sample" style={paletteVars(p) as CSSProperties} aria-hidden>
      <span className="st">
        <b>{s.blockers}</b>
        <i>{s.ready}</i>
      </span>
      <span className="ln del">
        <em>−</em>
        {delKey}: <mark>{delVal}</mark>
      </span>
      <span className="ln add">
        <em>+</em>
        {addKey}: <mark>{addVal}</mark>
      </span>
    </span>
  )
}

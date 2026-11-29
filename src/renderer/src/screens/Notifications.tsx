import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { WATCH_INTERVALS, WATCH_KINDS, type WatchPrefs } from '@shared/domain/watch'
import { t } from '../i18n'
import { api, errorText, useAccount } from '../lib/api'
import { ago } from '../lib/format'
import { go } from '../lib/route'
import { toneClass, watchTitle } from '../lib/watchText'
import { Crumb, TitleBar } from '../components/TitleBar'
import { Switch } from '../components/ui'
import { SettingsRail } from './Settings'

const prefsKey = ['watch-prefs'] as const
const eventsKey = ['watch-events'] as const

/** Settings → Notifications: the background watcher, what it tells about, and what it noticed lately. */
export function NotificationsScreen() {
  return (
    <div className="screen">
      <TitleBar center={<Crumb parts={[{ label: t.settingsTitle, onClick: () => go({ screen: 'account' }) }, { label: t.watch.title, bold: true }]} />} />
      <SettingsRail current="notifications" />
      <main className="main">
        <div className="form watchpage">
          <h1>{t.watch.title}</h1>
          <div className="sub">{t.watch.sub}</div>
          <Prefs />
          <Recent />
        </div>
      </main>
    </div>
  )
}

function Prefs() {
  const qc = useQueryClient()
  const acc = useAccount().data
  const prefs = useQuery({ queryKey: prefsKey, queryFn: () => api.getWatchPrefs() }).data
  const [status, setStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const save = useMutation({
    mutationFn: (p: WatchPrefs) => api.saveWatchPrefs(p),
    onMutate: (p) => qc.setQueryData(prefsKey, p),
    onSuccess: (p) => qc.setQueryData(prefsKey, p),
    onError: (e) => setStatus({ text: errorText(e), bad: true })
  })
  const look = useMutation({
    mutationFn: () => api.watchNow(),
    onSuccess: (events) => {
      setStatus({ text: t.watch.looked(events.length) })
      void qc.invalidateQueries({ queryKey: eventsKey })
    },
    onError: (e) => setStatus({ text: errorText(e), bad: true })
  })
  const test = useMutation({
    mutationFn: () => api.testNotification(),
    onSuccess: () => setStatus({ text: t.watch.testSent }),
    onError: (e) => setStatus({ text: errorText(e), bad: true })
  })
  if (!prefs) return null
  const set = (patch: Partial<WatchPrefs>) => save.mutate({ ...prefs, ...patch })

  return (
    <>
      {acc?.demoMode && <div className="help watch-demo">{t.watch.demo}</div>}
      <div className="sect">
        <div className="toggle-line">
          <Switch on={prefs.enabled} label={t.watch.watching} onChange={(v) => set({ enabled: v })} />
          <div>
            <h2 className="flush">{t.watch.watching}</h2>
            <div className="watch-every">
              <span className="quiet">{t.watch.every}</span>
              <div className="seg" role="radiogroup" aria-label={t.watch.every}>
                {WATCH_INTERVALS.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={prefs.intervalMin === m}
                    className={prefs.intervalMin === m ? 'on' : ''}
                    disabled={!prefs.enabled}
                    onClick={() => set({ intervalMin: m })}
                  >
                    {t.watch.minutes(m)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
        <div className="toggle-line watch-dock">
          <Switch on={prefs.badge} label={t.watch.badge} onChange={(v) => set({ badge: v })} />
          <span>{t.watch.badge}</span>
        </div>
      </div>

      <div className="sect">
        <h2>{t.watch.kinds}</h2>
        <div className="watch-kinds">
          {WATCH_KINDS.map((k) => (
            <label key={k} className="check">
              <input type="checkbox" checked={prefs.kinds[k]} disabled={!prefs.enabled} onChange={(e) => set({ kinds: { ...prefs.kinds, [k]: e.target.checked } })} />
              {t.watch.kind[k]}
            </label>
          ))}
        </div>
      </div>

      <div className="row-actions">
        <button type="button" className="btn" disabled={!prefs.enabled || !!acc?.demoMode || look.isPending} onClick={() => look.mutate()}>
          {t.watch.lookNow}
        </button>
        <button type="button" className="btn" disabled={test.isPending} onClick={() => test.mutate()}>
          {t.watch.test}
        </button>
        <span className={`status${status.bad ? ' bad' : ''}`} role="status">
          {status.text}
        </span>
      </div>
    </>
  )
}

function Recent() {
  const events = useQuery({ queryKey: eventsKey, queryFn: () => api.recentWatchEvents() }).data ?? []
  return (
    <div className="sect watch-recent">
      <h2>{t.watch.recent}</h2>
      {!events.length && <p className="placeholder">{t.watch.empty}</p>}
      {events.length > 0 && (
        <table className="sc-table watch-table">
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className="watch-row" onClick={() => go({ screen: 'pr', key: e.prKey })}>
                <td className="r quiet when">{ago(e.at)}</td>
                <td className={`what ${toneClass(e.kind)}`}>{watchTitle(e)}</td>
                <td>
                  <span className="mono quiet">
                    {e.repo} #{e.prId}
                  </span>{' '}
                  {e.title}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

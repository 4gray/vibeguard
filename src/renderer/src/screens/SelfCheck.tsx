import { Fragment, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { SelfCheckReport, SelfCheckResult } from '@shared/types'
import { SELF_CHECK_GROUPS } from '@shared/types'
import { countByStatus } from '@shared/domain/selfCheck'
import { t } from '../i18n'
import { en } from '../i18n/en'
import { api, errorText, keys, useAccount, useLastSelfCheck } from '../lib/api'
import { startSelfCheck, useLive } from '../lib/events'
import { clock } from '../lib/format'
import { noteText, reportMarkdown, rowTitle } from '../lib/selfCheckReport'
import { Crumb, TitleBar } from '../components/TitleBar'
import { go } from '../lib/route'
import { SettingsRail } from './Settings'

/** Settings → Self-check: the live checks from the phase briefs, row by row, and a report to send back. */
export function SelfCheckScreen() {
  return (
    <div className="screen">
      <TitleBar center={<Crumb parts={[{ label: t.settingsTitle, onClick: () => go({ screen: 'account' }) }, { label: t.selfCheck.title, bold: true }]} />} />
      <SettingsRail current="self-check" />
      <main className="main">
        <SelfCheckBody />
      </main>
    </div>
  )
}

function SelfCheckBody() {
  const qc = useQueryClient()
  const acc = useAccount().data
  const last = useLastSelfCheck().data ?? null
  const live = useLive((s) => s.selfCheck)
  const [agentRun, setAgentRun] = useState(false)
  const [status, setStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })

  const run = useMutation({
    mutationFn: () => {
      startSelfCheck()
      setStatus({ text: '' })
      return api.runSelfCheck({ agentRun })
    },
    onSuccess: (r) => qc.setQueryData(keys.selfCheck, r),
    onError: (e) => setStatus({ text: errorText(e), bad: true })
  })
  const copy = useMutation({
    mutationFn: (r: SelfCheckReport) => api.copyText(reportMarkdown(r, en)),
    onSuccess: (ok) => setStatus(ok ? { text: t.selfCheck.copied } : { text: '' })
  })
  const save = useMutation({
    mutationFn: (r: SelfCheckReport) => api.saveSelfCheckReport(reportMarkdown(r, en)),
    onSuccess: (res) => res && setStatus({ text: t.selfCheck.saved(res.path) })
  })

  const running = run.isPending || live !== null
  const rows = live ?? last?.results ?? []
  const report = running ? null : last

  return (
    <div className="form selfcheck">
      <h1>{t.selfCheck.title}</h1>
      <div className="sub">{t.selfCheck.sub}</div>
      {acc?.demoMode && <div className="help sc-demo">{t.selfCheck.demo}</div>}

      <div className="sc-actions">
        <button type="button" className="btn primary" disabled={running} onClick={() => run.mutate()}>
          {last ? t.selfCheck.again : t.selfCheck.run}
        </button>
        <label className="check" title={t.selfCheck.agentRunHelp}>
          <input type="checkbox" checked={agentRun} disabled={running} onChange={(e) => setAgentRun(e.target.checked)} />
          {t.selfCheck.agentRun}
        </label>
        <span className="fill" />
        <button type="button" className="btn" disabled={!report} onClick={() => report && copy.mutate(report)}>
          {t.selfCheck.copy}
        </button>
        <button type="button" className="btn" disabled={!report} onClick={() => report && save.mutate(report)}>
          {t.selfCheck.save}
        </button>
      </div>
      <div className="sc-line" role="status">
        {running && <span className="waiting">{t.selfCheck.running(rows.length)}</span>}
        {!running && report && <Summary r={report} />}
        {!running && !report && <span className="quiet">{t.selfCheck.never}</span>}
        {status.text && <span className={status.bad ? 'bad' : 'quiet'}>{status.text}</span>}
      </div>
      {agentRun && !running && <div className="help sc-note">{t.selfCheck.agentRunHelp}</div>}

      {rows.length > 0 && <Rows rows={rows} />}
      {report && report.shapes.length > 0 && <Shapes r={report} />}
      {report && report.calls.length > 0 && (
        <details className="sc-calls">
          <summary>{t.selfCheck.calls(report.calls.reduce((n, c) => n + c.count, 0))}</summary>
          <table className="sc-table">
            <tbody>
              {report.calls.map((c) => (
                <tr key={`${c.endpoint}|${c.status}`}>
                  <td className="mono">{c.endpoint}</td>
                  <td className={`r ${c.status >= 400 ? 'warn' : 'quiet'}`}>{c.status}</td>
                  <td className="r quiet">{c.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {report && <div className="help sc-note">{t.selfCheck.privacy}</div>}
    </div>
  )
}

function Summary({ r }: { r: SelfCheckReport }) {
  const c = countByStatus(r.results)
  const secs = r.finishedAt ? Math.max(1, Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000)) : 0
  return (
    <>
      <span className="sc-counts">
        {(['fail', 'warn', 'ok', 'skip'] as const)
          .filter((k) => k === 'ok' || c[k] > 0)
          .map((k) => (
            <span key={k} className={k === 'fail' ? 'bad' : k === 'warn' ? 'warn' : k === 'ok' ? 'okc' : 'quiet'}>
              {t.selfCheck.count[k](c[k])}
            </span>
          ))}
      </span>
      <span className="quiet">{t.selfCheck.finished(clock(r.finishedAt ?? r.startedAt), secs)}</span>
    </>
  )
}

function Rows({ rows }: { rows: SelfCheckResult[] }) {
  return (
    <table className="sc-table sc-rows">
      <tbody>
        {SELF_CHECK_GROUPS.map((g) => {
          const items = rows.filter((r) => r.group === g)
          if (!items.length) return null
          return (
            <Fragment key={g}>
              <tr className="grp">
                <td colSpan={4}>{t.selfCheck.groups[g]}</td>
              </tr>
              {items.map((r) => (
                <Row key={r.id} r={r} />
              ))}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
}

function Row({ r }: { r: SelfCheckResult }) {
  const loud = r.status === 'fail' || r.status === 'warn'
  return (
    <tr className={`sc-${r.status}`}>
      <td className={`st ${r.status === 'fail' ? 'bad' : r.status === 'warn' ? 'warn' : 'quiet'}`}>{t.selfCheck.status[r.status]}</td>
      <td className="what">
        {rowTitle(t, r)}
        {r.subject && <span className="mono subj">{r.subject}</span>}
      </td>
      <td className="found">
        <div className={loud ? '' : 'quiet'}>{r.notes.map((n) => noteText(t, n)).join(' · ')}</div>
        {r.hint && <div className="hint">{noteText(t, r.hint)}</div>}
      </td>
      <td className="r quiet ms">{r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)} s`}</td>
    </tr>
  )
}

function Shapes({ r }: { r: SelfCheckReport }) {
  return (
    <div className="sect sc-shapes">
      <h2>{t.selfCheck.shapes}</h2>
      <div className="help">{t.selfCheck.shapesHelp}</div>
      <table className="sc-table">
        <thead>
          <tr>
            <th>{t.selfCheck.cols.endpoint}</th>
            <th>{t.selfCheck.cols.field}</th>
            <th>{t.selfCheck.cols.issue}</th>
            <th className="r">{t.selfCheck.cols.seen}</th>
          </tr>
        </thead>
        <tbody>
          {r.shapes.map((i) => (
            <tr key={`${i.endpoint}|${i.field}|${i.kind}`}>
              <td>{i.endpoint}</td>
              <td className="mono">{i.field}</td>
              <td className="warn-text">{i.kind === 'missing' ? t.selfCheck.missing : t.selfCheck.unknownValue((i.values ?? []).join(', '))}</td>
              <td className="r quiet">
                {i.seen}/{i.of}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

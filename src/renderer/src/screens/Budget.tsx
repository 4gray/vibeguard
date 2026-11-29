import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { RepoSettings } from '@shared/types'
import { t } from '../i18n'
import { api, errorText, useAccount, useModels, useRepos, useUsageHistory } from '../lib/api'
import { go } from '../lib/route'
import { shortDate, thousands, usd } from '../lib/format'
import { Crumb, TitleBar } from '../components/TitleBar'
import { SettingsRail } from './Settings'

/** Models and budget: the Cursor catalog, which repo uses which model, spend per day, daily limits. */
export function BudgetScreen() {
  return (
    <div className="screen">
      <TitleBar center={<Crumb parts={[{ label: t.settingsTitle, onClick: () => go({ screen: 'account' }) }, { label: t.budget.title, bold: true }]} />} />
      <SettingsRail current="models" />
      <main className="main">
        <div className="form">
          <h1>{t.budget.title}</h1>
          <div className="sub">{t.budget.sub}</div>
          <Catalog />
          <Spend />
          <Limits />
        </div>
      </main>
    </div>
  )
}

function Catalog() {
  const acc = useAccount().data
  const models = useModels().data ?? []
  const repos = useRepos().data ?? []
  const used = (m: string, k: 'reviewModel' | 'chatModel') => repos.filter((r) => r[k] === m).map((r) => r.slug)
  // models the repos ask for but the catalog lacks still get a row, marked
  const rows = [...new Set([...models, ...repos.flatMap((r) => [r.reviewModel, r.chatModel])])]
  return (
    <div className="sect">
      <h2>{t.budget.catalog}</h2>
      <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
        {t.budget.agent}: <b>{acc ? t.agentVia[acc.agent] : '…'}</b> ·{' '}
        <button type="button" className="linkish" onClick={() => go({ screen: 'account' })}>
          {t.budget.agentLink}
        </button>
        <br />
        {acc?.agent === 'fake' ? t.budget.catalogDemo : acc?.agent === 'unavailable' ? t.budget.catalogEmpty : t.budget.catalogHelp}
      </div>
      {rows.length > 0 && (
        <table className="layers budget">
          <thead>
            <tr>
              <th style={{ width: '30%' }}>{t.budget.cols.model}</th>
              <th style={{ width: '35%' }}>{t.budget.cols.review}</th>
              <th style={{ width: '35%' }}>{t.budget.cols.chat}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m}>
                <td>
                  <span className="mono">{m}</span>
                  {models.length > 0 && !models.includes(m) && <span className="warn"> · {t.budget.notInCatalog}</span>}
                </td>
                <td className="dim">{used(m, 'reviewModel').join(', ') || '—'}</td>
                <td className="dim">{used(m, 'chatModel').join(', ') || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Spend() {
  const days = useUsageHistory(14).data ?? []
  const spent = days.filter((d) => d.tokens > 0 || d.usd > 0)
  const total = days.reduce((a, d) => ({ tokens: a.tokens + d.tokens, usd: a.usd + d.usd }), { tokens: 0, usd: 0 })
  return (
    <div className="sect">
      <h2>{t.budget.spend}</h2>
      <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
        {t.budget.spendHelp}
      </div>
      {spent.some((d) => d.tokens > 0 && d.usd === 0) && <p className="skipped">{t.budget.noCost}</p>}
      {!spent.length ? (
        <p className="placeholder">{t.budget.noSpend}</p>
      ) : (
        <table className="layers budget">
          <thead>
            <tr>
              <th>{t.budget.spendCols.day}</th>
              <th className="r">{t.budget.spendCols.tokens}</th>
              <th className="r">{t.budget.spendCols.cost}</th>
            </tr>
          </thead>
          <tbody>
            {spent.map((d) => (
              <tr key={d.date}>
                <td>
                  {shortDate(d.date)}
                  {d.date === days[0]?.date && <span className="dim"> · {t.budget.today}</span>}
                </td>
                <td className="r">{thousands(d.tokens)}</td>
                <td className="r">{usd(d.usd)}</td>
              </tr>
            ))}
            {spent.length > 1 && (
              <tr className="total">
                <td>{t.budget.total}</td>
                <td className="r">{thousands(total.tokens)}</td>
                <td className="r">{usd(total.usd)}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  )
}

function Limits() {
  const repos = useRepos().data ?? []
  const today = useUsageHistory(14).data?.[0]
  const qc = useQueryClient()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [status, setStatus] = useState('')
  const save = useMutation({
    mutationFn: async () => {
      const changed: RepoSettings[] = repos
        .filter((r) => draft[r.id] !== undefined && Number(draft[r.id]) !== r.dailyBudgetUsd)
        .map((r) => ({ ...r, dailyBudgetUsd: Math.max(0, Number(draft[r.id]) || 0) }))
      for (const r of changed) await api.saveRepo(r)
    },
    onSuccess: () => {
      setDraft({})
      setStatus(t.budget.saved)
      void qc.invalidateQueries()
    },
    onError: (e) => setStatus(errorText(e))
  })
  const dirty = repos.some((r) => draft[r.id] !== undefined && Number(draft[r.id]) !== r.dailyBudgetUsd)
  if (!repos.length) return null
  return (
    <div className="sect">
      <h2>{t.budget.limits}</h2>
      <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
        {t.budget.limitsHelp}
      </div>
      <table className="layers budget">
        <thead>
          <tr>
            <th>{t.budget.limitCols.repo}</th>
            <th className="r">{t.budget.limitCols.left}</th>
            <th className="r">{t.budget.limitCols.limit}</th>
          </tr>
        </thead>
        <tbody>
          {repos.map((r) => {
            const value = draft[r.id] ?? String(r.dailyBudgetUsd)
            const left = Math.max(0, (Number(value) || 0) - (today?.usd ?? 0))
            return (
              <tr key={r.id}>
                <td>{r.slug}</td>
                <td className={`r${left === 0 ? ' warn' : ''}`}>{usd(left)}</td>
                <td className="r">
                  <div className="input narrow">
                    <span className="val">$</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      aria-label={`${t.budget.limitCols.limit}: ${r.slug}`}
                      value={value}
                      onChange={(e) => {
                        setDraft({ ...draft, [r.id]: e.target.value })
                        setStatus('')
                      }}
                    />
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <div className="row-actions">
        <button type="button" className="btn primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
          {t.budget.save}
        </button>
        <span className="status" role="status">
          {status}
        </span>
      </div>
    </div>
  )
}

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CompanyRulesOverview, ConfluenceSource } from '@shared/types'
import { t } from '../i18n'
import { api, codeText, errorText, keys, useAccount, useCompanyRules } from '../lib/api'
import { go } from '../lib/route'
import { Crumb, TitleBar } from '../components/TitleBar'
import { SettingsRail } from './Settings'

/** Company rules: Confluence spaces (and labels) whose pages every repository is checked against. */
export function CompanyRulesScreen() {
  const overview = useCompanyRules().data
  return (
    <div className="screen">
      <TitleBar
        center={<Crumb parts={[{ label: t.settingsTitle, onClick: () => go({ screen: 'account' }) }, { label: t.company.title, bold: true }]} />}
      />
      <SettingsRail current="company-rules" />
      <main className="main">{overview && <CompanyForm key={JSON.stringify(overview.sources)} overview={overview} />}</main>
    </div>
  )
}

interface Row extends ConfluenceSource {
  /** stable key while editing */
  id: number
}

let nextId = 1

function CompanyForm({ overview }: { overview: CompanyRulesOverview }) {
  const qc = useQueryClient()
  const acc = useAccount().data
  const [rows, setRows] = useState<Row[]>(() => overview.sources.map((s) => ({ ...s, id: nextId++ })))
  const [status, setStatus] = useState('')
  const clean = (r: Row[]): ConfluenceSource[] =>
    r.filter((x) => x.space.trim()).map((x) => ({ space: x.space.trim(), ...(x.label?.trim() ? { label: x.label.trim() } : {}) }))
  const dirty = JSON.stringify(clean(rows)) !== JSON.stringify(overview.sources)
  const onSaved = (o: CompanyRulesOverview) => {
    qc.setQueryData(keys.company, o)
    void qc.invalidateQueries({ queryKey: ['rules'] })
  }
  const save = useMutation({
    mutationFn: () => api.saveCompanyRules({ sources: clean(rows) }),
    onSuccess: (o) => {
      setStatus(t.company.saved)
      onSaved(o)
    },
    onError: (e) => setStatus(errorText(e))
  })
  const refresh = useMutation({ mutationFn: () => api.getCompanyRules({ refresh: true }), onSuccess: onSaved })
  const set = (id: number, patch: Partial<ConfluenceSource>) => {
    setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
    setStatus('')
  }
  // found pages line up with saved sources; an edited row shows nothing until it is saved
  const foundFor = (r: Row) => {
    const i = overview.sources.findIndex((s) => s.space === r.space.trim() && (s.label ?? '') === (r.label?.trim() ?? ''))
    return i >= 0 ? overview.found[i] : undefined
  }

  return (
    <div className="form">
      <h1>{t.company.title}</h1>
      <div className="sub">{t.company.sub}</div>
      {acc?.demoMode && <div className="help" style={{ marginBottom: 16 }}>{t.company.demo}</div>}
      {!overview.available && (
        <div className="errline" style={{ margin: '0 0 16px' }}>
          {t.company.noAtlassian}{' '}
          <button type="button" className="linkish" onClick={() => go({ screen: 'account' })}>
            {t.company.connect}
          </button>
        </div>
      )}

      <div className="sect">
        <h2>{t.company.sources}</h2>
        {!rows.length && <p className="placeholder">{t.company.empty}</p>}
        {rows.map((r) => {
          const found = foundFor(r)
          return (
            <div className="cf-source" key={r.id}>
              <div className="cf-fields">
                <div className="field">
                  <label htmlFor={`sp${r.id}`}>{t.company.space}</label>
                  <div className="input mono">
                    <input id={`sp${r.id}`} value={r.space} onChange={(e) => set(r.id, { space: e.target.value.toUpperCase() })} spellCheck={false} /* design-allow: a Confluence space key, not a word */ placeholder="ENG" />
                  </div>
                </div>
                <div className="field">
                  <label htmlFor={`lb${r.id}`}>{t.company.label}</label>
                  <div className="input mono">
                    <input id={`lb${r.id}`} value={r.label ?? ''} onChange={(e) => set(r.id, { label: e.target.value })} spellCheck={false} placeholder={t.company.labelPlaceholder} />
                  </div>
                </div>
                <button type="button" className="btn ghost" onClick={() => setRows(rows.filter((x) => x.id !== r.id))}>
                  {t.company.remove}
                </button>
              </div>
              {found && 'pages' in found && (
                <div className="cf-pages">
                  <span className="quiet">{found.pages.length ? t.company.pages(found.pages.length) : t.company.none}</span>
                  {found.pages.slice(0, 12).map((p) => (
                    <button type="button" key={p.id} className="linkish" title={t.detail.openPage} onClick={() => void api.openExternal(p.url)}>
                      {p.title}
                    </button>
                  ))}
                  {found.pages.length > 12 && <span className="quiet">+{found.pages.length - 12}</span>}
                </div>
              )}
              {found && 'error' in found && overview.available && <div className="cf-pages bad">{t.company.error(codeText(found.error))}</div>}
            </div>
          )
        })}
        <button type="button" className="btn" style={{ marginTop: 12 }} onClick={() => setRows([...rows, { id: nextId++, space: '' }])}>
          {t.company.add}
        </button>
        <div className="help">{t.company.help}</div>
      </div>

      <div className="row-actions">
        <button type="button" className="btn primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
          {t.company.save}
        </button>
        <button type="button" className="btn" disabled={!overview.available || dirty || refresh.isPending} onClick={() => refresh.mutate()}>
          {t.company.refresh}
        </button>
        <span className="status" role="status">
          {status}
        </span>
      </div>
    </div>
  )
}

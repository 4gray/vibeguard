import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import type { JiraDraftView, JiraIssueCreated } from '@shared/ipc'
import type { FollowUp, JiraDraft, JiraFieldInfo } from '@shared/types'
import { JIRA_LIMITS } from '@shared/domain/jiraDraft'
import { t } from '../i18n'
import { api, errorText } from '../lib/api'
import { SelectField, Switch } from './ui'

const lines = (s: string) => s.split('\n').map((x) => x.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean)
const labelList = (s: string) => s.split(',').map((x) => x.trim().replace(/\s+/g, '-')).filter(Boolean)

/**
 * The ticket the app would create, as an editable form. Nothing reaches Jira until Create;
 * changing the project or the type reads that project's fields again.
 */
export function JiraDraftPanel({ f, onClose, onCreated }: { f: FollowUp; onClose: () => void; onCreated: (r: JiraIssueCreated) => void }) {
  const q = useQuery({ queryKey: ['jira-draft', f.id], queryFn: () => api.jiraDraft(f.id), staleTime: Infinity, gcTime: 0, retry: false })
  if (!q.data) {
    return (
      <section className="handoff" aria-label={t.jira.title}>
        <h4>{t.jira.title}</h4>
        <p className={`help${q.error ? ' err' : ''}`}>{q.error ? errorText(q.error) : t.jira.loading}</p>
        {q.error && (
          <div className="row">
            <button type="button" className="btn ghost" onClick={onClose}>
              {t.followUps.cancel}
            </button>
          </div>
        )}
      </section>
    )
  }
  return <DraftForm f={f} initial={q.data} onClose={onClose} onCreated={onCreated} />
}

function DraftForm({ f, initial, onClose, onCreated }: { f: FollowUp; initial: JiraDraftView; onClose: () => void; onCreated: (r: JiraIssueCreated) => void }) {
  const [view, setView] = useState(initial)
  const [d, setD] = useState(initial.draft)
  const [acc, setAcc] = useState(initial.draft.acceptance.join('\n'))
  const [labels, setLabels] = useState(initial.draft.labels.join(', '))

  const current = (): JiraDraft => ({ ...d, acceptance: lines(acc), labels: labelList(labels) })
  const refit = useMutation({
    mutationFn: (draft: JiraDraft) => api.jiraDraft(f.id, draft),
    onSuccess: (v) => {
      setView(v)
      setD(v.draft)
    }
  })
  const rewrite = useMutation({
    mutationFn: () => api.rewriteJiraDraft(f.id, current()),
    onSuccess: (r) => {
      setD(r.draft)
      setAcc(r.draft.acceptance.join('\n'))
    }
  })
  const create = useMutation({ mutationFn: () => api.createJiraIssue(f.id, current()), onSuccess: onCreated })

  const set = <K extends keyof JiraDraft>(k: K, v: JiraDraft[K]) => setD({ ...d, [k]: v })
  const setExtra = (id: string, v: string) => setD({ ...d, extra: { ...d.extra, [id]: v } })
  const types = view.meta?.issueTypes.length ? view.meta.issueTypes : [d.issueType]
  const priorities = view.meta?.priorities ?? (d.priority ? [d.priority] : [])
  const blocked = view.extra.filter((x) => x.kind === 'unsupported')
  const missing = [
    ...(d.project.trim() ? [] : [t.jira.project]),
    ...(d.summary.trim() ? [] : [t.jira.summary]),
    ...view.extra.filter((x) => x.kind !== 'unsupported' && !d.extra[x.id]?.trim()).map((x) => x.name)
  ]
  const busy = refit.isPending || rewrite.isPending || create.isPending
  const err = refit.error ?? rewrite.error ?? create.error

  return (
    <section className="handoff jira-draft" aria-label={t.jira.title}>
      <h4>{t.jira.title}</h4>
      {view.error && <p className="help err">{t.jira.metaFailed(errorText(view.error))}</p>}
      <div className="jd-grid3">
        <div className="field">
          <label htmlFor="jd-project">{t.jira.project}</label>
          <div className="input mono">
            <input
              id="jd-project"
              value={d.project}
              onChange={(e) => set('project', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              onBlur={() => d.project !== view.draft.project && refit.mutate(current())}
              spellCheck={false}
            />
          </div>
        </div>
        <div className="field">
          <span className="label">{t.jira.type}</span>
          <SelectField label={t.jira.type} value={d.issueType} options={types.map((x) => ({ value: x, label: x }))} onChange={(v) => refit.mutate({ ...current(), issueType: v })} />
        </div>
        <div className="field">
          <span className="label">{t.jira.priority}</span>
          {priorities.length ? (
            <SelectField
              label={t.jira.priority}
              value={d.priority ?? ''}
              options={[{ value: '', label: t.jira.byDefault }, ...priorities.map((x) => ({ value: x, label: x }))]}
              onChange={(v) => {
                const { priority: _drop, ...rest } = d
                setD(v ? { ...rest, priority: v } : rest)
              }}
            />
          ) : (
            <div className="input">
              <span className="val quiet">{t.jira.byDefault}</span>
            </div>
          )}
        </div>
      </div>
      <div className="field">
        <label htmlFor="jd-summary">{t.jira.summary}</label>
        <div className="input">
          <input id="jd-summary" value={d.summary} maxLength={JIRA_LIMITS.summary} onChange={(e) => set('summary', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="jd-desc">{t.jira.description}</label>
        <div className="input">
          <textarea id="jd-desc" rows={8} value={d.description} onChange={(e) => set('description', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="jd-acc">{t.jira.acceptance}</label>
        <div className="input">
          <textarea id="jd-acc" rows={3} value={acc} placeholder={t.jira.acceptancePh} onChange={(e) => setAcc(e.target.value)} />
        </div>
        <div className="help">{view.acceptanceInField ? t.jira.acceptanceInField : t.jira.acceptanceInDescription}</div>
      </div>
      <div className="jd-grid2">
        <div className="field">
          <label htmlFor="jd-labels">{t.jira.labels}</label>
          <div className="input mono">
            <input id="jd-labels" value={labels} onChange={(e) => setLabels(e.target.value)} spellCheck={false} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="jd-parent">{t.jira.parent}</label>
          <div className="input mono">
            <input
              id="jd-parent"
              value={d.parent ?? ''}
              placeholder={`${d.project || 'PAY'}-…`}
              onChange={(e) => {
                const v = e.target.value.toUpperCase().trim()
                const { parent: _drop, ...rest } = d
                setD(v ? { ...rest, parent: v } : rest)
              }}
              spellCheck={false}
            />
          </div>
        </div>
      </div>
      {view.extra.map((x) => (
        <ExtraField key={x.id} field={x} value={d.extra[x.id] ?? ''} onChange={(v) => setExtra(x.id, v)} />
      ))}
      {view.sprint !== undefined && (
        <div className="switch-line">
          <Switch on={d.sprint && !!view.sprint} disabled={!view.sprint} label={t.jira.sprint} onChange={(v) => set('sprint', v)} />
          <span>{view.sprint ? t.jira.sprintName(view.sprint) : t.jira.noSprint}</span>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn primary" disabled={busy || missing.length > 0 || blocked.length > 0} onClick={() => create.mutate()}>
          {create.isPending ? t.jira.creating : t.jira.create(d.project || '…')}
        </button>
        <button type="button" className="btn" disabled={busy || !d.summary.trim()} title={t.jira.rewriteHelp(view.notes)} onClick={() => rewrite.mutate()}>
          {rewrite.isPending ? t.jira.rewriting : t.jira.rewrite}
        </button>
        <button type="button" className="btn ghost" onClick={onClose}>
          {t.followUps.cancel}
        </button>
      </div>
      {blocked.length > 0 ? (
        <p className="help err">{t.jira.unsupported(blocked.map((x) => x.name).join(', '))}</p>
      ) : missing.length > 0 ? (
        <p className="help">{t.jira.fill(missing.join(', '))}</p>
      ) : (
        <p className="help">{t.jira.safe}</p>
      )}
      {rewrite.data && <p className="help ok-note">{t.jira.rewritten(view.notes)}</p>}
      {err && <p className="help err">{errorText(err)}</p>}
    </section>
  )
}

function ExtraField({ field, value, onChange }: { field: JiraFieldInfo; value: string; onChange: (v: string) => void }) {
  const id = `jd-${field.id}`
  if (field.kind === 'option' && field.options?.length) {
    return (
      <div className="field">
        <span className="label">{field.name}</span>
        <SelectField label={field.name} value={value} options={[{ value: '', label: t.jira.choose }, ...field.options.map((o) => ({ value: o, label: o }))]} onChange={onChange} />
      </div>
    )
  }
  if (field.kind === 'unsupported') return null
  return (
    <div className="field">
      <label htmlFor={id}>{field.name}</label>
      <div className="input">
        <input id={id} value={value} inputMode={field.kind === 'number' ? 'decimal' : undefined} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  )
}

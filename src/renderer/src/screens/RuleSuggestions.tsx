import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { RuleSuggestionList } from '@shared/ipc'
import type { RulePatch, RuleSuggestion } from '@shared/types'
import { lineDiff } from '@shared/domain/ruleSuggestions'
import { t } from '../i18n'
import { api, errorText, ruleKeys, useRepos, useRuleSuggestions } from '../lib/api'
import { go } from '../lib/route'
import { ago, shortDate } from '../lib/format'
import { Crumb, TitleBar } from '../components/TitleBar'
import { SettingsRail } from './Settings'

export function RuleSuggestionsScreen({ repoId, id }: { repoId: string; id?: string }) {
  const repos = useRepos()
  const repo = repos.data?.find((r) => r.id === repoId) ?? repos.data?.[0]
  const q = useRuleSuggestions(repo?.id)
  const data = q.data
  const open = data?.items.filter((s) => s.status === 'open') ?? []
  const done = data?.items.filter((s) => s.status !== 'open') ?? []
  const [expanded, setExpanded] = useState<string | null>(id ?? null)
  const shown = expanded ?? open[0]?.id ?? null

  return (
    <div className="screen">
      <TitleBar
        center={
          <Crumb
            parts={[
              { label: t.settingsTitle, onClick: () => go({ screen: 'account' }) },
              { label: repo?.slug ?? '', onClick: () => repo && go({ screen: 'settings', repoId: repo.id }) },
              { label: t.rules.title, bold: true }
            ]}
          />
        }
        {...(repo ? { models: { review: repo.reviewModel, chat: repo.chatModel } } : {})}
      />
      <SettingsRail current={repo ? `rules:${repo.id}` : ''} />
      <main className="main">
        <div className="form rsug">
          <h1>{t.rules.title}</h1>
          {data && <div className="sub">{basisLine(data)}</div>}
          {q.error && <p className="help err">{errorText(q.error)}</p>}
          {data && !open.length && <p className="quiet rs-empty">{t.rules.empty}</p>}
          <div className="rs-list">
            {open.map((s) => (
              <SuggestionRow key={s.id} s={s} demo={data?.demo ?? false} chatModel={repo?.chatModel ?? ''} open={shown === s.id} onToggle={() => setExpanded(shown === s.id ? '' : s.id)} />
            ))}
          </div>
          {done.length > 0 && (
            <>
              <h2 className="rs-done-h">{t.rules.doneTitle}</h2>
              <div className="rs-list">
                {done.map((s) => (
                  <DoneRow key={s.id} s={s} />
                ))}
              </div>
            </>
          )}
          <p className="help rs-foot">{t.rules.foot}</p>
        </div>
      </main>
    </div>
  )
}

function basisLine(d: RuleSuggestionList): string {
  return t.rules.basis(d.rules, d.basis.assessments, d.basis.decisions, d.basis.since ? shortDate(d.basis.since.slice(0, 10)) : null)
}

function facts(s: RuleSuggestion): string {
  const f = s.facts
  const prs = f.prIds?.length ? f.prIds.map((n) => `#${n}`).join(' ') : ''
  switch (s.kind) {
    case 'new':
      return t.rules.factsNew(prs)
    case 'sharpen':
      return t.rules.factsSharpen(f.flagged ?? 0, f.prs ?? 0, f.notRelevant ?? 0)
    case 'merge':
      return t.rules.factsMerge(s.rules.map((r) => r.path).join(' · '), f.tokens ?? 0)
    case 'unused':
      return t.rules.factsUnused(f.seen ?? 0)
  }
}

function useInvalidate(repoId: string) {
  const qc = useQueryClient()
  return () => void qc.invalidateQueries({ queryKey: ruleKeys.list(repoId) })
}

function SuggestionRow({ s, demo, chatModel, open, onToggle }: { s: RuleSuggestion; demo: boolean; chatModel: string; open: boolean; onToggle: () => void }) {
  const refresh = useInvalidate(s.repoId)
  const [editing, setEditing] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const write = useMutation({ mutationFn: () => api.writeRuleSuggestion(s.repoId, s.id), onSuccess: refresh })
  const apply = useMutation({
    mutationFn: (edited?: RulePatch[]) => api.applyRuleSuggestion(s.repoId, s.id, edited),
    onSuccess: () => {
      setEditing(null)
      refresh()
    }
  })
  const dismiss = useMutation({ mutationFn: () => api.dismissRuleSuggestion(s.repoId, s.id, true), onSuccess: refresh })
  const err = write.error ?? apply.error ?? dismiss.error
  const busy = write.isPending || apply.isPending || dismiss.isPending
  const patches = s.patches ?? []
  const editable = patches.length === 1 && patches[0]?.after !== null
  const copyText = s.text ?? (patches.length === 1 ? patches[0]?.after : null) ?? null
  const copy = async () => {
    if (!copyText) return
    try {
      await navigator.clipboard.writeText(copyText)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section className={`rs-row${open ? ' open' : ''}`}>
      <div className="rs-kind">{t.rules.kinds[s.kind]}</div>
      <div className="rs-body">
        <button type="button" className="rs-title" aria-expanded={open} onClick={onToggle}>
          {s.kind === 'new' || s.kind === 'merge' ? s.title : `“${s.title}”`}
        </button>
        <div className="rs-facts">{facts(s)}</div>
        {open && (
          <>
            {s.summary && <p className="rs-summary">{s.summary}</p>}
            {editing !== null && patches[0] ? (
              <div className="input rs-edit">
                <textarea rows={Math.min(18, editing.split('\n').length + 1)} value={editing} onChange={(e) => setEditing(e.target.value)} spellCheck={false} aria-label={patches[0].path} />
              </div>
            ) : (
              patches.map((p) => <PatchView key={p.path} p={p} />)
            )}
            {s.text && <pre className="rs-text selectable">{s.text}</pre>}
            {!patches.length && !s.text && <p className="help">{s.rules.some((r) => r.level !== 'repo') ? t.rules.needsWordingPage : t.rules.needsWording}</p>}
            <div className="row">
              {patches.length > 0 && (
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => apply.mutate(editing !== null && patches[0] ? [{ ...patches[0], after: editing.endsWith('\n') ? editing : `${editing}\n` }] : undefined)}
                >
                  {apply.isPending ? t.rules.applying : demo ? t.rules.applyDemo : t.rules.apply}
                </button>
              )}
              <button type="button" className={`btn${patches.length || s.text ? '' : ' primary'}`} disabled={busy || !chatModel} title={t.rules.writeHelp} onClick={() => write.mutate()}>
                {write.isPending ? t.rules.writing : s.writtenBy ? t.rules.rewrite : t.rules.write(chatModel)}
              </button>
              {editable && editing === null && (
                <button type="button" className="btn" disabled={busy} onClick={() => setEditing(patches[0]?.after ?? '')}>
                  {t.rules.edit}
                </button>
              )}
              {editing !== null && (
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  {t.rules.cancelEdit}
                </button>
              )}
              {copyText && (
                <button type="button" className="btn" onClick={() => void copy()}>
                  {copied ? t.rules.copied : t.rules.copy}
                </button>
              )}
              <button type="button" className="btn ghost" disabled={busy} onClick={() => dismiss.mutate()}>
                {t.rules.dismiss}
              </button>
            </div>
            {s.writtenBy && <p className="help">{t.rules.writtenBy(s.writtenBy.model, s.writtenBy.costUsd)}</p>}
            {patches.length > 0 && <p className="help">{demo ? t.rules.applyDemoHelp : t.rules.applyHelp}</p>}
            {err && <p className="help err">{errorText(err)}</p>}
          </>
        )}
      </div>
    </section>
  )
}

function PatchView({ p }: { p: RulePatch }) {
  const lines = lineDiff(p.before, p.after)
  const state = p.before === null ? t.rules.fileNew : p.after === null ? t.rules.fileDeleted : t.rules.fileChanged
  return (
    <div className="rs-patch">
      <div className="rs-path mono">
        {p.path} <span className="quiet">({state})</span>
      </div>
      <pre className="rs-diff selectable">
        {lines.map((l, i) => (
          <div key={i} className={l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : ''}>
            <span className="sg">{l.kind}</span>
            {l.text || ' '}
          </div>
        ))}
      </pre>
    </div>
  )
}

function DoneRow({ s }: { s: RuleSuggestion }) {
  const refresh = useInvalidate(s.repoId)
  const restore = useMutation({ mutationFn: () => api.dismissRuleSuggestion(s.repoId, s.id, false), onSuccess: refresh })
  return (
    <section className="rs-row done">
      <div className="rs-kind">{t.rules.kinds[s.kind]}</div>
      <div className="rs-body">
        <div className="rs-done-line">
          <span className="rs-done-title">{s.title}</span>
          <span className="quiet">
            {' · '}
            {s.status === 'applied' && s.applied
              ? t.rules.appliedLine(s.applied.paths.join(', '), ago(s.applied.at), !!s.applied.demo)
              : t.rules.dismissedLine(s.dismissedAt ? ago(s.dismissedAt) : '')}
          </span>
          {s.status === 'dismissed' && (
            <>
              {' · '}
              <button type="button" className="linkish" disabled={restore.isPending} onClick={() => restore.mutate()}>
                {t.rules.restore}
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  )
}

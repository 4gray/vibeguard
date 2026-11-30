import { useState, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { MemoryList, MemoryPatch } from '@shared/ipc'
import type { Memory, MemoryEvidence, MemoryKind, MemoryStatus } from '@shared/types'
import { MEMORY_KINDS } from '@shared/types'
import { evidenceSummary } from '@shared/domain/memory'
import { LoadingStatus, SkeletonRows } from '../components/Skeleton'
import { t } from '../i18n'
import { api, errorText, useMemories, useRepos } from '../lib/api'
import { go } from '../lib/route'
import { ago } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
import { FilterSelect } from './Inbox'

const TABS: MemoryStatus[] = ['proposed', 'active', 'archived']

/** `code` in a memory reads as code; nothing else is formatted. */
export function InlineText({ text }: { text: string }): ReactNode {
  const parts = text.split(/(`[^`]+`)/g)
  return parts.map((p, i) => (p.startsWith('`') && p.endsWith('`') && p.length > 2 ? <code key={i}>{p.slice(1, -1)}</code> : p))
}

function repoSlug(data: MemoryList | undefined, id?: string): string {
  return data?.repos.find((r) => r.id === id)?.slug ?? id?.split('/')[1] ?? ''
}

function scopeText(m: Memory, data: MemoryList | undefined): string {
  return m.scope === 'user' ? t.memory.allRepos : repoSlug(data, m.repoId)
}

function evidenceText(m: Memory): string {
  const s = evidenceSummary(m)
  if (s.comments) return t.memory.comments(s.comments)
  if (s.decisions) return t.memory.decisions(s.decisions)
  if (m.evidence.some((e) => e.kind === 'jira')) return t.memory.fromTicket
  return t.memory.fromChat
}

function usedText(m: Memory): string {
  return m.uses ? t.memory.usedN(m.uses, m.lastUsedOn ? ago(m.lastUsedOn) : '') : t.memory.notUsed
}

function runText(data: MemoryList): string {
  const r = data.lastRun
  if (!r) return t.memory.neverRun
  const when = ago(r.at)
  return r.after ? t.memory.lastRunAfter(r.after.id, r.after.state === 'MERGED', when) : t.memory.lastRun(when)
}

export function MemoryScreen({ status, id }: { status: MemoryStatus; id?: string }) {
  const q = useMemories()
  const repos = useRepos().data ?? []
  const qc = useQueryClient()
  const data = q.data
  const items = (data?.items ?? []).filter((m) => m.status === status)
  const selected = items.find((m) => m.id === id) ?? items[0] ?? null
  const pick = (m: Memory) => go({ screen: 'memory', status, id: m.id })
  const first = repos[0]
  const learning = data?.repos.filter((r) => r.learning) ?? []

  const learn = useMutation({
    mutationFn: () => api.learnMemories(),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['memories'] })
  })
  const exp = useMutation({ mutationFn: () => api.exportMemories() })

  return (
    <Shell
      crumb={<Crumb parts={[{ label: t.memory.title, bold: true }]} />}
      {...(first ? { models: { review: first.reviewModel, chat: first.chatModel } } : {})}
    >
      <main className="main">
        <div className="head">
          <h1>{t.memory.title}</h1>
          <div className="seg" role="tablist" aria-label={t.memory.title}>
            {TABS.map((s) => (
              <button key={s} type="button" role="tab" aria-selected={s === status} className={s === status ? 'on' : ''} onClick={() => go({ screen: 'memory', status: s })}>
                {t.memory.tabs[s]}
                {!!data?.counts[s] && <em>{data.counts[s]}</em>}
              </button>
            ))}
          </div>
          <span className="fill" />
          {data && (
            <span className="head-note">
              {t.memory.local}
              {' · '}
              {learning.length ? runText(data) : t.memory.learningOff}
            </span>
          )}
          <button type="button" className="btn ghost" disabled={!learning.length || learn.isPending || data?.running} onClick={() => learn.mutate()}>
            {learn.isPending || data?.running ? t.memory.learning : t.memory.learnNow}
          </button>
        </div>
        {(q.error || learn.error) && <div className="errline">{errorText(q.error ?? learn.error)}</div>}
        {learn.data && (
          <div className="noteline">
            {learn.data.proposed ? t.memory.learned(learn.data.proposed) : t.memory.learnedNothing}
            {learn.data.errors.length ? ` · ${learn.data.errors.map(errorText).join(' · ')}` : ''}
          </div>
        )}
        <div className="inbox">
          <div className="tablewrap">
            {q.isLoading && <div className="skeleton-inset"><LoadingStatus /><SkeletonRows /></div>}
            {items.length ? (
              <MemoryTable items={items} status={status} data={data} selected={selected?.id ?? null} onPick={pick} />
            ) : (
              data && <div className="empty"><p>{t.memory.empty[status]}</p></div>
            )}
            {data && (
              <div className="mem-foot">
                <button type="button" className="linkish" disabled={!data.items.length || exp.isPending} onClick={() => exp.mutate()}>
                  {t.memory.export}
                </button>
                {exp.data && <span className="quiet"> · {t.memory.exported(exp.data.path)}</span>}
              </div>
            )}
          </div>
          {selected && data ? <Detail key={selected.id} m={selected} data={data} /> : <aside className="fdet quiet-pane">{data && items.length ? t.memory.pick : ''}</aside>}
        </div>
      </main>
    </Shell>
  )
}

// ---------- table ----------

function MemoryTable({ items, status, data, selected, onPick }: { items: Memory[]; status: MemoryStatus; data: MemoryList | undefined; selected: string | null; onPick: (m: Memory) => void }) {
  const rows = useRef<HTMLTableSectionElement>(null)
  const update = useUpdate()
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = items.findIndex((m) => m.id === selected)
    const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) {
      onPick(next)
      requestAnimationFrame(() => rows.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus())
    }
  }
  return (
    <table className="tt mem-table">
      <thead>
        <tr>
          <th>{status === 'proposed' ? t.memory.cols.learned : t.memory.cols.memory}</th>
          <th>{t.memory.cols.applies}</th>
          <th>{status === 'active' ? t.memory.cols.used : t.memory.cols.evidence}</th>
          {status === 'proposed' && <th className="r" aria-label={t.memory.accept} />}
        </tr>
      </thead>
      <tbody ref={rows} onKeyDown={onKey}>
        {items.map((m) => {
          const s = evidenceSummary(m)
          return (
            <tr key={m.id} data-id={m.id} className={`pr${m.id === selected ? ' sel' : ''}`} tabIndex={m.id === selected ? 0 : -1} aria-selected={m.id === selected} onClick={() => onPick(m)}>
              <td>
                <div className="title">
                  <InlineText text={m.text} />
                </div>
                <div className="branch">
                  {t.memory.kinds[m.kind]}
                  {m.source === 'user' ? ` · ${t.memory.youSaid}` : m.kind === 'preference' ? ` · ${t.memory.fromDecisions}` : ''}
                  {m.rejected ? ` · ${t.memory.rejected}` : ''}
                </div>
              </td>
              <td className="applies">
                <div>{scopeText(m, data)}</div>
                {m.globs?.map((g) => (
                  <div key={g} className="mono quiet">
                    {g}
                  </div>
                ))}
                {m.jiraProject && <div className="quiet">Jira {m.jiraProject}</div>}
              </td>
              <td className="quiet">
                {status === 'active' ? (
                  usedText(m)
                ) : (
                  <>
                    <div>{evidenceText(m)}</div>
                    {!!s.prs.length && <div>{s.prs.slice(0, 4).map((n) => `#${n}`).join(' ')}{s.prs.length > 4 ? ' …' : ''}</div>}
                  </>
                )}
              </td>
              {status === 'proposed' && (
                <td className="r">
                  <button
                    type="button"
                    className="btn small"
                    disabled={update.isPending}
                    onClick={(e) => {
                      e.stopPropagation()
                      update.mutate({ id: m.id, patch: { action: 'accept' } })
                    }}
                  >
                    {t.memory.accept}
                  </button>
                </td>
              )}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ---------- detail ----------

function useUpdate() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: MemoryPatch }) => api.updateMemory(id, patch),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['memories'] })
  })
}

function whereText(e: MemoryEvidence): string {
  if (!e.path) return ''
  const file = e.path.split('/').pop() ?? e.path
  return e.line ? `${file}:${e.line}` : file
}

function EvidenceItem({ e, repoId }: { e: MemoryEvidence; repoId?: string | undefined }) {
  const where = whereText(e)
  return (
    <blockquote className="quote">
      {e.quote}
      <span className="by">
        {e.kind === 'decision' ? t.memory.youDismissed : e.kind === 'chat' ? t.memory.youInChat : e.author}
        {e.prId && e.prKey && (
          <>
            {' '}
            {t.memory.on}{' '}
            <button type="button" className="linkish" onClick={() => go({ screen: 'pr', key: e.prKey as string })}>
              #{e.prId}
            </button>
          </>
        )}
        {e.requirementImportId && (
          <button type="button" className="linkish" onClick={() => go({ screen: 'imports', id: e.requirementImportId, ...(repoId ? { repoId } : {}) })}>{t.requirements.openImport}</button>
        )}
        {where && <span className="mono"> · {where}</span>}
        {' · '}
        {ago(e.at)}
      </span>
    </blockquote>
  )
}

function sourceLine(m: Memory): string {
  if (m.source === 'user') return t.memory.savedFromChat
  if (m.kind === 'preference') return t.memory.learnedFromDecisions
  if (m.evidence.some((e) => e.kind === 'import')) return t.requirements.title
  if (m.evidence.every((e) => e.kind === 'jira')) return t.memory.learnedFromTickets
  return t.memory.learnedFromComments
}

function Detail({ m, data }: { m: Memory; data: MemoryList }) {
  const update = useUpdate()
  const [editing, setEditing] = useState(false)
  const [all, setAll] = useState(false)
  const [copied, setCopied] = useState(false)
  const s = evidenceSummary(m)
  const act = (patch: MemoryPatch) => update.mutate({ id: m.id, patch })
  const shown = all ? m.evidence : m.evidence.slice(0, 3)
  const toRule = useMutation({
    mutationFn: () => api.ruleFromMemory(m.id),
    onSuccess: (r) => go({ screen: 'rules', repoId: r.repoId, id: r.id })
  })

  const copyRule = async () => {
    const globs = m.globs?.length ? `globs: ${m.globs.join(', ')}\nalwaysApply: false` : 'alwaysApply: true'
    const text = `---\ndescription: ${m.text.replace(/\n/g, ' ')}\n${globs}\n---\n\n${m.text}\n`
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }

  const confidence = [
    s.comments ? t.memory.comments(s.comments) : '',
    s.reviewers > 1 ? t.memory.reviewers(s.reviewers) : '',
    s.decisions ? t.memory.decisions(s.decisions) : ''
  ].filter(Boolean)

  return (
    <aside className="fdet" aria-label={m.text}>
      <div className="fdet-scroll">
        <div className="fmeta">
          <span>{t.memory.kinds[m.kind]}</span>
          <span className="quiet">· {sourceLine(m)}</span>
        </div>
        {editing ? (
          <EditForm m={m} data={data} onDone={(patch) => {
            setEditing(false)
            if (patch) act(patch)
          }} />
        ) : (
          <h2>
            <InlineText text={m.text} />
          </h2>
        )}
        <dl className="kv">
          <dt>{t.memory.appliesTo}</dt>
          <dd>
            {scopeText(m, data)}
            {m.globs?.map((g) => (
              <span key={g} className="mono"> · {g}</span>
            ))}
            {m.jiraProject && <span> · Jira {m.jiraProject}</span>}
          </dd>
          <dt>{t.memory.usedIn}</dt>
          <dd>{m.status === 'active' ? t.memory.usedInText : m.status === 'proposed' ? t.memory.usedAfterAccept : t.memory.notUsedArchived}</dd>
          {m.status === 'active' && (
            <>
              <dt>{t.memory.used}</dt>
              <dd>{usedText(m)}</dd>
            </>
          )}
          {!!confidence.length && (
            <>
              <dt>{t.memory.confidence}</dt>
              <dd>{confidence.join(', ')}</dd>
            </>
          )}
        </dl>

        {!!m.evidence.length && (
          <div className="evidence">
            <h4>{t.memory.evidence}</h4>
            {shown.map((e, i) => (
              <EvidenceItem key={`${e.prKey ?? ''}-${i}`} e={e} repoId={m.repoId} />
            ))}
            {m.evidence.length > 3 && (
              <button type="button" className="linkish quiet-link" onClick={() => setAll(!all)}>
                {all ? t.memory.fewer : t.memory.more(m.evidence.length - 3)}
              </button>
            )}
          </div>
        )}

        <div className="act">
          <div className="row">
            {m.status === 'proposed' && (
              <>
                <button type="button" className="btn primary" disabled={update.isPending} onClick={() => act({ action: 'accept' })}>
                  {t.memory.accept}
                </button>
                <button type="button" className="btn" onClick={() => setEditing(!editing)}>
                  {t.memory.edit}
                </button>
                <button type="button" className="btn ghost danger" disabled={update.isPending} onClick={() => act({ action: 'reject' })}>
                  {t.memory.reject}
                </button>
              </>
            )}
            {m.status === 'active' && (
              <>
                <button type="button" className="btn" onClick={() => setEditing(!editing)}>
                  {t.memory.edit}
                </button>
                <button type="button" className="btn ghost" disabled={update.isPending} onClick={() => act({ action: 'archive' })}>
                  {t.memory.archive}
                </button>
              </>
            )}
            {m.status === 'archived' && (
              <>
                <button type="button" className="btn" disabled={update.isPending} onClick={() => act({ action: 'restore' })}>
                  {t.memory.restore}
                </button>
                <button type="button" className="btn ghost" onClick={() => setEditing(!editing)}>
                  {t.memory.edit}
                </button>
              </>
            )}
          </div>
          <p className="help">
            {m.status === 'proposed' ? t.memory.acceptHint : m.rejected ? t.memory.rejectedHint : m.status === 'archived' ? t.memory.archivedHint : t.memory.activeHint}
          </p>
          {update.error && <p className="help err">{errorText(update.error)}</p>}
        </div>

        <section className="share">
          <h4>{t.memory.shareTitle}</h4>
          <p>{t.memory.shareText}</p>
          <div className="row">
            {m.status === 'active' && (
              <button type="button" className="btn" disabled={toRule.isPending} onClick={() => toRule.mutate()}>
                {t.memory.toRule}
              </button>
            )}
            <button type="button" className={m.status === 'active' ? 'btn ghost' : 'btn'} onClick={() => void copyRule()}>
              {copied ? t.memory.copied : t.memory.copyRule}
            </button>
          </div>
          {toRule.error && <p className="help err">{errorText(toRule.error)}</p>}
        </section>
      </div>
    </aside>
  )
}

function EditForm({ m, data, onDone }: { m: Memory; data: MemoryList; onDone: (patch: MemoryPatch | null) => void }) {
  const [text, setText] = useState(m.text)
  const [kind, setKind] = useState<MemoryKind>(m.kind)
  const [where, setWhere] = useState(m.scope === 'user' ? 'user' : (m.repoId ?? ''))
  const [globs, setGlobs] = useState((m.globs ?? []).join(', '))
  const [jira, setJira] = useState(m.jiraProject ?? '')
  const save = () =>
    onDone({
      text,
      kind,
      ...(where === 'user' ? { scope: 'user' as const } : { scope: 'repo' as const, repoId: where }),
      globs: globs.split(',').map((g) => g.trim()).filter(Boolean),
      jiraProject: jira.trim() || null
    })
  return (
    <form
      className="edit-form"
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim().length >= 3) save()
      }}
    >
      <div className="input">
        <textarea autoFocus rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label={t.memory.textPh} placeholder={t.memory.textPh} />
      </div>
      <div className="fmeta">
        <FilterSelect label={t.memory.kind} value={kind} display={t.memory.kinds[kind]} options={MEMORY_KINDS.map((k) => ({ value: k, label: t.memory.kinds[k] }))} onChange={setKind} />
        <FilterSelect
          label={t.memory.appliesTo}
          value={where}
          display={where === 'user' ? t.memory.allRepos : repoSlug(data, where)}
          options={[{ value: 'user', label: t.memory.allRepos }, ...data.repos.map((r) => ({ value: r.id, label: r.slug }))]}
          onChange={setWhere}
        />
      </div>
      <div className="input mono">
        <input value={globs} onChange={(e) => setGlobs(e.target.value)} placeholder={t.memory.globsPh} aria-label={t.memory.globsPh} spellCheck={false} />
      </div>
      <div className="input mono">
        <input value={jira} onChange={(e) => setJira(e.target.value.toUpperCase())} placeholder={t.memory.jiraPh} aria-label={t.memory.jiraPh} spellCheck={false} />
      </div>
      <div className="row">
        <button type="submit" className="btn" disabled={text.trim().length < 3}>
          {t.memory.save}
        </button>
        <button type="button" className="btn ghost" onClick={() => onDone(null)}>
          {t.memory.cancel}
        </button>
      </div>
    </form>
  )
}

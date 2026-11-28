import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ApplyTarget, ChangeFile, ChangeProposal, LineRef } from '@shared/types'
import { DiffFileView, notesFrom, type LineNote, type Selection } from '../components/DiffView'
import { t } from '../i18n'
import { api, errorText, useApplyTarget, useChange, usePr } from '../lib/api'
import { clearChatStream, useLive } from '../lib/events'
import { go } from '../lib/route'
import { homeShort, sha7, thousands, usd } from '../lib/format'
import { Crumb, TitleBar } from '../components/TitleBar'
import { Icon } from '../components/ui'
import { Rich } from '../components/Rich'

/** file to scroll to when the review opens from a row in the chat card */
let focusOnOpen: string | null = null

const split = (path: string): { dir: string; base: string } => {
  const i = path.lastIndexOf('/')
  return i < 0 ? { dir: '', base: path } : { dir: path.slice(0, i + 1), base: path.slice(i + 1) }
}

const totals = (files: ChangeFile[]) => files.reduce((a, f) => ({ add: a.add + f.additions, del: a.del + f.deletions }), { add: 0, del: 0 })

function Counts({ add, del }: { add: number; del: number }) {
  return (
    <span className="counts">
      {add > 0 && <span className="adds">+{add}</span>}
      {del > 0 && <span className="dels">−{del}</span>}
    </span>
  )
}

function StateLine({ c }: { c: ChangeProposal }) {
  if (c.state === 'applied' && c.applied) {
    return (
      <span className="okc state">
        <Icon name="check" />
        {c.applied.demo ? t.change.appliedDemo(c.applied.files.length) : t.change.applied(c.applied.files.length, c.applied.branch)}
      </span>
    )
  }
  if (c.state === 'discarded') return <span className="quiet state">{t.change.discarded}</span>
  if (c.state === 'superseded') return <span className="quiet state">{t.change.superseded}</span>
  return null
}

// ---------- the card in the chat ----------

export function ChangeCard({ change: c, head }: { change: ChangeProposal; head: string }) {
  const qc = useQueryClient()
  const open = (file?: string) => {
    focusOnOpen = file ?? null
    go({ screen: 'change', key: c.prKey, id: c.id })
  }
  const discard = useMutation({
    mutationFn: () => api.discardChange(c.prKey, c.id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pr', c.prKey] })
  })
  const sum = totals(c.files)
  const live = c.state === 'ready'
  const stale = live && !head.startsWith(c.baseCommit.slice(0, 12)) && !c.baseCommit.startsWith(head.slice(0, 12))
  return (
    <div className={`cc${live ? '' : ' closed'}`}>
      <button type="button" className="cc-head" onClick={() => open()}>
        <b>{t.change.files(c.files.length)}</b>
        <Counts add={sum.add} del={sum.del} />
        <span className="go">
          {t.change.open}
          <Icon name="chev" className="right" />
        </span>
      </button>
      <ul>
        {c.files.map((f) => {
          const { dir, base } = split(f.path)
          return (
            <li key={f.path}>
              <button type="button" onClick={() => open(f.path)} title={f.path}>
                <span className={`fs ${f.status}`} title={t.change.status[f.status]}>
                  {t.change.letter[f.status]}
                </span>
                <span className="mono name">
                  <span className="dir">{dir}</span>
                  {base}
                </span>
                <Counts add={f.additions} del={f.deletions} />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="cc-foot">
        {live ? (
          <>
            <button type="button" className="btn primary small" onClick={() => open()}>
              {t.change.review}
            </button>
            <button type="button" className="btn ghost small" disabled={discard.isPending} onClick={() => discard.mutate()}>
              {t.change.discard}
            </button>
            {stale && <span className="warn-note">{sha7(c.baseCommit)} → {sha7(head)}</span>}
          </>
        ) : (
          <StateLine c={c} />
        )}
      </div>
    </div>
  )
}

// ---------- review screen ----------

export function ChangeScreen({ prKey, id }: { prKey: string; id: string }) {
  const pr = usePr(prKey).data
  const q = useChange(prKey, id)
  const c = q.data
  const [picked, setPicked] = useState<Set<string> | null>(null)
  const [sel, setSel] = useState<Selection | null>(null)
  const ask = useLineAsk(prKey, c, pr?.settings.chatModel ?? c?.model ?? '')
  const notes = useMemo(() => {
    const list = c && pr ? notesFrom(pr.chat, (r) => r.changeId === c.id) : []
    return ask.pending ? [...list, ask.pending] : list
  }, [c, pr, ask.pending])
  const selected = useMemo(() => picked ?? new Set(c?.files.map((f) => f.path) ?? []), [picked, c])

  useEffect(() => {
    if (!c || !focusOnOpen) return
    const target = focusOnOpen
    focusOnOpen = null
    requestAnimationFrame(() => document.getElementById(fileAnchor(target))?.scrollIntoView({ block: 'start' }))
  }, [c])

  const toggle = (path: string) => {
    const next = new Set(selected)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setPicked(next)
  }

  return (
    <div className="screen">
      <TitleBar
        center={
          <Crumb
            parts={[
              { label: pr?.pr.repo ?? '', onClick: () => pr && go({ screen: 'list', filter: { kind: 'repo', repoId: pr.row.repoId } }) },
              { label: `#${pr?.pr.id ?? ''}`, onClick: () => go({ screen: 'pr', key: prKey }) },
              { label: c ? t.change.crumb(c.revision) : '', bold: true }
            ]}
          />
        }
      />
      <nav className="rail">
        <div className="scroll">
          {c && (
            <>
              <h6 className="files-h">
                {t.change.files(c.files.length)}
                {c.state === 'ready' && (
                  <span className="pick">
                    <button type="button" className="linkish" onClick={() => setPicked(null)}>
                      {t.change.selectAll}
                    </button>
                    <button type="button" className="linkish" onClick={() => setPicked(new Set())}>
                      {t.change.selectNone}
                    </button>
                  </span>
                )}
              </h6>
              {c.files.map((f) => (
                <div className="item cf" key={f.path} title={f.path}>
                  {c.state === 'ready' && (
                    <input
                      type="checkbox"
                      checked={selected.has(f.path)}
                      onChange={() => toggle(f.path)}
                      aria-label={f.path}
                    />
                  )}
                  <button
                    type="button"
                    className="cf-name"
                    onClick={() => document.getElementById(fileAnchor(f.path))?.scrollIntoView({ block: 'start', behavior: 'smooth' })}
                  >
                    <span className={`fs ${f.status}`}>{t.change.letter[f.status]}</span>
                    <span className="mono">{split(f.path).base}</span>
                  </button>
                  {notes.some((n) => n.ref.path === f.path) && (
                    <span className="nc" title={t.lines.hint}>
                      <Icon name="chat" />
                      {notes.filter((n) => n.ref.path === f.path).length}
                    </span>
                  )}
                  <Counts add={f.additions} del={f.deletions} />
                </div>
              ))}
            </>
          )}
        </div>
        {c && (
          <div className="meter">
            {t.change.base} <span className="mono">{sha7(c.baseCommit)}</span>
            <br />
            <b>{c.model}</b> · {thousands(c.tokens)} tokens · {usd(c.costUsd)}
          </div>
        )}
      </nav>
      <main className="main">
        {q.error && <div className="errline" style={{ marginTop: 18 }}>{errorText(q.error)}</div>}
        {c && pr && (
          <div className="chscroll">
            <Header c={c} prTitle={pr.pr.title} prId={pr.pr.id} />
            <ApplyBand c={c} selected={[...selected]} head={pr.pr.headCommit} branch={pr.pr.sourceBranch} />
            <div className="diffs">
              {c.files.map((f) => {
                const skipped = c.state === 'applied' && !c.applied?.files.includes(f.path)
                const live = c.state === 'ready'
                const { dir, base } = split(f.path)
                return (
                  <DiffFileView
                    key={f.path}
                    file={f}
                    changeId={c.id}
                    anchor={fileAnchor(f.path)}
                    {...((live && !selected.has(f.path)) || skipped ? { className: 'off' } : {})}
                    header={
                      <>
                        {live && <input type="checkbox" checked={selected.has(f.path)} onChange={() => toggle(f.path)} aria-label={f.path} />}
                        <span className={`fs ${f.status}`}>{t.change.status[f.status]}</span>
                        <span className="mono path">
                          <span className="dir">{dir}</span>
                          <b>{base}</b>
                        </span>
                        {f.oldPath && <span className="quiet mono">{t.change.renamedFrom(f.oldPath)}</span>}
                        {skipped && <span className="quiet">{t.change.notApplied}</span>}
                        <Counts add={f.additions} del={f.deletions} />
                      </>
                    }
                    notes={notes.filter((n) => n.ref.path === f.path)}
                    sel={sel}
                    setSel={setSel}
                    canChange={live}
                    busy={ask.busy}
                    onAsk={ask.run}
                    onOpenNote={(n) => n.answer?.changeId && go({ screen: 'change', key: prKey, id: n.answer.changeId })}
                  />
                )
              })}
            </div>
            {ask.error && <p className="bad pad-x">{errorText(ask.error)}</p>}
            {c.state === 'ready' && <Revise c={c} />}
          </div>
        )}
      </main>
    </div>
  )
}

const fileAnchor = (path: string) => `file-${path.replace(/[^\w-]+/g, '_')}`

function Header({ c, prTitle, prId }: { c: ChangeProposal; prTitle: string; prId: number }) {
  const sum = totals(c.files)
  return (
    <div className="chhead">
      <button type="button" className="back" onClick={() => go({ screen: 'pr', key: c.prKey })}>
        ← #{prId} {prTitle}
      </button>
      <h1>
        {t.change.title(c.revision)}
        <small>
          {t.change.files(c.files.length)} <Counts add={sum.add} del={sum.del} />
        </small>
      </h1>
      <div className="req">
        <span>{t.change.request}</span>
        <q>{c.request}</q>
      </div>
      <p className="sum selectable">
        <Rich text={c.summary} />
      </p>
    </div>
  )
}

function targetText(target: ApplyTarget | undefined, branch: string): { text: ReactNode; ok: boolean } {
  if (!target) return { text: '…', ok: false }
  if (!target.path) return { text: t.change.targetNoClone, ok: false }
  if (!target.git) return { text: t.change.targetDemo, ok: true }
  if (!target.onPrBranch) return { text: t.change.targetWrongBranch(target.branch, branch), ok: false }
  return { text: t.change.target(homeShort(target.path), target.branch ?? branch), ok: true }
}

function ApplyBand({ c, selected, head, branch }: { c: ChangeProposal; selected: string[]; head: string; branch: string }) {
  const qc = useQueryClient()
  const target = useApplyTarget(c.prKey)
  const [note, setNote] = useState('')
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['change', c.prKey, c.id] })
    void qc.invalidateQueries({ queryKey: ['pr', c.prKey] })
    void qc.invalidateQueries({ queryKey: ['apply-target', c.prKey] })
  }
  const apply = useMutation({ mutationFn: () => api.applyChange(c.prKey, c.id, selected), onSuccess: done })
  const discard = useMutation({
    mutationFn: () => api.discardChange(c.prKey, c.id),
    onSuccess: () => {
      done()
      go({ screen: 'pr', key: c.prKey })
    }
  })
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(c.patch)
      setNote(t.change.copied)
    } catch (e) {
      setNote(errorText(e))
    }
  }
  const tt = targetText(target.data, branch)
  const stale = !head.startsWith(c.baseCommit.slice(0, 12)) && !c.baseCommit.startsWith(head.slice(0, 12))
  const dirty = target.data?.dirty.filter((f) => selected.includes(f)) ?? []
  const live = c.state === 'ready'

  return (
    <div className={`applyband${live ? '' : ' closed'}`}>
      <div className="where">
        {live ? (
          <>
            <p className={tt.ok ? '' : 'warn-text'}>{tt.text}</p>
            {stale && <p className="warn-text">{t.change.stale(sha7(c.baseCommit), sha7(head))}</p>}
            {dirty.length > 0 && <p className="warn-text">{t.change.dirty(dirty.join(', '))}</p>}
            {apply.error && <p className="bad">{errorText(apply.error)}</p>}
          </>
        ) : (
          <p>
            <StateLine c={c} />
            {c.applied?.path && !c.applied.demo && <span className="quiet"> · {homeShort(c.applied.path)}</span>}
          </p>
        )}
      </div>
      <div className="acts">
        {note && <span className="quiet note">{note}</span>}
        <button type="button" className="btn" onClick={() => void copy()}>
          {t.change.copyPatch}
        </button>
        {live && (
          <>
            <button type="button" className="btn ghost" disabled={discard.isPending || apply.isPending} onClick={() => discard.mutate()}>
              {t.change.discard}
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!selected.length || apply.isPending || !tt.ok || !target.data}
              onClick={() => apply.mutate()}
            >
              {apply.isPending ? t.change.applying : t.change.apply(selected.length)}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

// ---------- questions about lines ----------

/** Asks about selected lines (chat with a line ref) or revises the change for just those lines. */
function useLineAsk(prKey: string, c: ChangeProposal | undefined, chatModel: string) {
  const qc = useQueryClient()
  const streamed = useLive((s) => s.chat[prKey] ?? '')
  const [pending, setPending] = useState<Omit<LineNote, 'streamed'> | null>(null)
  const m = useMutation({
    mutationFn: async (v: { ref: LineRef; text: string; kind: 'ask' | 'change' }) => {
      clearChatStream(prKey)
      setPending({ id: 'pending', ref: v.ref, question: v.text, kind: v.kind, pending: true })
      if (v.kind === 'ask') return { change: null, chat: await api.sendChat(prKey, v.text, chatModel, v.ref) }
      return api.proposeChange(prKey, v.text, c?.model ?? chatModel, c?.id, v.ref)
    },
    onSettled: () => {
      clearChatStream(prKey)
      setPending(null)
      void qc.invalidateQueries({ queryKey: ['pr', prKey] })
      void qc.invalidateQueries({ queryKey: ['change', prKey] })
      void qc.invalidateQueries({ queryKey: ['usage'] })
    },
    onSuccess: (r) => {
      if (r.change) go({ screen: 'change', key: prKey, id: r.change.id })
    }
  })
  return {
    pending: pending ? { ...pending, streamed } : null,
    busy: m.isPending,
    error: m.error,
    run: (ref: LineRef, text: string, kind: 'ask' | 'change') => m.mutate({ ref, text, kind })
  }
}

// ---------- ask for changes ----------

function Revise({ c }: { c: ChangeProposal }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const streamed = useLive((s) => s.chat[c.prKey] ?? '')
  const revise = useMutation({
    mutationFn: (msg: string) => {
      clearChatStream(c.prKey)
      return api.proposeChange(c.prKey, msg, c.model, c.id)
    },
    onSettled: () => clearChatStream(c.prKey),
    onSuccess: (r) => {
      setText('')
      void qc.invalidateQueries({ queryKey: ['pr', c.prKey] })
      void qc.invalidateQueries({ queryKey: ['change', c.prKey] })
      void qc.invalidateQueries({ queryKey: ['usage'] })
      if (r.change) go({ screen: 'change', key: c.prKey, id: r.change.id })
    }
  })
  const submit = () => {
    if (text.trim() && !revise.isPending) revise.mutate(text.trim())
  }
  const nothing = revise.data && !revise.data.change ? revise.data.chat.at(-1)?.text : null
  return (
    <div className="revise">
      <h3>{t.change.reviseTitle}</h3>
      <div className="compose changing">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.change.revisePlaceholder}
          aria-label={t.change.reviseTitle}
          disabled={revise.isPending}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="b">
          <span className="hint">
            {revise.isPending ? (
              <>
                {c.model} · {t.change.revising}
              </>
            ) : (
              t.change.changeHint
            )}
          </span>
          <button type="button" className="btn primary" disabled={!text.trim() || revise.isPending} onClick={submit}>
            {t.change.revise}
          </button>
        </div>
      </div>
      {revise.isPending && streamed && (
        <p className="streamed">
          <Rich text={streamed} />
        </p>
      )}
      {revise.isPending && <div className="working" aria-hidden="true" />}
      {nothing && (
        <p className="quiet">
          <Rich text={nothing} />
        </p>
      )}
      {revise.error && <p className="bad">{errorText(revise.error)}</p>}
    </div>
  )
}

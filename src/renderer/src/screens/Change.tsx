import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ApplyTarget, ChangeFile, ChangeProposal } from '@shared/types'
import { countByPath, DiffFileView, notesByPath, notesFrom, type Selection } from '../components/DiffView'
import { FileTree } from '../components/FileTree'
import { useFileInView } from '../lib/fileInView'
import { useLineAsk } from '../lib/lineAsk'
import { t } from '../i18n'
import { api, errorText, useApplyTarget, useChange, usePr } from '../lib/api'
import { clearChatStream, useLive } from '../lib/events'
import { go } from '../lib/route'
import { homeShort, sha7, thousands, usd } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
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
  const ask = useLineAsk(prKey, pr?.settings.chatModel ?? c?.model ?? '', c)
  const notes = useMemo(() => {
    const list = c && pr ? notesFrom(pr.chat, (r) => r.changeId === c.id) : []
    return ask.pending ? [...list, ask.pending] : list
  }, [c, pr, ask.pending])
  const selected = useMemo(() => picked ?? new Set(c?.files.map((f) => f.path) ?? []), [picked, c])

  const toggle = (path: string) => setMany([path], !selected.has(path))
  const setMany = (paths: string[], on: boolean) => {
    const next = new Set(selected)
    for (const p of paths) {
      if (on) next.add(p)
      else next.delete(p)
    }
    setPicked(next)
  }
  const paths = useMemo(() => c?.files.map((f) => f.path) ?? [], [c])
  const inView = useFileInView(paths, fileAnchor, '.chscroll')
  const noteCounts = useMemo(() => countByPath(notes), [notes])
  const notesOf = useMemo(() => notesByPath(notes), [notes])

  const jump = inView.jump
  useEffect(() => {
    if (!c || !focusOnOpen) return
    const target = focusOnOpen
    focusOnOpen = null
    requestAnimationFrame(() => jump(target))
  }, [c, jump])

  return (
    <Shell
      crumb={
        <Crumb
          parts={[
            { label: pr?.pr.repo ?? '', onClick: () => pr && go({ screen: 'list', filter: { kind: 'repo', repoId: pr.row.repoId } }) },
            { label: `#${pr?.pr.id ?? ''}`, onClick: () => go({ screen: 'pr', key: prKey }) },
            { label: c ? t.change.crumb(c.revision) : '', bold: true }
          ]}
        />
      }
    >
      <div className="content-split">
        <nav className="rail content-rail">
          <div className="scroll">
            {c && (
              <FileTree
                files={c.files}
                title={t.change.files(c.files.length)}
                current={inView.current}
                onPick={inView.jump}
                notes={noteCounts}
                {...(c.state === 'ready' ? { check: { selected, set: setMany } } : {})}
              />
            )}
          </div>
          {c && (
            <div className="meter">
              {t.change.base} <span className="mono">{sha7(c.baseCommit)}</span>
              <br />
              <b>{c.model}</b> · {t.detail.tokens(thousands(c.tokens))} · {c.costReported === false ? t.detail.codexCost : usd(c.costUsd)}
            </div>
          )}
        </nav>
        <main className="main">
          {q.error && <div className="errline" style={{ marginTop: 18 }}>{errorText(q.error)}</div>}
          {c && pr && (
            <div className="chscroll">
              <Header c={c} prTitle={pr.pr.title} prId={pr.pr.id} />
              <ApplyBand c={c} selected={[...selected]} head={pr.pr.headCommit} branch={pr.pr.sourceBranch} />
              {c.state === 'applied' && c.applied && <CommitPanel c={c} prBranch={pr.pr.sourceBranch} />}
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
                      notes={notesOf(f.path)}
                      headerKey={`${live && selected.has(f.path)}|${skipped}`}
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
    </Shell>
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

// ---------- commit after apply ----------

/** After Apply: commit only the applied files, as the user, with a message that links what the change answers; then push. */
function CommitPanel({ c, prBranch }: { c: ChangeProposal; prBranch: string }) {
  const qc = useQueryClient()
  const applied = c.applied as NonNullable<ChangeProposal['applied']>
  const draft = useQuery({ queryKey: ['commit-draft', c.prKey, c.id], queryFn: () => api.commitDraft(c.prKey, c.id), enabled: !c.commit, staleTime: Infinity })
  const [message, setMessage] = useState<string | null>(null)
  const [push, setPush] = useState(true)
  const text = message ?? draft.data ?? ''
  const saved = (next: ChangeProposal) => {
    qc.setQueryData(['change', c.prKey, c.id], next)
    void qc.invalidateQueries({ queryKey: ['pr', c.prKey] })
    void qc.invalidateQueries({ queryKey: ['apply-target', c.prKey] })
  }
  const commit = useMutation({ mutationFn: () => api.commitChange(c.prKey, c.id, text, push), onSuccess: saved })
  const again = useMutation({ mutationFn: () => api.pushChange(c.prKey, c.id), onSuccess: saved })
  const branch = c.commit?.branch ?? applied.branch ?? prBranch
  const gitbutler = branch.startsWith('gitbutler/')

  if (c.commit) {
    const k = c.commit
    return (
      <div className="commitpanel done">
        <p>
          <span className="okc state">
            <Icon name="check" />
            {k.demo ? t.commit.doneDemo(branch) : t.commit.done(sha7(k.sha), branch)}
          </span>
          {k.pushed && <span className="quiet"> · {t.commit.pushed}</span>}
          {!k.pushed && !k.pushError && <span className="quiet"> · {t.commit.notPushed}</span>}
        </p>
        {k.pushError && (
          <>
            <p className="bad">{t.commit.pushFailed}</p>
            <pre className="gitout selectable">{k.pushError}</pre>
          </>
        )}
        {again.error && <p className="bad">{errorText(again.error)}</p>}
        {!k.pushed && (
          <div className="acts">
            <button type="button" className="btn" disabled={again.isPending} onClick={() => again.mutate()}>
              {again.isPending ? t.commit.pushing : t.commit.push(branch)}
            </button>
          </div>
        )}
      </div>
    )
  }
  if (gitbutler) {
    return (
      <div className="commitpanel">
        <p className="quiet">{t.commit.gitbutler}</p>
      </div>
    )
  }
  return (
    <div className="commitpanel">
      <h3>{t.commit.title}</h3>
      <p className="quiet hint">{applied.demo ? t.commit.demo : t.commit.only(applied.files.length, branch)}</p>
      <div className="compose">
        <textarea
          className="mono"
          value={text}
          onChange={(e) => setMessage(e.target.value)}
          aria-label={t.commit.message}
          spellCheck={false}
          disabled={commit.isPending || draft.isLoading}
        />
      </div>
      {commit.error && <pre className="gitout bad selectable">{errorText(commit.error)}</pre>}
      <div className="acts">
        <label className="check">
          <input type="checkbox" checked={push} onChange={(e) => setPush(e.target.checked)} />
          {t.commit.alsoPush(branch)}
        </label>
        <button type="button" className="btn primary" disabled={!text.trim() || commit.isPending} onClick={() => commit.mutate()}>
          {commit.isPending ? t.commit.committing : push ? t.commit.commitPush : t.commit.commit}
        </button>
      </div>
    </div>
  )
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

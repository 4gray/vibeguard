import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ChangeFile, ChatMessage, DiffHunk, DiffLine, LineRef } from '@shared/types'
import { changedSpan } from '@shared/domain/diff'
import { t } from '../i18n'
import { Markdown } from './Markdown'

/** A question (or change request) about diff lines, with the agent's answer once it is there. */
export interface LineNote {
  id: string
  ref: LineRef
  question: string
  answer?: ChatMessage
  pending?: boolean
  streamed?: string
  kind: 'ask' | 'change'
}

export interface Selection {
  path: string
  a: number
  b: number
}

interface Row {
  hunk?: DiffHunk
  first?: boolean
  line?: DiffLine
  /** index of the line in the file, across hunks */
  idx: number
  span?: [number, number]
}

/** Pairs a run of deleted lines with the added lines right after it, for word highlight. */
function pairs(lines: DiffLine[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>()
  for (let i = 0; i < lines.length; ) {
    if (lines[i]?.kind !== 'del') {
      i++
      continue
    }
    let d = i
    while (lines[d]?.kind === 'del') d++
    let a = d
    while (lines[a]?.kind === 'add') a++
    const n = Math.min(d - i, a - d)
    for (let k = 0; k < n; k++) {
      const del = lines[i + k] as DiffLine
      const add = lines[d + k] as DiffLine
      const [s, ed, ea] = changedSpan(del.text, add.text)
      // highlight only lines that are mostly the same; a rewritten line would only get noise
      const kept = s + (del.text.length - ed)
      if (kept < 3 || kept < 0.4 * Math.max(del.text.length, add.text.length)) continue
      out.set(i + k, [s, ed])
      out.set(d + k, [s, ea])
    }
    i = a
  }
  return out
}

function rowsOf(f: ChangeFile): Row[] {
  const rows: Row[] = []
  let idx = 0
  f.hunks.forEach((h, hi) => {
    rows.push({ hunk: h, first: hi === 0, idx: -1 })
    const spans = pairs(h.lines)
    h.lines.forEach((l, li) => {
      const span = spans.get(li)
      rows.push({ line: l, idx: idx++, ...(span ? { span } : {}) })
    })
  })
  return rows
}

/** The selected lines as a reference: numbers on the new side unless only removed lines are picked. */
export function refFor(f: ChangeFile, sel: Selection, changeId?: string): LineRef {
  const lines = rowsOf(f)
    .filter((r) => r.line && r.idx >= Math.min(sel.a, sel.b) && r.idx <= Math.max(sel.a, sel.b))
    .map((r) => r.line as DiffLine)
  const onlyOld = lines.every((l) => l.kind === 'del')
  const nums = lines.map((l) => (onlyOld ? l.old : (l.new ?? l.old))).filter((n): n is number => n !== undefined)
  const snippet = lines.map((l) => `${l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' '}${l.text}`).join('\n')
  return {
    path: f.path,
    side: onlyOld ? 'old' : 'new',
    from: Math.min(...nums),
    to: Math.max(...nums),
    ...(changeId ? { changeId } : {}),
    snippet
  }
}

/** Which row a note hangs under: the last selected line, by its number on the note's side. */
function anchorIdx(rows: Row[], ref: LineRef): number {
  let found = -1
  for (const r of rows) {
    const l = r.line
    if (!l) continue
    const n = ref.side === 'old' ? (l.kind !== 'add' ? l.old : undefined) : l.kind !== 'del' ? l.new : undefined
    if (n === ref.to) found = r.idx
  }
  if (found < 0) {
    // fallback: the last line on that side not past `to`
    for (const r of rows) {
      const n = ref.side === 'old' ? r.line?.old : r.line?.new
      if (n !== undefined && n <= ref.to) found = r.idx
    }
  }
  return found
}

export const linesLabel = (ref: Pick<LineRef, 'from' | 'to'>) => (ref.from === ref.to ? `L${ref.from}` : `L${ref.from}–${ref.to}`)

function Code({ text, span }: { text: string; span?: [number, number] }) {
  if (!span || span[1] <= span[0]) return <>{text || ' '}</>
  return (
    <>
      {text.slice(0, span[0])}
      <mark>{text.slice(span[0], span[1])}</mark>
      {text.slice(span[1])}
    </>
  )
}

function LineAsk({
  label,
  canChange,
  busy,
  onAsk,
  onCancel
}: {
  label: string
  canChange: boolean
  busy: boolean
  onAsk: (text: string, kind: 'ask' | 'change') => void
  onCancel: () => void
}) {
  const [text, setText] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const go = (kind: 'ask' | 'change') => {
    if (text.trim() && !busy) onAsk(text.trim(), kind)
  }
  return (
    <div className="lineask">
      <div className="la-head">
        <span className="mono">{label}</span>
        <span className="quiet">{t.lines.hint}</span>
      </div>
      <textarea
        ref={ref}
        rows={2}
        value={text}
        placeholder={t.lines.placeholder}
        aria-label={t.lines.placeholder}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            go(canChange && (e.metaKey || e.ctrlKey) ? 'change' : 'ask')
          }
        }}
      />
      <div className="la-acts">
        <button type="button" className="btn ghost small" onClick={onCancel}>
          {t.lines.cancel}
        </button>
        {canChange && (
          <button type="button" className="btn small" disabled={!text.trim() || busy} onClick={() => go('change')} title="⌘↵">
            {t.lines.change}
          </button>
        )}
        <button type="button" className="btn primary small" disabled={!text.trim() || busy} onClick={() => go('ask')} title="↵">
          {t.lines.ask}
        </button>
      </div>
    </div>
  )
}

function NoteBox({ n, onOpen }: { n: LineNote; onOpen?: (n: LineNote) => void }) {
  return (
    <div className={`note${n.pending ? ' pending' : ''}`}>
      <div className="q">
        <span className="mono ref">{linesLabel(n.ref)}</span>
        {n.kind === 'change' && <span className="kind">{t.lines.changeTag}</span>}
        <span className="qt">{n.question}</span>
      </div>
      {n.answer ? (
        <div className="a">
          <div className="who2">
            <b>{t.detail.agent}</b> · {n.answer.model}
          </div>
          <Markdown text={n.answer.text} />
          {onOpen && n.answer.changeId && (
            <button type="button" className="linkish" onClick={() => onOpen(n)}>
              {t.lines.openRevision}
            </button>
          )}
        </div>
      ) : n.pending ? (
        <div className="a">
          <div className="who2">
            <b>{t.detail.agent}</b> · {n.kind === 'change' ? t.change.revising : t.detail.thinking}
          </div>
          {n.streamed && <Markdown text={n.streamed} />}
          <div className="working" aria-hidden="true" />
        </div>
      ) : null}
    </div>
  )
}

/**
 * Unified diff of one file with line numbers and word highlights. Lines can be picked
 * (click or drag on the gutter, shift-click to extend) to ask the agent about them.
 */
export function DiffFileView({
  file: f,
  changeId,
  header,
  className,
  anchor,
  notes,
  sel,
  setSel,
  canChange,
  busy,
  onAsk,
  onOpenNote
}: {
  file: ChangeFile
  /** the change this diff shows; absent for the PR's own diff */
  changeId?: string
  header: ReactNode
  className?: string
  anchor: string
  notes: LineNote[]
  sel: Selection | null
  setSel: (s: Selection | null) => void
  canChange: boolean
  busy: boolean
  onAsk: (ref: LineRef, text: string, kind: 'ask' | 'change') => void
  onOpenNote?: (n: LineNote) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const rows = useMemo(() => rowsOf(f), [f])
  const dragging = useRef(false)
  const mine = sel && sel.path === f.path ? sel : null
  const lo = mine ? Math.min(mine.a, mine.b) : -1
  const hi = mine ? Math.max(mine.a, mine.b) : -1

  useEffect(() => {
    const up = () => (dragging.current = false)
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [])

  const notesAt = useMemo(() => {
    const m = new Map<number, LineNote[]>()
    for (const n of notes) {
      const i = anchorIdx(rows, n.ref)
      m.set(i, [...(m.get(i) ?? []), n])
    }
    return m
  }, [notes, rows])

  const start = (idx: number, shift: boolean) => {
    dragging.current = true
    setSel(shift && mine ? { ...mine, b: idx } : { path: f.path, a: idx, b: idx })
  }
  const hover = (idx: number) => {
    if (dragging.current && mine) setSel({ ...mine, b: idx })
  }

  return (
    <section className={`df${className ? ` ${className}` : ''}`} id={anchor}>
      <header>
        {header}
        <button type="button" className="btn ghost small fold" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>
          {collapsed ? t.change.expand : t.change.collapse}
        </button>
      </header>
      {!collapsed &&
        (f.binary ? (
          <p className="placeholder pad">{t.change.binary}</p>
        ) : !f.hunks.length ? (
          <p className="placeholder pad">{t.change.noLines}</p>
        ) : (
          <div className="dfbody selectable">
            <table className="code">
              <colgroup>
                <col className="ln" />
                <col className="ln" />
                <col className="sg" />
                <col />
              </colgroup>
              <tbody>
                {rows.map((r, i) => {
                  if (r.hunk) {
                    const h = r.hunk
                    if (r.first && h.oldStart <= 1 && !h.header) return null
                    return (
                      <tr className="hunk" key={`h${i}`}>
                        <td className="ln" />
                        <td className="ln" />
                        <td colSpan={2}>
                          <span className="mono">
                            @@ {h.oldStart} → {h.newStart}
                          </span>
                          {h.header && <span className="mono ctx"> {h.header}</span>}
                        </td>
                      </tr>
                    )
                  }
                  const l = r.line as DiffLine
                  const selected = r.idx >= lo && r.idx <= hi
                  const here = notesAt.get(r.idx)
                  return (
                    <Fragment key={r.idx}>
                      <tr className={`${l.kind}${selected ? ' sel' : ''}`} onMouseEnter={() => hover(r.idx)}>
                        <td className="ln pick" onMouseDown={(e) => (e.preventDefault(), start(r.idx, e.shiftKey))}>
                          {l.old ?? ''}
                        </td>
                        <td className="ln pick" onMouseDown={(e) => (e.preventDefault(), start(r.idx, e.shiftKey))}>
                          {l.new ?? ''}
                        </td>
                        <td className="sg">
                          <span className="sign">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</span>
                          <button
                            type="button"
                            className="plus"
                            aria-label={t.lines.askAbout}
                            title={t.lines.askAbout}
                            onMouseDown={(e) => (e.preventDefault(), start(r.idx, e.shiftKey))}
                          >
                            +
                          </button>
                        </td>
                        <td className="tx">
                          <Code text={l.text} {...(r.span ? { span: r.span } : {})} />
                        </td>
                      </tr>
                      {here && (
                        <tr className="noterow">
                          <td colSpan={4}>
                            {here.map((n) => (
                              <NoteBox key={n.id} n={n} {...(onOpenNote ? { onOpen: onOpenNote } : {})} />
                            ))}
                          </td>
                        </tr>
                      )}
                      {mine && r.idx === hi && (
                        <tr className="askrow">
                          <td colSpan={4}>
                            <LineAsk
                              label={`${f.path} ${linesLabel(refFor(f, mine))}`}
                              canChange={canChange}
                              busy={busy}
                              onCancel={() => setSel(null)}
                              onAsk={(text, kind) => {
                                onAsk(refFor(f, mine, changeId), text, kind)
                                setSel(null)
                              }}
                            />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  )
}

/** Notes for one diff from the PR chat: each user message with a matching ref, and the reply after it. */
export function notesFrom(chat: ChatMessage[], match: (ref: LineRef) => boolean): LineNote[] {
  const out: LineNote[] = []
  chat.forEach((m, i) => {
    if (m.role !== 'user' || !m.ref || !match(m.ref)) return
    const next = chat[i + 1]
    out.push({
      id: m.id,
      ref: m.ref,
      question: m.text,
      kind: next?.changeId || (next?.id.startsWith('a-ch-') ?? false) ? 'change' : 'ask',
      ...(next && next.role === 'agent' ? { answer: next } : {})
    })
  })
  return out
}

/** How many line notes each file has, for the file tree. */
export function countByPath(notes: readonly LineNote[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const n of notes) m.set(n.ref.path, (m.get(n.ref.path) ?? 0) + 1)
  return m
}

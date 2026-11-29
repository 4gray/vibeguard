import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { buildTree, matchesPath, visibleRows, type TreeDir, type TreeFile } from '@shared/domain/fileTree'
import { t } from '../i18n'
import { Icon } from './ui'

/** Picking files to apply: the change review screen ticks files and whole folders. */
export interface TreeCheck {
  selected: ReadonlySet<string>
  set: (paths: string[], on: boolean) => void
}

function Counts({ add, del }: { add: number; del: number }) {
  return (
    <span className="counts">
      {add > 0 && <span className="adds">+{add}</span>}
      {del > 0 && <span className="dels">−{del}</span>}
    </span>
  )
}

function FolderCheck({ dir, check }: { dir: TreeDir; check: TreeCheck }) {
  const ref = useRef<HTMLInputElement>(null)
  const on = dir.files.filter((f) => check.selected.has(f.path)).length
  const some = on > 0 && on < dir.files.length
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some
  }, [some])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={on === dir.files.length}
      onChange={() => check.set(dir.files.map((f) => f.path), on < dir.files.length)}
      aria-label={dir.path}
    />
  )
}

/**
 * The changed files as a folder tree for the side rail: status letter, +/− counts, a mark
 * on files with line questions, the file being read highlighted, and a filter.
 */
export function FileTree<F extends TreeFile>({
  files,
  title,
  current,
  onPick,
  notes,
  check
}: {
  files: readonly F[]
  title: ReactNode
  /** the file in view in the diff column */
  current: string | null
  onPick: (path: string) => void
  /** line questions per path */
  notes?: ReadonlyMap<string, number>
  check?: TreeCheck
}) {
  const [query, setQuery] = useState('')
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const shown = useMemo(() => files.filter((f) => matchesPath(f.path, query)), [files, query])
  const tree = useMemo(() => buildTree(shown), [shown])
  // while filtering every folder stays open, so a match is never hidden
  const rows = useMemo(() => visibleRows(tree, query.trim() ? new Set() : collapsed), [tree, collapsed, query])
  const allDirs = useMemo(() => visibleRows(tree, new Set()).flatMap((r) => (r.node.kind === 'dir' ? [r.node.path] : [])), [tree])
  const list = useRef<HTMLDivElement>(null)
  const filter = useRef<HTMLInputElement>(null)
  // the row that takes Tab focus; arrows move it (roving tabindex)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const keyOf = (r: (typeof rows)[number]) => `${r.node.kind}:${r.node.path}`
  const focusIdx = Math.max(
    0,
    rows.findIndex((r) => keyOf(r) === (focusKey ?? `file:${current ?? ''}`))
  )

  // keep the file being read in sight in the rail, without moving the diff column
  useEffect(() => {
    const el = current ? list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(current)}"]`) : null
    el?.scrollIntoView({ block: 'nearest' })
  }, [current])

  // "/" jumps to the filter, as on GitHub
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return
      e.preventDefault()
      filter.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const setOpen = (path: string, open: boolean) => {
    if (open === !collapsed.has(path)) return
    const next = new Set(collapsed)
    if (open) next.delete(path)
    else next.add(path)
    setCollapsed(next)
  }
  const toggle = (path: string) => setOpen(path, collapsed.has(path))
  const noteCount = (paths: readonly F[]) => paths.reduce((s, f) => s + (notes?.get(f.path) ?? 0), 0)
  const allOpen = collapsed.size === 0
  const filtering = query.trim() !== ''

  const moveTo = (i: number) => {
    const r = rows[Math.max(0, Math.min(rows.length - 1, i))]
    if (!r) return
    setFocusKey(keyOf(r))
    list.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(keyOf(r))}"]`)?.focus()
  }
  const onRowKey = (e: ReactKeyboardEvent, i: number) => {
    const r = rows[i]
    if (!r) return
    const n = r.node
    const open = n.kind === 'dir' && (filtering || !collapsed.has(n.path))
    const parent = () => {
      for (let j = i - 1; j >= 0; j--) if ((rows[j]?.depth ?? 0) < r.depth) return j
      return i
    }
    const handled = (() => {
      switch (e.key) {
        case 'ArrowDown':
          return moveTo(i + 1), true
        case 'ArrowUp':
          return moveTo(i - 1), true
        case 'Home':
          return moveTo(0), true
        case 'End':
          return moveTo(rows.length - 1), true
        case 'ArrowRight':
          if (n.kind !== 'dir') return true
          if (!open) setOpen(n.path, true)
          else moveTo(i + 1)
          return true
        case 'ArrowLeft':
          if (n.kind === 'dir' && open && !filtering) setOpen(n.path, false)
          else moveTo(parent())
          return true
        case 'Enter':
          if (n.kind === 'dir') toggle(n.path)
          else onPick(n.path)
          return true
        case ' ':
          if (n.kind === 'file' && check) check.set([n.path], !check.selected.has(n.path))
          else if (n.kind === 'dir' && check) check.set(n.files.map((f) => f.path), n.files.some((f) => !check.selected.has(f.path)))
          else if (n.kind === 'dir') toggle(n.path)
          else onPick(n.path)
          return true
        default:
          return false
      }
    })()
    if (handled) e.preventDefault()
  }

  return (
    <div className="ftree">
      <h6 className="files-h">
        <span>{title}</span>
        <span className="pick">
          {check && (
            <>
              <button type="button" className="linkish" onClick={() => check.set(files.map((f) => f.path), true)}>
                {t.change.selectAll}
              </button>
              <button type="button" className="linkish" onClick={() => check.set(files.map((f) => f.path), false)}>
                {t.change.selectNone}
              </button>
            </>
          )}
          {allDirs.length > 1 && !filtering && (
            <button
              type="button"
              className="linkish"
              onClick={() => setCollapsed(allOpen ? new Set(allDirs) : new Set())}
              title={allOpen ? t.tree.collapseAll : t.tree.expandAll}
            >
              {allOpen ? t.tree.collapse : t.tree.expand}
            </button>
          )}
        </span>
      </h6>
      {files.length > 1 && (
        <label className="ft-filter">
          <Icon name="search" />
          <input
            ref={filter}
            type="search"
            value={query}
            placeholder={t.tree.filter}
            aria-label={t.tree.filter}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (query) setQuery('')
                else e.currentTarget.blur()
              }
              if (e.key === 'Enter' && shown[0]) onPick(shown[0].path)
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                moveTo(0)
              }
            }}
          />
          {query ? <span className="ft-n">{shown.length}</span> : <kbd>/</kbd>}
        </label>
      )}
      <div className="ft-rows" role="tree" aria-label={t.prDiff.files} ref={list}>
        {!rows.length && <p className="placeholder ft-none">{t.tree.none}</p>}
        {rows.map((r, i) => {
          const { node: n, depth } = r
          const key = keyOf(r)
          const common = {
            'data-key': key,
            role: 'treeitem',
            'aria-level': depth + 1,
            tabIndex: i === focusIdx ? 0 : -1,
            style: { paddingLeft: 6 + depth * 12 },
            onKeyDown: (e: ReactKeyboardEvent) => onRowKey(e, i),
            onFocus: () => setFocusKey(key)
          } as const
          if (n.kind === 'dir') {
            const open = filtering || !collapsed.has(n.path)
            const qs = open ? 0 : noteCount(n.files)
            return (
              <div className="ft-row dir" key={key} aria-expanded={open} {...common}>
                {check && <FolderCheck dir={n} check={check} />}
                <button type="button" tabIndex={-1} className="ft-name" onClick={() => toggle(n.path)} title={n.path}>
                  <Icon name="chev" className={open ? '' : 'right'} />
                  <span className="mono">{n.name}</span>
                </button>
                {qs > 0 && (
                  <span className="nc" title={t.tree.questions(qs)}>
                    <Icon name="chat" />
                    {qs}
                  </span>
                )}
                {!open && <Counts add={n.additions} del={n.deletions} />}
              </div>
            )
          }
          const f = n.file
          const qs = notes?.get(f.path) ?? 0
          const on = f.path === current
          const dot = n.name.lastIndexOf('.')
          const [stem, ext] = dot > 0 ? [n.name.slice(0, dot), n.name.slice(dot)] : [n.name, '']
          return (
            <div
              className={`ft-row file${on ? ' on' : ''}${check && !check.selected.has(f.path) ? ' off' : ''}`}
              key={key}
              aria-selected={on}
              data-path={f.path}
              {...common}
            >
              {check && (
                <input
                  type="checkbox"
                  tabIndex={-1}
                  checked={check.selected.has(f.path)}
                  onChange={() => check.set([f.path], !check.selected.has(f.path))}
                  aria-label={f.path}
                />
              )}
              <button
                type="button"
                tabIndex={-1}
                className="ft-name"
                onClick={() => onPick(f.path)}
                title={`${f.path} · ${t.change.status[f.status]}`}
              >
                <span className={`fs ${f.status}`}>{t.change.letter[f.status]}</span>
                {/* the ellipsis eats the middle of a long name, never its extension */}
                <span className={`mono fname${f.status === 'deleted' ? ' gone' : ''}`}>
                  <span className="stem">{stem}</span>
                  <span className="ext">{ext}</span>
                </span>
              </button>
              {qs > 0 && (
                <span className="nc" title={t.tree.questions(qs)}>
                  <Icon name="chat" />
                  {qs}
                </span>
              )}
              <Counts add={f.additions} del={f.deletions} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

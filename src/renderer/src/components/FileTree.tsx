import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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

  // keep the file being read in sight in the rail, without moving the diff column
  useEffect(() => {
    const el = current ? list.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(current)}"]`) : null
    el?.scrollIntoView({ block: 'nearest' })
  }, [current])

  const toggle = (path: string) => {
    const next = new Set(collapsed)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setCollapsed(next)
  }
  const noteCount = (paths: readonly F[]) => paths.reduce((s, f) => s + (notes?.get(f.path) ?? 0), 0)
  const allOpen = collapsed.size === 0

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
          {allDirs.length > 1 && !query.trim() && (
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
            type="search"
            value={query}
            placeholder={t.tree.filter}
            aria-label={t.tree.filter}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('')
              if (e.key === 'Enter' && shown[0]) onPick(shown[0].path)
            }}
          />
          {query && <span className="ft-n">{shown.length}</span>}
        </label>
      )}
      <div className="ft-rows" role="tree" aria-label={t.prDiff.files} ref={list}>
        {!rows.length && <p className="placeholder ft-none">{t.tree.none}</p>}
        {rows.map(({ node: n, depth }) => {
          const indent = { paddingLeft: 6 + depth * 12 }
          if (n.kind === 'dir') {
            const open = query.trim() !== '' || !collapsed.has(n.path)
            const qs = open ? 0 : noteCount(n.files)
            return (
              <div className="ft-row dir" key={`d:${n.path}`} style={indent} role="treeitem" aria-expanded={open}>
                {check && <FolderCheck dir={n} check={check} />}
                <button type="button" className="ft-name" onClick={() => toggle(n.path)} title={n.path}>
                  <Icon name="chev" className={open ? '' : 'right'} />
                  <span className="mono">{n.name}</span>
                </button>
                {qs > 0 && (
                  <span className="nc" title={t.tree.questions(qs)}>
                    <Icon name="chat" />
                    {qs}
                  </span>
                )}
              </div>
            )
          }
          const f = n.file
          const qs = notes?.get(f.path) ?? 0
          const on = f.path === current
          return (
            <div
              className={`ft-row file${on ? ' on' : ''}${check && !check.selected.has(f.path) ? ' off' : ''}`}
              key={`f:${f.path}`}
              style={indent}
              role="treeitem"
              aria-selected={on}
              data-path={f.path}
            >
              {check && (
                <input
                  type="checkbox"
                  checked={check.selected.has(f.path)}
                  onChange={() => check.set([f.path], !check.selected.has(f.path))}
                  aria-label={f.path}
                />
              )}
              <button type="button" className="ft-name" onClick={() => onPick(f.path)} title={`${f.path} · ${t.change.status[f.status]}`}>
                <span className={`fs ${f.status}`}>{t.change.letter[f.status]}</span>
                <span className={`mono${f.status === 'deleted' ? ' gone' : ''}`}>{n.name}</span>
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

/** The changed files of a diff as a folder tree, for the side rail. */

export interface TreeFile {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  additions: number
  deletions: number
}

export interface TreeDir<F extends TreeFile = TreeFile> {
  kind: 'dir'
  /** full path of the folder, without a trailing slash */
  path: string
  /** shown name; single-child chains are joined, e.g. `src/main/providers` */
  name: string
  additions: number
  deletions: number
  /** files under this folder, at any depth */
  files: F[]
  children: TreeNode<F>[]
}

export interface TreeLeaf<F extends TreeFile = TreeFile> {
  kind: 'file'
  path: string
  name: string
  file: F
}

export type TreeNode<F extends TreeFile = TreeFile> = TreeDir<F> | TreeLeaf<F>

interface Draft<F extends TreeFile> {
  dirs: Map<string, Draft<F>>
  files: F[]
}

/**
 * Builds the tree: folders first, then files, each by name. A folder that holds only one
 * folder is merged with it, so deep single paths take one row like on GitHub.
 */
export function buildTree<F extends TreeFile>(files: readonly F[]): TreeNode<F>[] {
  const root: Draft<F> = { dirs: new Map(), files: [] }
  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean)
    let at = root
    for (const p of parts.slice(0, -1)) {
      let next = at.dirs.get(p)
      if (!next) {
        next = { dirs: new Map(), files: [] }
        at.dirs.set(p, next)
      }
      at = next
    }
    at.files.push(f)
  }
  return nodesOf(root, '')
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

function nodesOf<F extends TreeFile>(d: Draft<F>, prefix: string): TreeNode<F>[] {
  const dirs = [...d.dirs.entries()].sort(([a], [b]) => byName(a, b)).map(([name, sub]) => dirOf(sub, name, prefix))
  const leaves = [...d.files]
    .sort((a, b) => byName(baseName(a.path), baseName(b.path)))
    .map((f): TreeLeaf<F> => ({ kind: 'file', path: f.path, name: baseName(f.path), file: f }))
  return [...dirs, ...leaves]
}

function dirOf<F extends TreeFile>(d: Draft<F>, name: string, prefix: string): TreeDir<F> {
  let at = d
  let label = name
  // merge chains of folders that only hold one folder
  while (at.files.length === 0 && at.dirs.size === 1) {
    const [[n, sub]] = [...at.dirs.entries()] as [[string, Draft<F>]]
    label = `${label}/${n}`
    at = sub
  }
  const path = prefix ? `${prefix}/${label}` : label
  const children = nodesOf(at, path)
  const files = children.flatMap((c) => (c.kind === 'file' ? [c.file] : c.files))
  return {
    kind: 'dir',
    path,
    name: label,
    additions: files.reduce((s, f) => s + f.additions, 0),
    deletions: files.reduce((s, f) => s + f.deletions, 0),
    files,
    children
  }
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)

/** True when the path holds every word of the query, case-insensitive and in any order. An empty query matches all. */
export function matchesPath(path: string, query: string): boolean {
  const p = path.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => p.includes(w))
}

/** A row of the tree as drawn: the node and how deep it sits. Folders in `collapsed` hide what is under them. */
export interface TreeRow<F extends TreeFile = TreeFile> {
  node: TreeNode<F>
  depth: number
}

export function visibleRows<F extends TreeFile>(nodes: TreeNode<F>[], collapsed: ReadonlySet<string>, depth = 0): TreeRow<F>[] {
  const out: TreeRow<F>[] = []
  for (const n of nodes) {
    out.push({ node: n, depth })
    if (n.kind === 'dir' && !collapsed.has(n.path)) out.push(...visibleRows(n.children, collapsed, depth + 1))
  }
  return out
}

/** Folders that hold `path`, outermost first, as the tree names them. */
export function dirsOf<F extends TreeFile>(nodes: TreeNode<F>[], path: string): string[] {
  for (const n of nodes) {
    if (n.kind !== 'dir' || !path.startsWith(`${n.path}/`)) continue
    return [n.path, ...dirsOf(n.children, path)]
  }
  return []
}

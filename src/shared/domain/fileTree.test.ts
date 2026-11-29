import { describe, expect, it } from 'vitest'
import { buildTree, dirsOf, matchesPath, visibleRows, type TreeFile } from './fileTree'

const f = (path: string, status: TreeFile['status'] = 'modified', additions = 1, deletions = 0): TreeFile => ({ path, status, additions, deletions })

const FILES = [
  f('src/main/providers/agent/cursor.ts', 'modified', 10, 2),
  f('src/main/providers/agent/fake.ts', 'added', 5),
  f('src/renderer/src/App.tsx', 'modified', 1, 1),
  f('src/renderer/src/styles.css', 'modified', 3),
  f('README.md', 'modified', 2, 2),
  f('docs/a/b/c.md', 'deleted', 0, 7)
]

const shape = (nodes: ReturnType<typeof buildTree>): unknown =>
  nodes.map((n) => (n.kind === 'file' ? n.name : { [n.name]: shape(n.children) }))

describe('buildTree', () => {
  it('puts folders before files, sorts by name and merges single-folder chains', () => {
    expect(shape(buildTree(FILES))).toEqual([
      { 'docs/a/b': ['c.md'] },
      { src: [{ 'main/providers/agent': ['cursor.ts', 'fake.ts'] }, { 'renderer/src': ['App.tsx', 'styles.css'] }] },
      'README.md'
    ])
  })

  it('sums the counts of every file under a folder and keeps full paths', () => {
    const [docs, src] = buildTree(FILES)
    expect(docs).toMatchObject({ kind: 'dir', path: 'docs/a/b', additions: 0, deletions: 7 })
    expect(src).toMatchObject({ kind: 'dir', path: 'src', additions: 19, deletions: 3 })
    if (src?.kind !== 'dir') throw new Error('src is a folder')
    expect(src.files).toHaveLength(4)
    expect(src.children[0]).toMatchObject({ path: 'src/main/providers/agent' })
  })

  it('sorts numbers naturally', () => {
    expect(shape(buildTree([f('m10.sql'), f('m2.sql'), f('m1.sql')]))).toEqual(['m1.sql', 'm2.sql', 'm10.sql'])
  })

  it('keeps a lone root file as a file', () => {
    expect(shape(buildTree([f('a.ts')]))).toEqual(['a.ts'])
  })
})

describe('visibleRows', () => {
  it('hides what is under a collapsed folder and counts depth', () => {
    const tree = buildTree(FILES)
    const rows = visibleRows(tree, new Set(['src/main/providers/agent']))
    expect(rows.map((r) => `${r.depth}:${r.node.name}`)).toEqual([
      '0:docs/a/b',
      '1:c.md',
      '0:src',
      '1:main/providers/agent',
      '1:renderer/src',
      '2:App.tsx',
      '2:styles.css',
      '0:README.md'
    ])
  })
})

describe('dirsOf', () => {
  it('names the folders that hold a file, outermost first', () => {
    const tree = buildTree(FILES)
    expect(dirsOf(tree, 'src/renderer/src/App.tsx')).toEqual(['src', 'src/renderer/src'])
    expect(dirsOf(tree, 'README.md')).toEqual([])
  })
})

describe('matchesPath', () => {
  it('needs every word, in any order, ignoring case', () => {
    expect(matchesPath('src/main/providers/agent/cursor.ts', 'agent CURSOR')).toBe(true)
    expect(matchesPath('src/main/providers/agent/cursor.ts', 'cursor  main')).toBe(true)
    expect(matchesPath('src/main/providers/agent/cursor.ts', 'cursor renderer')).toBe(false)
    expect(matchesPath('anything', '  ')).toBe(true)
  })
})

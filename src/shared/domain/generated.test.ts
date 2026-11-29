import { describe, expect, it } from 'vitest'
import { foldReason, isGenerated } from './generated'

describe('generated files', () => {
  it('knows lockfiles, bundles and snapshots at any depth', () => {
    for (const p of ['package-lock.json', 'apps/web/pnpm-lock.yaml', 'yarn.lock', 'go.sum', 'dist/app.min.js', 'src/__snapshots__/a.test.ts.snap', 'x/y.js.map'])
      expect(isGenerated(p), p).toBe(true)
  })

  it('leaves ordinary files alone', () => {
    for (const p of ['package.json', 'src/lock.ts', 'docs/yarn.lock.md', 'src/minify.js']) expect(isGenerated(p), p).toBe(false)
  })
})

describe('foldReason', () => {
  it('folds generated files first, then large diffs', () => {
    expect(foldReason({ path: 'pnpm-lock.yaml', additions: 2, deletions: 0 })).toBe('generated')
    expect(foldReason({ path: 'src/a.ts', additions: 300, deletions: 101 })).toBe('large')
    expect(foldReason({ path: 'src/a.ts', additions: 300, deletions: 100 })).toBeNull()
  })
})

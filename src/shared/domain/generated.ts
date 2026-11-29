import { globToRegExp } from './glob'

/**
 * Files that tools write and people rarely read line by line: lockfiles, minified bundles,
 * source maps, snapshots. Their diffs stay folded until asked for, as on GitHub.
 */
export const GENERATED_GLOBS = [
  '**/package-lock.json',
  '**/npm-shrinkwrap.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
  '**/bun.lock',
  '**/bun.lockb',
  '**/Cargo.lock',
  '**/poetry.lock',
  '**/uv.lock',
  '**/Pipfile.lock',
  '**/Gemfile.lock',
  '**/composer.lock',
  '**/Podfile.lock',
  '**/Package.resolved',
  '**/go.sum',
  '**/gradle.lockfile',
  '**/packages.lock.json',
  '**/*.min.js',
  '**/*.min.css',
  '**/*.map',
  '**/__snapshots__/**',
  '**/*.snap'
] as const

const GENERATED = GENERATED_GLOBS.map(globToRegExp)

export const isGenerated = (path: string): boolean => GENERATED.some((re) => re.test(path))

/** Changed lines past which a file's diff is folded until asked for. */
export const LARGE_DIFF_LINES = 400

/** Why a diff starts folded, or null when it is shown right away. */
export function foldReason(f: { path: string; additions: number; deletions: number }): 'generated' | 'large' | null {
  if (isGenerated(f.path)) return 'generated'
  if (f.additions + f.deletions > LARGE_DIFF_LINES) return 'large'
  return null
}

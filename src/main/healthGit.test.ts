import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readRepoFacts } from './healthGit'

function healthRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'vg-health-'))
  const git = (args: string[], date?: string) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
      env: { ...process.env, ...(date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}) }
    })
  git(['init', '-q', '-b', 'main'])
  mkdirSync(join(dir, 'src'))
  const old = new Date(Date.now() - 400 * 86_400_000).toISOString()
  writeFileSync(join(dir, 'src/pay.ts'), 'export const a = 1\n// TODO: remove the fallback\n')
  git(['add', '.'])
  git(['commit', '-qm', 'one'], old)
  for (let i = 0; i < 3; i++) {
    writeFileSync(join(dir, 'src/pay.ts'), `export const a = ${i}\n// TODO: remove the fallback\nexport const TODO_COUNT = ${i}\n`)
    writeFileSync(join(dir, 'src/conf.ts'), `const key = "AKIA${'ABCDEFGHIJKLMNOP'}"\nconst ok = process.env.KEY\n`)
    writeFileSync(join(dir, '.env'), `A=${i}\n`)
    writeFileSync(join(dir, '.env.example'), 'A=\n')
    git(['add', '.'])
    git(['commit', '-qm', `c${i}`])
  }
  return { dir, git }
}

describe('readRepoFacts', () => {
  it('reads churn, env files, credential-looking lines and old TODOs from git', async () => {
    const f = await readRepoFacts(healthRepo().dir)
    expect(f.head).toMatch(/^[0-9a-f]{40}$/)
    expect(f.churn['src/pay.ts']).toBe(3)
    expect(f.files.find((x) => x.path === 'src/pay.ts')?.lines).toBe(4)
    expect(f.envFiles.map((e) => e.path)).toEqual(['.env'])
    expect(f.secrets).toEqual([{ path: 'src/conf.ts', line: 1, kind: 'AWS access key' }])
    expect(f.todos).toHaveLength(1)
    expect(f.todos[0]?.text).toBe('TODO: remove the fallback')
    expect(Date.now() - Date.parse(f.todos[0]?.at ?? '')).toBeGreaterThan(300 * 86_400_000)
  })

  it('skips churn inputs while still finding individual committed credentials in the excluded file', async () => {
    const { dir, git } = healthRepo()
    const path = 'src/conf.ts'
    const credentialKey = Buffer.alloc(32)
    const opts = { credentialKey, exclusions: ['=src/'] }
    const before = await readRepoFacts(dir, opts)
    expect(before.churn).toEqual({ '.env': 3, '.env.example': 1 })
    expect(before.files.find((file) => file.path === path)?.lines).toBeUndefined()
    expect(before.todos).toEqual([])
    const [original] = before.secrets
    expect(original?.fingerprint).toMatch(/^[a-f0-9]{64}$/)

    writeFileSync(join(dir, path), '\n\n"AKIAABCDEFGHIJKLMNOP", "AKIAQRSTUVWXYZABCDEF"\n')
    git(['commit', '-qam', 'move one synthetic credential and add another'])
    const after = await readRepoFacts(dir, opts)
    expect(after.secrets).toHaveLength(2)
    expect(after.secrets).toContainEqual({ ...original, line: 3 })
    expect(new Set(after.secrets.map((match) => match.fingerprint)).size).toBe(2)
  })
})

import type { ChangeFile, DiffHunk } from '../types'

const unquote = (p: string): string => {
  // git quotes paths with unusual characters: "a/sp\303\244ce.ts"
  if (!p.startsWith('"')) return p
  const bytes: number[] = []
  const body = p.slice(1, -1)
  for (let i = 0; i < body.length; i++) {
    const c = body[i] as string
    if (c !== '\\') {
      bytes.push(...new TextEncoder().encode(c))
      continue
    }
    const n = body[i + 1] ?? ''
    if (/[0-7]/.test(n)) {
      bytes.push(parseInt(body.slice(i + 1, i + 4), 8))
      i += 3
    } else {
      bytes.push(({ n: 10, t: 9, '"': 34, '\\': 92 } as Record<string, number>)[n] ?? n.charCodeAt(0))
      i += 1
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

const strip = (p: string): string => unquote(p).replace(/^[ab]\//, '')

/** Parses `git diff` output (unified, optionally with --binary) into files, hunks and numbered lines. */
export function parseUnifiedDiff(text: string): ChangeFile[] {
  const files: ChangeFile[] = []
  let file: ChangeFile | null = null
  let hunk: DiffHunk | null = null
  let oldNo = 0
  let newNo = 0
  let inBinary = false

  for (const line of text.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = /^diff --git ("?a\/.+?"?) ("?b\/.+"?)$/.exec(line)
      file = {
        path: m ? strip(m[2] as string) : line.slice(11),
        status: 'modified',
        additions: 0,
        deletions: 0,
        hunks: []
      }
      files.push(file)
      hunk = null
      inBinary = false
      continue
    }
    if (!file) continue
    if (inBinary) continue
    if (!hunk || !/^[ +\-\\]/.test(line)) {
      if (line.startsWith('new file mode')) file.status = 'added'
      else if (line.startsWith('deleted file mode')) file.status = 'deleted'
      else if (line.startsWith('rename from ')) {
        file.status = 'renamed'
        file.oldPath = unquote(line.slice(12))
      } else if (line.startsWith('rename to ')) file.path = unquote(line.slice(10))
      else if (line.startsWith('+++ ') && line !== '+++ /dev/null') file.path = strip(line.slice(4))
      else if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
        file.binary = true
        inBinary = line === 'GIT binary patch'
      } else if (line.startsWith('@@')) {
        const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line)
        oldNo = Number(m?.[1] ?? 0)
        newNo = Number(m?.[2] ?? 0)
        hunk = { header: m?.[3] ?? '', oldStart: oldNo, newStart: newNo, lines: [] }
        file.hunks.push(hunk)
      }
      continue
    }
    const c = line[0]
    const body = line.slice(1)
    if (c === '+') {
      hunk.lines.push({ kind: 'add', new: newNo++, text: body })
      file.additions++
    } else if (c === '-') {
      hunk.lines.push({ kind: 'del', old: oldNo++, text: body })
      file.deletions++
    } else if (c === ' ') {
      hunk.lines.push({ kind: 'ctx', old: oldNo++, new: newNo++, text: body })
    }
    // "\ No newline at end of file" is dropped
  }
  return files
}

/**
 * The changed middle of a replaced line, for word-level highlight: common prefix and
 * suffix stay plain. Returns [start, endOld, endNew] offsets.
 */
export function changedSpan(a: string, b: string): [number, number, number] {
  let start = 0
  const max = Math.min(a.length, b.length)
  while (start < max && a[start] === b[start]) start++
  let ea = a.length
  let eb = b.length
  while (ea > start && eb > start && a[ea - 1] === b[eb - 1]) {
    ea--
    eb--
  }
  return [start, ea, eb]
}

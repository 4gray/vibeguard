import { describe, expect, it } from 'vitest'
import { changedSpan, parseUnifiedDiff } from './diff'

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 1111111..2222222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@ export class A {
 one
-two
+TWO
+two and a half
 three
@@ -10,2 +11,2 @@
 ten
-eleven
\\ No newline at end of file
+eleven
diff --git a/src/new.ts b/src/new.ts
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1,2 @@
+export const x = 1
+export const y = 2
diff --git a/old.md b/docs/old.md
similarity 90%
rename from old.md
rename to docs/old.md
diff --git a/gone.txt b/gone.txt
deleted file mode 100644
index 4444444..0000000
--- a/gone.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/logo.png b/logo.png
new file mode 100644
index 0000000..5555555
GIT binary patch
literal 4
LcmZQzWMT#Y01f~L

literal 0
HcmV?d00001

`

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(DIFF)

  it('reads files with status and counts', () => {
    expect(files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
      ['src/a.ts', 'modified', 3, 2],
      ['src/new.ts', 'added', 2, 0],
      ['docs/old.md', 'renamed', 0, 0],
      ['gone.txt', 'deleted', 0, 1],
      ['logo.png', 'added', 0, 0]
    ])
    expect(files[2]?.oldPath).toBe('old.md')
    expect(files[4]?.binary).toBe(true)
  })

  it('numbers old and new lines per hunk', () => {
    const [h1, h2] = files[0]!.hunks
    expect(h1?.header).toBe('export class A {')
    expect(h1?.lines).toEqual([
      { kind: 'ctx', old: 1, new: 1, text: 'one' },
      { kind: 'del', old: 2, text: 'two' },
      { kind: 'add', new: 2, text: 'TWO' },
      { kind: 'add', new: 3, text: 'two and a half' },
      { kind: 'ctx', old: 3, new: 4, text: 'three' }
    ])
    expect(h2?.lines.map((l) => [l.kind, l.old, l.new])).toEqual([
      ['ctx', 10, 11],
      ['del', 11, undefined],
      ['add', undefined, 12]
    ])
  })
})

describe('changedSpan', () => {
  it('finds the changed middle of a line', () => {
    expect(changedSpan('total.toFixed(2)', 'formatMoney(total)')).toEqual([0, 15, 17])
    expect(changedSpan('stroke="#2846a8" x', 'stroke={color.accent} x')).toEqual([7, 16, 21])
    expect(changedSpan('same', 'same')).toEqual([4, 4, 4])
  })
})

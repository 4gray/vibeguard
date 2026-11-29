// CI step logs: ANSI colours to styled segments, and the lines worth jumping to.
// Colours are named, not given as hex: the renderer maps them to theme tokens.

export type AnsiColor = 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'gray'

export interface Seg {
  text: string
  fg?: AnsiColor
  bold?: boolean
  dim?: boolean
}

export type LineKind = 'cmd' | 'error' | 'warn' | 'plain'

export interface LogLine {
  /** 1-based line number */
  n: number
  segs: Seg[]
  /** the text without escapes, for search and copy */
  plain: string
  kind: LineKind
}

const BASIC: (AnsiColor | undefined)[] = [undefined, 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', undefined]

/** xterm 256-colour index to the nearest named colour; greys and the dark corner become gray. */
function from256(n: number): AnsiColor | undefined {
  if (n < 8) return BASIC[n]
  if (n < 16) return n === 8 ? 'gray' : BASIC[n - 8]
  if (n >= 232) return 'gray'
  const i = n - 16
  return fromRgb(Math.floor(i / 36) * 51, (Math.floor(i / 6) % 6) * 51, (i % 6) * 51)
}

function fromRgb(r: number, g: number, b: number): AnsiColor | undefined {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max - min < 40) return max < 200 ? 'gray' : undefined
  if (r === max && g > b + 60) return 'yellow'
  if (r === max) return b > g + 60 ? 'magenta' : 'red'
  if (g === max) return b > r + 60 ? 'cyan' : 'green'
  return g > r + 60 ? 'cyan' : 'blue'
}

interface Style {
  fg?: AnsiColor
  bold?: boolean
  dim?: boolean
}

function applySgr(style: Style, params: string): Style {
  const codes = params === '' ? [0] : params.split(';').map((x) => (x === '' ? 0 : Number(x)))
  const s: Style = { ...style }
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i] as number
    if (c === 0) {
      delete s.fg
      delete s.bold
      delete s.dim
    } else if (c === 1) s.bold = true
    else if (c === 2) s.dim = true
    else if (c === 22) {
      delete s.bold
      delete s.dim
    } else if (c >= 30 && c <= 37) {
      const fg = BASIC[c - 30]
      if (fg) s.fg = fg
      else delete s.fg
    } else if (c === 39) delete s.fg
    else if (c >= 90 && c <= 97) {
      const fg = c === 90 ? 'gray' : BASIC[c - 90]
      if (fg) s.fg = fg
      else delete s.fg
    } else if (c === 38 || c === 48) {
      // extended colour: 38;5;n or 38;2;r;g;b. Backgrounds (48) are skipped, the log keeps one surface.
      const mode = codes[i + 1]
      let fg: AnsiColor | undefined
      if (mode === 5) {
        fg = from256(codes[i + 2] ?? 0)
        i += 2
      } else if (mode === 2) {
        fg = fromRgb(codes[i + 2] ?? 0, codes[i + 3] ?? 0, codes[i + 4] ?? 0)
        i += 4
      }
      if (c === 38) {
        if (fg) s.fg = fg
        else delete s.fg
      }
    }
  }
  return s
}

// CSI sequences (colour and cursor), OSC sequences (titles, hyperlinks) and lone escapes
// eslint-disable-next-line no-control-regex
const ESC = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][A-Za-z0-9]|\x1b./g

/** One line of terminal output to styled segments. The style carries over from the line before. */
export function parseAnsi(line: string, carry: Style = {}): { segs: Seg[]; style: Style } {
  // a carriage return redraws the line (progress bars): keep what was drawn last
  const cr = line.lastIndexOf('\r', line.length - 2)
  if (cr >= 0) line = line.slice(cr + 1)
  line = line.replace(/\r$/, '')
  const segs: Seg[] = []
  let style = carry
  let last = 0
  const push = (text: string) => {
    if (!text) return
    const seg: Seg = { text }
    if (style.fg) seg.fg = style.fg
    if (style.bold) seg.bold = true
    if (style.dim) seg.dim = true
    const prev = segs.at(-1)
    if (prev && prev.fg === seg.fg && prev.bold === seg.bold && prev.dim === seg.dim) prev.text += text
    else segs.push(seg)
  }
  for (const m of line.matchAll(ESC)) {
    push(line.slice(last, m.index))
    if (m[2] === 'm') style = applySgr(style, m[1] ?? '')
    last = (m.index ?? 0) + m[0].length
  }
  push(line.slice(last))
  return { segs, style }
}

// Lines that explain a failure. Counts of zero ("0 errors", "0 failed") are not failures.
const ERROR =
  /(^|\s)(✕|×|✖|✗)\s|\bFAIL(ED)?\b|\bnpm ERR!|\bERR!|\bERROR\b|^error\b|\berror(\[\w+\])?:|\b\w*(Error|Exception):|AssertionError|exit(ed)? (with )?(status|code) [1-9]|Exit code: [1-9]|\bpanic:|Traceback \(most recent/i
const ZERO = /\b0 (errors?|failed|failures?)\b|\bfailed: 0\b|\berrors?: 0\b/i
const WARN = /\bWARN(ING)?\b|\bwarning:|⚠/i

/** Bitbucket prints each script command with a leading "+ ". */
const CMD = /^\+ \S/

export function classify(plain: string, segs: readonly Seg[]): LineKind {
  // Bitbucket's echo is uncoloured; a coloured "+ …" is a diff line from a test runner
  if (CMD.test(plain) && segs.every((s) => !s.fg)) return 'cmd'
  const red = segs.some((s) => s.fg === 'red' && s.text.trim())
  if ((red || ERROR.test(plain)) && !ZERO.test(plain)) return 'error'
  if (WARN.test(plain) || segs.some((s) => s.fg === 'yellow' && /\w/.test(s.text))) return 'warn'
  return 'plain'
}

export function parseLog(text: string): LogLine[] {
  const raw = text.replace(/\r\n/g, '\n').split('\n')
  if (raw.length && raw[raw.length - 1] === '') raw.pop()
  const out: LogLine[] = []
  let style: Style = {}
  for (let i = 0; i < raw.length; i++) {
    const r = parseAnsi(raw[i] as string, style)
    style = r.style
    const plain = r.segs.map((s) => s.text).join('')
    out.push({ n: i + 1, segs: r.segs, plain, kind: classify(plain, r.segs) })
  }
  return out
}

/**
 * Indexes of the first line of each cluster of error lines: one stop per failure, not per stack frame.
 * Error lines up to `gap` lines apart (a diff, a code frame) belong to the same failure.
 */
export function errorStops(lines: readonly LogLine[], gap = 3): number[] {
  const out: number[] = []
  let last = -Infinity
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]?.kind !== 'error') continue
    if (i - last > gap + 1) out.push(i)
    last = i
  }
  return out
}

export interface Match {
  line: number
  start: number
  end: number
}

/** Case-insensitive plain-text search; at most `limit` matches so a one-letter query stays cheap. */
export function searchLog(lines: readonly LogLine[], query: string, limit = 5000): Match[] {
  const q = query.toLowerCase()
  if (!q) return []
  const out: Match[] = []
  for (let i = 0; i < lines.length && out.length < limit; i++) {
    const hay = (lines[i] as LogLine).plain.toLowerCase()
    let from = 0
    for (;;) {
      const at = hay.indexOf(q, from)
      if (at < 0 || out.length >= limit) break
      out.push({ line: i, start: at, end: at + q.length })
      from = at + q.length
    }
  }
  return out
}

export interface MarkedSeg extends Seg {
  /** inside a search match; 'current' for the one the user stepped to */
  mark?: 'hit' | 'current'
}

/** Splits a line's segments at match boundaries so matches can be highlighted without losing colour. */
export function markSegs(segs: readonly Seg[], ranges: readonly { start: number; end: number; current: boolean }[]): MarkedSeg[] {
  if (!ranges.length) return segs as MarkedSeg[]
  const out: MarkedSeg[] = []
  let pos = 0
  for (const seg of segs) {
    const a = pos
    const b = pos + seg.text.length
    let cut = a
    for (const r of ranges) {
      if (r.end <= a || r.start >= b) continue
      const s = Math.max(r.start, a)
      const e = Math.min(r.end, b)
      if (s > cut) out.push({ ...seg, text: seg.text.slice(cut - a, s - a) })
      out.push({ ...seg, text: seg.text.slice(s - a, e - a), mark: r.current ? 'current' : 'hit' })
      cut = e
    }
    if (cut < b) out.push({ ...seg, text: seg.text.slice(cut - a) })
    pos = b
  }
  return out
}

/**
 * The selected lines for the agent: the command that printed them, a little context, and the
 * selection itself marked with ">", each with its line number.
 */
export function logSnippet(lines: readonly LogLine[], a: number, b: number, context = 3, max = 200): string {
  const from = Math.max(0, Math.min(a, b))
  const to = Math.min(lines.length - 1, Math.max(a, b), from + max - 1)
  const num = (l: LogLine, mark: boolean) => `${mark ? '>' : ' '} ${String(l.n).padStart(5)} | ${l.plain}`
  const out: string[] = []
  let cmd = -1
  for (let i = from; i >= 0; i--) {
    if (lines[i]?.kind === 'cmd') {
      cmd = i
      break
    }
  }
  const ctxFrom = Math.max(cmd + 1, from - context)
  if (cmd >= 0 && cmd < from) {
    out.push(num(lines[cmd] as LogLine, false))
    if (ctxFrom > cmd + 1) out.push('        | …')
  }
  for (let i = cmd >= 0 && cmd < from ? ctxFrom : Math.max(0, from - context); i <= to; i++) {
    out.push(num(lines[i] as LogLine, i >= from))
  }
  if (Math.max(a, b) > to) out.push('        | … (selection cut)')
  return out.join('\n')
}

/** The run of error lines starting at a stop, for "ask about the first error". */
export function errorBlock(lines: readonly LogLine[], stop: number, gap = 3): [number, number] {
  let end = stop
  for (let i = stop + 1; i < lines.length && i - end <= gap + 1; i++) {
    if (lines[i]?.kind === 'error') end = i
  }
  return [stop, end]
}

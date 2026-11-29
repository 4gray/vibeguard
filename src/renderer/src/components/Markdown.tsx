import type { ReactNode } from 'react'
import { api } from '../lib/api'

/**
 * The small Markdown subset agents write: paragraphs, bullet and numbered lists, `###`
 * headings, fenced code, `inline code`, **bold** and [links](https://…) (PR descriptions from
 * Bitbucket use them; main only opens known hosts). Builds React elements, never HTML,
 * so agent text cannot inject markup.
 */
export function Markdown({ text }: { text: string }) {
  return <div className="md">{blocks(text)}</div>
}

function inline(text: string, key = ''): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\))/g
  let last = 0
  let i = 0
  for (const m of text.matchAll(re)) {
    const at = m.index ?? 0
    if (at > last) out.push(unescape(text.slice(last, at)))
    const tok = m[0]
    if (tok.startsWith('[')) {
      const split = tok.indexOf('](')
      const url = tok.slice(split + 2, -1)
      out.push(
        <a
          key={`${key}a${i++}`}
          href={url}
          title={url}
          onClick={(e) => {
            e.preventDefault()
            void api.openExternal(url).catch(() => {})
          }}
        >
          {unescape(tok.slice(1, split))}
        </a>
      )
    } else if (tok.startsWith('`')) {
      out.push(
        <code key={`${key}c${i++}`} className="mono">
          {tok.slice(1, -1)}
        </code>
      )
    } else {
      out.push(<b key={`${key}b${i++}`}>{tok.slice(2, -2)}</b>)
    }
    last = at + tok.length
  }
  if (last < text.length) out.push(unescape(text.slice(last)))
  return out
}

/** Bitbucket stores `\_`, `\*` and friends for literal punctuation. */
function unescape(s: string): string {
  return s.replace(/\\([\\`*_{}[\]()#+\-.!>])/g, '$1')
}

const BULLET = /^\s*[-*•]\s+/
const NUMBER = /^\s*\d+[.)]\s+/

function blocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: ReactNode[] = []
  let para: string[] = []
  let k = 0
  const flush = () => {
    if (!para.length) return
    const body = para.join('\n')
    out.push(<p key={k++}>{inline(body, `p${k}`)}</p>)
    para = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string
    const fence = /^\s*```\s*([\w+-]*)\s*$/.exec(line)
    if (fence) {
      flush()
      const code: string[] = []
      i++
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i] as string)) code.push(lines[i++] as string)
      out.push(
        <pre key={k++} className="mono">
          {fence[1] && <span className="lang">{fence[1]}</span>}
          <code>{code.join('\n')}</code>
        </pre>
      )
      continue
    }
    const heading = /^\s*#{1,4}\s+(.*)$/.exec(line)
    if (heading) {
      flush()
      out.push(<h4 key={k++}>{inline(heading[1] as string, `h${k}`)}</h4>)
      continue
    }
    if (BULLET.test(line) || NUMBER.test(line)) {
      flush()
      const ordered = NUMBER.test(line)
      const re = ordered ? NUMBER : BULLET
      const items: string[] = []
      while (i < lines.length && re.test(lines[i] as string)) {
        let item = (lines[i] as string).replace(re, '')
        // continuation lines indented under the item
        while (i + 1 < lines.length && /^\s{2,}\S/.test(lines[i + 1] as string) && !re.test(lines[i + 1] as string)) {
          item += ` ${(lines[++i] as string).trim()}`
        }
        items.push(item)
        i++
      }
      i--
      const children = items.map((it, j) => <li key={j}>{inline(it, `l${k}-${j}`)}</li>)
      out.push(ordered ? <ol key={k++}>{children}</ol> : <ul key={k++}>{children}</ul>)
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    para.push(line)
  }
  flush()
  return out
}

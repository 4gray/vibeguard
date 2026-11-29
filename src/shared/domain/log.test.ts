import { describe, expect, it } from 'vitest'
import { errorBlock, errorStops, logSnippet, markSegs, parseAnsi, parseLog, searchLog } from './log'

const E = '\x1b['

describe('parseAnsi', () => {
  it('turns SGR codes into named colours, bold and dim', () => {
    const { segs } = parseAnsi(`${E}32m✓${E}39m test/money.test.ts ${E}2m(12 tests)${E}22m`)
    expect(segs).toEqual([{ text: '✓', fg: 'green' }, { text: ' test/money.test.ts ' }, { text: '(12 tests)', dim: true }])
  })

  it('maps bright, 256 and truecolour reds to red and drops backgrounds', () => {
    expect(parseAnsi(`${E}91mx`).segs[0]?.fg).toBe('red')
    expect(parseAnsi(`${E}38;5;196mx`).segs[0]?.fg).toBe('red')
    expect(parseAnsi(`${E}38;2;220;40;30mx`).segs[0]?.fg).toBe('red')
    expect(parseAnsi(`${E}41mx`).segs[0]).toEqual({ text: 'x' })
  })

  it('carries style across lines and keeps only the last redraw of a carriage-return line', () => {
    const a = parseAnsi(`${E}1;31mstart`)
    const b = parseAnsi('still red', a.style)
    expect(b.segs[0]).toEqual({ text: 'still red', fg: 'red', bold: true })
    expect(parseAnsi('10%\r50%\r100% done').segs[0]?.text).toBe('100% done')
  })

  it('strips cursor and OSC sequences', () => {
    expect(parseAnsi(`${E}2K${E}1Gok\x1b]0;title\x07!`).segs.map((s) => s.text).join('')).toBe('ok!')
  })
})

describe('parseLog', () => {
  const log = [
    '+ pnpm install --frozen-lockfile',
    `${E}33m WARN ${E}39m deprecated glob@7.2.3`,
    'Done in 21.3s',
    '+ pnpm vitest run',
    ` ${E}31m×${E}39m RefundService › retries with same key`,
    `${E}31m+ Received${E}39m`,
    'AssertionError: expected 1 refund, received 2',
    '    at refund.service.test.ts:84:31',
    'Merged test suites, total number tests is 0, with 0 failures and 0 errors.',
    ''
  ].join('\n')
  const lines = parseLog(log)

  it('numbers lines and classifies commands, warnings and errors', () => {
    expect(lines.map((l) => l.kind)).toEqual(['cmd', 'warn', 'plain', 'cmd', 'error', 'error', 'error', 'plain', 'plain'])
    expect(lines[0]?.n).toBe(1)
    expect(lines).toHaveLength(9)
  })

  it('stops once per run of error lines', () => {
    expect(errorStops(lines)).toEqual([4])
  })

  it('searches case-insensitively, every match on a line', () => {
    expect(searchLog(lines, 'REFUND')).toEqual([
      { line: 4, start: 3, end: 9 },
      { line: 6, start: 27, end: 33 },
      { line: 7, start: 7, end: 13 }
    ])
    expect(searchLog(lines, 'e', 3)).toHaveLength(3)
    expect(searchLog(lines, '')).toEqual([])
  })

  it('splits coloured segments at match edges without losing colour', () => {
    const segs = lines[4]?.segs ?? []
    const marked = markSegs(segs, [{ start: 1, end: 9, current: true }])
    expect(marked.map((s) => [s.text, s.fg, s.mark])).toEqual([
      [' ', undefined, undefined],
      ['×', 'red', 'current'],
      [' Refund', undefined, 'current'],
      ['Service › retries with same key', undefined, undefined]
    ])
  })
})

describe('errorStops', () => {
  it('treats error lines a few lines apart as one failure', () => {
    const lines = parseLog(['FAIL a', '', '- Expected', 'Error: boom', 'ok', 'ok', 'ok', 'ok', 'Error: two'].join('\n'))
    expect(errorStops(lines)).toEqual([0, 8])
  })
})

describe('logSnippet', () => {
  const lines = parseLog(['+ pnpm install', 'ok', '+ pnpm test', 'a', 'b', 'c', 'd', 'e', 'FAIL x', 'Error: boom', 'after'].join('\n'))

  it('starts with the command, keeps a little context and marks the picked lines', () => {
    expect(logSnippet(lines, 8, 9, 2).split('\n')).toEqual([
      '      3 | + pnpm test',
      '        | …',
      '      7 | d',
      '      8 | e',
      '>     9 | FAIL x',
      '>    10 | Error: boom'
    ])
  })

  it('picks the whole cluster of error lines', () => {
    expect(errorBlock(lines, 8)).toEqual([8, 9])
  })
})

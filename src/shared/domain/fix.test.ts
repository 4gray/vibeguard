import { describe, expect, it } from 'vitest'
import type { PrComment } from '../types'
import { fixItems, fixLabel, fixPrompt, reviewNotes } from './fix'

const BOT = 'cursor-bugbot'
const c = (id: number, over: Partial<PrComment> = {}): PrComment => ({
  id,
  author: { id: 'u-anna', displayName: 'Anna' },
  body: `comment ${id}`,
  createdOn: '2026-11-29T10:00:00Z',
  resolved: false,
  deleted: false,
  ...over
})
const bot = (id: number, body: string, over: Partial<PrComment> = {}) => c(id, { author: { id: 'u-bot', displayName: 'Cursor Bugbot', nickname: BOT }, body, ...over })

const comments: PrComment[] = [
  c(1, { body: '**Please** use the `keys` table here', inline: { path: 'src/a.ts', line: 12 } }),
  c(2, { parentId: 1, createdOn: '2026-11-29T10:01:00Z', author: { id: 'u-me', displayName: 'Me' }, body: 'Why not Redis?' }),
  c(3, { parentId: 1, createdOn: '2026-11-29T10:02:00Z', body: 'Because of ADR-017' }),
  c(4, { resolved: true }),
  c(5, { deleted: true }),
  c(6, { author: { id: 'u-me', displayName: 'Me' }, body: 'my own note' }),
  bot(7, '### Bug: Lock released too early\n\n**High Severity**\n\nThe lock is released before the write.', { inline: { path: 'src/b.ts', line: 3 } }),
  c(8, { body: 'x'.repeat(400) })
]

describe('reviewNotes', () => {
  it('keeps open root comments by people other than the author and Bugbot', () => {
    const notes = reviewNotes(comments, BOT, 'u-me')
    expect(notes.map((n) => n.commentId)).toEqual([1, 8])
    expect(notes[0]).toEqual({ commentId: 1, author: 'Anna', text: 'Please use the keys table here', path: 'src/a.ts', line: 12, replies: 2 })
    expect(notes[1]!.text).toHaveLength(280)
    expect(notes[1]!.text.endsWith('…')).toBe(true)
  })
})

describe('fixItems and fixPrompt', () => {
  it('collects open root comments with replies in chronological order', () => {
    const items = fixItems([...comments].reverse(), [7, 1, 2, 4, 5, 99], BOT)
    expect(items.map((i) => [i.kind, i.title])).toEqual([
      ['bugbot', 'Lock released too early'],
      ['review', 'Please use the keys table here']
    ])
    expect(items[0]!.severity).toBe('high')
    expect(items[1]!.replies).toEqual([
      { author: 'Me', body: 'Why not Redis?' },
      { author: 'Anna', body: 'Because of ADR-017' }
    ])
    const prompt = fixPrompt(items)
    expect(prompt).toContain('these 2 review comments')
    expect(prompt).toContain('1. Bugbot (high) on src/b.ts:3:')
    expect(prompt).toContain('2. Reviewer Anna on src/a.ts:12:')
    expect(prompt).toContain('   Reply by Anna: Because of ADR-017')
    expect(prompt).toContain('Change only what the comments ask for')
  })

  it('labels the request in the UI language', () => {
    const one = fixItems(comments, [7], BOT)
    expect(fixLabel(one, 'en')).toBe('Fix Bugbot note: Lock released too early')
    expect(fixLabel(one, 'ru')).toBe('Исправить заметку Bugbot: Lock released too early')
    expect(fixLabel(fixItems(comments, [1], BOT), 'en')).toBe("Fix Anna's comment: Please use the keys table here")
    expect(fixLabel(fixItems(comments, [7, 1], BOT), 'en')).toMatch(/^Fix 2 review comments: /)
    expect(fixLabel([], 'en')).toBe('')
  })
})

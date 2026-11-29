import { describe, expect, it } from 'vitest'
import type { ChatMessage, LineRef } from '../types'
import { countBySource, groupChat, inThread, replyCount, threadRoot } from './chatThreads'

const diffRef: LineRef = { path: 'src/a.ts', side: 'new', from: 3, to: 5, snippet: '+x' }
const logRef: LineRef = {
  path: 'test:unit',
  side: 'new',
  from: 31,
  to: 31,
  snippet: '> x',
  log: { pipelineId: 'p', stepId: 's', build: 7, status: 'failed' }
}
const u = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'user', text: id, createdOn: '', ...extra })
const a = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'agent', text: id, createdOn: '', ...extra })

describe('groupChat', () => {
  it('nests follow-ups under the question that opened the thread, in the thread’s place', () => {
    const chat = [
      a('hello'),
      u('q1', { ref: diffRef }),
      a('a1'),
      u('q2', { ref: logRef }),
      a('a2'),
      u('plain'),
      a('plainA'),
      u('f1', { threadId: 'q1' }),
      a('f1a', { threadId: 'q1' })
    ]
    const e = groupChat(chat)
    expect(e.map((x) => [x.kind, x.id, x.source])).toEqual([
      ['message', 'hello', 'chat'],
      ['thread', 'q1', 'changes'],
      ['thread', 'q2', 'pipeline'],
      ['message', 'plain', 'chat'],
      ['message', 'plainA', 'chat']
    ])
    const t1 = e[1]!
    expect(t1.kind === 'thread' && [t1.answer?.id, t1.replies.map((m) => m.id)]).toEqual(['a1', ['f1', 'f1a']])
    expect(replyCount(t1)).toBe(1)
    expect(countBySource(e)).toEqual({ changes: 1, pipeline: 1, chat: 1 })
  })

  it('groups chats saved before threads: the answer is the message after the question', () => {
    const e = groupChat([u('q', { ref: diffRef }), a('ans'), u('next'), a('nextA')])
    expect(e[0]).toMatchObject({ kind: 'thread', answer: { id: 'ans' }, replies: [] })
    expect(e).toHaveLength(3)
  })

  it('shows a follow-up whose thread is unknown as a plain message', () => {
    const e = groupChat([u('lost', { threadId: 'gone' }), a('lostA', { threadId: 'gone' })])
    expect(e.map((x) => x.kind)).toEqual(['message', 'message'])
  })

  it('leaves a question without an answer yet open', () => {
    const e = groupChat([u('q', { ref: diffRef }), u('f', { threadId: 'q' })])
    expect(e[0]).toMatchObject({ kind: 'thread', replies: [{ id: 'f' }] })
    expect(e[0]).not.toHaveProperty('answer')
  })
})

describe('threads for the agent', () => {
  it('finds the root only for a line question', () => {
    const chat = [u('q', { ref: diffRef }), u('p')]
    expect(threadRoot(chat, 'q')?.id).toBe('q')
    expect(threadRoot(chat, 'p')).toBeUndefined()
    expect(threadRoot(chat, undefined)).toBeUndefined()
  })

  it('names the lines and the earlier question', () => {
    expect(inThread('And then?', u('Why?', { text: 'Why?', ref: diffRef }))).toBe(
      'Follow-up in the thread about `src/a.ts` lines 3-5, where I asked: "Why?"\n\nAnd then?'
    )
    expect(inThread('More', u('l', { text: 'Fails?', ref: logRef }))).toContain('the CI log of pipeline step `test:unit` (build #7), line 31')
    expect(inThread('x', undefined)).toBe('x')
  })
})

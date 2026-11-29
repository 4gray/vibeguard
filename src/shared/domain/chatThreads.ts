import type { ChatMessage, LineRef } from '../types'

/** Where a conversation in the PR chat started: diff lines, a pipeline log, or the chat itself. */
export type ChatSource = 'changes' | 'pipeline' | 'chat'

export const CHAT_SOURCES: readonly ChatSource[] = ['changes', 'pipeline', 'chat']

export function refSource(ref: LineRef | undefined): ChatSource {
  if (!ref) return 'chat'
  return ref.log ? 'pipeline' : 'changes'
}

/**
 * One entry of the PR chat as it is shown. A question about lines opens a thread: its first
 * answer, then the follow-ups asked in that thread. Everything else is a plain exchange, a
 * question and its answer, in the order they were asked.
 */
export type ChatEntry =
  | { kind: 'thread'; id: string; source: Exclude<ChatSource, 'chat'>; root: ChatMessage; answer?: ChatMessage; replies: ChatMessage[] }
  | { kind: 'message'; id: string; source: 'chat'; message: ChatMessage }

/**
 * Groups the flat chat into entries. Follow-ups carry the id of the question that opened their
 * thread (`threadId`); the answer to that question is the agent message right after it, as it
 * always was, so chats saved before threads existed group the same way.
 * A thread keeps its place in the order where it started.
 */
export function groupChat(chat: readonly ChatMessage[]): ChatEntry[] {
  const out: ChatEntry[] = []
  const threads = new Map<string, Extract<ChatEntry, { kind: 'thread' }>>()
  for (let i = 0; i < chat.length; i++) {
    const m = chat[i] as ChatMessage
    const t = m.threadId ? threads.get(m.threadId) : undefined
    if (t) {
      t.replies.push(m)
      continue
    }
    if (m.role === 'user' && m.ref) {
      const next = chat[i + 1]
      const answer = next && next.role === 'agent' && (!next.threadId || next.threadId === m.id) ? next : undefined
      const entry: Extract<ChatEntry, { kind: 'thread' }> = {
        kind: 'thread',
        id: m.id,
        source: refSource(m.ref) as Exclude<ChatSource, 'chat'>,
        root: m,
        ...(answer ? { answer } : {}),
        replies: []
      }
      threads.set(m.id, entry)
      out.push(entry)
      if (answer) i++
      continue
    }
    // a follow-up whose thread is gone (or never existed) is shown where it is
    out.push({ kind: 'message', id: m.id, source: 'chat', message: m })
  }
  return out
}

/** Conversations per source: a thread counts once, a plain exchange once per question. */
export function countBySource(entries: readonly ChatEntry[]): Record<ChatSource, number> {
  const n: Record<ChatSource, number> = { changes: 0, pipeline: 0, chat: 0 }
  for (const e of entries) {
    if (e.kind === 'thread') n[e.source]++
    else if (e.message.role === 'user') n.chat++
  }
  return n
}

/** Follow-up questions asked in a thread (each has an answer after it). */
export function replyCount(entry: ChatEntry): number {
  return entry.kind === 'thread' ? entry.replies.filter((m) => m.role === 'user').length : 0
}

/** The question that opened the thread a message belongs to, if any. */
export function threadRoot(chat: readonly ChatMessage[], threadId: string | undefined): ChatMessage | undefined {
  if (!threadId) return undefined
  const m = chat.find((x) => x.id === threadId)
  return m && m.role === 'user' && m.ref ? m : undefined
}

/**
 * What the agent reads for a follow-up in a thread. Its session already holds the whole PR
 * chat; this names which earlier question the follow-up continues, so it answers about the
 * same lines without the snippet being sent again.
 */
export function inThread(text: string, root: ChatMessage | undefined): string {
  const ref = root?.ref
  if (!ref) return text
  const where = ref.from === ref.to ? `line ${ref.from}` : `lines ${ref.from}-${ref.to}`
  const what = ref.log ? `the CI log of pipeline step \`${ref.path}\` (build #${ref.log.build}), ${where}` : `\`${ref.path}\` ${where}`
  const asked = root.text.length > 160 ? `${root.text.slice(0, 157)}…` : root.text
  return `Follow-up in the thread about ${what}, where I asked: "${asked}"\n\n${text}`
}

import { useCallback, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ChangeProposal, LineRef } from '@shared/types'
import type { LineNote } from '../components/DiffView'
import { api } from './api'
import { clearChatStream, useLive } from './events'
import { go } from './route'

/** Asks about selected lines (chat with a line ref) or revises the change for just those lines. */
export function useLineAsk(prKey: string, chatModel: string, c?: ChangeProposal) {
  const qc = useQueryClient()
  const streamed = useLive((s) => s.chat[prKey] ?? '')
  const [pending, setPending] = useState<Omit<LineNote, 'streamed'> | null>(null)
  const m = useMutation({
    mutationFn: async (v: { ref: LineRef; text: string; kind: 'ask' | 'change' }) => {
      clearChatStream(prKey)
      setPending({ id: 'pending', ref: v.ref, question: v.text, kind: v.kind, pending: true })
      if (v.kind === 'ask') return { change: null, chat: await api.sendChat(prKey, v.text, chatModel, v.ref) }
      return api.proposeChange(prKey, v.text, c?.model ?? chatModel, c?.id, v.ref)
    },
    onSettled: () => {
      clearChatStream(prKey)
      setPending(null)
      void qc.invalidateQueries({ queryKey: ['pr', prKey] })
      void qc.invalidateQueries({ queryKey: ['change', prKey] })
      void qc.invalidateQueries({ queryKey: ['usage'] })
    },
    onSuccess: (r) => {
      // a revision of the change on screen replaces it: follow it
      if (r.change && c) go({ screen: 'change', key: prKey, id: r.change.id })
    }
  })
  const { mutate } = m
  // stable, so diff files that only receive it do not redraw while an answer streams
  const run = useCallback((ref: LineRef, text: string, kind: 'ask' | 'change') => mutate({ ref, text, kind }), [mutate])
  return {
    pending: pending ? { ...pending, streamed } : null,
    busy: m.isPending,
    error: m.error,
    run
  }
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ListArgs } from '@shared/ipc'
import { t } from '../i18n'

export const api = window.vibe

export const keys = {
  list: (a: ListArgs) => ['prs', a] as const,
  pr: (key: string) => ['pr', key] as const,
  repos: ['repos'] as const,
  rules: (id: string) => ['rules', id] as const,
  account: ['account'] as const,
  models: ['models'] as const,
  usage: ['usage'] as const
}

export function usePrList(args: ListArgs) {
  return useQuery({ queryKey: keys.list(args), queryFn: () => api.listPrs(args), placeholderData: (prev) => prev })
}

export function usePr(key: string) {
  return useQuery({ queryKey: keys.pr(key), queryFn: () => api.getPr(key) })
}

export function useRepos() {
  return useQuery({ queryKey: keys.repos, queryFn: () => api.getRepos() })
}

export function useAccount() {
  return useQuery({ queryKey: keys.account, queryFn: () => api.getAccount() })
}

export function useModels() {
  return useQuery({ queryKey: keys.models, queryFn: () => api.listModels() })
}

export function useUsageHistory(days = 14) {
  return useQuery({ queryKey: [...keys.usage, days], queryFn: () => api.getUsageHistory(days) })
}

export function useRulesOverview(repoId: string) {
  return useQuery({ queryKey: keys.rules(repoId), queryFn: () => api.getRulesOverview(repoId), enabled: !!repoId })
}

export function useAssess() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ keys, force }: { keys: string[]; force?: boolean }) => api.assess(keys, force ? { force } : undefined),
    onSuccess: () => qc.invalidateQueries()
  })
}

/** Strips Electron's "Error invoking remote method 'vg:x': Error: " prefix and turns known codes into text. */
export function errorText(e: unknown): string {
  const m = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  return codeText(m)
}

/** "acme/x#1: cursor-auth" → "acme/x#1: Cursor rejected the key…" */
export function codeText(m: string): string {
  const codes = t.errors.codes as Record<string, string>
  const pre = /^(.+#\d+): (.+)$/.exec(m)
  if (pre) return `${pre[1]}: ${codes[pre[2] as string] ?? pre[2]}`
  return codes[m] ?? m
}

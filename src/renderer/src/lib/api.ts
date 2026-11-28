import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ListArgs } from '@shared/ipc'

export const api = window.vibe

export const keys = {
  list: (a: ListArgs) => ['prs', a] as const,
  pr: (key: string) => ['pr', key] as const,
  repos: ['repos'] as const,
  rules: (id: string) => ['rules', id] as const,
  account: ['account'] as const,
  models: ['models'] as const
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

export function useRulesOverview(repoId: string) {
  return useQuery({ queryKey: keys.rules(repoId), queryFn: () => api.getRulesOverview(repoId), enabled: !!repoId })
}

export function useAssess() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (prKeys: string[]) => api.assess(prKeys),
    onSuccess: () => qc.invalidateQueries()
  })
}

/** Strips Electron's "Error invoking remote method 'vg:x': Error: " prefix. */
export function errorText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

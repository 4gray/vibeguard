import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ListArgs } from '@shared/ipc'
import type { HealthLens, HealthScanMode, MetricsScope, RepoSettings } from '@shared/types'
import { t } from '../i18n'

export const api = window.vibe

export const keys = {
  list: (a: ListArgs) => ['prs', a] as const,
  pr: (key: string) => ['pr', key] as const,
  repos: ['repos'] as const,
  rules: (id: string) => ['rules', id] as const,
  account: ['account'] as const,
  models: ['models'] as const,
  usage: ['usage'] as const,
  company: ['company-rules'] as const,
  recent: ['recent'] as const,
  followUps: ['followups'] as const,
  memories: ['memories'] as const,
  metrics: (repoId: string, scope: MetricsScope, weeks: number) => ['metrics', repoId, scope, weeks] as const,
  journey: (key: string) => ['journey', key] as const,
  health: (repoId: string) => ['health', repoId] as const,
  selfCheck: ['self-check'] as const
}

/** The last self-check report, for the screen and the count in the settings rail. */
export function useLastSelfCheck() {
  return useQuery({ queryKey: keys.selfCheck, queryFn: () => api.lastSelfCheck() })
}

/** Memory; local and cheap, read by the rail for its "to review" count. */
export function useMemories() {
  return useQuery({ queryKey: keys.memories, queryFn: () => api.listMemories() })
}

/** The Inbox; cheap (local store), so every rail reads it for its count. */
export function useFollowUps() {
  return useQuery({ queryKey: keys.followUps, queryFn: () => api.listFollowUps() })
}

export function usePrList(args: ListArgs) {
  return useQuery({ queryKey: keys.list(args), queryFn: () => api.listPrs(args), placeholderData: (prev) => prev })
}

export function usePr(key: string) {
  return useQuery({ queryKey: keys.pr(key), queryFn: () => api.getPr(key) })
}

/** PRs opened lately; PrDetailScreen refreshes it on open. */
export function useRecent() {
  return useQuery({ queryKey: keys.recent, queryFn: () => api.recentPrs() })
}

export function useSummarize(key: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (force: boolean) => api.summarizeDescription(key, force ? { force } : undefined),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.pr(key) })
  })
}

export function useChange(key: string, id: string) {
  return useQuery({ queryKey: ['change', key, id], queryFn: () => api.getChange(key, id) })
}

/** The checkout "Apply" writes into; re-read on focus, since the user switches branches outside the app. */
export function useApplyTarget(key: string) {
  return useQuery({ queryKey: ['apply-target', key], queryFn: () => api.applyTarget(key), refetchOnWindowFocus: true, staleTime: 0 })
}

export function useRepos() {
  return useQuery({ queryKey: keys.repos, queryFn: () => api.getRepos() })
}

export function useAccount() {
  return useQuery({ queryKey: keys.account, queryFn: () => api.getAccount() })
}

export function useModels(enabled = true) {
  return useQuery({ queryKey: keys.models, queryFn: () => api.listModels(), enabled })
}

export function useUsageHistory(days = 14) {
  return useQuery({ queryKey: [...keys.usage, days], queryFn: () => api.getUsageHistory(days) })
}

/** Repo metrics: Bitbucket history, cached in main; no agent. */
export function useRepoMetrics(repoId: string, scope: MetricsScope, weeks: number) {
  return useQuery({
    queryKey: keys.metrics(repoId, scope, weeks),
    queryFn: () => api.getRepoMetrics(repoId, { scope, weeks }),
    placeholderData: (prev) => prev,
    staleTime: 5 * 60_000
  })
}

/** Re-reads what is new in Bitbucket, then refreshes every view of that repo's metrics. */
export function useRefreshMetrics(repoId: string, scope: MetricsScope, weeks: number) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api.getRepoMetrics(repoId, { scope, weeks, refresh: true }),
    onSuccess: (m) => {
      qc.setQueryData(keys.metrics(repoId, scope, weeks), m)
      void qc.invalidateQueries({ queryKey: ['metrics', repoId] })
    }
  })
}

/** The free health checks; main caches them for half an hour. */
export function useHealth(repoId: string) {
  return useQuery({ queryKey: keys.health(repoId), queryFn: () => api.getHealth(repoId), staleTime: 5 * 60_000 })
}

/** Check again, or send findings to the Inbox; both answer with the new report. */
export function useHealthActions(repoId: string) {
  const qc = useQueryClient()
  const done = (r: Awaited<ReturnType<typeof api.getHealth>>) => {
    qc.setQueryData(keys.health(repoId), r)
    void qc.invalidateQueries({ queryKey: keys.followUps })
  }
  return {
    exclude: useMutation({
      mutationFn: async (literal: string) => {
        const repo = (await api.getRepos()).find((r) => r.id === repoId)
        if (!repo) throw new Error('unknown-repo')
        const healthExclusions = [...new Set([...(repo.healthExclusions ?? []), literal])]
        const saved = await api.saveRepo({ ...repo, healthExclusions })
        qc.setQueryData<RepoSettings[]>(keys.repos, (prev) => prev?.map((r) => r.id === repoId ? saved : r))
        return api.getHealth(repoId)
      },
      onSuccess: done
    }),
    credential: useMutation({
      mutationFn: ({ id, ignored }: { id: string; ignored: boolean }) => api.setHealthCredentialFalsePositive(repoId, id, ignored),
      onSuccess: done
    }),
    recheck: useMutation({ mutationFn: () => api.getHealth(repoId, { refresh: true }), onSuccess: done }),
    toInbox: useMutation({ mutationFn: (ids: string[]) => api.healthToInbox(repoId, ids), onSuccess: done }),
    scan: useMutation({
      mutationFn: (o: { mode: HealthScanMode; suggestionId?: string; lenses?: HealthLens[] }) => api.scanHealth(repoId, o),
      onSuccess: done
    }),
    cancel: useMutation({ mutationFn: () => api.cancelHealthScan(repoId) }),
    dismiss: useMutation({ mutationFn: (id: string) => api.dismissHealthSuggestion(repoId, id), onSuccess: done })
  }
}

export function usePrJourney(key: string, enabled: boolean) {
  return useQuery({ queryKey: keys.journey(key), queryFn: () => api.getPrJourney(key), enabled })
}

export function useRulesOverview(repoId: string) {
  return useQuery({ queryKey: keys.rules(repoId), queryFn: () => api.getRulesOverview(repoId), enabled: !!repoId })
}

export function useCompanyRules() {
  return useQuery({ queryKey: keys.company, queryFn: () => api.getCompanyRules() })
}

export function useAssess() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ keys, force }: { keys: string[]; force?: boolean }) => api.assess(keys, force ? { force } : undefined),
    onSuccess: () => qc.invalidateQueries()
  })
}

export const ruleKeys = { list: (repoId: string) => ['rule-suggestions', repoId] as const }

/** Rule suggestions of a repo: counted locally, so listing them is free. */
export function useRuleSuggestions(repoId: string | undefined) {
  return useQuery({ queryKey: ruleKeys.list(repoId ?? ''), queryFn: () => api.listRuleSuggestions(repoId as string), enabled: !!repoId })
}

/** Strips Electron's "Error invoking remote method 'vg:x': Error: " prefix and turns known codes into text. */
export function errorText(e: unknown): string {
  const m = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '')
  return codeText(m)
}

/** "acme/x#1: cursor-auth" → "acme/x#1: Cursor rejected the key…" */
export function codeText(m: string): string {
  const codes = t.errors.codes as Record<string, string>
  const pre = /^(.+): ((?:github|bitbucket)-[a-z-]+)$/.exec(m) ?? /^(.+#\d+): (.+)$/.exec(m)
  if (pre) return `${pre[1]}: ${codes[pre[2] as string] ?? pre[2]}`
  // "jira-missing: Team" → "Fill in: Team"
  const withDetail = /^([a-z][a-z-]+): (.+)$/.exec(m)
  if (withDetail && codes[withDetail[1] as string]) return `${codes[withDetail[1] as string]}: ${withDetail[2]}`
  return codes[m] ?? m
}

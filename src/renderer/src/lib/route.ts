import { useEffect, useState } from 'react'
import type { PrFilter } from '@shared/ipc'
import type { FollowUpStatus, MemoryStatus } from '@shared/types'
import { FOLLOW_UP_STATUSES, MEMORY_STATUSES } from '@shared/types'
import { INBOX_TABS, type InboxTab } from '@shared/domain/followups'

export const integrationTabs = ['github', 'bitbucket', 'atlassian'] as const
export type IntegrationTab = typeof integrationTabs[number]

export type Route =
  | { screen: 'list'; filter: PrFilter }
  | { screen: 'pr'; key: string }
  | { screen: 'change'; key: string; id: string }
  | { screen: 'log'; key: string; pipelineId: string; stepId: string; line?: number; lineEnd?: number }
  | { screen: 'settings'; repoId: string; section?: 'health' }
  | { screen: 'metrics'; repoId: string }
  | { screen: 'health'; repoId: string }
  | { screen: 'rules'; repoId: string; id?: string }
  | { screen: 'add-repo'; provider?: 'github' }
  | { screen: 'account'; tab?: IntegrationTab }
  | { screen: 'agent' }
  | { screen: 'models' }
  | { screen: 'company-rules' }
  | { screen: 'appearance' }
  | { screen: 'self-check' }
  | { screen: 'notifications' }
  | { screen: 'shortcuts' }
  | { screen: 'imports'; id?: string; repoId?: string }
  /** a tab of active work (now, next, someday) or a history status; new and queued open the item's tab */
  | { screen: 'inbox'; status: FollowUpStatus | InboxTab; id?: string }
  | { screen: 'memory'; status: MemoryStatus; id?: string }

const list = (filter: PrFilter): Route => ({ screen: 'list', filter })

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent)
  switch (parts[0]) {
    case 'pr':
      if (parts[1] && parts[2] === 'change' && parts[3]) return { screen: 'change', key: parts[1], id: parts[3] }
      if (parts[1] && parts[2] === 'log' && parts[3] && parts[4]) {
        const line = Number(parts[5])
        const lineEnd = Number(parts[6])
        return { screen: 'log', key: parts[1], pipelineId: parts[3], stepId: parts[4], ...(Number.isInteger(line) && line > 0 ? { line, ...(Number.isInteger(lineEnd) && lineEnd >= line ? { lineEnd } : {}) } : {}) }
      }
      return parts[1] ? { screen: 'pr', key: parts[1] } : list({ kind: 'mine' })
    case 'settings':
      return { screen: 'settings', repoId: parts[1] ?? '', ...(parts[2] === 'health' ? { section: 'health' } : {}) }
    case 'repo':
      if (parts[2] === 'metrics') return { screen: 'metrics', repoId: parts[1] ?? '' }
      if (parts[2] === 'health') return { screen: 'health', repoId: parts[1] ?? '' }
      return list({ kind: 'repo', repoId: parts[1] ?? '' })
    case 'rules':
      return parts[2] ? { screen: 'rules', repoId: parts[1] ?? '', id: parts[2] } : { screen: 'rules', repoId: parts[1] ?? '' }
    case 'add-repo':
      return parts[1] === 'github' ? { screen: 'add-repo', provider: 'github' } : { screen: 'add-repo' }
    case 'account': {
      const tab = integrationTabs.find((id) => id === parts[1])
      return tab ? { screen: 'account', tab } : { screen: 'account' }
    }
    case 'agent':
      return { screen: 'agent' }
    case 'models':
      return { screen: 'models' }
    case 'company-rules':
      return { screen: 'company-rules' }
    case 'appearance':
      return { screen: 'appearance' }
    case 'self-check':
      return { screen: 'self-check' }
    case 'shortcuts':
    case 'notifications':
      return { screen: parts[0] }
    case 'inbox': {
      if (parts[1] === 'imports') return { screen: 'imports', ...(parts[2] ? { id: parts[2] } : {}), ...(parts[3] ? { repoId: parts[3] } : {}) }
      const known: readonly string[] = [...INBOX_TABS, ...FOLLOW_UP_STATUSES]
      const status = known.includes(parts[1] ?? '') ? (parts[1] as FollowUpStatus | InboxTab) : 'now'
      return parts[2] ? { screen: 'inbox', status, id: parts[2] } : { screen: 'inbox', status }
    }
    case 'memory': {
      const status = (MEMORY_STATUSES as readonly string[]).includes(parts[1] ?? '') ? (parts[1] as MemoryStatus) : 'proposed'
      return parts[2] ? { screen: 'memory', status, id: parts[2] } : { screen: 'memory', status }
    }
    default:
      switch (parts[1]) {
        case 'review':
          return list({ kind: 'review' })
        case 'blocking':
          return list({ kind: 'blocking' })
        case 'repo':
          return list({ kind: 'repo', repoId: parts[2] ?? '' })
        case 'epic':
          return list({ kind: 'epic', key: parts[2] ?? '' })
        default:
          return list({ kind: 'mine' })
      }
  }
}

export function href(r: Route): string {
  const e = encodeURIComponent
  switch (r.screen) {
    case 'pr':
      return `#/pr/${e(r.key)}`
    case 'change':
      return `#/pr/${e(r.key)}/change/${e(r.id)}`
    case 'log':
      return `#/pr/${e(r.key)}/log/${e(r.pipelineId)}/${e(r.stepId)}${r.line ? '/' + r.line + (r.lineEnd ? '/' + r.lineEnd : '') : ''}`
    case 'settings':
      return `#/settings/${e(r.repoId)}${r.section ? `/${r.section}` : ''}`
    case 'metrics':
      return `#/repo/${e(r.repoId)}/metrics`
    case 'health':
      return `#/repo/${e(r.repoId)}/health`
    case 'rules':
      return `#/rules/${e(r.repoId)}${r.id ? `/${e(r.id)}` : ''}`
    case 'add-repo':
      return r.provider ? '#/add-repo/github' : '#/add-repo'
    case 'account':
      return r.tab ? `#/account/${r.tab}` : '#/account'
    case 'agent':
      return '#/agent'
    case 'models':
      return '#/models'
    case 'company-rules':
      return '#/company-rules'
    case 'appearance':
      return '#/appearance'
    case 'self-check':
      return '#/self-check'
    case 'shortcuts':
    case 'notifications':
      return '#/' + r.screen
    case 'imports':
      return `#/inbox/imports/${r.id ? e(r.id) : ''}${r.repoId ? '/' + e(r.repoId) : ''}`
    case 'inbox':
      return `#/inbox/${r.status}${r.id ? `/${e(r.id)}` : ''}`
    case 'memory':
      return `#/memory/${r.status}${r.id ? `/${e(r.id)}` : ''}`
    case 'list': {
      const f = r.filter
      if (f.kind === 'repo') return `#/list/repo/${e(f.repoId)}`
      if (f.kind === 'epic') return `#/list/epic/${e(f.key)}`
      return f.kind === 'mine' ? '#/list' : `#/list/${f.kind}`
    }
  }
}

export function go(r: Route): void {
  window.location.hash = href(r)
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

export function sameFilter(a: PrFilter, b: PrFilter): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

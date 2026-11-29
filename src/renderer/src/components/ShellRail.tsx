import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PrDetail, PrListResult } from '@shared/ipc'
import type { AccountState, RepoSettings } from '@shared/types'
import { language, switchLanguage, t } from '../i18n'
import { api, errorText, keys, useAccount, useFollowUps, useLastSelfCheck, useMemories, useRecent, useRuleSuggestions } from '../lib/api'
import { clock, homeShort, initials, sha7, usd } from '../lib/format'
import { go, sameFilter, type Route } from '../lib/route'
import { usePreference } from '../lib/shellPreferences'
import { setAppearance, useAppearance } from '../lib/theme'
import { Icon, readinessShort, Switch, type IconName } from './ui'
import { Popover } from './Popover'

export const MY_PRS = { screen: 'list', filter: { kind: 'mine' } } as const

type RailProps = {
  route: Route
  settings: boolean
  collapsed: boolean
  data: PrListResult | undefined
  mine: PrListResult | undefined
  repos: RepoSettings[]
  repo: RepoSettings | undefined
  detail: PrDetail | undefined
  refresh: () => void
  refreshing: boolean
  refreshError: Error | null
}

const ACCOUNT_LINKS: { route: Route; icon: IconName; name: string }[] = [
  { route: { screen: 'account' }, icon: 'plug', name: t.rail.connections },
  { route: { screen: 'models' }, icon: 'wallet', name: t.rail.modelsBudget },
  { route: { screen: 'company-rules' }, icon: 'building', name: t.rail.companyRules },
  { route: { screen: 'appearance' }, icon: 'contrast', name: t.rail.appearance },
  { route: { screen: 'self-check' }, icon: 'check', name: t.selfCheck.rail },
  { route: { screen: 'shortcuts' }, icon: 'key', name: t.shell.keys },
  { route: { screen: 'notifications' }, icon: 'bell', name: t.watch.rail }
]

function connections(account: AccountState | undefined) {
  const c = account?.connections
  return Number(!!c?.bitbucket.configured) + Number(!!c?.cursor.configured) + Number(!!c?.atlassian.configured)
}

function NavItem({ label, icon, onClick, active, count, fail, sub }: {
  label: string; icon?: IconName; onClick: () => void; active?: boolean; count?: number | string | undefined; fail?: boolean; sub?: boolean
}) {
  return (
    <button type="button" className={'snav-item' + (active ? ' on' : '') + (sub ? ' sub' : '')} onClick={onClick}
      aria-current={active ? 'page' : undefined} aria-label={label} title={label}>
      {icon && <Icon name={icon} />}
      <span className="snav-label">{label}</span>
      {count !== undefined && <span className={'snav-count' + (fail ? ' bad' : '')}>{count}</span>}
    </button>
  )
}

function Group({ section, title, icon, collapsed, children, add }: {
  section: string; title: string; icon?: IconName; collapsed: boolean; children: ReactNode; add?: boolean
}) {
  const [closed, setClosed] = usePreference('railGroup.' + section, false)
  if (collapsed && icon) {
    return (
      <div className="snav-group">
        <Popover label={title} place="beside" className="snav-item" trigger={<Icon name={icon} />}>
          {(close) => <div className="snav-flyout" onClick={(event) => { if ((event.target as HTMLElement).closest('button')) close() }}>
            <h6>{title}</h6>{children}
            {add && <NavItem label={t.rail.addRepo} icon="plus" onClick={() => go({ screen: 'add-repo' })} />}
          </div>}
        </Popover>
      </div>
    )
  }
  return (
    <div className="snav-group">
      {!collapsed && <div className="snav-heading">
        <button type="button" onClick={() => setClosed(!closed)} aria-expanded={!closed}>
          {title}<Icon name={closed ? 'chevR' : 'chev'} />
        </button>
        {add && <button type="button" className="snav-add" title={t.rail.addRepo} aria-label={t.rail.addRepo} onClick={() => go({ screen: 'add-repo' })}>
          <Icon name="plus" />
        </button>}
      </div>}
      {(!closed || collapsed) && children}
    </div>
  )
}

export function ShellRail({ route, settings, collapsed, data, mine, repos, repo, detail, refresh, refreshing, refreshError }: RailProps) {
  const [tip, setTip] = useState<{ text: string; left: number; top: number } | null>(null)
  const account = useAccount().data
  const inbox = useFollowUps().data
  const memory = useMemories().data
  const recent = useRecent().data
  const checkFails = useLastSelfCheck().data?.results.filter((r) => r.status === 'fail').length ?? 0
  const counts = data?.rail
  const prKey = 'key' in route ? route.key : undefined
  const mineRows = mine?.mineOpen ?? []
  const recentRows = (recent ?? []).filter((r) => r.key !== prKey && !mineRows.some((p) => p.key === r.key)).slice(0, 6)
  const contextRepo = 'repoId' in route ? route.repoId : route.screen === 'list' && route.filter.kind === 'repo' ? route.filter.repoId : undefined
  const repoItems = repos.map((r) => settings
    ? <SettingsRepo key={r.id} repo={r} active={r.id === contextRepo} rules={route.screen === 'rules'} />
    : <NavItem key={r.id} label={r.slug} icon="repo" active={r.id === contextRepo} count={counts?.repos.find((x) => x.id === r.id)?.count}
        onClick={() => go({ screen: 'list', filter: { kind: 'repo', repoId: r.id } })} />
  )
  const sections = [
    { filter: MY_PRS.filter, icon: 'pr', label: t.rail.mine, count: counts?.mine },
    { filter: { kind: 'review' }, icon: 'eye', label: t.rail.review, count: counts?.review },
    { filter: { kind: 'blocking' }, icon: 'block', label: t.rail.blocking, count: counts?.blocking }
  ] as const
  const updated = data ? t.rail.updatedAt + ' ' + clock(data.fetchedAt) : ''
  return (
    <nav className="shell-rail" aria-label={settings ? t.settingsTitle : t.shell.sidebar}
      onFocusCapture={(event) => {
        if (!collapsed || !(event.target instanceof HTMLElement)) return
        const button = event.target.closest<HTMLButtonElement>('button[title]:focus-visible')
        if (!button) return
        const bounds = button.getBoundingClientRect()
        setTip({ text: button.title, left: bounds.right + 11, top: bounds.top + bounds.height / 2 })
      }}
      onBlurCapture={() => setTip(null)}
      onKeyDown={(event) => { if (event.key === 'Escape') setTip(null) }}>
      {settings ? (
        <NavItem label={t.shell.home} icon="chevL" onClick={() => go(MY_PRS)} />
      ) : (
        <div className="snav-top">
          <button className="home-mark" type="button" aria-label={t.shell.home} title={t.shell.home} onClick={() => go(MY_PRS)}>
            <i /><i /><i /><i /><i />
          </button>
          {!collapsed && <button className="rail-refresh" type="button" aria-label={t.shell.refresh} title={refreshError ? errorText(refreshError) : t.shell.refresh}
            disabled={refreshing} onClick={refresh}><Icon name="refresh" />{updated}</button>}
        </div>
      )}
      <div className="snav-scroll">
        {settings ? (
          <Group title={t.rail.account} section="settingsAccount" collapsed={collapsed}>
            {ACCOUNT_LINKS.map((item) => <NavItem key={item.route.screen} label={item.name} icon={item.icon}
              onClick={() => go(item.route)} active={route.screen === item.route.screen}
              count={item.route.screen === 'account' ? connections(account) + '/3' : item.route.screen === 'self-check' ? checkFails || undefined : undefined}
              fail={item.route.screen === 'self-check' && checkFails > 0} />)}
          </Group>
        ) : <>
          <NavItem label={t.rail.inbox} icon="inbox" active={route.screen === 'inbox'} count={inbox?.counts.new || undefined}
            fail={!!inbox?.urgent} onClick={() => go({ screen: 'inbox', status: 'new' })} />
          <NavItem label={t.rail.memory} icon="memory" active={route.screen === 'memory'} count={memory?.counts.proposed || undefined}
            onClick={() => go({ screen: 'memory', status: memory?.counts.proposed ? 'proposed' : 'active' })} />
          <Group title={t.shell.pullRequests} section="prs" collapsed={collapsed}>
            {sections.map(({ filter, icon, label, count }) => (
              <div key={filter.kind}>
                <NavItem label={label} icon={icon} count={count} fail={filter.kind === 'blocking' && !!count}
                  active={(route.screen === 'list' && sameFilter(route.filter, filter)) || (!!prKey && collapsed && filter.kind === 'mine')}
                  onClick={() => go({ screen: 'list', filter })} />
                {prKey && !collapsed && filter.kind === 'mine' && mineRows.map((p) => {
                  const state = readinessShort(p.readiness)
                  return <NavItem key={p.key} label={p.id + ' · ' + p.shortLabel} count={state.text} fail={state.fail} sub active={p.key === prKey}
                    onClick={() => go({ screen: 'pr', key: p.key })} />
                })}
              </div>
            ))}
          </Group>
        </>}
        <Group title={t.rail.repos} section={settings ? 'settingsRepos' : 'repos'} icon="repo" collapsed={collapsed} add={!settings}>
          {repoItems}
          {settings && <NavItem label={t.rail.addRepo} icon="plus" active={route.screen === 'add-repo'} onClick={() => go({ screen: 'add-repo' })} />}
        </Group>
        {!settings && !!counts?.epics.length && <Group title={t.rail.epics} section="epics" icon="layers" collapsed={collapsed}>
          {counts.epics.map((e) => <NavItem key={e.key} label={e.key + ' · ' + e.title} icon="layers" count={e.count}
            active={route.screen === 'list' && route.filter.kind === 'epic' && route.filter.key === e.key}
            onClick={() => go({ screen: 'list', filter: { kind: 'epic', key: e.key } })} />)}
        </Group>}
        {!settings && !!prKey && !!recentRows.length && <Group title={t.rail.recent} section="recent" icon="clock" collapsed={collapsed}>
          {recentRows.map((p) => <NavItem key={p.key} label={p.id + ' · ' + p.title} icon="pr" onClick={() => go({ screen: 'pr', key: p.key })} />)}
        </Group>}
      </div>
      <div className="snav-foot">
        {settings && account ? <ConnectionStatus account={account} collapsed={collapsed} /> : <>
          {(repo?.localPath || repos.some((r) => r.localPath)) && <WorktreeMenu repo={repo} repos={repos} detail={detail} collapsed={collapsed} demo={!!account?.demoMode} />}
          {account && <AccountMenu account={account} repos={repos} collapsed={collapsed} usage={data?.usage} />}
        </>}
      </div>
      {collapsed && tip && <span className="focus-tooltip" aria-hidden style={{ left: tip.left, top: tip.top }}>{tip.text}</span>}
    </nav>
  )
}

function SettingsRepo({ repo, active, rules }: { repo: RepoSettings; active: boolean; rules: boolean }) {
  const q = useRuleSuggestions(active ? repo.id : undefined)
  return <>
    <NavItem label={repo.slug} icon="repo" active={active && !rules} onClick={() => go({ screen: 'settings', repoId: repo.id })} />
    {active && <NavItem label={t.rules.title} count={q.data?.open || undefined} active={rules} sub onClick={() => go({ screen: 'rules', repoId: repo.id })} />}
  </>
}

function ConnectionStatus({ account, collapsed }: { account: AccountState; collapsed: boolean }) {
  const bits = [
    [t.settings.meterBitbucket, account.connections.bitbucket.configured],
    [t.settings.meterCursor, account.connections.cursor.configured],
    [t.settings.meterAtlassian, account.connections.atlassian.configured]
  ] as const
  const missing = bits.filter(([, configured]) => !configured)
  const label = !missing.length ? t.shell.allConnected : account.demoMode ? t.shell.demo : t.shell.missingConnections(missing.map(([name]) => name).join(', '))
  return (
    <Popover label={t.shell.connections} place={collapsed ? 'beside' : 'above'} className="snav-item nav-footer"
      trigger={<><Icon name="plug" /><span className={'snav-label' + (missing.length && !account.demoMode ? ' warn' : '')}>{label}</span></>}>
      {bits.map(([name, configured]) => <div className="pop-line" key={name}><span>{name}</span><span className={configured ? '' : 'warn'}>{configured ? t.settings.connected : t.settings.notConnected}</span></div>)}
      <div className="pop-line"><span>{t.shell.agent}</span><span>{t.agentVia[account.agent]}</span></div>
    </Popover>
  )
}

function AccountMenu({ account, repos, collapsed, usage }: {
  account: AccountState; repos: RepoSettings[]; collapsed: boolean; usage: PrListResult['usage'] | undefined
}) {
  const qc = useQueryClient()
  const { appearance } = useAppearance()
  const demo = useMutation({
    mutationFn: (on: boolean) => api.setDemoMode(on),
    onSuccess: (next) => {
      qc.setQueryData(keys.account, next)
      void qc.invalidateQueries()
      go(MY_PRS)
    }
  })
  const name = account.me.displayName
  return (
    <Popover label={t.shell.account} place={collapsed ? 'beside' : 'above'} className="snav-item nav-footer account-trigger"
      trigger={<><span className="who">{initials(name)}</span><span className="snav-label">{name}</span><Icon name="chevUD" /></>}>
      {(close) => {
        const link = (label: string, icon: IconName, route: Route, hint?: string | number) => (
          <button type="button" className="pop-link" onClick={() => { close(); go(route) }}>
            <Icon name={icon} /><span>{label}</span>{hint !== undefined && <small>{hint}</small>}
          </button>
        )
        return <>
          <div className="account-heading">
            <span className="who">{initials(name)}</span>
            <div><b>{name}</b><div className="quiet">{account.connections.bitbucket.workspace ?? (account.demoMode ? t.shell.demo : '')}</div></div>
          </div>
          <div className="pop-section">
            {link(t.rail.connections, 'plug', { screen: 'account' }, connections(account) + '/3')}
            {link(t.rail.modelsBudget, 'wallet', { screen: 'models' }, usage ? usd(usage.usd) : undefined)}
            {link(t.rail.companyRules, 'building', { screen: 'company-rules' })}
            {link(t.rail.repos, 'repo', repos[0] ? { screen: 'settings', repoId: repos[0].id } : { screen: 'add-repo' }, repos.length)}
            {link(t.selfCheck.rail, 'check', { screen: 'self-check' })}
          </div>
          <div className="pop-section">
            <div className="pop-line"><span>{t.appearance.themes[appearance.theme].name}</span>
              <div className="seg" role="radiogroup" aria-label={t.appearance.mode}>
                {(['light', 'dark', 'system'] as const).map((mode) => <button key={mode} type="button" role="radio" aria-checked={appearance.mode === mode}
                  className={appearance.mode === mode ? 'on' : ''} onClick={() => setAppearance({ ...appearance, mode }, api.setAppearance)}>{t.appearance.modes[mode]}</button>)}
              </div>
            </div>
            <div className="pop-line"><span>{t.language.title}</span>
              <div className="seg" role="radiogroup" aria-label={t.language.title}>
                {(['en', 'ru'] as const).map((lang) => <button key={lang} type="button" role="radio" aria-checked={language === lang}
                  className={language === lang ? 'on' : ''} title={t.language.names[lang]} onClick={() => language !== lang && void switchLanguage(lang, api.setLanguage)}>{lang.toUpperCase()}</button>)}
              </div>
            </div>
            {link(t.shell.allSettings, 'gear', { screen: 'account' }, '⌘,')}
          </div>
          <div className="pop-section">
            {link(t.shell.keys, 'key', { screen: 'shortcuts' }, '⌘/')}
            <div className="pop-line"><span>{t.shell.demo}</span><Switch on={account.demoMode} onChange={(on) => demo.mutate(on)} label={t.shell.demo} disabled={demo.isPending} /></div>
            {demo.error && <div className="bad" role="alert">{errorText(demo.error)}</div>}
          </div>
        </>
      }}
    </Popover>
  )
}

function WorktreeMenu({ repo, repos, detail, collapsed, demo }: {
  repo: RepoSettings | undefined; repos: RepoSettings[]; detail: PrDetail | undefined; collapsed: boolean; demo: boolean
}) {
  const [selection, select] = useState<{ repoId: string; path: string } | null>(null)
  const currentRepo = repos.find((r) => r.id === selection?.repoId) ?? (repo?.localPath ? repo : repos.find((r) => r.localPath))
  const repoId = currentRepo?.id ?? ''
  const q = useQuery({ queryKey: ['worktrees', repoId], enabled: !!repoId, queryFn: () => api.listWorktrees(repoId), staleTime: 15_000 })
  const list = q.data ?? []
  const worktree = list.find((w) => w.path === (selection?.path || detail?.worktreePath)) ?? list[0]
  const pr = detail?.row.repoId === repoId && !selection ? detail : undefined
  const expected = pr?.pr.headCommit
  const expectedPath = pr?.worktreePath
  const pending = !!expectedPath && expectedPath !== worktree?.path
  const path = pending ? expectedPath : worktree?.path
  const head = demo ? expected ?? worktree?.head : pending ? null : worktree?.head
  const branch = pending || (pr && !worktree?.branch) ? pr?.pr.sourceBranch : worktree?.branch
  const changed = demo && path ? 0 : pending ? null : worktree?.changed
  const status = changed == null ? '' : changed ? t.shell.changed(changed) : t.shell.clean
  const op = useMutation({
    mutationFn: async (target: 'cursor' | 'finder' | 'copy') => {
      if (!path) return false
      if (target === 'copy') return api.copyText(path)
      if (target === 'cursor' && pr && pending) await api.openInCursor(pr.row.key)
      else await api.openWorktree(repoId, path, target)
      return false
    },
    onSuccess: () => void q.refetch()
  })
  const otherRepos = repos.filter((r) => r.localPath && r.id !== repoId)
  const otherTrees = list.filter((w) => w.path !== path)
  return (
    <Popover label={t.shell.worktree} className="snav-item nav-footer worktree-trigger" place={collapsed ? 'beside' : 'above'}
      trigger={<><Icon name="branch" /><span className="snav-label">
        {currentRepo?.slug ?? t.shell.worktree} <small className="quiet">{status}</small>
        {(branch || head) && <small className="mono quiet">{[branch, head && sha7(head)].filter(Boolean).join(' · ')}</small>}
      </span></>}>
      <div className="worktree-pop">
        <b>{t.shell.worktree}{pr && ' · #' + pr.pr.id}</b>
        <dl>
          <dt>{t.shell.repository}</dt><dd>{currentRepo?.slug ?? '—'}</dd>
          <dt>{t.shell.branch}</dt><dd className="mono">{branch ?? (head ? t.shell.detached : '—')}</dd>
          <dt>{t.rail.head}</dt><dd><span className="mono">{head ? sha7(head) : '—'}</span>
            {head && expected && <span className="quiet"> · {head.startsWith(expected) ? t.shell.matches : t.shell.differs}</span>}</dd>
          <dt>{t.shell.changes}</dt><dd>{status || '—'}</dd>
          <dt>{t.shell.path}</dt><dd className="mono" title={path}>{path ? homeShort(path) : '—'}</dd>
        </dl>
        <div className="worktree-actions">
          <button type="button" className="btn" disabled={!path || op.isPending} onClick={() => op.mutate('cursor')}>{t.detail.openInCursor}</button>
          <button type="button" className="btn" disabled={!path || pending || op.isPending} onClick={() => op.mutate('finder')}>{t.shell.finder}</button>
          <button type="button" className="linkish" disabled={!path || op.isPending} onClick={() => op.mutate('copy')}>{op.data ? t.shell.copied : t.shell.copyPath}</button>
        </div>
        {(op.error || q.error) && <p className="bad" role="alert">{errorText(op.error ?? q.error)}</p>}
        {!!(otherTrees.length || otherRepos.length || selection) && <div className="pop-section">
          <small className="quiet">{t.shell.otherWorktrees}</small>
          {selection && <NavItem label={t.shell.worktree} icon="branch" onClick={() => { op.reset(); select(null) }} />}
          {otherTrees.map((w) => <NavItem key={w.path} label={w.branch ?? homeShort(w.path)} icon="branch"
            onClick={() => { op.reset(); select({ repoId, path: w.path }) }} />)}
          {otherRepos.map((r) => <NavItem key={r.id} label={r.slug} icon="repo" onClick={() => { op.reset(); select({ repoId: r.id, path: r.localPath }) }} />)}
        </div>}
      </div>
    </Popover>
  )
}

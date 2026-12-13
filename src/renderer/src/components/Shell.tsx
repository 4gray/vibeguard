import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useIsFetching, useMutation, useQueryClient } from '@tanstack/react-query'
import type { PrDetail, PrListResult } from '@shared/ipc'
import type { RepoSettings } from '@shared/types'
import { t } from '../i18n'
import { api, errorText, keys, useAccount, useAssess, useModels, usePrList, useRepos } from '../lib/api'
import { useLive } from '../lib/events'
import { thousands, usd } from '../lib/format'
import { go, useRoute } from '../lib/route'
import { type Density, type Sidebar, usePreference } from '../lib/shellPreferences'
import { setAppearance, useAppearance } from '../lib/theme'
import { AssessInbox } from './AssessNotices'
import { Icon, type IconName, SelectField } from './ui'
import { Popover } from './Popover'
import { CommandPalette, type Command } from './CommandPalette'
import { MY_PRS, ShellRail } from './ShellRail'

const SETTINGS = ['account', 'agent', 'models', 'company-rules', 'appearance', 'self-check', 'shortcuts', 'notifications', 'settings', 'rules', 'add-repo']

export function Utility({ icon, label, onClick, disabled, pressed }: {
  icon: IconName; label: string; onClick: () => void; disabled?: boolean; pressed?: boolean
}) {
  return (
    <button type="button" className="utility" title={label} aria-label={label} disabled={disabled} aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} />
    </button>
  )
}

export function Crumb({ parts }: { parts: { label: string; onClick?: () => void; bold?: boolean }[] }) {
  return (
    <div className="crumb">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && ' / '}
          {p.bold && <b>{p.label}</b>}
          {!p.bold && p.onClick && <button type="button" onClick={p.onClick}>{p.label}</button>}
          {!p.bold && !p.onClick && p.label}
        </span>
      ))}
    </div>
  )
}

export function Shell({ children, crumb, models, detail, chat, list }: {
  children: ReactNode
  crumb?: ReactNode
  models?: { review: string; chat: string }
  detail?: PrDetail | undefined
  chat?: { open: boolean; toggle: () => void }
  list?: PrListResult | undefined
}) {
  const route = useRoute()
  const settings = SETTINGS.includes(route.screen)
  const inPr = 'key' in route
  const [sidebar] = usePreference<Sidebar | null>('sidebar', null)
  const [override, setOverride] = usePreference<boolean | null>('sidebarOverride', null)
  const [density] = usePreference<Density>('density', 'comfortable')
  const collapsed = override ?? (sidebar === 'icons' || ((sidebar === 'auto' || sidebar === null) && inPr))
  const toggleSidebar = () => setOverride(!collapsed)
  const [palette, setPalette] = useState(false)
  const dialogTrigger = useRef<HTMLButtonElement>(null)
  const account = useAccount().data
  const mine = usePrList({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' })
  const repos = useRepos().data ?? []
  const repoId = 'repoId' in route ? route.repoId
    : route.screen === 'list' && route.filter.kind === 'repo' ? route.filter.repoId
    : 'key' in route ? route.key.split('#')[0] : undefined
  const repo = repos.find((r) => r.id === repoId) ?? repos[0]
  const data = list ?? mine.data
  const qc = useQueryClient()
  const assess = useAssess()
  const auto = useLive((s) => s.autoAssess)
  const { appearance, dark } = useAppearance()
  const light = appearance.mode === 'light' || (appearance.mode === 'system' && !dark)
  const changeTheme = () => setAppearance({ ...appearance, mode: light ? 'dark' : 'light' }, api.setAppearance)
  const openSettings = () => go({ screen: 'account' })
  const openShortcuts = () => go({ screen: 'shortcuts' })
  const commands: Command[] = [
    ...(data?.needsAssessment.length && !assess.isPending && !auto.running
      ? [{ label: t.list.assessChanged(data.needsAssessment.length), icon: 'refresh' as const, run: () => assess.mutate({ keys: data.needsAssessment }) }] : []),
    { label: t.shell.toggleSidebar, icon: 'sidebar', hint: '⌘\\', run: toggleSidebar },
    { label: light ? t.shell.switchDark : t.shell.switchLight, icon: 'contrast', hint: '⇧⌘L', run: changeTheme },
    { label: t.shell.allSettings, icon: 'gear', hint: '⌘,', run: openSettings },
    { label: t.shell.keys, icon: 'key', hint: '⌘/', run: openShortcuts },
    { label: t.rail.inbox, icon: 'inbox', run: () => go({ screen: 'inbox', status: 'now' }) },
    { label: t.rail.memory, icon: 'memory', run: () => go({ screen: 'memory', status: 'proposed' }) },
    { label: t.rail.appearance, icon: 'contrast', run: () => go({ screen: 'appearance' }) }
  ]

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || (!event.metaKey && !event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'k') setPalette(!palette)
      else if (palette) return
      else if (key === '\\') toggleSidebar()
      else if (key === 'l' && event.shiftKey) void changeTheme()
      else if (key === ',') openSettings()
      else if (key === '/') openShortcuts()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', keyDown)
    return () => window.removeEventListener('keydown', keyDown)
  })

  const activeModels = models ?? (repo && { review: repo.reviewModel, chat: repo.chatModel })
  const listFetching = useIsFetching({ queryKey: ['prs'] })
  const refresh = useMutation({
    mutationFn: () => api.listPrs({ state: 'OPEN', filter: route.screen === 'list' ? route.filter : MY_PRS.filter, sort: 'readiness', refresh: true }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['prs'] }); void qc.invalidateQueries({ queryKey: ['pr'] }); }
  })

  return (
    <div className={'shell' + (collapsed ? ' rail-small' : '') + (density === 'compact' ? ' compact' : '')}>
      <header className="top shell-top">
        <div className="top-start">
          {window.vibePlatform === 'darwin' && <div className="lights-space" />}
          <Utility icon="sidebar" label={collapsed ? t.shell.expandSidebar : t.shell.collapseSidebar} pressed={!collapsed} onClick={toggleSidebar} />
          <Utility icon="chevL" label={t.shell.back} disabled={!window.navigation.canGoBack} onClick={() => window.history.back()} />
          <Utility icon="chevR" label={t.shell.forward} disabled={!window.navigation.canGoForward} onClick={() => window.history.forward()} />
          {crumb ?? <Crumb parts={[{ label: t.list.titles.mine, bold: true }]} />}
        </div>
        <button type="button" ref={dialogTrigger} className="cmd" onClick={() => setPalette(true)}>
          <Icon name="search" /><span>{t.shell.search}</span><kbd>⌘K</kbd>
        </button>
        <div className="top-end">
          {account?.demoMode && <span className="shell-demo" title={t.account.demoHelp}><Icon name="flask" />{t.shell.demo}</span>}
          {repo && activeModels && (
            <ModelMenu repo={repo} active={activeModels} account={account} usage={data?.usage} />
          )}
          <AssessInbox />
          {chat && <Utility icon="panelR" label={t.shell.toggleChat} pressed={chat.open} onClick={chat.toggle} />}
        </div>
      </header>
      <ShellRail route={route} settings={settings} collapsed={collapsed} data={data} mine={mine.data} repos={repos} repo={repo} detail={detail}
        refresh={() => refresh.mutate()} refreshing={refresh.isPending || listFetching > 0} refreshError={refresh.error} />
      <div className="shell-content">{children}</div>
      {palette && <CommandPalette data={data} commands={commands} onClose={() => setPalette(false)} trigger={dialogTrigger} />}
    </div>
  )
}

function ModelMenu({ repo, active, account, usage }: {
  repo: RepoSettings
  active: { review: string; chat: string }
  account: ReturnType<typeof useAccount>['data']
  usage: PrListResult['usage'] | undefined
}) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const catalog = useModels(open).data ?? []
  const options = [...new Set([repo.reviewModel, repo.chatModel, ...catalog])].map((m) => ({ value: m, label: m }))
  const save = useMutation({
    mutationFn: async (patch: Partial<Pick<RepoSettings, 'reviewModel' | 'chatModel'>>) => {
      const current = (await api.getRepos()).find((item) => item.id === repo.id)
      if (!current) throw new Error(t.settings.noRepos)
      return api.saveRepo({ ...current, ...patch })
    },
    onSuccess: (next) => {
      qc.setQueryData<RepoSettings[]>(keys.repos, (old) => old?.map((r) => r.id === next.id ? next : r))
      void qc.invalidateQueries({ queryKey: ['pr'] })
    }
  })
  return (
    <Popover label={t.shell.models} className="model-trigger" onOpenChange={setOpen} trigger={<><Icon name="cpu" /><span>{active.review} · {active.chat}</span><Icon name="chev" /></>}>
      {(close) => <>
        <b>{repo.slug}</b>
        <fieldset className="model-fields" disabled={save.isPending}>
          <span>{t.modelsReview}</span><SelectField label={t.modelsReview} value={repo.reviewModel} options={options} onChange={(reviewModel) => save.mutate({ reviewModel })} />
          <span>{t.modelsChat}</span><SelectField label={t.modelsChat} value={repo.chatModel} options={options} onChange={(chatModel) => save.mutate({ chatModel })} />
        </fieldset>
        {account && <div className="pop-line"><span>{t.shell.agent}</span><span>{t.agentVia[account.agent]}</span></div>}
        {usage && <div className="pop-line"><span>{t.rail.today}</span><span>{thousands(usage.tokens)} {t.rail.tokensWord} · {usd(usage.usd)} / {usd(repo.dailyBudgetUsd)}</span></div>}
        {save.error && <div className="bad" role="alert">{errorText(save.error)}</div>}
        <button type="button" className="pop-link" onClick={() => { close(); go({ screen: 'models' }) }}><Icon name="wallet" />{t.rail.modelsBudget}</button>
      </>}
    </Popover>
  )
}

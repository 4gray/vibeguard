import { useLayoutEffect, useState } from 'react'
import { WelcomeTour } from './components/WelcomeTour'
import { WhatsNew } from './components/WhatsNew'
import { usePreference } from './lib/shellPreferences'
import { isNewRelease, notesForVersion } from './lib/releaseNotes'
import { useRoute } from './lib/route'
import { useVibeEvents } from './lib/events'
import { PrListScreen } from './screens/PrList'
import { PrDetailScreen } from './screens/PrDetail'
import { AddRepoScreen, RepoSettingsScreen } from './screens/Settings'
import { RuleSuggestionsScreen } from './screens/RuleSuggestions'
import { IntegrationsScreen } from './screens/Integrations'
import { AgentScreen } from './screens/Agent'
import { BudgetScreen } from './screens/Budget'
import { ChangeScreen } from './screens/Change'
import { LogScreen } from './screens/Log'
import { CompanyRulesScreen } from './screens/CompanyRules'
import { AppearanceScreen, ShortcutsScreen } from './screens/Appearance'
import { AssessToasts } from './components/AssessNotices'
import { RequirementsScreen } from './screens/Requirements'
import { InboxScreen } from './screens/Inbox'
import { MemoryScreen } from './screens/Memory'
import { MetricsScreen } from './screens/Metrics'
import { HealthScreen } from './screens/Health'
import { SelfCheckScreen } from './screens/SelfCheck'
import { NotificationsScreen } from './screens/Notifications'

export function App() {
  const [tourSeen, setTourSeen] = usePreference('welcomeTourSeen', false)
  const [replay, setReplay] = useState(false)
  const [lastVersion, setLastVersion] = usePreference<string | null>('whatsNewLastVersion', null)
  const version = window.vibeVersion
  const notes = version ? notesForVersion(version) : undefined
  const advanced = !!version && isNewRelease(version, lastVersion)
  const [whatsNewOpen, setWhatsNewOpen] = useState(() =>
    window.location.hash === '#/list/whats-new' || (tourSeen && advanced && !!notes)
  )

  useLayoutEffect(() => {
    if (version && advanced) setLastVersion(version)
    if (window.location.hash === '#/list/whats-new') window.history.replaceState(null, '', '#/list')
  }, [advanced, setLastVersion, version])
  useLayoutEffect(() => window.vibeEvents.on((event) => {
    if (event.type === 'open-whats-new') setWhatsNewOpen(true)
  }), [])

  const showTour = !tourSeen || replay
  const closeTour = () => {
    setTourSeen(true)
    setReplay(false)
  }
  return (
    <>
      <Screen onReplay={() => setReplay(true)} />
      <AssessToasts />
      {showTour ? <WelcomeTour onDismiss={closeTour} /> : whatsNewOpen && version && (
        <WhatsNew version={version} notes={notes} onDismiss={() => setWhatsNewOpen(false)} />
      )}
    </>
  )
}

function Screen({ onReplay }: { onReplay: () => void }) {
  const route = useRoute()
  useVibeEvents()
  switch (route.screen) {
    case 'list':
      return <PrListScreen key={JSON.stringify(route.filter)} filter={route.filter} />
    case 'pr':
      return <PrDetailScreen key={route.key} prKey={route.key} />
    case 'change':
      return <ChangeScreen key={route.id} prKey={route.key} id={route.id} />
    case 'log':
      return (
        <LogScreen
          key={`${route.key}|${route.pipelineId}`}
          prKey={route.key}
          pipelineId={route.pipelineId}
          stepId={route.stepId}
          {...(route.line ? { line: route.line } : {})}
          {...(route.lineEnd ? { lineEnd: route.lineEnd } : {})}
        />
      )
    case 'settings':
      return <RepoSettingsScreen repoId={route.repoId} showHealth={route.section === 'health'} />
    case 'metrics':
      return <MetricsScreen key={route.repoId} repoId={route.repoId} />
    case 'health':
      return <HealthScreen key={route.repoId} repoId={route.repoId} />
    case 'rules':
      return <RuleSuggestionsScreen key={`${route.repoId}|${route.id ?? ''}`} repoId={route.repoId} {...(route.id ? { id: route.id } : {})} />
    case 'add-repo':
      return <AddRepoScreen provider={route.provider} />
    case 'account':
      return <IntegrationsScreen tab={route.tab ?? 'github'} />
    case 'agent':
      return <AgentScreen />
    case 'models':
      return <BudgetScreen />
    case 'company-rules':
      return <CompanyRulesScreen />
    case 'appearance':
      return <AppearanceScreen onReplay={onReplay} />
    case 'self-check':
      return <SelfCheckScreen />
    case 'shortcuts':
      return <ShortcutsScreen />
    case 'notifications':
      return <NotificationsScreen />
    case 'imports':
      return <RequirementsScreen {...(route.id ? { id: route.id } : {})} {...(route.repoId ? { repoId: route.repoId } : {})} />
    case 'inbox':
      return <InboxScreen status={route.status} {...(route.id ? { id: route.id } : {})} />
    case 'memory':
      return <MemoryScreen status={route.status} {...(route.id ? { id: route.id } : {})} />
  }
}

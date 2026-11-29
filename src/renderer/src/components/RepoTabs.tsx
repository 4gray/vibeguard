import { t } from '../i18n'
import { go } from '../lib/route'
import { Icon } from './ui'

/** The repo's own tabs, under its name: pull requests and metrics. */
export function RepoTabs({ repoId, on, prs }: { repoId: string; on: 'prs' | 'health' | 'metrics' | 'settings'; prs?: number }) {
  return (
    <nav className="rtabs" aria-label={t.repoTabs.prs}>
      <button type="button" className={on === 'prs' ? 'on' : ''} aria-current={on === 'prs'} onClick={() => go({ screen: 'list', filter: { kind: 'repo', repoId } })}>
        {t.repoTabs.prs}
        {prs != null && <em>{prs}</em>}
      </button>
      <button type="button" className={on === 'health' ? 'on' : ''} aria-current={on === 'health'} onClick={() => go({ screen: 'health', repoId })}>
        {t.repoTabs.health}
      </button>
      <button type="button" className={on === 'metrics' ? 'on' : ''} aria-current={on === 'metrics'} onClick={() => go({ screen: 'metrics', repoId })}>
        {t.repoTabs.metrics}
      </button>
      <button type="button" className={on === 'settings' ? 'on' : ''} aria-current={on === 'settings'} onClick={() => go({ screen: 'settings', repoId })}>
        <Icon name="gear" />{t.settingsTitle}
      </button>
    </nav>
  )
}

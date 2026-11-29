import type { ReactNode } from 'react'
import { t } from '../i18n'
import { useAccount } from '../lib/api'
import { go } from '../lib/route'
import { initials } from '../lib/format'
import { AssessInbox } from './AssessNotices'
import { Icon } from './ui'

/** Top bar. The active models are always visible here. */
export function TitleBar({ center, models }: { center?: ReactNode; models?: { review: string; chat: string } }) {
  const account = useAccount().data
  const mac = window.vibePlatform === 'darwin'
  return (
    <header className="top">
      {mac && <div className="lights-space" />}
      <button type="button" className="word" onClick={() => go({ screen: 'list', filter: { kind: 'mine' } })}>
        {t.app}
      </button>
      {center}
      <div className="fill" />
      {account?.demoMode && (
        <button type="button" className="demo-tag" onClick={() => go({ screen: 'account' })} title={t.account.demoHelp}>
          {t.demoBadge}
        </button>
      )}
      {models && (
        <div className="model">
          {t.modelsReview} <b>{models.review}</b>
          <span className="sep">/</span>
          {t.modelsChat} <b>{models.chat}</b>
          {account && (
            <span className={account.agent === 'unavailable' ? 'via off' : 'via'} title={t.agentVia.help}>
              {t.agentVia[account.agent]}
            </span>
          )}
        </div>
      )}
      <AssessInbox />
      <button type="button" className="top-link" onClick={() => go({ screen: 'account' })}>
        <Icon name="gear" />
        {t.settingsTitle}
      </button>
      <button type="button" className="who" title={t.settingsTitle} onClick={() => go({ screen: 'account' })}>
        {initials(account?.me.displayName ?? '')}
      </button>
    </header>
  )
}

export function Crumb({ parts }: { parts: { label: string; onClick?: () => void; bold?: boolean }[] }) {
  return (
    <div className="crumb">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && ' / '}
          {p.bold ? (
            <b>{p.label}</b>
          ) : p.onClick ? (
            <button type="button" onClick={p.onClick}>
              {p.label}
            </button>
          ) : (
            p.label
          )}
        </span>
      ))}
    </div>
  )
}

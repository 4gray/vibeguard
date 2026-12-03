import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountState } from '@shared/types'
import { GitHubConnection } from './GitHub'
import { t } from '../i18n'
import { api, codeText, errorText, keys, useAccount } from '../lib/api'
import { go, integrationTabs, type IntegrationTab } from '../lib/route'
import { Crumb, Shell } from '../components/Shell'
import { LoadingStatus } from '../components/Skeleton'

const TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'

type ConnectionProps = { acc: AccountState; onAccount: (next: AccountState) => void }

export function IntegrationsScreen({ tab }: { tab: IntegrationTab }) {
  const account = useAccount()
  const [focusedTab, setFocusedTab] = useState<IntegrationTab>()
  const qc = useQueryClient()
  const onAccount = (next: AccountState) => {
    qc.setQueryData(keys.account, next)
    void qc.invalidateQueries()
  }
  const labels = { github: t.github.name, bitbucket: t.account.bitbucketTab, atlassian: t.account.atlassian }
  const acc = account.data

  return (
    <Shell crumb={<Crumb parts={[{ label: t.settingsTitle }, { label: t.account.title, bold: true }]} />}>
      <main className="main">
        <div className="form">
          <h1 id="integrations-title">{t.account.title}</h1>
          <div className="sub">{t.account.sub}</div>
          <div className="seg integration-tabs" role="tablist" aria-labelledby="integrations-title"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setFocusedTab(undefined)
            }}>
            {integrationTabs.map((id, index) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`integration-tab-${id}`}
                aria-controls={`integration-panel-${id}`}
                aria-selected={tab === id}
                tabIndex={(focusedTab ?? tab) === id ? 0 : -1}
                onFocus={() => setFocusedTab(id)}
                className={tab === id ? 'on' : undefined}
                onClick={() => { if (tab !== id) go({ screen: 'account', tab: id }) }}
                onKeyDown={(event) => {
                  const size = integrationTabs.length
                  let next: number
                  switch (event.key) {
                    case 'ArrowLeft':
                      next = (index + size - 1) % size
                      break
                    case 'ArrowRight':
                      next = (index + 1) % size
                      break
                    case 'Home':
                      next = 0
                      break
                    case 'End':
                      next = size - 1
                      break
                    default:
                      return
                  }
                  event.preventDefault()
                  event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                }}
              >
                {labels[id]}
              </button>
            ))}
          </div>
          {account.isPending && <LoadingStatus />}
          {account.isError && <p className="err" role="alert">{errorText(account.error)}</p>}
          {/* Keep drafts and GitHub's pending device sign-in alive when tabs change. */}
          {integrationTabs.map((id) => (
            <div key={id} role="tabpanel" className="integration-panel" tabIndex={0} hidden={tab !== id}
              id={`integration-panel-${id}`} aria-labelledby={`integration-tab-${id}`}>
              {acc && id === 'github' && <GitHubConnection account={acc} onAccount={onAccount} />}
              {acc && id === 'bitbucket' && <BitbucketConnection acc={acc} onAccount={onAccount} />}
              {acc && id === 'atlassian' && <AtlassianConnection acc={acc} onAccount={onAccount} />}
            </div>
          ))}
        </div>
      </main>
    </Shell>
  )
}

function BitbucketConnection({ acc, onAccount }: ConnectionProps) {
  const [email, setEmail] = useState(acc.connections.bitbucket.email ?? '')
  const [workspace, setWorkspace] = useState(acc.connections.bitbucket.workspace ?? '')
  const [token, setToken] = useState('')
  const [bbStatus, setBbStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const { bitbucket: bb, secureStorage: secure } = acc.connections
  const saveBb = useMutation({
    mutationFn: () => api.saveBitbucket({ email, token, workspace }),
    onSuccess: (a) => {
      setEmail(a.connections.bitbucket.email ?? '')
      setWorkspace(a.connections.bitbucket.workspace ?? '')
      setToken('')
      setBbStatus({ text: t.account.saved })
      onAccount(a)
    },
    onError: (e) => setBbStatus({ text: errorText(e), bad: true })
  })
  const testBb = useMutation({
    mutationFn: () => api.testBitbucket(),
    onSuccess: (r) =>
      setBbStatus(r.ok ? { text: t.account.testOk(r.user ?? '') } : { text: t.account.testFail(codeText(r.error ?? '')), bad: true })
  })
  const clear = useMutation({
    mutationFn: () => api.clearConnection('bitbucket'),
    onSuccess: (next) => {
      setBbStatus({ text: '' })
      onAccount(next)
    }
  })
  return (
    <section className="sect">
      <h2>{t.account.bitbucket}</h2>
      <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
        {t.account.bitbucketHelp}{' '}
        <button type="button" className="linkish" onClick={() => void api.openExternal(TOKEN_URL)}>
          {t.account.createToken}
        </button>
      </div>
      <div className="conn-line" role="status">
        <b>{bb.configured ? t.account.connected : t.account.notConnected}</b>
      </div>
      {!secure && <p className="bad" role="alert">{t.account.secureOff}</p>}
      <div className="grid2">
        <div className="field">
          <label htmlFor="email">{t.account.email}</label>
          <div className="input">
            <input id="email" disabled={saveBb.isPending} type="email" value={email} onChange={(e) => setEmail(e.target.value)} spellCheck={false} autoComplete="off" />
          </div>
        </div>
        <div className="field">
          <label htmlFor="bbws">{t.account.workspace}</label>
          <div className="input mono">
            <input id="bbws" disabled={saveBb.isPending} value={workspace} onChange={(e) => setWorkspace(e.target.value)} spellCheck={false} />
          </div>
        </div>
        <div className="field" style={{ gridColumn: '1 / 3' }}>
          <label htmlFor="token">{t.account.token}</label>
          <div className="input mono">
            <input
              id="token"
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={bb.configured ? t.account.tokenSaved : ''}
              autoComplete="off"
              disabled={!secure || saveBb.isPending}
            />
          </div>
        </div>
      </div>
      <div className="row-actions">
        <button
          type="button"
          className="btn primary"
          disabled={!secure || !email.trim() || (!token && !bb.configured) || saveBb.isPending}
          onClick={() => saveBb.mutate()}
        >
          {t.account.save}
        </button>
        <button type="button" className="btn" disabled={!bb.configured || testBb.isPending} onClick={() => testBb.mutate()}>
          {t.account.test}
        </button>
        {bb.configured && (
          <button type="button" className="btn ghost" disabled={clear.isPending} onClick={() => clear.mutate()}>
            {t.account.disconnect}
          </button>
        )}
        <span className={`status${bbStatus.bad ? ' bad' : ''}`} role="status">
          {bbStatus.text}
        </span>
      </div>
      {clear.error && <p className="err" role="alert">{errorText(clear.error)}</p>}
    </section>
  )
}

function AtlassianConnection({ acc, onAccount }: ConnectionProps) {
  const atl = acc.connections.atlassian
  const [site, setSite] = useState(atl.site ?? '')
  const [atlEmailDraft, setAtlEmail] = useState<string>()
  const atlEmail = atlEmailDraft ?? atl.email ?? acc.connections.bitbucket.email ?? ''
  const [atlToken, setAtlToken] = useState('')
  const [atlStatus, setAtlStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const secure = acc.connections.secureStorage
  const clear = useMutation({
    mutationFn: () => api.clearConnection('atlassian'),
    onSuccess: (next) => {
      setAtlStatus({ text: '' })
      onAccount(next)
    }
  })
  const saveAtl = useMutation({
    mutationFn: () => api.saveAtlassian({ site, email: atlEmail, token: atlToken }),
    onSuccess: (a) => {
      setSite(a.connections.atlassian.site ?? '')
      setAtlEmail(undefined)
      setAtlToken('')
      setAtlStatus({ text: t.account.saved })
      onAccount(a)
    },
    onError: (e) => setAtlStatus({ text: errorText(e), bad: true })
  })
  const testAtl = useMutation({
    mutationFn: () => api.testAtlassian(),
    onSuccess: (r) =>
      setAtlStatus(r.ok ? { text: t.account.testOk(r.user ?? '') } : { text: t.account.testFail(codeText(r.error ?? '')), bad: true })
  })
  return (
    <section className="sect">
      <h2>{t.account.atlassian}</h2>
      <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
        {t.account.atlassianHelp}{' '}
        <button type="button" className="linkish" onClick={() => void api.openExternal(TOKEN_URL)}>
          {t.account.createToken}
        </button>
        {acc.demoMode && <> {t.account.atlassianDemo}</>}
      </div>
      <div className="conn-line" role="status">
        <b>{atl.configured ? t.account.connected : t.account.notConnected}</b>
      </div>
      {!secure && <p className="bad" role="alert">{t.account.secureOff}</p>}
      <div className="grid2">
        <div className="field">
          <label htmlFor="atlsite">{t.account.site}</label>
          <div className="input mono">
            <input id="atlsite" disabled={saveAtl.isPending} value={site} onChange={(e) => setSite(e.target.value)} placeholder={t.account.sitePlaceholder} spellCheck={false} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="atlemail">{t.account.email}</label>
          <div className="input">
            <input id="atlemail" disabled={saveAtl.isPending} type="email" value={atlEmail} onChange={(e) => setAtlEmail(e.target.value)} spellCheck={false} autoComplete="off" />
          </div>
        </div>
        <div className="field" style={{ gridColumn: '1 / 3' }}>
          <label htmlFor="atltoken">{t.account.token}</label>
          <div className="input mono">
            <input
              id="atltoken"
              type="password"
              value={atlToken}
              onChange={(e) => setAtlToken(e.target.value)}
              placeholder={atl.configured ? t.account.tokenSaved : ''}
              autoComplete="off"
              disabled={!secure || saveAtl.isPending}
            />
          </div>
        </div>
      </div>
      <div className="row-actions">
        <button
          type="button"
          className="btn primary"
          disabled={!secure || !site.trim() || !atlEmail.trim() || (!atlToken && !atl.configured) || saveAtl.isPending}
          onClick={() => saveAtl.mutate()}
        >
          {t.account.save}
        </button>
        <button type="button" className="btn" disabled={!atl.configured || testAtl.isPending} onClick={() => testAtl.mutate()}>
          {t.account.test}
        </button>
        {atl.configured && (
          <button type="button" className="btn ghost" disabled={clear.isPending} onClick={() => clear.mutate()}>
            {t.account.disconnect}
          </button>
        )}
        <span className={`status${atlStatus.bad ? ' bad' : ''}`} role="status">
          {atlStatus.text}
        </span>
      </div>
      {clear.error && <p className="err" role="alert">{errorText(clear.error)}</p>}
    </section>
  )
}

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { AccountState } from '@shared/types'
import { t } from '../i18n'
import { api, errorText, keys, useAccount } from '../lib/api'
import { Crumb, TitleBar } from '../components/TitleBar'
import { Switch } from '../components/ui'
import { SettingsRail } from './Settings'

const TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'

export function AccountScreen() {
  const acc = useAccount().data
  return (
    <div className="screen">
      <TitleBar center={<Crumb parts={[{ label: t.settingsTitle }, { label: t.account.title, bold: true }]} />} />
      <SettingsRail current="account" />
      <main className="main">
        {acc && <AccountForm key={`${acc.connections.bitbucket.email ?? ''}|${acc.connections.bitbucket.workspace ?? ''}`} acc={acc} />}
      </main>
    </div>
  )
}

function AccountForm({ acc }: { acc: AccountState }) {
  const qc = useQueryClient()
  const onAccount = (next: AccountState) => {
    qc.setQueryData(keys.account, next)
    void qc.invalidateQueries()
  }
  const [email, setEmail] = useState(acc.connections.bitbucket.email ?? '')
  const [workspace, setWorkspace] = useState(acc.connections.bitbucket.workspace ?? '')
  const [token, setToken] = useState('')
  const [cursorKey, setCursorKey] = useState('')
  const [bbStatus, setBbStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const [cursorStatus, setCursorStatus] = useState('')

  const demo = useMutation({ mutationFn: (on: boolean) => api.setDemoMode(on), onSuccess: onAccount })
  const saveBb = useMutation({
    mutationFn: () => api.saveBitbucket({ email, token, workspace }),
    onSuccess: (a) => {
      setToken('')
      setBbStatus({ text: t.account.saved })
      onAccount(a)
    },
    onError: (e) => setBbStatus({ text: errorText(e), bad: true })
  })
  const test = useMutation({
    mutationFn: () => api.testBitbucket(),
    onSuccess: (r) =>
      setBbStatus(r.ok ? { text: t.account.testOk(r.user ?? '') } : { text: t.account.testFail(r.error ?? ''), bad: true })
  })
  const clear = useMutation({ mutationFn: (k: 'bitbucket' | 'cursor') => api.clearConnection(k), onSuccess: onAccount })
  const saveCursor = useMutation({
    mutationFn: () => api.saveCursorKey(cursorKey),
    onSuccess: (a) => {
      setCursorKey('')
      setCursorStatus(t.account.saved)
      onAccount(a)
    },
    onError: (e) => setCursorStatus(errorText(e))
  })
  const secure = acc.connections.secureStorage
  const bb = acc.connections.bitbucket

  return (
    <div className="form">
      <h1>{t.account.title}</h1>
      <div className="sub">{t.account.sub}</div>

      <div className="sect">
        <div className="toggle-line">
          <Switch on={acc.demoMode} label={t.account.demo} onChange={(v) => demo.mutate(v)} disabled={demo.isPending} />
          <div>
            <h2 style={{ margin: 0 }}>{t.account.demo}</h2>
            <div className="help">{t.account.demoHelp}</div>
          </div>
        </div>
      </div>

      <div className="sect">
        <h2>{t.account.bitbucket}</h2>
        <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
          {t.account.bitbucketHelp}{' '}
          <button type="button" className="linkish" onClick={() => void api.openExternal(TOKEN_URL)}>
            {t.account.createToken}
          </button>
        </div>
        {!secure && <div className="errline" style={{ margin: '0 0 12px' }}>{t.account.secureOff}</div>}
        <div className="grid2">
          <div className="field">
            <label htmlFor="email">{t.account.email}</label>
            <div className="input">
              <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} spellCheck={false} autoComplete="off" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="bbws">{t.account.workspace}</label>
            <div className="input mono">
              <input id="bbws" value={workspace} onChange={(e) => setWorkspace(e.target.value)} spellCheck={false} />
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
                disabled={!secure}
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
          <button type="button" className="btn" disabled={!bb.configured || test.isPending} onClick={() => test.mutate()}>
            {t.account.test}
          </button>
          {bb.configured && (
            <button type="button" className="btn ghost" onClick={() => clear.mutate('bitbucket')}>
              {t.account.disconnect}
            </button>
          )}
          <span className={`status${bbStatus.bad ? ' bad' : ''}`} role="status">
            {bbStatus.text}
          </span>
        </div>
      </div>

      <div className="sect">
        <h2>{t.account.cursor}</h2>
        <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
          {t.account.cursorHelp}
        </div>
        <div className="grid2">
          <div className="field">
            <label htmlFor="ckey">{t.account.cursorKey}</label>
            <div className="input mono">
              <input
                id="ckey"
                type="password"
                value={cursorKey}
                onChange={(e) => setCursorKey(e.target.value)}
                placeholder={acc.connections.cursor.configured ? t.account.tokenSaved : ''}
                autoComplete="off"
                disabled={!secure}
              />
            </div>
          </div>
        </div>
        <div className="row-actions">
          <button type="button" className="btn primary" disabled={!secure || !cursorKey.trim() || saveCursor.isPending} onClick={() => saveCursor.mutate()}>
            {t.account.save}
          </button>
          {acc.connections.cursor.configured && (
            <button type="button" className="btn ghost" onClick={() => clear.mutate('cursor')}>
              {t.account.disconnect}
            </button>
          )}
          <span className="status" role="status">
            {cursorStatus}
          </span>
        </div>
      </div>
    </div>
  )
}

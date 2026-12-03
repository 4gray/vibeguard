import { GitHubConnection } from './GitHub'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AccountState } from '@shared/types'
import { t } from '../i18n'
import { api, codeText, errorText, keys, useAccount } from '../lib/api'
import { clearLoginUrl, useLive } from '../lib/events'
import { longDate } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
import { SelectField, Switch } from '../components/ui'

const TOKEN_URL = 'https://id.atlassian.com/manage-profile/security/api-tokens'

export function AccountScreen() {
  const acc = useAccount().data
  return (
    <Shell crumb={<Crumb parts={[{ label: t.settingsTitle }, { label: t.account.title, bold: true }]} />}>
      <main className="main">
        {acc && <AccountForm key={`${acc.connections.bitbucket.email ?? ''}|${acc.connections.bitbucket.workspace ?? ''}`} acc={acc} />}
      </main>
    </Shell>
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
  const [cursorStatus, setCursorStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const atl = acc.connections.atlassian
  const [site, setSite] = useState(atl.site ?? '')
  const [atlEmail, setAtlEmail] = useState(atl.email ?? acc.connections.bitbucket.email ?? '')
  const [atlToken, setAtlToken] = useState('')
  const [atlStatus, setAtlStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const captureConfig = useQuery({ queryKey: ['cursor-capture-config'], queryFn: () => api.getCursorCaptureConfig() })
  const copyCapture = useMutation({
    mutationFn: (config: string) => navigator.clipboard.writeText(config)
  })
  const loginUrl = useLive((s) => s.loginUrl)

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
  const clear = useMutation({ mutationFn: (k: 'bitbucket' | 'cursor' | 'atlassian') => api.clearConnection(k), onSuccess: onAccount })
  const saveAtl = useMutation({
    mutationFn: () => api.saveAtlassian({ site, email: atlEmail, token: atlToken }),
    onSuccess: (a) => {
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
  const saveCursor = useMutation({
    mutationFn: () => api.saveCursorKey(cursorKey),
    onSuccess: (a) => {
      setCursorKey('')
      setCursorStatus({ text: t.account.saved })
      onAccount(a)
    },
    onError: (e) => setCursorStatus({ text: errorText(e), bad: true })
  })
  const login = useMutation({
    mutationFn: () => {
      clearLoginUrl()
      setCursorStatus({ text: '' })
      return api.cursorLogin()
    },
    onSettled: () => clearLoginUrl(),
    onSuccess: (a) => {
      setCursorStatus({ text: t.account.saved })
      onAccount(a)
    },
    onError: (e) => setCursorStatus({ text: errorText(e), bad: true })
  })
  const testCursor = useMutation({
    mutationFn: () => api.testCursor(),
    onSuccess: (r) =>
      setCursorStatus(
        r.ok ? { text: t.account.cursorTestOk(r.user ?? '', r.models ?? 0) } : { text: t.account.testFail(codeText(r.error ?? '')), bad: true }
      )
  })
  const demoCursor = useMutation({ mutationFn: (on: boolean) => api.setDemoWithCursor(on), onSuccess: onAccount })
  const agent = useMutation({ mutationFn: (id: AccountState['selectedAgent']) => api.setAgent(id), onSuccess: onAccount })
  const cur = acc.connections.cursor
  const secure = acc.connections.secureStorage
  const bb = acc.connections.bitbucket
  const githubAvailable = acc.connections.github?.available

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

      <GitHubConnection account={acc} onAccount={onAccount} />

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
            className="btn"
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
        <h2>{t.account.agentTitle}</h2>
        <div className="field">
          <SelectField label={t.account.agentTitle} value={acc.selectedAgent}
            options={[{ value: 'cursor', label: t.account.cursor }, { value: 'codex', label: t.account.codex }]}
            disabled={agent.isPending}
            onChange={(value) => agent.mutate(value === 'codex' ? 'codex' : 'cursor')} />
          <div className="help">{t.account.agentHelp}</div>
        </div>
        {agent.error && <p className="err" role="alert">{errorText(agent.error)}</p>}
      </div>
      {acc.selectedAgent === 'codex' && <CodexConnection acc={acc} onAccount={onAccount} />}
      {acc.selectedAgent === 'cursor' && <div className="sect">
        <h2>{t.account.cursor}</h2>
        <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
          {t.account.cursorHelp}
        </div>
        {cur.configured && (
          <div className="conn-line">
            <b>{cur.via ? t.account.cursorVia[cur.via] : t.account.cursorVia.key}</b>
            {cur.email && <span>{cur.email}</span>}
            {cur.expiresAt && <span className="quiet">{t.account.cursorExpires(longDate(cur.expiresAt))}</span>}
          </div>
        )}
        <div className="row-actions" style={{ marginTop: 0 }}>
          {login.isPending ? (
            <>
              <span className="waiting">{t.account.cursorLoginWaiting}</span>
              <button type="button" className="btn ghost" onClick={() => void api.cursorLoginCancel()}>
                {t.account.cursorCancel}
              </button>
            </>
          ) : (
            <button type="button" className={cur.configured || githubAvailable ? 'btn' : 'btn primary'} disabled={!secure} onClick={() => login.mutate()}>
              {t.account.cursorLogin}
            </button>
          )}
          <button type="button" className="btn" disabled={!cur.configured || testCursor.isPending || login.isPending} onClick={() => testCursor.mutate()}>
            {t.account.test}
          </button>
          {cur.configured && !login.isPending && (
            <button type="button" className="btn ghost" onClick={() => clear.mutate('cursor')}>
              {t.account.disconnect}
            </button>
          )}
          <span className={`status${cursorStatus.bad ? ' bad' : ''}`} role="status">
            {cursorStatus.text}
          </span>
        </div>
        {login.isPending && loginUrl && (
          <div className="help">
            {t.account.cursorLoginLink}{' '}
            <button type="button" className="linkish mono" onClick={() => void api.openExternal(loginUrl)}>
              {loginUrl.replace(/^https:\/\//, '').slice(0, 48)}…
            </button>
          </div>
        )}
        <div className="help" style={{ marginTop: 18, marginBottom: 6 }}>
          {t.account.cursorOr}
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
                placeholder={cur.configured ? t.account.tokenSaved : ''}
                autoComplete="off"
                disabled={!secure}
              />
            </div>
          </div>
          <div className="field field-act">
            <button type="button" className="btn" disabled={!secure || !cursorKey.trim() || saveCursor.isPending} onClick={() => saveCursor.mutate()}>
              {t.account.save}
            </button>
          </div>
        </div>
        {acc.demoMode && (
          <div className="toggle-line" style={{ marginTop: 20 }}>
            <Switch
              on={acc.demoWithCursor}
              label={t.account.demoWithCursor}
              onChange={(v) => demoCursor.mutate(v)}
              disabled={!cur.configured || demoCursor.isPending}
            />
            <div>
              <b>{t.account.demoWithCursor}</b>
              <div className="help">{t.account.demoWithCursorHelp}</div>
            </div>
          </div>
        )}
      </div>}

      {captureConfig.data && (
        <div className="sect">
          <h2>{t.requirements.cursorTitle}</h2>
          <p className="help">{t.requirements.cursorHelp}</p>
          {acc.demoMode && <p className="help">{t.requirements.cursorDemo}</p>}
          <button type="button" className="btn" disabled={copyCapture.isPending} onClick={() => copyCapture.mutate(captureConfig.data!)}>{t.requirements.cursorCopy}</button>
          {copyCapture.isSuccess && <p role="status">{t.requirements.cursorCopied}</p>}
          {copyCapture.error && <p className="err" role="alert">{errorText(copyCapture.error)}</p>}
        </div>
      )}

      <div className="sect">
        <h2>{t.account.atlassian}</h2>
        <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
          {t.account.atlassianHelp}{' '}
          <button type="button" className="linkish" onClick={() => void api.openExternal(TOKEN_URL)}>
            {t.account.createToken}
          </button>
          {acc.demoMode && <> {t.account.atlassianDemo}</>}
        </div>
        <div className="grid2">
          <div className="field">
            <label htmlFor="atlsite">{t.account.site}</label>
            <div className="input mono">
              <input id="atlsite" value={site} onChange={(e) => setSite(e.target.value)} placeholder={t.account.sitePlaceholder} spellCheck={false} />
            </div>
          </div>
          <div className="field">
            <label htmlFor="atlemail">{t.account.email}</label>
            <div className="input">
              <input id="atlemail" type="email" value={atlEmail} onChange={(e) => setAtlEmail(e.target.value)} spellCheck={false} autoComplete="off" />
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
                disabled={!secure}
              />
            </div>
          </div>
        </div>
        <div className="row-actions">
          <button
            type="button"
            className="btn"
            disabled={!secure || !site.trim() || !atlEmail.trim() || (!atlToken && !atl.configured) || saveAtl.isPending}
            onClick={() => saveAtl.mutate()}
          >
            {t.account.save}
          </button>
          <button type="button" className="btn" disabled={!atl.configured || testAtl.isPending} onClick={() => testAtl.mutate()}>
            {t.account.test}
          </button>
          {atl.configured && (
            <button type="button" className="btn ghost" onClick={() => clear.mutate('atlassian')}>
              {t.account.disconnect}
            </button>
          )}
          <span className={`status${atlStatus.bad ? ' bad' : ''}`} role="status">
            {atlStatus.text}
          </span>
        </div>
      </div>
    </div>
  )
}


function CodexConnection({ acc, onAccount }: { acc: AccountState; onAccount: (a: AccountState) => void }) {
  const login = useMutation({ mutationFn: () => api.codexLogin(), onSuccess: onAccount })
  const refresh = useMutation({ mutationFn: () => api.getAccount(), onSuccess: (a) => { login.reset(); onAccount(a) } })
  const demo = useMutation({ mutationFn: (on: boolean) => api.setDemoWithCodex(on), onSuccess: onAccount })
  const connection = acc.connections.codex
  const status = connection?.status ?? 'unavailable'
  const connected = status === 'connected'
  const error = login.error ?? refresh.error ?? demo.error

  return (
    <div className="sect">
      <h2>{t.account.codex}</h2>
      <p className="help">{t.account.codexHelp}</p>
      <div className="conn-line" role="status">
        <b className={connected ? undefined : 'warn'}>{t.account.codexStatus[status]}</b>
        {connection?.email && <span>{connection.email}</span>}
      </div>
      <div className="row-actions">
        {login.isPending ? <>
          <span className="waiting">{t.account.cursorLoginWaiting}</span>
          <button type="button" className="btn ghost" onClick={() => void api.codexLoginCancel()}>{t.account.cursorCancel}</button>
        </> : <>
          {status === 'signed-out' && <button type="button" className="btn" onClick={() => login.mutate()}>
            {t.account.codexLogin}
          </button>}
          <button type="button" className="btn" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
            {t.account.codexRefresh}
          </button>
        </>}
      </div>
      {error && <p className="err" role="alert">{errorText(error)}</p>}
      {acc.demoMode && <div className="toggle-line" style={{ marginTop: 20 }}>
        <Switch on={acc.demoWithCodex} label={t.account.codexDemo} onChange={(value) => demo.mutate(value)}
          disabled={!connected || demo.isPending} />
        <div><b>{t.account.codexDemo}</b><div className="help">{t.account.codexDemoHelp}</div></div>
      </div>}
    </div>
  )
}

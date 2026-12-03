import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AccountState } from '@shared/types'
import { t } from '../i18n'
import { api, codeText, errorText, keys, useAccount } from '../lib/api'
import { clearLoginUrl, useLive } from '../lib/events'
import { longDate } from '../lib/format'
import { href } from '../lib/route'
import { Crumb, Shell } from '../components/Shell'
import { SelectField, Switch } from '../components/ui'
import { LoadingStatus } from '../components/Skeleton'

type AgentProps = { acc: AccountState; onAccount: (next: AccountState) => void }

export function AgentScreen() {
  const account = useAccount()
  const qc = useQueryClient()
  const onAccount = (next: AccountState) => {
    qc.setQueryData(keys.account, next)
    void qc.invalidateQueries()
  }
  const agent = useMutation({ mutationFn: (id: AccountState['selectedAgent']) => api.setAgent(id), onSuccess: onAccount })
  const acc = account.data
  return (
    <Shell crumb={<Crumb parts={[{ label: t.settingsTitle }, { label: t.account.agentPage, bold: true }]} />}>
      <main className="main">
        <div className="form">
          <h1>{t.account.agentPage}</h1>
          <div className="sub">
            {t.account.agentHelp}{' '}
            <a className="linkish" href={href({ screen: 'models' })}>{t.budget.title}</a>
          </div>
          {account.isPending && <LoadingStatus />}
          {account.isError && <p className="err" role="alert">{errorText(account.error)}</p>}
          {acc && <>
            <section className="sect">
              <div className="field agent-provider">
                <label htmlFor="agent-provider">{t.account.agentTitle}</label>
                <SelectField id="agent-provider" label={t.account.agentTitle} value={acc.selectedAgent}
                  options={[{ value: 'cursor', label: t.account.cursor }, { value: 'codex', label: t.account.codex }]}
                  disabled={agent.isPending} onChange={(value) => agent.mutate(value)} />
              </div>
              {agent.error && <p className="err" role="alert">{errorText(agent.error)}</p>}
            </section>
            <CursorConnection acc={acc} onAccount={onAccount} />
            <CodexConnection acc={acc} onAccount={onAccount} />
            <DemoAgent acc={acc} onAccount={onAccount} />
            <CursorCapture demoMode={acc.demoMode} />
          </>}
        </div>
      </main>
    </Shell>
  )
}

function DemoAgent({ acc, onAccount }: AgentProps) {
  const codex = acc.selectedAgent === 'codex'
  const connected = codex ? acc.connections.codex?.status === 'connected' : acc.connections.cursor.configured
  const demo = useMutation({
    mutationFn: ({ on, provider }: { on: boolean; provider: AccountState['selectedAgent'] }) =>
      provider === 'codex' ? api.setDemoWithCodex(on) : api.setDemoWithCursor(on),
    onSuccess: onAccount
  })
  const label = codex ? t.account.codexDemo : t.account.demoWithCursor
  return (
    <section className="sect">
      <div className="toggle-line">
        <Switch on={codex ? acc.demoWithCodex : acc.demoWithCursor} label={label}
          onChange={(on) => demo.mutate({ on, provider: acc.selectedAgent })}
          disabled={!acc.demoMode || !connected || demo.isPending} />
        <div>
          <b>{label}</b>
          <div className="help">
            {acc.demoMode ? (codex ? t.account.codexDemoHelp : t.account.demoWithCursorHelp) : t.account.enableDemo}
          </div>
        </div>
      </div>
      {demo.error && <p className="err" role="alert">{errorText(demo.error)}</p>}
    </section>
  )
}

function CursorConnection({ acc, onAccount }: AgentProps) {
  const [cursorKey, setCursorKey] = useState('')
  const [cursorStatus, setCursorStatus] = useState<{ text: string; bad?: boolean }>({ text: '' })
  const loginUrl = useLive((s) => s.loginUrl)
  const clear = useMutation({
    mutationFn: () => api.clearConnection('cursor'),
    onSuccess: (next) => {
      setCursorStatus({ text: '' })
      onAccount(next)
    }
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
  const { cursor: cur, secureStorage: secure } = acc.connections

  return (
    <section className="sect" hidden={acc.selectedAgent !== 'cursor'}>
      <h2>{t.account.cursor}</h2>
      <div className="help" style={{ marginTop: -4, marginBottom: 12 }}>
        {t.account.cursorHelp}
      </div>
      <div className="conn-line" role="status">
        <b>{cur.configured ? t.account.connected : t.account.notConnected}</b>
        {cur.configured && <span>{t.account.cursorVia[cur.via ?? 'key']}</span>}
        {cur.email && <span>{cur.email}</span>}
        {cur.expiresAt && <span className="quiet">{t.account.cursorExpires(longDate(cur.expiresAt))}</span>}
      </div>
      {!secure && <p className="bad" role="alert">{t.account.secureOff}</p>}
      <div className="row-actions" style={{ marginTop: 0 }}>
        {login.isPending ? (
          <>
            <span className="waiting">{t.account.cursorLoginWaiting}</span>
            <button type="button" className="btn ghost" onClick={() => void api.cursorLoginCancel()}>
              {t.account.cursorCancel}
            </button>
          </>
        ) : (
          <button type="button" className={cur.configured ? 'btn' : 'btn primary'} disabled={!secure} onClick={() => login.mutate()}>
            {t.account.cursorLogin}
          </button>
        )}
        <button type="button" className="btn" disabled={!cur.configured || testCursor.isPending || login.isPending} onClick={() => testCursor.mutate()}>
          {t.account.test}
        </button>
        {cur.configured && !login.isPending && (
          <button type="button" className="btn ghost" disabled={clear.isPending} onClick={() => clear.mutate()}>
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
      {clear.error && <p className="err" role="alert">{errorText(clear.error)}</p>}
    </section>
  )
}

function CodexConnection({ acc, onAccount }: AgentProps) {
  const login = useMutation({ mutationFn: () => api.codexLogin(), onSuccess: onAccount })
  const refresh = useMutation({ mutationFn: () => api.getAccount(), onSuccess: (a) => { login.reset(); onAccount(a) } })
  const connection = acc.connections.codex
  const status = connection?.status ?? 'unavailable'
  const connected = status === 'connected'
  const error = login.error ?? refresh.error

  return (
    <section className="sect" hidden={acc.selectedAgent !== 'codex'}>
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
          {status === 'signed-out' && <button type="button" className="btn primary" onClick={() => login.mutate()}>
            {t.account.codexLogin}
          </button>}
          <button type="button" className="btn" disabled={refresh.isPending} onClick={() => refresh.mutate()}>
            {t.account.codexRefresh}
          </button>
        </>}
      </div>
      {error && <p className="err" role="alert">{errorText(error)}</p>}
    </section>
  )
}

function CursorCapture({ demoMode }: { demoMode: boolean }) {
  const { data: config } = useQuery({ queryKey: ['cursor-capture-config'], queryFn: () => api.getCursorCaptureConfig() })
  const copyCapture = useMutation({ mutationFn: (value: string) => navigator.clipboard.writeText(value) })
  if (!config) return null
  return (
    <div className="sect">
      <h2>{t.requirements.cursorTitle}</h2>
      <p className="help">{t.requirements.cursorHelp}</p>
      {demoMode && <p className="help">{t.requirements.cursorDemo}</p>}
      <button type="button" className="btn" disabled={copyCapture.isPending} onClick={() => copyCapture.mutate(config)}>{t.requirements.cursorCopy}</button>
      {copyCapture.isSuccess && <p role="status">{t.requirements.cursorCopied}</p>}
      {copyCapture.error && <p className="err" role="alert">{errorText(copyCapture.error)}</p>}
    </div>
  )
}

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { AccountState, GitHubDeviceCode, RepoSettings } from '@shared/types'
import { githubRepoId } from '@shared/domain/repoIdentity'
import { Icon, SelectField } from '../components/ui'
import { LoadingStatus } from '../components/Skeleton'
import { t } from '../i18n'
import { api, errorText, keys, useRepos } from '../lib/api'
import { homeShort } from '../lib/format'
import { go } from '../lib/route'

export function GitHubConnection({ account, onAccount }: { account: AccountState; onAccount: (a: AccountState) => void }) {
  const [device, setDevice] = useState<GitHubDeviceCode | null>(null)
  const [copied, setCopied] = useState(false)
  const g = t.github
  const github = account.connections.github
  const finish = useMutation({
    mutationFn: () => api.finishGitHubLogin(),
    onSettled: () => setDevice(null),
    onSuccess: onAccount
  })
  const start = useMutation({
    mutationFn: () => api.startGitHubLogin(),
    onMutate: () => {
      finish.reset()
      setCopied(false)
    },
    onSuccess: (value) => {
      setDevice(value)
      finish.mutate()
    }
  })
  const browser = useMutation({ mutationFn: () => api.openGitHubDevicePage() })
  const copy = useMutation({
    mutationFn: (code: string) => navigator.clipboard.writeText(code),
    onSuccess: () => setCopied(true)
  })
  const disconnect = useMutation({ mutationFn: () => api.disconnectGitHub(), onSuccess: onAccount })
  const cancel = useMutation({
    mutationFn: () => api.cancelGitHubLogin(),
    onSuccess: () => {
      setDevice(null)
      finish.reset()
    }
  })
  const error = start.error ?? finish.error ?? browser.error ?? copy.error ?? disconnect.error ?? cancel.error
  return (
    <section className="sect">
      <h2>{g.name}</h2>
      {!device && <p className="help">{github?.available ? g.connectHelp : g.registration}</p>}
      {!device && github?.available && (
        <div className="conn-line" role="status">
          <b>{github.login ? g.signedIn : t.account.notConnected}</b>
          {github.login && <span>{github.login}</span>}
        </div>
      )}
      {!device && github?.available && !account.connections.secureStorage && <p className="bad" role="alert">{t.account.secureOff}</p>}
      {device ? (
        <>
          <p className="help">{g.deviceHelp}</p>
          <div className="conn-line"><b>{g.deviceCode}</b><code className="mono">{device.code}</code></div>
          <div className="row-actions">
            <button type="button" className="btn primary" onClick={() => browser.mutate()}>{g.openDevice}</button>
            <button type="button" className="btn" onClick={() => copy.mutate(device.code)}>{copied ? g.copied : g.copyCode}</button>
            <button type="button" className="btn ghost" onClick={() => cancel.mutate()}>{g.cancel}</button>
            <span className="status" role="status">{g.waiting}</span>
          </div>
        </>
      ) : github?.available && (
        <div className="row-actions">
          {github.login && <button type="button" className="btn primary" onClick={() => go({ screen: 'add-repo', provider: 'github' })}>{g.chooseRepos}</button>}
          <button type="button" className={github.login ? 'btn ghost' : 'btn primary'} disabled={start.isPending || !account.connections.secureStorage} onClick={() => start.mutate()}>
            {github.login ? g.signInAgain : g.signIn}
          </button>
          {github.login && <button type="button" className="btn ghost" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>{t.account.disconnect}</button>}
        </div>
      )}
      {error && <p className="bad" role="alert">{errorText(error)}</p>}
    </section>
  )
}

export function GitHubImport({ account }: { account: AccountState }) {
  const g = t.github
  const qc = useQueryClient()
  const repos = useRepos().data ?? []
  const github = account.connections.github
  const [selected, setSelected] = useState('')
  const installations = useQuery({
    queryKey: ['github-installations', github?.login],
    queryFn: () => api.listGitHubInstallations(),
    enabled: !!github?.login,
    retry: false,
    refetchOnWindowFocus: false
  })
  const manage = useMutation({ mutationFn: (id?: number) => api.openGitHubInstallation(id) })
  const add = useMutation({
    mutationFn: (id: number) => api.importGitHubRepository(id),
    onSuccess: (repo) => {
      void qc.invalidateQueries()
      go({ screen: 'list', filter: { kind: 'repo', repoId: repo.id } })
    }
  })
  if (!github?.available) return <p className="help">{g.registration}</p>
  if (!github.login) return (
    <section className="sect">
      <p className="help">{g.connectFirst}</p>
      <button type="button" className="btn primary" onClick={() => go({ screen: 'account', tab: 'github' })}>{g.openIntegration}</button>
    </section>
  )
  const list = installations.data ?? []
  const accessible = [...new Map(list.flatMap((install) => install.repositories).map((repo) => [repo.id, repo])).values()]
  const options = accessible.map((r) => {
    const name = `${r.owner}/${r.name}`
    return { value: String(r.id), label: repos.some((repo) => repo.id === githubRepoId(r.id)) ? g.imported(name) : name }
  })
  const error = installations.error ?? add.error ?? manage.error
  return (
    <>
      <section className="sect">
        <h2>{g.installations}</h2>
        <p className="help">{g.installHelp}</p>
        {list.map((install) => (
          <div className="line" key={install.id}>
            <span>{install.account}</span>
            <span>
              <span className="quiet">{g.repoCount(install.repositories.length)}</span>
              {' · '}
              <button type="button" className="linkish" aria-label={g.manageAccount(install.account)} onClick={() => manage.mutate(install.id)}>{g.manage}</button>
            </span>
          </div>
        ))}
        {installations.data && !list.length && <p className="help">{g.noInstallations}</p>}
        <div className="row-actions">
          <button type="button" className="btn" disabled={manage.isPending} onClick={() => manage.mutate(undefined)}>{g.install}</button>
          <button type="button" className="btn ghost" disabled={installations.isFetching} aria-busy={installations.isFetching} onClick={() => void installations.refetch()}>
            <Icon name="refresh" className={installations.isFetching ? 'spin' : undefined} />{g.refreshAccess}
          </button>
          {installations.isFetching && <LoadingStatus />}
        </div>
      </section>
      {!!options.length && (
        <section className="sect">
          <h2>{g.repository}</h2>
          <SelectField label={g.repository} value={options.some((o) => o.value === selected) ? selected : ''} onChange={setSelected}
            options={[{ value: '', label: g.selectRepo }, ...options]} />
          <p className="help">{account.demoMode ? g.importFromDemo : g.importHelp}</p>
          <div className="row-actions">
            <button type="button" className="btn primary" disabled={!options.some((o) => o.value === selected) || add.isPending || installations.isFetching}
              onClick={() => add.mutate(Number(selected))}>{g.importRepo}</button>
          </div>
        </section>
      )}
      {error && <p className="bad" role="alert">{errorText(error)}</p>}
    </>
  )
}

export function GitHubFolder({ repo, dirty }: { repo: RepoSettings; dirty: boolean }) {
  const g = t.github
  const qc = useQueryClient()
  const attach = useMutation({
    mutationFn: () => api.attachGitHubFolder(repo.id),
    onSuccess: (updated) => {
      if (!updated) return
      qc.setQueryData<RepoSettings[]>(keys.repos, (previous) => previous?.map((r) => r.id === updated.id ? updated : r))
      void qc.invalidateQueries()
    }
  })
  return (
    <section className="sect">
      <h2>{t.settings.localPath}</h2>
      <p className="help">{dirty ? g.saveBeforeFolder : g.localHelp}</p>
      {repo.localPath && <p className="mono">{homeShort(repo.localPath)}</p>}
      <div className="row-actions">
        <button type="button" className="btn" disabled={dirty || attach.isPending} onClick={() => attach.mutate()}>{repo.localPath ? g.changeFolder : g.attachFolder}</button>
        {attach.error && <span className="bad" role="alert">{errorText(attach.error)}</span>}
      </div>
    </section>
  )
}

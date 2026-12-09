import { isGitHubRepo } from '@shared/domain/repoIdentity'
import { GitHubFolder, GitHubImport } from './GitHub'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CriticalPath, EvalTrigger, JiraCreateSettings, RepoSettings, RuleLayer, Severity } from '@shared/types'
import { SEVERITIES } from '@shared/types'
import { toHarnessYaml } from '@shared/domain/harness'
import { projectFromPattern } from '@shared/domain/jiraDraft'
import { LoadingStatus, SkeletonLine } from '../components/Skeleton'
import { t } from '../i18n'
import { api, errorText, keys, useAccount, useModels, usePrList, useRepos, useRulesOverview } from '../lib/api'
import { go } from '../lib/route'
import { homeShort, usd } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
import { RepoTabs } from '../components/RepoTabs'
import { SelectField, Switch } from '../components/ui'

// ---------- repo settings ----------

export function RepoSettingsScreen({ repoId, showHealth }: { repoId: string; showHealth: boolean }) {
  const repos = useRepos()
  const repo = repos.data?.find((r) => r.id === repoId) ?? repos.data?.[0]
  useEffect(() => {
    if (repos.data && !repos.data.length) go({ screen: 'add-repo' })
  }, [repos.data])
  return (
    <Shell
      crumb={
        <Crumb
          parts={[
            { label: t.settingsTitle, onClick: () => go({ screen: 'account' }) },
            { label: repo?.slug ?? '', bold: true }
          ]}
        />
      }
      {...(repo ? { models: { review: repo.reviewModel, chat: repo.chatModel } } : {})}
    >
      <main className="main">
        {(repo || repoId) && <div className="rhead"><RepoTabs repoId={repo?.id ?? repoId} on="settings" /></div>}
        {repos.error && <div className="errline">{errorText(repos.error)}</div>}
        {repos.isLoading && <div className="settings"><div className="form">
          <LoadingStatus />
          <div className="sect" aria-hidden="true">
            <h2>{t.settings.agent}</h2>
            <div className="grid2">
              {[t.settings.reviewModel, t.settings.chatModel, t.settings.trigger, t.settings.budget].map((label) => (
                <div key={label} className="field"><span className="label">{label}</span><SkeletonLine width="100%" height={30} /></div>
              ))}
            </div>
          </div>
        </div></div>}
        {repo && <RepoForm key={repo.id + (isGitHubRepo(repo.id) ? repo.localPath : '')} initial={repo} showHealth={showHealth} />}
      </main>
    </Shell>
  )
}

const TRIGGERS: EvalTrigger[] = ['commit-no-draft', 'commit', 'manual']

function pathsToText(c: CriticalPath[]): string {
  return c.map((x) => `${x.glob} — ${x.label}`).join('\n')
}
function textToPaths(s: string): CriticalPath[] {
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [glob, ...rest] = l.split(/\s+[—-]\s+/)
      return { glob: (glob ?? '').trim(), label: rest.join(' — ').trim() || (glob ?? '').trim() }
    })
}

function validRegex(p: string): boolean {
  try {
    new RegExp(p)
    return true
  } catch {
    return false
  }
}

function RepoForm({ initial, showHealth }: { initial: RepoSettings; showHealth: boolean }) {
  useEffect(() => {
    if (showHealth) document.getElementById('health-exclusions')?.focus()
  }, [showHealth])
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [modelDraft, setModelDraft] = useState<Partial<Pick<RepoSettings, 'reviewModel' | 'chatModel'>>>({})
  const reviewModel = modelDraft.reviewModel ?? initial.reviewModel
  const chatModel = modelDraft.chatModel ?? initial.chatModel
  const [pathsText, setPathsText] = useState(pathsToText(initial.criticalPaths))
  const [healthPaths, setHealthPaths] = useState((initial.healthExclusions ?? []).join('\n'))
  const [status, setStatus] = useState('')
  const models = useModels().data ?? []
  const rules = useRulesOverview(initial.id).data
  const usage = usePrList({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' }).data?.usage
  const draft: RepoSettings = useMemo(() => {
    const healthExclusions = [...new Set(healthPaths.split('\n').map((line) => line.trim()).filter(Boolean))]
    const next = { ...s, reviewModel, chatModel, criticalPaths: textToPaths(pathsText) }
    if (healthExclusions.length) next.healthExclusions = healthExclusions
    else delete next.healthExclusions
    return next
  }, [s, reviewModel, chatModel, pathsText, healthPaths])
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const regexOk = validRegex(s.jiraKeyPattern)
  const set = <K extends keyof RepoSettings>(k: K, v: RepoSettings[K]) => {
    setS((prev) => ({ ...prev, [k]: v }))
    setStatus('')
  }
  const jc = s.jiraCreate ?? {}
  const [labelsText, setLabelsText] = useState((jc.labels ?? []).join(', '))
  /** empty values are dropped, and an empty block with them: an untouched repo saves as before */
  const setCreate = (patch: Partial<JiraCreateSettings>) => {
    setS((prev) => {
      const next: JiraCreateSettings = { ...prev.jiraCreate, ...patch }
      for (const k of Object.keys(next) as (keyof JiraCreateSettings)[]) {
        const v = next[k]
        if (v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length)) delete next[k]
      }
      const { jiraCreate: _drop, ...rest } = prev
      return Object.keys(next).length ? { ...rest, jiraCreate: next } : rest
    })
    setStatus('')
  }

  const save = useMutation({
    mutationFn: () => api.saveRepo(draft),
    onSuccess: (saved) => {
      qc.setQueryData<RepoSettings[]>(keys.repos, (prev) => prev?.map((repo) => repo.id === saved.id ? saved : repo))
      setModelDraft({})
      setStatus(t.settings.saved)
      void qc.invalidateQueries()
    },
    onError: (e) => setStatus(errorText(e))
  })
  const exp = useMutation({
    mutationFn: () => api.exportHarness(initial.id),
    onSuccess: (r) => r && setStatus(t.settings.exported(homeShort(r.path))),
    onError: (e) => setStatus(errorText(e))
  })

  const modelOptions = [...new Set([...models, reviewModel, chatModel])].map((m) => ({ value: m, label: m }))
  const setLayer = (level: RuleLayer['level'], enabled: boolean) =>
    set(
      'ruleLayers',
      s.ruleLayers.map((l) => (l.level === level ? { ...l, enabled } : l))
    )
  const toggleSev = (sev: Severity) =>
    set('bugbotBlocking', s.bugbotBlocking.includes(sev) ? s.bugbotBlocking.filter((x) => x !== sev) : SEVERITIES.filter((x) => x === sev || s.bugbotBlocking.includes(x)))

  const found = (layer: RuleLayer & { found?: string; available?: boolean }) => {
    const f = rules?.layers.find((l) => l.level === layer.level)
    if (!f) return '…'
    const [kind, a] = f.found.split('|')
    if (f.level === 'repo') return t.settings.foundRules(Number(kind), Number(a))
    if (kind === 'skills') return t.settings.foundSkills(Number(a))
    if (kind === 'pages') return t.settings.foundPages(Number(a))
    if (kind === 'no-atlassian') return t.settings.noAtlassian
    if (kind === 'no-sources') return t.settings.noSources
    if (kind === 'no-ref') return t.settings.noRef
    if (kind === 'error') return t.settings.readError
    return '…'
  }
  const setTeamRef = (ref: string) =>
    set(
      'ruleLayers',
      s.ruleLayers.map((l) => (l.level === 'team' ? { ...l, ref, source: ref.trim() ? `Confluence ${ref.trim()}` : 'Confluence' } : l))
    )
  const sourceCell = (l: RuleLayer) => {
    if (l.level === 'company') {
      return (
        <>
          <button type="button" className="linkish" onClick={() => go({ screen: 'company-rules' })}>
            {t.settings.companySource}
          </button>
          <div className="quiet" style={{ fontSize: 12 }}>{t.settings.companySourceHelp}</div>
        </>
      )
    }
    if (l.level === 'team') {
      return (
        <div className="input mono ref">
          <input aria-label={t.settings.teamRefLabel} value={l.ref ?? ''} placeholder={t.settings.teamRefPlaceholder} onChange={(e) => setTeamRef(e.target.value)} spellCheck={false} />
        </div>
      )
    }
    return <span className="mono">{l.source}</span>
  }

  return (
    <div className="settings">
      <div className="form">
        <h1>{s.slug}</h1>
        <div className="sub mono">{isGitHubRepo(s.id) ? `${s.workspace}/${s.slug}` : t.settings.repoSub(s.workspace, s.slug, homeShort(s.localPath))}</div>
        {isGitHubRepo(s.id) && <GitHubFolder repo={initial} dirty={dirty} />}

        <div className="sect">
          <h2>{t.settings.agent}</h2>
          <div className="grid2">
            <div className="field">
              <span className="label">{t.settings.reviewModel}</span>
              <SelectField label={t.settings.reviewModel} value={reviewModel} options={modelOptions} onChange={(v) => { setModelDraft({ ...modelDraft, reviewModel: v }); setStatus('') }} />
              <div className="help">
                {models.length && !models.includes(reviewModel) ? <span className="warn">{t.settings.notInCatalog}</span> : t.settings.reviewModelHelp}
              </div>
            </div>
            <div className="field">
              <span className="label">{t.settings.chatModel}</span>
              <SelectField label={t.settings.chatModel} value={chatModel} options={modelOptions} onChange={(v) => { setModelDraft({ ...modelDraft, chatModel: v }); setStatus('') }} />
              <div className="help">
                {models.length && !models.includes(chatModel) ? <span className="warn">{t.settings.notInCatalog}</span> : t.settings.chatModelHelp}
              </div>
            </div>
            <div className="field">
              <span className="label">{t.settings.trigger}</span>
              <SelectField
                label={t.settings.trigger}
                value={s.evalTrigger}
                options={TRIGGERS.map((v) => ({ value: v, label: t.settings.triggers[v] }))}
                onChange={(v) => set('evalTrigger', v)}
              />
            </div>
            <div className="field">
              <label htmlFor="budget">{t.settings.budget}</label>
              <div className="input">
                <span className="val">$</span>
                <input
                  id="budget"
                  type="number"
                  min={0}
                  step={0.5}
                  value={s.dailyBudgetUsd}
                  onChange={(e) => set('dailyBudgetUsd', Math.max(0, Number(e.target.value) || 0))}
                />
                {usage && <span className="hint">{t.settings.spent(usd(usage.usd))}</span>}
              </div>
            </div>
            <div className="field">
              <span className="label">{t.settings.learning}</span>
              <div className="switch-line">
                <Switch on={s.learning !== false} label={t.settings.learning} onChange={(v) => set('learning', v)} />
                <span>{s.learning !== false ? t.settings.learningOn : t.settings.learningOff}</span>
              </div>
              <div className="help">{t.settings.learningHelp}</div>
            </div>
          </div>
        </div>

        <div className="sect">
          <h2>{t.settings.rulesFrom}</h2>
          <table className="layers">
            <thead>
              <tr>
                <th>{t.settings.layersCols.level}</th>
                <th>{t.settings.layersCols.source}</th>
                <th>{t.settings.layersCols.found}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.ruleLayers.map((l) => {
                const avail = rules?.layers.find((x) => x.level === l.level)?.available ?? true
                return (
                  <tr key={l.level}>
                    <td>{t.settings.levels[l.level]}</td>
                    <td>{sourceCell(l)}</td>
                    <td className={avail ? '' : 'quiet'}>{found(l)}</td>
                    <td>
                      <Switch on={l.enabled} disabled={!avail} label={t.settings.levels[l.level]} onChange={(v) => setLayer(l.level, v)} />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <div className="help">{t.settings.layersHelp}</div>
        </div>

        <div className="sect">
          <h2>{t.settings.signals}</h2>
          <div className="grid2">
            <div className="field">
              <label htmlFor="bugbot">{t.settings.bugbotAccount}</label>
              <div className="input mono">
                <input id="bugbot" value={s.bugbotAuthor} onChange={(e) => set('bugbotAuthor', e.target.value)} spellCheck={false} />
              </div>
              <div className="sevs" role="group" aria-label={t.settings.blocking}>
                {SEVERITIES.map((sev) => (
                  <button key={sev} type="button" className={s.bugbotBlocking.includes(sev) ? 'on' : ''} aria-pressed={s.bugbotBlocking.includes(sev)} onClick={() => toggleSev(sev)}>
                    {sev}
                  </button>
                ))}
              </div>
              <div className="help">{t.settings.bugbotHelp(s.bugbotBlocking.filter((x) => x !== 'critical'))}</div>
            </div>
            <div className="field">
              <label htmlFor="jira">{t.settings.jiraKey}</label>
              <div className={`input mono${regexOk ? '' : ' bad-input'}`}>
                <input id="jira" value={s.jiraKeyPattern} onChange={(e) => set('jiraKeyPattern', e.target.value)} spellCheck={false} />
              </div>
              {!regexOk && <div className="help err">{t.settings.badRegex}</div>}
            </div>
            <div className="field">
              <label htmlFor="jiraac">{t.settings.jiraAcceptanceField}</label>
              <div className="input mono">
                <input
                  id="jiraac"
                  value={s.jiraAcceptanceField ?? ''}
                  placeholder={t.settings.jiraAcceptancePlaceholder}
                  onChange={(e) => {
                    const v = e.target.value.trim()
                    setS((prev) => {
                      const { jiraAcceptanceField: _drop, ...rest } = prev
                      return v ? { ...rest, jiraAcceptanceField: v } : rest
                    })
                    setStatus('')
                  }}
                  spellCheck={false}
                />
              </div>
              <div className="help">{t.settings.jiraAcceptanceHelp}</div>
            </div>
          </div>
        </div>

        <div className="sect">
          <h2>{t.repoTabs.health}</h2>
          <div className="field">
            <label htmlFor="health-exclusions">{t.health.exclusions}</label>
            <div className="input mono">
              <textarea id="health-exclusions" rows={3} value={healthPaths} spellCheck={false}
                onChange={(e) => { setHealthPaths(e.target.value); setStatus('') }} />
            </div>
            <div className="help">{t.health.exclusionsHelp}</div>
          </div>
        </div>

        <div className="sect">
          <h2>{t.settings.jiraCreate}</h2>
          <div className="grid2">
            <div className="field">
              <label htmlFor="jcproject">{t.settings.jiraProject}</label>
              <div className="input mono">
                <input
                  id="jcproject"
                  value={jc.project ?? ''}
                  placeholder={projectFromPattern(s.jiraKeyPattern) ?? 'PAY'}
                  onChange={(e) => setCreate({ project: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })}
                  spellCheck={false}
                />
              </div>
              <div className="help">{t.settings.jiraProjectHelp}</div>
            </div>
            <div className="field">
              <label htmlFor="jcboard">{t.settings.jiraBoard}</label>
              <div className="input mono">
                <input
                  id="jcboard"
                  inputMode="numeric"
                  value={jc.boardId ?? ''}
                  placeholder="12"
                  onChange={(e) => {
                    const n = Number(e.target.value.replace(/\D/g, ''))
                    setCreate({ boardId: n > 0 ? n : undefined, ...(n > 0 ? {} : { sprint: false }) })
                  }}
                  spellCheck={false}
                />
              </div>
              <div className="help">{t.settings.jiraBoardHelp}</div>
            </div>
            <div className="field">
              <label htmlFor="jclabels">{t.settings.jiraLabels}</label>
              <div className="input mono">
                <input
                  id="jclabels"
                  value={labelsText}
                  // design-allow: an example Jira label, the same in every language
                  placeholder="from-review"
                  onChange={(e) => {
                    setLabelsText(e.target.value)
                    setCreate({ labels: e.target.value.split(',').map((x) => x.trim().replace(/\s+/g, '-')).filter(Boolean) })
                  }}
                  spellCheck={false}
                />
              </div>
              <div className="help">{t.settings.jiraLabelsHelp}</div>
            </div>
            <div className="field">
              <span className="label">{t.settings.jiraSprint}</span>
              <div className="switch-line">
                <Switch on={!!jc.sprint} disabled={!jc.boardId} label={t.settings.jiraSprint} onChange={(v) => setCreate({ sprint: v })} />
                <span>{jc.boardId ? t.settings.jiraSprintOn(jc.boardId) : t.settings.jiraSprintNeedsBoard}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="sect">
          <h2>{t.settings.riskSection}</h2>
          <div className="grid2">
            <div className="field">
              <label htmlFor="critical">{t.settings.criticalPaths}</label>
              <div className="input mono">
                <textarea id="critical" value={pathsText} onChange={(e) => (setPathsText(e.target.value), setStatus(''))} spellCheck={false} rows={3} />
              </div>
              <div className="help">{t.settings.criticalPathsHelp}</div>
            </div>
            <div className="field">
              <label htmlFor="migr">{t.settings.migrations}</label>
              <div className="input mono">
                <input
                  id="migr"
                  value={s.migrationGlobs.join(', ')}
                  onChange={(e) =>
                    set(
                      'migrationGlobs',
                      e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean)
                    )
                  }
                  spellCheck={false}
                />
              </div>
              <label htmlFor="plans" style={{ marginTop: 12 }}>
                {t.settings.plans}
              </label>
              <div className="input mono">
                <input id="plans" value={s.plansGlob} onChange={(e) => set('plansGlob', e.target.value)} spellCheck={false} />
              </div>
            </div>
          </div>
        </div>

        {initial.localPath && <WorktreesSection repoId={initial.id} />}
      </div>
      <aside className="aside">
        <h2>{t.settings.harnessTitle}</h2>
        <p>{t.settings.harnessHelp}</p>
        <Yaml text={toHarnessYaml(draft)} />
        <div className="foot">
          <span className="status" role="status">
            {status}
          </span>
          <button type="button" className="btn" onClick={() => exp.mutate()} disabled={dirty || exp.isPending}>
            {t.settings.export}
          </button>
          <button type="button" className="btn primary" onClick={() => save.mutate()} disabled={!dirty || !regexOk || save.isPending}>
            {t.settings.save}
          </button>
        </div>
      </aside>
    </div>
  )
}

/** What the PR worktrees of this clone take on disk, and a way to clear them now. */
function WorktreesSection({ repoId }: { repoId: string }) {
  const qc = useQueryClient()
  const usage = useQuery({ queryKey: ['worktree-usage', repoId], queryFn: () => api.worktreeUsage(repoId) })
  const clean = useMutation({
    mutationFn: () => api.cleanWorktrees(repoId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['worktree-usage', repoId] })
      void qc.invalidateQueries({ queryKey: ['worktrees', repoId] })
    }
  })
  const u = usage.data
  return (
    <section className="sect">
      <h2>{t.settings.worktrees}</h2>
      {usage.isLoading && <SkeletonLine width="260px" />}
      {u && <p>{u.count ? t.settings.worktreesUsage(u.count, t.settings.size(u.bytes), homeShort(u.dir)) : t.settings.worktreesNone}</p>}
      <p className="help">{t.settings.worktreesHelp}</p>
      <div className="row-actions">
        <button type="button" className="btn" disabled={!u?.count || clean.isPending} onClick={() => clean.mutate()}>{t.settings.worktreesClean}</button>
        <span className={clean.error ? 'bad' : 'quiet'} role="status">
          {clean.error ? errorText(clean.error) : clean.data ? t.settings.worktreesCleaned(clean.data.removed, t.settings.size(clean.data.freedBytes), clean.data.kept) : ''}
        </span>
      </div>
    </section>
  )
}

function Yaml({ text }: { text: string }) {
  return (
    <pre className="y">
      {text
        .trimEnd()
        .split('\n')
        .map((line, i) => {
          let node: ReactNode = line
          if (line.startsWith('#')) node = <span className="c">{line}</span>
          else {
            const m = /^([a-z_]+)(:.*)$/.exec(line)
            if (m) node = (
              <>
                <span className="k">{m[1]}</span>
                {m[2]}
              </>
            )
          }
          return (
            <span key={i}>
              {node}
              {'\n'}
            </span>
          )
        })}
    </pre>
  )
}

// ---------- add repo ----------

export function AddRepoScreen({ provider }: { provider?: 'github' }) {
  const qc = useQueryClient()
  const acc = useAccount().data
  const [typedWorkspace, setWorkspace] = useState<string | null>(null)
  const workspace = typedWorkspace ?? acc?.connections.bitbucket.workspace ?? ''
  const [slug, setSlug] = useState('')
  const [localPath, setLocalPath] = useState('')
  const add = useMutation({
    mutationFn: () => api.addRepo({ workspace, slug, localPath }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: keys.repos })
      void qc.invalidateQueries({ queryKey: ['prs'] })
      go({ screen: 'settings', repoId: r.id })
    }
  })
  return (
    <Shell crumb={<Crumb parts={[{ label: t.settingsTitle }, { label: t.settings.addTitle, bold: true }]} />}>
      <main className="main">
        <div className="form">
          <h1>{t.settings.addTitle}</h1>
          <div className="seg" role="radiogroup" aria-label={t.github.provider}>
            <button type="button" role="radio" aria-checked={provider !== 'github'} className={provider !== 'github' ? 'on' : undefined}
              onClick={() => go({ screen: 'add-repo' })}>{t.account.bitbucket}</button>
            <button type="button" role="radio" aria-checked={provider === 'github'} className={provider === 'github' ? 'on' : undefined}
              onClick={() => go({ screen: 'add-repo', provider: 'github' })}>{t.github.name}</button>
          </div>
          {provider === 'github' ? (acc ? <GitHubImport account={acc} /> : <LoadingStatus />) : <>
            <div className="sub">{t.settings.addSub}</div>
          <div className="sect">
            <div className="grid2">
              <div className="field">
                <label htmlFor="ws">{t.settings.workspace}</label>
                <div className="input mono">
                  <input id="ws" value={workspace} onChange={(e) => setWorkspace(e.target.value)} spellCheck={false} />
                </div>
              </div>
              <div className="field">
                <label htmlFor="slug">{t.settings.slug}</label>
                <div className="input mono">
                  <input id="slug" value={slug} onChange={(e) => setSlug(e.target.value)} spellCheck={false} />
                </div>
              </div>
              <div className="field" style={{ gridColumn: '1 / 3' }}>
                <label htmlFor="path">{t.settings.localPath}</label>
                <div className="input mono">
                  <input id="path" value={localPath} onChange={(e) => setLocalPath(e.target.value)} spellCheck={false} />
                  <button type="button" className="btn ghost" onClick={() => void api.pickFolder().then((p) => p && setLocalPath(p))}>
                    {t.settings.pick}
                  </button>
                </div>
              </div>
            </div>
            <div className="row-actions">
              <button type="button" className="btn primary" disabled={!workspace.trim() || !slug.trim() || add.isPending} onClick={() => add.mutate()}>
                {t.settings.add}
              </button>
              {add.error && <span className="status bad">{errorText(add.error)}</span>}
            </div>
          </div>
          </>}
        </div>
      </main>
    </Shell>
  )
}

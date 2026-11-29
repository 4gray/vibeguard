import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { CriticalPath, EvalTrigger, JiraCreateSettings, RepoSettings, RuleLayer, Severity } from '@shared/types'
import { SEVERITIES } from '@shared/types'
import { toHarnessYaml } from '@shared/domain/harness'
import { projectFromPattern } from '@shared/domain/jiraDraft'
import { t } from '../i18n'
import { api, errorText, keys, useAccount, useModels, usePrList, useRepos, useRulesOverview, useRuleSuggestions, useLastSelfCheck } from '../lib/api'
import { go } from '../lib/route'
import { homeShort, usd } from '../lib/format'
import { Crumb, TitleBar } from '../components/TitleBar'
import { RailItem, SelectField, Switch } from '../components/ui'

// ---------- shared rail ----------

export function SettingsRail({ current }: { current: string }) {
  const repos = useRepos().data ?? []
  const acc = useAccount().data
  const checkFails = useLastSelfCheck().data?.results.filter((r) => r.status === 'fail').length ?? 0
  const configured = acc
    ? Number(acc.connections.bitbucket.configured) + Number(acc.connections.cursor.configured) + Number(acc.connections.atlassian.configured)
    : 0
  return (
    <nav className="rail">
      <div className="scroll">
        <h6>{t.rail.repos}</h6>
        {!repos.length && <p className="quiet" style={{ margin: '0 10px' }}>{t.settings.noRepos}</p>}
        {repos.map((r) => (
          <RepoRailItems key={r.id} id={r.id} slug={r.slug} current={current} />
        ))}
        <RailItem className="add" on={current === 'add-repo'} onClick={() => go({ screen: 'add-repo' })}>
          {t.rail.addRepo}
        </RailItem>
        <h6>{t.rail.account}</h6>
        <RailItem on={current === 'account'} onClick={() => go({ screen: 'account' })} count={configured ? `${configured}/3` : undefined} title={t.settings.connectionsCount(configured)}>
          {t.rail.connections}
        </RailItem>
        <RailItem on={current === 'models'} onClick={() => go({ screen: 'models' })}>
          {t.rail.modelsBudget}
        </RailItem>
        <RailItem on={current === 'company-rules'} onClick={() => go({ screen: 'company-rules' })}>
          {t.rail.companyRules}
        </RailItem>
        <RailItem on={current === 'appearance'} onClick={() => go({ screen: 'appearance' })}>
          {t.rail.appearance}
        </RailItem>
        <RailItem on={current === 'notifications'} onClick={() => go({ screen: 'notifications' })}>
          {t.watch.rail}
        </RailItem>
        <RailItem on={current === 'self-check'} onClick={() => go({ screen: 'self-check' })} count={checkFails || undefined} countFail={checkFails > 0}>
          {t.selfCheck.rail}
        </RailItem>
      </div>
      {acc && (
        <div className="meter">
          {acc.demoMode ? (
            <>
              {t.settings.meterDemo} <b>{t.settings.meterDemoData}</b>
              <br />
            </>
          ) : null}
          {t.settings.meterBitbucket} <b>{acc.connections.bitbucket.configured ? t.settings.connected : t.settings.notConnected}</b>
          <br />
          {t.settings.meterCursor} <b>{acc.connections.cursor.configured ? t.settings.keySet : t.settings.keyNotSet}</b>
          <br />
          {t.settings.meterAtlassian} <b>{acc.demoMode || acc.connections.atlassian.configured ? t.settings.connected : t.settings.notConnected}</b>
          <br />
          {t.settings.meterAgent} <b>{t.agentVia[acc.agent]}</b>
        </div>
      )}
    </nav>
  )
}

/** A repo, and under the one in view its rule suggestions with the open count. */
function RepoRailItems({ id, slug, current }: { id: string; slug: string; current: string }) {
  const here = current === id || current === `rules:${id}`
  const q = useRuleSuggestions(here ? id : undefined)
  return (
    <>
      <RailItem on={current === id} onClick={() => go({ screen: 'settings', repoId: id })}>
        {slug}
      </RailItem>
      {here && (
        <RailItem className="sub" on={current === `rules:${id}`} onClick={() => go({ screen: 'rules', repoId: id })} count={q.data?.open ? String(q.data.open) : undefined}>
          {t.rules.title}
        </RailItem>
      )}
    </>
  )
}

// ---------- repo settings ----------

export function RepoSettingsScreen({ repoId }: { repoId: string }) {
  const repos = useRepos()
  const repo = repos.data?.find((r) => r.id === repoId) ?? repos.data?.[0]
  useEffect(() => {
    if (repos.data && !repos.data.length) go({ screen: 'add-repo' })
  }, [repos.data])
  return (
    <div className="screen">
      <TitleBar
        center={
          <Crumb
            parts={[
              { label: t.settingsTitle, onClick: () => go({ screen: 'account' }) },
              { label: repo?.slug ?? '', bold: true }
            ]}
          />
        }
        {...(repo ? { models: { review: repo.reviewModel, chat: repo.chatModel } } : {})}
      />
      <SettingsRail current={repo?.id ?? ''} />
      <main className="main">{repo && <RepoForm key={repo.id} initial={repo} />}</main>
    </div>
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

function RepoForm({ initial }: { initial: RepoSettings }) {
  const qc = useQueryClient()
  const [s, setS] = useState(initial)
  const [pathsText, setPathsText] = useState(pathsToText(initial.criticalPaths))
  const [status, setStatus] = useState('')
  const models = useModels().data ?? []
  const rules = useRulesOverview(initial.id).data
  const usage = usePrList({ state: 'OPEN', filter: { kind: 'mine' }, sort: 'readiness' }).data?.usage
  const draft: RepoSettings = useMemo(() => ({ ...s, criticalPaths: textToPaths(pathsText) }), [s, pathsText])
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
    onSuccess: () => {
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

  const modelOptions = [...new Set([...models, s.reviewModel, s.chatModel])].map((m) => ({ value: m, label: m }))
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
        <div className="sub mono">{t.settings.repoSub(s.workspace, s.slug, homeShort(s.localPath))}</div>

        <div className="sect">
          <h2>{t.settings.agent}</h2>
          <div className="grid2">
            <div className="field">
              <span className="label">{t.settings.reviewModel}</span>
              <SelectField label={t.settings.reviewModel} value={s.reviewModel} options={modelOptions} onChange={(v) => set('reviewModel', v)} />
              <div className="help">
                {models.length && !models.includes(s.reviewModel) ? <span className="warn">{t.settings.notInCatalog}</span> : t.settings.reviewModelHelp}
              </div>
            </div>
            <div className="field">
              <span className="label">{t.settings.chatModel}</span>
              <SelectField label={t.settings.chatModel} value={s.chatModel} options={modelOptions} onChange={(v) => set('chatModel', v)} />
              <div className="help">
                {models.length && !models.includes(s.chatModel) ? <span className="warn">{t.settings.notInCatalog}</span> : t.settings.chatModelHelp}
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

export function AddRepoScreen() {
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
    <div className="screen">
      <TitleBar center={<Crumb parts={[{ label: t.settingsTitle }, { label: t.settings.addTitle, bold: true }]} />} />
      <SettingsRail current="add-repo" />
      <main className="main">
        <div className="form">
          <h1>{t.settings.addTitle}</h1>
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
        </div>
      </main>
    </div>
  )
}

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CAPTURE_TEXT_LIMIT, type RequirementAction, type RequirementImport, type RequirementItem } from '@shared/requirements'
import { Crumb, Shell } from '../components/Shell'
import { t } from '../i18n'
import { api, errorText, useAccount, useFollowUps, useRepos } from '../lib/api'
import { shortDate, usd } from '../lib/format'
import { go } from '../lib/route'

function importTitle(batch: RequirementImport): string {
  return batch.revisions.at(-1)?.sources.map((s) => s.jiraKey ?? s.text.trim().split('\n')[0]?.slice(0, 72) ?? t.requirements.sourceText).join(' · ')
    || batch.jira || t.requirements.sourceText
}

export const importsKey = (repoId: string) => ['requirement-imports', repoId] as const

export function RequirementsScreen({ id, repoId }: { id?: string; repoId?: string }) {
  const r = t.requirements
  const repos = useRepos().data ?? []
  const qc = useQueryClient()
  const demo = useAccount().data?.demoMode
  const [selectedRepo, setRepo] = useState('')
  const currentRepo = repoId || selectedRepo || repos[0]?.id || ''
  const [jira, setJira] = useState('')
  const [text, setText] = useState('')
  const [url, setUrl] = useState('')
  const [instruction, setInstruction] = useState('')
  const imports = useQuery({
    queryKey: importsKey(currentRepo), enabled: !!currentRepo, queryFn: () => api.listRequirementImports(currentRepo)
  })
  const batch = imports.data?.find((entry) => entry.id === id)
  const save = useMutation({
    mutationFn: (analyze: boolean) => api.createRequirementImport({
      repoId: currentRepo, jira, text, ...(url.trim() ? { url: url.trim() } : {}), instruction
    }).then((result) => ({ result, analyze })),
    onSuccess: ({ result, analyze }) => {
      qc.setQueryData<RequirementImport[]>(importsKey(result.repoId), (entries = []) => [result, ...entries.filter((b) => b.id !== result.id)])
      go({ screen: 'imports', repoId: result.repoId, id: result.id })
      if (analyze) run.mutate({ id: result.id, instruction })
    }
  })
  const run = useMutation({
    mutationFn: ({ id: target, ...options }: { id: string; itemId?: string; instruction?: string }) => api.analyzeRequirements(target, options),
    onSettled: () => qc.invalidateQueries({ queryKey: ['requirement-imports'] })
  })
  const current = repos.find((repo) => repo.id === currentRepo)
  return (
    <Shell crumb={<Crumb parts={[{ label: t.followUps.title }, { label: r.title, bold: true }]} />}
      {...(current ? { models: { review: current.reviewModel, chat: current.chatModel } } : {})}>
      <main className="main req-main">
        <div className="head">
          <h1>{r.title}</h1>
          <span className="fill" />
          <button type="button" className="btn ghost" onClick={() => go({ screen: 'inbox', status: 'now' })}>{r.inbox}</button>
        </div>
        {!id && (
          <form className="req-compose" onSubmit={(event) => { event.preventDefault(); save.mutate(true) }}>
            <label>{r.repo}
              <select value={currentRepo} onChange={(e) => { setRepo(e.target.value); go({ screen: 'imports', repoId: e.target.value }) }}>
                {repos.map((repo) => <option key={repo.id} value={repo.id}>{repo.slug}</option>)}
              </select>
            </label>
            <label>{r.jira}<input value={jira} onChange={(e) => setJira(e.target.value)} maxLength={4000} /></label>
            <label>{r.text}<textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={CAPTURE_TEXT_LIMIT} /></label>
            <label>{r.url}<input type="url" value={url} onChange={(e) => setUrl(e.target.value)} /></label>
            <label>{r.instruction}<input value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={4000} /></label>
            <div className="row">
              <button type="submit" className="btn primary" disabled={save.isPending || !currentRepo || !(jira.trim() || text.trim())}>{r.analyze}</button>
              <button type="button" className="btn" disabled={save.isPending || !currentRepo || !(jira.trim() || text.trim())} onClick={() => save.mutate(false)}>{r.save}</button>
              {demo && <button type="button" className="linkish" onClick={() => setJira('DEMO-101 DEMO-102')}>{r.demo}</button>}
            </div>
          </form>
        )}
        {(save.error || run.error || imports.error) && <p role="alert" className="errline">{errorText(save.error ?? run.error ?? imports.error)}</p>}
        {!id && (
          <section className="req-compose">
            <h2>{r.saved}</h2>
            {imports.data?.map((entry) => (
              <button key={entry.id} type="button" className="linkish req-saved" onClick={() => go({ screen: 'imports', id: entry.id, repoId: entry.repoId })}>
                {importTitle(entry)} <span className="quiet">· {shortDate(entry.revisions.at(-1)?.at ?? '')}</span>
              </button>
            ))}
            {imports.data?.length === 0 && <p className="quiet">{r.noImports}</p>}
          </section>
        )}
        {id && imports.isSuccess && !batch && <p className="empty">{r.missing}</p>}
        {batch && <Review key={batch.id} batch={batch} busy={run.isPending}
          onRun={(itemId, instruction) => run.mutate({ id: batch.id, ...(itemId ? { itemId } : {}), ...(instruction ? { instruction } : {}) })} />}
      </main>
    </Shell>
  )
}

function Review({ batch, busy, onRun }: { batch: RequirementImport; busy: boolean; onRun: (itemId?: string, note?: string) => void }) {
  const r = t.requirements
  const qc = useQueryClient()
  const [picked, setPicked] = useState('')
  const [marked, mark] = useState<string[]>([])
  const [showLinks, setShowLinks] = useState(false)
  const selected = batch.items.find((item) => item.id === picked) ?? batch.items[0]
  const revision = batch.revisions.at(-1)
  const shown = batch.revisions.filter((v) => v.itemIds).at(-1)
  const previous = batch.revisions.filter((v) => v.itemIds).at(-2)
  const decide = useMutation({
    mutationFn: (actions: RequirementAction[]) => api.decideRequirements(batch.id, actions),
    onSuccess: (result) => {
      qc.setQueryData<RequirementImport[]>(importsKey(batch.repoId), (entries = []) => entries.map((entry) => entry.id === result.id ? result : entry))
      mark([])
      void qc.invalidateQueries({ queryKey: ['followups'] })
      void qc.invalidateQueries({ queryKey: ['memories'] })
      void qc.invalidateQueries({ queryKey: ['pr'] })
      void qc.invalidateQueries({ queryKey: ['prs'] })
    }
  })
  const selectedActions = batch.items.filter((item) => marked.includes(item.id) && !item.decision && !item.replacedBy)
  return (
    <>
      <div className="req-compose">
        <div className="row">
          <h2>{importTitle(batch)}</h2>
          <button type="button" className="btn ghost" onClick={() => go({ screen: 'imports', repoId: batch.repoId })}>{r.saved}</button>
        </div>
        <div className="row">
          <button type="button" className="btn primary" disabled={busy} onClick={() => onRun()}>{r.refresh}</button>
          {busy && <><span role="status">{r.running}</span><button type="button" className="btn" onClick={() => void api.cancelRequirements(batch.id)}>{r.cancel}</button></>}
          {shown?.model && <span className="quiet">{r.cost(shown.model, (shown.costUsd ?? 0) > 0 && (shown.costUsd ?? 0) < 0.01 ? (shown.costUsd ?? 0).toLocaleString(t.locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 }) : usd(shown.costUsd ?? 0))}</span>}
        </div>
        {shown?.checkoutAvailable === false && <p className="quiet">{r.unknownContext}</p>}
        {batch.failures.map((failure) => <p key={failure.ref} className="err">{failure.ref} · {r.failure[failure.code]}</p>)}
        <details>
          <summary>{r.history}</summary>
          {[...batch.revisions].reverse().map((v, index, revisions) => (
            <details key={v.id} className="req-source" open={index === 0 || undefined}>
              <summary>{shortDate(v.at)} · {v.sources.length ? v.sources.map((s) => s.jiraKey ?? r.sourceText).join(', ') : r.noSources}</summary>
              {v.sources.map((s) => {
                const old = revisions[index + 1]?.sources.find((source) => source.id === s.id)
                const lines = [...new Set([...s.criteria, ...s.text.split('\n')])].filter(Boolean)
                const prior = old ? [...new Set([...old.criteria, ...old.text.split('\n')])].filter(Boolean) : []
                const previousLines = new Set(prior)
                const currentLines = new Set(lines)
                const added = old ? lines.filter((line) => !previousLines.has(line)) : []
                const removed = prior.filter((line) => !currentLines.has(line))
                return <div className="req-source" key={s.id}>
                  <h3>{s.jiraKey ? `${s.jiraKey} · ${s.title}` : r.sourceText}</h3>
                  {s.updatedOn && <p>{r.updated} · {shortDate(s.updatedOn)}</p>}
                  {s.url && <SourceLink id={batch.id} url={s.url} />}
                  {added.length > 0 && <><b>{r.addedWording}</b><ul>{added.map((line) => <li key={line}>{line}</li>)}</ul></>}
                  {removed.length > 0 && <><b>{r.removed}</b><ul>{removed.map((line) => <li key={line}>{line}</li>)}</ul></>}
                  {s.text && <p className="req-original">{s.text}</p>}
                  {!!s.criteria.length && <ul>{s.criteria.map((criterion, index) => <li key={index}>{criterion}</li>)}</ul>}
                </div>
              })}
            </details>
          ))}
        </details>
        {batch.items.length > 0 && <div className="row">
          <button type="button" className="btn" disabled={!selectedActions.length || decide.isPending} onClick={() => decide.mutate(selectedActions.map((item) => ({ kind: 'task', itemId: item.id, text: item.text })))}>{r.createTasks}</button>
          <button type="button" className="btn" aria-expanded={showLinks} onClick={() => setShowLinks(!showLinks)}>{r.linkPr}</button>
        </div>}
        {showLinks && <RequirementLinks batch={batch} />}
      </div>
      {decide.error && <p role="alert" className="errline">{errorText(decide.error)}</p>}
      {!batch.items.length && <p className="empty">{r.noItems}</p>}
      {!!batch.items.length && <div className="inbox req-review">
        <div className="tablewrap">
          <table className="tt">
            <thead><tr><th scope="col" aria-label={r.choose} /><th scope="col">{r.item}</th><th scope="col">{r.finding}</th><th scope="col">{r.decision}</th><th scope="col">{r.change}</th></tr></thead>
            <tbody>{batch.items.map((item) => (
              <tr key={item.id} className={item.id === selected?.id ? 'pr sel' : 'pr'}>
                <td><input type="checkbox" aria-label={`${r.choose} ${item.text}`} disabled={!!(item.decision || item.replacedBy)} checked={marked.includes(item.id)}
                  onChange={(e) => mark(e.target.checked ? [...marked, item.id] : marked.filter((id) => id !== item.id))} /></td>
                <td><button type="button" className="linkish" aria-current={item.id === selected?.id} onClick={() => setPicked(item.id)}>{item.decision?.text ?? item.text}</button></td>
                <td>{r.verdict[item.verdict]}</td>
                <td>{item.decision ? r.decisions[item.decision.kind] : r.pending}</td>
                <td>{item.replacedBy ? r.replaced : !shown?.itemIds?.includes(item.id) ? r.earlier : previous && !previous.itemIds?.includes(item.id) ? r.added : r.unchanged}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {selected && <Details key={selected.id} batch={batch} item={selected} pending={decide.isPending} busy={busy}
          onDecide={(action) => decide.mutate([action])} onRefine={(note) => onRun(selected.id, note)} />}
      </div>}
      {revision && !revision.sources.length && !busy && <p className="quiet req-compose">{r.noSources}</p>}
    </>
  )
}

export function SourceLink({ id, url, label = t.requirements.source }: { id: string; url: string; label?: string }) {
  const action = useMutation({ mutationFn: () => api.openRequirementSource(id, url) })
  return <><button type="button" className="linkish" onClick={() => action.mutate()}>{label}</button>{action.error && <span role="alert">{errorText(action.error)}</span>}</>
}

function Details({ batch, item, busy, pending, onDecide, onRefine }: {
  batch: RequirementImport; item: RequirementItem; busy: boolean; pending: boolean
  onDecide: (action: RequirementAction) => void; onRefine: (note: string) => void
}) {
  const r = t.requirements
  const tasks = useFollowUps().data?.items ?? []
  const [wording, setWording] = useState<string | null>(null)
  const text = wording ?? item.decision?.text ?? item.text
  const [reason, setReason] = useState(item.decision?.kind === 'closed' ? item.decision.reason : '')
  const [note, setNote] = useState('')
  const [taskId, setTaskId] = useState('')
  const [replacesId, setReplaces] = useState('')
  const revision = batch.revisions.find((record) => record.id === item.revisionId)
  const decision = item.decision
  const target = decision?.kind === 'task' ? tasks.find((f) => f.id === decision.followUpId) : null
  const old = batch.items.filter((entry) => entry.id !== item.id && !entry.replacedBy && !!entry.decision && !batch.revisions.at(-1)?.itemIds?.includes(entry.id))
  const base = { itemId: item.id, text }
  const replacement = replacesId ? { replacesId } : {}
  return (
    <aside className="fdet">
      <div className="fdet-scroll">
        <h2>{item.decision?.text ?? item.text}</h2>
        <p>{item.reason}</p>
        <h3>{r.quote}</h3>
        {item.quotes.map((quote, index) => {
          const source = revision?.sources.find((s) => s.id === quote.sourceId)
          return <div className="req-source" key={index}>
            {source?.url ? <SourceLink id={batch.id} url={source.url} label={source.jiraKey ?? source.title} /> : <span className="quiet">{r.sourceText}</span>}
            <blockquote className="quote">{quote.quote}</blockquote>
          </div>
        })}
        {!!item.evidence.length && <><h3>{r.evidence}</h3>{item.evidence.map((entry, index) => <div key={index}>
          {entry.prKey ? <button type="button" className="linkish mono" onClick={() => go({ screen: 'pr', key: entry.prKey! })}>{entry.prKey}</button>
            : <span className="mono">{entry.path}{entry.line ? `:${entry.line}` : ''}</span>}
        </div>)}</>}
        {target && <button type="button" className="linkish" onClick={() => go({ screen: 'inbox', status: target.status, id: target.id })}>{r.openTask}</button>}
        {decision?.kind === 'memory' && <button type="button" className="linkish" onClick={() => go({ screen: 'memory', status: 'proposed', id: decision.memoryId })}>{r.openMemory}</button>}
        {!item.replacedBy && <div className="edit-form req-edit">
          <label>{r.wording}<textarea rows={3} maxLength={500} value={text} onChange={(e) => setWording(e.target.value)} /></label>
          {!!old.length && <label>{r.replace}<select value={replacesId} onChange={(e) => setReplaces(e.target.value)}>
            <option value="">{r.noReplacement}</option>
            {old.map((entry) => <option key={entry.id} value={entry.id}>{entry.decision?.text}</option>)}
          </select></label>}
          <div className="row">
            <button type="button" className="btn" disabled={pending || !text.trim()} onClick={() => onDecide({ ...base, ...replacement, kind: 'task' })}>{r.task}</button>
            <button type="button" className="btn" disabled={pending || !text.trim()} onClick={() => onDecide({ ...base, ...replacement, kind: 'accepted' })}>{r.accept}</button>
            <button type="button" className="btn" disabled={pending || !text.trim()} onClick={() => onDecide({ ...base, kind: 'memory' })}>{r.memory}</button>
          </div>
          <label>{r.linkTask}<select value={taskId} onChange={(e) => setTaskId(e.target.value)}><option value="">{r.choose}</option>
            {tasks.filter((task) => task.repoId === batch.repoId).map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
          </select></label>
          {taskId && <button type="button" className="btn" disabled={pending || !text.trim()} onClick={() => onDecide({ ...base, ...replacement, kind: 'task', followUpId: taskId })}>{r.linkTask}</button>}
          <label>{r.reason}<textarea rows={2} maxLength={1500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button type="button" className="btn" disabled={pending || !text.trim() || !reason.trim()} onClick={() => onDecide({ ...base, kind: 'closed', reason })}>{r.close}</button>
          <label>{r.clarify}<input value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} /></label>
          <button type="button" className="btn" disabled={busy || !note.trim()} onClick={() => onRefine(note)}>{r.refine}</button>
        </div>}
      </div>
    </aside>
  )
}

export function RequirementLinks({ batch, prKey }: { batch: RequirementImport; prKey?: string }) {
  const r = t.requirements
  const qc = useQueryClient()
  const prs = useQuery({ queryKey: ['requirement-prs', batch.repoId], enabled: !prKey, queryFn: () => api.requirementPrs(batch.repoId) })
  const [selected, selectPr] = useState('')
  const key = prKey ?? selected
  const jira = new Set(batch.revisions.at(-1)?.sources.map((s) => s.jiraKey?.toUpperCase()))
  const accepted = batch.items.filter((item) => !item.replacedBy && (item.decision?.kind === 'task' || item.decision?.kind === 'accepted'))
  return <section className="req-links">
    {!prKey && <label>{r.pr}<select value={selected} onChange={(e) => selectPr(e.target.value)}>
      <option value="">{r.noPr}</option>
      {prs.data?.map((pr) => <option value={pr.key} key={pr.key}>
        {pr.jiraKey && jira.has(pr.jiraKey.toUpperCase()) ? `${r.suggested} · ` : ''}{pr.key} · {pr.title}
      </option>)}
    </select></label>}
    {prs.error && <p className="err" role="alert">{errorText(prs.error)}</p>}
    {key && accepted.length > 0 && <LinkSelection key={key} prKey={key} batch={batch} accepted={accepted} onSave={() => {
      void qc.invalidateQueries({ queryKey: importsKey(batch.repoId) })
      void qc.invalidateQueries({ queryKey: ['pr'] })
      void qc.invalidateQueries({ queryKey: ['prs'] })
    }} />}
    {!accepted.length && <p className="quiet">{r.noAccepted}</p>}
  </section>
}

function LinkSelection({ prKey, batch, accepted, onSave }: { prKey: string; batch: RequirementImport; accepted: RequirementItem[]; onSave: () => void }) {
  const r = t.requirements
  const [selection, setSelection] = useState<string[] | null>(null)
  const persisted = accepted.filter((item) => item.prKeys?.includes(prKey)).map((item) => item.id)
  const checked = selection ?? persisted
  const changed = checked.length !== persisted.length || checked.some((id) => !persisted.includes(id))
  const save = useMutation({
    mutationFn: () => api.linkRequirements(prKey, batch.id, checked),
    onSuccess: onSave
  })
  return <div className="req-link-select">
    {accepted.map((item) => <label key={item.id}>
      <input type="checkbox" checked={checked.includes(item.id)}
        onChange={(e) => setSelection(e.target.checked ? [...checked, item.id] : checked.filter((id) => id !== item.id))} />
      {item.decision?.text}
    </label>)}
    <button type="button" className="btn" disabled={!changed || save.isPending} onClick={() => save.mutate()}>{r.applyLinks}</button>
    {save.error && <p className="err" role="alert">{errorText(save.error)}</p>}
  </div>
}

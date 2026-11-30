import { Fragment, useMemo, useState } from 'react'
import type { HealthEffort, HealthFinding, HealthLens, HealthLevel, HealthReport } from '@shared/types'
import { HEALTH_LENSES } from '@shared/types'
import { autoInbox, isQuickWin } from '@shared/domain/health'
import { LoadingStatus, SkeletonLine, SkeletonRows } from '../components/Skeleton'
import { t } from '../i18n'
import { errorText, usePrList, useHealth, useHealthActions, useRepos } from '../lib/api'
import { go } from '../lib/route'
import { ago, thousands, usd } from '../lib/format'
import { useLive } from '../lib/events'
import { Crumb, Shell } from '../components/Shell'
import { Chart } from '../components/charts'
import { RepoTabs } from '../components/RepoTabs'
import { Icon } from '../components/ui'

const IMPACTS: HealthLevel[] = ['high', 'medium', 'low']
const EFFORTS: HealthEffort[] = ['hour', 'day', 'more']
type Cell = { impact: HealthLevel; effort: HealthEffort }

const lensOf = (f: HealthFinding, lens: HealthLens) => (lens === 'quick-win' ? isQuickWin(f) : f.lens === lens)

export function HealthScreen({ repoId }: { repoId: string }) {
  const repos = useRepos().data ?? []
  const repo = repos.find((r) => r.id === repoId)
  const list = usePrList({ state: 'OPEN', filter: { kind: 'repo', repoId }, sort: 'readiness' })
  const q = useHealth(repoId)
  const act = useHealthActions(repoId)
  const name = repo?.slug ?? repoId
  const r = q.data
  const [improve, setImprove] = useState(false)
  const err = q.error ?? act.recheck.error ?? act.toInbox.error ?? act.scan.error ?? act.dismiss.error ?? act.exclude.error ?? act.credential.error
  return (
    <Shell
      crumb={<Crumb parts={[{ label: name, onClick: () => go({ screen: 'list', filter: { kind: 'repo', repoId } }) }, { label: t.repoTabs.health, bold: true }]} />}
      {...(repo ? { models: { review: repo.reviewModel, chat: repo.chatModel } } : {})}
    >
      <main className="main">
        <div className="rhead">
          <h1>{name}</h1>
          <RepoTabs repoId={repoId} on="health" {...(list.data ? { prs: list.data.counts.OPEN } : {})} />
          <span className="fill" />
          <button type="button" className="btn ghost" disabled={act.recheck.isPending || q.isFetching} onClick={() => act.recheck.mutate()} title={t.health.tokens0}>
            <Icon name="refresh" />
            {act.recheck.isPending ? t.health.checking : t.health.recheck}
          </button>
          {r && <ScanButtons r={r} act={act} improve={improve} />}
        </div>
        {err && <div className="errline">{errorText(err)}</div>}
        {q.isLoading && <HealthSkeleton />}
        {r && <Report r={r} act={act} improve={improve} setImprove={setImprove} />}
      </main>
    </Shell>
  )
}

function HealthSkeleton() {
  return (
    <>
      <div className="scanline"><LoadingStatus label={t.health.checking} /></div>
      <div className="scanline sub"><SkeletonLine width="32ch" height={7} /></div>
      <div className="lens" aria-hidden="true">
        {[...HEALTH_LENSES.map((lens) => t.health.lens[lens]), t.health.free].map((label) => (
          <div key={label} className="q">
            <span className="n"><SkeletonLine width="1.4em" height={17} /></span>
            <span className="k">{label}</span>
            <span className="d"><SkeletonLine width="10ch" height={7} /></span>
          </div>
        ))}
      </div>
      <div className="hsplit" aria-hidden="true">
        <div className="hlist skeleton-inset">
          <SkeletonLine width="45%" /><SkeletonRows />
        </div>
        <div className="haside">
          <section>
            <h3>{t.health.grid}</h3>
            <div className="ie">
              <span />
              {EFFORTS.map((effort) => <span key={effort} className="h c">{t.health.effort[effort]}</span>)}
              {IMPACTS.map((impact) => <Fragment key={impact}>
                <span className="h">{t.health.impact[impact]}</span>
                {EFFORTS.map((effort) => <SkeletonLine key={effort} width="100%" height={34} />)}
              </Fragment>)}
            </div>
          </section>
          <section>
            <h3>{t.health.hot}</h3>
            <div className="hot">
              {['74%', '52%', '67%', '86%'].map((width) => <div className="r" key={width}>
                <SkeletonLine width={width} /><span /><SkeletonLine width="100%" height={6} /><SkeletonLine width="2ch" />
              </div>)}
            </div>
          </section>
        </div>
      </div>
    </>
  )
}

type Actions = ReturnType<typeof useHealthActions>
const k = (n: number) => thousands(n)

/** The primary scan action: the first quick scan, then "check changes" while main moved; stop while one runs. */
function ScanButtons({ r, act, improve }: { r: HealthReport; act: Actions; improve: boolean }) {
  const live = useLive((s) => s.health[r.repoId])
  const running = r.scanning || act.scan.isPending || !!live
  const lenses: HealthLens[] | undefined = improve ? ['bug', 'security', 'quick-win', 'improvement'] : undefined
  const scan = (mode: 'quick' | 'changes') => act.scan.mutate({ mode, ...(lenses ? { lenses } : {}) })
  if (running) {
    return (
      <button type="button" className="btn" disabled={act.cancel.isPending} onClick={() => act.cancel.mutate()}>
        {t.health.scan.stop}
      </button>
    )
  }
  const changes = r.estimate.changes
  const quick = (
    <button type="button" className={r.scan && changes?.files ? 'btn' : 'btn primary'} disabled={!r.estimate.quick.files} onClick={() => scan('quick')}>
      {r.scan ? t.health.scan.again(k(r.estimate.quick.tokens)) : t.health.scan.quick(k(r.estimate.quick.tokens))}
    </button>
  )
  return (
    <>
      {r.scan && changes && changes.files > 0 && (
        <button type="button" className="btn primary" onClick={() => scan('changes')}>
          {t.health.scan.changes(k(changes.tokens))}
        </button>
      )}
      {quick}
    </>
  )
}

function ScanLine({ r, improve, setImprove }: { r: HealthReport; improve: boolean; setImprove: (v: boolean) => void }) {
  const live = useLive((s) => s.health[r.repoId])
  const s = r.scan
  if (live || r.scanning) {
    return (
      <div className="scanline live">
        <b>{live ? t.health.scan.running(live.read, live.files, k(live.tokens)) : t.health.scan.starting}</b>
        {live?.target && <span className="mono">{live.target}</span>}
      </div>
    )
  }
  return (
    <div className="scanline">
      {s ? (
        <>
          <span>
            <b>{t.health.scan.line(s.focus ?? t.health.scan.mode[s.mode], s.head?.slice(0, 7) ?? null, ago(s.at))}</b>
          </span>
          <span>{t.health.scan.files(s.files)}</span>
          <span>{t.health.scan.cost(s.model, k(s.tokens), usd(s.usd))}</span>
          {s.capped && <span className="warn">{t.health.scan.capped(k(r.capTokens))}</span>}
          {!!r.estimate.changes?.files && <span>{t.health.scan.changed(r.estimate.changes.files)}</span>}
        </>
      ) : (
        <span>{t.health.scan.none(r.estimate.quick.files, k(r.estimate.quick.tokens), k(r.capTokens))}</span>
      )}
      <label className="check">
        <input type="checkbox" checked={improve} onChange={(e) => setImprove(e.target.checked)} />
        {t.health.scan.improvements}
      </label>
    </div>
  )
}

function Deeper({ r, act }: { r: HealthReport; act: Actions }) {
  const busy = r.scanning || act.scan.isPending
  if (!r.deeper.length) return null
  return (
    <section className="deeper">
      <h3>
        {t.health.deeper} <small>{t.health.deeperSub}</small>
      </h3>
      {r.deeper.map((d) => (
        <div key={d.id} className="dig">
          <div>
            <div className="t">
              {d.title} <span className="quiet">· {t.health.lensOne[d.lens]}</span>
            </div>
            <div className="w">{d.why}</div>
            <div className="mono quiet">{d.files.join(', ')}</div>
          </div>
          <div className="acts">
            <button type="button" className="btn" disabled={busy} onClick={() => act.scan.mutate({ mode: 'focus', suggestionId: d.id })}>
              {t.health.dig(k(d.tokens))}
            </button>
            <button type="button" className="btn ghost" disabled={act.dismiss.isPending} onClick={() => act.dismiss.mutate(d.id)}>
              {t.health.notNeeded}
            </button>
          </div>
        </div>
      ))}
    </section>
  )
}

function Report({ r, act, improve, setImprove }: { r: HealthReport; act: Actions; improve: boolean; setImprove: (v: boolean) => void }) {
  const busy = act.toInbox.isPending
  const send = (ids: string[]) => act.toInbox.mutate(ids)
  const [lens, setLens] = useState<HealthLens | 'all'>('all')
  const [hideLow, setHideLow] = useState(true)
  const [cell, setCell] = useState<Cell | null>(null)
  const [openP3, setOpenP3] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const credential = (id: string, ignored: boolean) => act.credential.mutate({ id, ignored })

  const shown = useMemo(
    () =>
      r.findings.filter(
        (f) => (lens === 'all' || lensOf(f, lens)) && (!hideLow || f.confidence !== 'low') && (!cell || (f.impact === cell.impact && f.effort === cell.effort))
      ),
    [r.findings, lens, hideLow, cell]
  )
  const urgentToSend = r.findings.filter((f) => f.priority <= 1 && !f.followUp)
  const found = r.checks.filter((c) => c.status === 'found').length
  const noClone = r.checks.some((c) => c.status === 'skipped' && c.note === 'no-clone')

  return (
    <>
      <ScanLine r={r} improve={improve} setImprove={setImprove} />
      <div className="scanline sub">
        <span>{t.health.freeLine(r.head?.slice(0, 7) ?? null, ago(r.checkedAt))}</span>
        {r.autoInboxed > 0 && <span>{t.health.autoNote(r.autoInboxed)}</span>}
      </div>
      {noClone && <div className="errline warnline">{t.health.noClone}</div>}
      <div className="lens">
        {HEALTH_LENSES.map((l) => {
          const items = r.findings.filter((f) => lensOf(f, l))
          const urgent = items.filter((f) => f.priority <= 1).length
          const p0 = items.some((f) => f.priority === 0)
          return (
            <button key={l} type="button" className={`${p0 ? 'x' : urgent && l !== 'quick-win' ? 'w' : items.length ? '' : 'q'}${lens === l ? ' on' : ''}`} onClick={() => setLens(lens === l ? 'all' : l)}>
              <span className="n">{items.length}</span>
              <span className="k">{t.health.lens[l]}</span>
              <span className="d">{l === 'quick-win' ? t.health.quickNote : t.health.urgent(urgent)}</span>
            </button>
          )
        })}
        <div className="free">
          <span className="n">{t.health.tokens0}</span>
          <span className="k">{t.health.free}</span>
          <span className="d">{t.health.freeNote(r.checks.length, found)}</span>
        </div>
      </div>
      <div className="hsplit">
        <div className="hlist">
          <div className="filters">
            <div className="seg" role="tablist">
              {(['all', ...HEALTH_LENSES] as const).map((l) => (
                <button key={l} type="button" role="tab" aria-selected={lens === l} className={lens === l ? 'on' : ''} onClick={() => setLens(l)}>
                  {l === 'all' ? t.health.all : t.health.lens[l]}
                </button>
              ))}
            </div>
            <label className="check">
              <input type="checkbox" checked={hideLow} onChange={(e) => setHideLow(e.target.checked)} />
              {t.health.hideLow}
            </label>
            {cell && (
              <button type="button" className="btn ghost" onClick={() => setCell(null)}>
                {t.health.impact[cell.impact]} · {t.health.effort[cell.effort]} ✕
              </button>
            )}
            <span className="fill" />
            {urgentToSend.length > 0 && (
              <button type="button" className="btn primary" disabled={busy} onClick={() => send(urgentToSend.map((f) => f.id))}>
                {t.health.sendUrgent(urgentToSend.length)}
              </button>
            )}
          </div>
          <Deeper r={r} act={act} />
          <table className="tt findings">
            <tbody>
              {[0, 1, 2, 3].map((p) => {
                const rows = shown.filter((f) => f.priority === p)
                if (!rows.length) return null
                const folded = p === 3 && !openP3
                return (
                  <Fragment key={p}>
                    <tr className="grp">
                      <td colSpan={3}>
                        <b>{t.health.groups[p]}</b>
                        {p === 3 && (
                          <button type="button" className="linkish" onClick={() => setOpenP3(!openP3)}>
                            {openP3 ? t.health.collapse : t.health.more(rows.length)}
                          </button>
                        )}
                      </td>
                    </tr>
                    {!folded &&
                      rows.map((f) => (
                        <FindingRow key={f.id} f={f} open={open === f.id} onToggle={() => setOpen(open === f.id ? null : f.id)}
                          busy={busy} send={() => send([f.id])} credentialBusy={act.credential.isPending}
                          markFalsePositive={() => credential(f.id, true)} />
                      ))}
                  </Fragment>
                )
              })}
              {!shown.length && (
                <tr>
                  <td colSpan={3} className="empty">
                    {r.findings.length ? t.health.emptyFiltered : t.health.empty}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {r.falsePositives.length > 0 && (
            <details className="health-false-positives">
              <summary>{t.health.falsePositives(r.falsePositives.length)}</summary>
              {r.falsePositives.map((f) => (
                <div key={f.id} className="dig">
                  <span className="mono">{f.where[0]?.path}:{f.where[0]?.line}</span>
                  <button type="button" className="btn ghost" disabled={act.credential.isPending}
                    onClick={() => credential(f.id, false)}>{t.health.restoreCredential}</button>
                </div>
              ))}
            </details>
          )}
        </div>
        <aside className="haside">
          <section>
            <h3>
              {t.health.grid} <small>{t.health.gridSub}</small>
            </h3>
            <Grid findings={r.findings.filter((f) => !hideLow || f.confidence !== 'low')} cell={cell} onPick={(c) => setCell(cell && cell.impact === c.impact && cell.effort === c.effort ? null : c)} />
          </section>
          <section>
            <h3>
              {t.health.hot} <small>{t.health.hotSub}</small>
            </h3>
            <Hotspots key={r.repoId} r={r} act={act} />
            <button type="button" className="linkish"
              onClick={() => go({ screen: 'settings', repoId: r.repoId, section: 'health' })}>{t.health.exclusions}</button>
          </section>
          <section>
            <h3>{t.health.checks}</h3>
            <div className="freelist">
              {r.checks.map((c) => (
                <div key={c.id} className="r">
                  <span>{t.health.check[c.id]}</span>
                  <span className={c.status === 'found' ? '' : 'quiet'}>
                    {c.status === 'skipped' ? t.health.skipped[c.note ?? ''] ?? c.note : c.status === 'clean' ? t.health.clean : c.id === 'jira' ? `${c.count} · ${c.note ?? ''}` : c.count}
                  </span>
                </div>
              ))}
            </div>
          </section>
          {r.trend.length > 1 && (
            <section>
              <h3>
                {t.health.trend} <small>{t.health.trendSub}</small>
              </h3>
              <Trend trend={r.trend} />
            </section>
          )}
        </aside>
      </div>
    </>
  )
}

function FindingRow({ f, open, onToggle, busy, send, credentialBusy, markFalsePositive }: {
  f: HealthFinding; open: boolean; onToggle: () => void; busy: boolean; send: () => void
  credentialBusy: boolean; markFalsePositive: () => void
}) {
  const where = f.where[0]
  const loc = where ? `${where.path}${where.line ? `:${where.line}` : ''}` : null
  return (
    <>
      <tr className={`finding${open ? ' sel' : ''}`} onClick={onToggle} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onToggle()} aria-expanded={open}>
        <td>
          <div className="title">
            <span className={`pri p${f.priority}`}>P{f.priority}</span> {f.title}
          </div>
          <div className="sub2">
            {t.health.lensOne[f.lens]}
            {loc && (
              <>
                {' · '}
                <span className="mono">{loc}</span>
              </>
            )}
            {' · '}
            {t.health.source[f.source]}
            {f.source === 'agent' ? `, ${t.health.confidence[f.confidence]}` : ''}
            {f.evidence && ` · ${f.evidence}`}
          </div>
        </td>
        <td className="eff">
          {t.health.effort[f.effort]}
          {isQuickWin(f) && <span className="qw">{t.health.quick}</span>}
        </td>
        <td className="st" onClick={(e) => e.stopPropagation()}>
          {f.followUp ? (
            <button type="button" className="linkish" onClick={() => go({ screen: 'inbox', status: f.followUp?.status ?? 'new', id: f.followUp?.id as string })}>
              {t.health.followStatus[f.followUp.status]}
            </button>
          ) : (
            <button type="button" className={autoInbox(f) ? 'btn' : 'btn ghost'} disabled={busy} onClick={send}>
              {t.health.toInbox}
            </button>
          )}
        </td>
      </tr>
      {open && (
        <tr className="fdetail">
          <td colSpan={3}>
            <p className="selectable">{f.body}</p>
            {f.canMarkFalsePositive && (
              <button type="button" className="btn ghost" disabled={credentialBusy}
                onClick={markFalsePositive}>{t.health.markFalsePositive}</button>
            )}
            {f.done.length > 0 && (
              <>
                <div className="quiet">{t.health.doneWhen}</div>
                <ul>
                  {f.done.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </>
            )}
          </td>
        </tr>
      )}
    </>
  )
}

function Grid({ findings, cell, onPick }: { findings: HealthFinding[]; cell: Cell | null; onPick: (c: Cell) => void }) {
  const count = (impact: HealthLevel, effort: HealthEffort) => findings.filter((f) => f.impact === impact && f.effort === effort).length
  const max = Math.max(1, ...IMPACTS.flatMap((i) => EFFORTS.map((e) => count(i, e))))
  return (
    <>
      <div className="ie">
        <span />
        {EFFORTS.map((e) => (
          <span key={e} className="h c">
            {t.health.effort[e]}
          </span>
        ))}
        {IMPACTS.map((i) => (
          <Fragment key={i}>
            <span className="h">{t.health.impact[i]}</span>
            {EFFORTS.map((e) => {
              const n = count(i, e)
              const shade = n === 0 ? 0 : Math.min(3, Math.ceil((n / max) * 3))
              const on = cell?.impact === i && cell.effort === e
              return (
                <button key={e} type="button" className={`c${shade}${on ? ' pick' : ''}`} disabled={!n} onClick={() => onPick({ impact: i, effort: e })} aria-pressed={on}>
                  {n}
                </button>
              )
            })}
          </Fragment>
        ))}
      </div>
      <div className="help">{t.health.gridNote}</div>
    </>
  )
}

function Hotspots({ r, act }: { r: HealthReport; act: Actions }) {
  const [selected, setSelected] = useState<string | null>(null)
  const top = r.hotspots.slice(0, 6)
  const max = Math.max(1, ...top.map((h) => h.changes))
  if (!top.length) return <p className="quiet">{t.health.noHotFiles}</p>
  return (
    <div className="hot">
      {top.map((h) => {
        const folder = h.path.slice(0, h.path.lastIndexOf('/') + 1)
        const open = selected === h.path
        const exclude = (path: string) => act.exclude.mutate(`=${path}`, { onSuccess: () => setSelected(null) })
        return (
          <Fragment key={h.path}>
            <div className="r" title={`${h.path} · ${t.health.commits(h.changes)} · ${h.lines}`}>
              <button type="button" className="linkish mono" aria-expanded={open} aria-label={h.path}
                onClick={() => setSelected(open ? null : h.path)}>{h.path.split('/').pop()}</button>
              <span className={h.tested ? 'quiet' : 'warn'}>{h.tested ? '' : t.health.noTest}</span>
              <span className="bar" style={{ width: `${(h.changes / max) * 100}%` }} />
              <span className="v">{h.changes}</span>
            </div>
            {open && (
              <div className="hot-exclude">
                <div className="mono">{h.path}</div>
                <button type="button" className="btn ghost" disabled={act.exclude.isPending}
                  onClick={() => exclude(h.path)}>{t.health.excludeFile}</button>
                {folder && (
                  <button type="button" className="btn ghost" disabled={act.exclude.isPending}
                    title={folder} onClick={() => exclude(folder)}>{t.health.excludeFolder}</button>
                )}
              </div>
            )}
          </Fragment>
        )
      })}
    </div>
  )
}

function Trend({ trend }: { trend: HealthReport['trend'] }) {
  const top = Math.max(4, ...trend.map((p) => p.open))
  return (
    <Chart height={92} label={t.health.trend}>
      {(W) => {
        const l = 22
        const b = 72
        const tp = 10
        const x = (i: number) => l + (i * (W - l - 30)) / Math.max(1, trend.length - 1)
        const y = (n: number) => b - (n / top) * (b - tp)
        const line = trend.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.open)}`).join('')
        const last = trend[trend.length - 1]
        return (
          <>
            {[0, top].map((n) => (
              <g key={n}>
                <line className={n ? 'grid' : 'base'} x1={l} x2={W - 20} y1={y(n)} y2={y(n)} />
                <text x={l - 6} y={y(n) + 4} textAnchor="end">{n}</text>
              </g>
            ))}
            <path d={line} fill="none" stroke="var(--viz-2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {trend.map((p, i) => (
              <circle key={p.at} cx={x(i)} cy={y(p.open)} r={3.5} fill="var(--viz-2)" stroke="var(--sheet)" strokeWidth={2}>
                <title>{`${new Date(p.at).toLocaleDateString(t.locale)}: ${p.open}`}</title>
              </circle>
            ))}
            {last && <text x={x(trend.length - 1) + 8} y={y(last.open) + 4} className="lab">{last.open}</text>}
            <text x={x(0)} y={b + 16}>{new Date(trend[0]?.at ?? '').toLocaleDateString(t.locale, { day: 'numeric', month: 'short' })}</text>
          </>
        )
      }}
    </Chart>
  )
}

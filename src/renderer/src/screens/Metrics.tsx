import { isGitHubRepo } from '@shared/domain/repoIdentity'
import { useState } from 'react'
import type { Kpi, MetricsScope, RepoMetrics, WeekPoint } from '@shared/types'
import { METRICS_WEEKS, BIG_PR_LINES } from '@shared/domain/metrics'
import { LoadingStatus, SkeletonLine } from '../components/Skeleton'
import { t } from '../i18n'
import { errorText, usePrList, useRefreshMetrics, useRepoMetrics, useRepos } from '../lib/api'
import { go } from '../lib/route'
import { clock, dur, pct, span } from '../lib/format'
import { Crumb, Shell } from '../components/Shell'
import { Chart, HBar, STAGE_FILL, VBar, niceMax } from '../components/charts'
import { Icon } from '../components/ui'
import { RepoTabs } from '../components/RepoTabs'

const DAY = 86_400_000

export function MetricsScreen({ repoId }: { repoId: string }) {
  const [weeks, setWeeks] = useState(12)
  const [scope, setScope] = useState<MetricsScope>('team')
  const repos = useRepos().data ?? []
  const repo = repos.find((r) => r.id === repoId)
  const list = usePrList({ state: 'OPEN', filter: { kind: 'repo', repoId }, sort: 'readiness' })
  const q = useRepoMetrics(repoId, scope, weeks)
  const refresh = useRefreshMetrics(repoId, scope, weeks)
  const m = q.data
  const name = repo?.slug ?? repoId
  const github = isGitHubRepo(repoId)
  const loading = github ? t.github.metricsSyncing : t.metrics.syncing

  return (
    <Shell
      crumb={<Crumb parts={[{ label: name, onClick: () => go({ screen: 'list', filter: { kind: 'repo', repoId } }) }, { label: t.repoTabs.metrics, bold: true }]} />}
      {...(repo ? { models: { review: repo.reviewModel, chat: repo.chatModel } } : {})}
    >
      <main className="main">
        <div className="scrollpane metrics">
          <div className="rhead">
            <h1>{name}</h1>
            <RepoTabs repoId={repoId} on="metrics" {...(list.data ? { prs: list.data.counts.OPEN } : {})} />
          </div>
          <div className="dfilters">
            <span>{t.metrics.period}</span>
            <div className="seg" role="tablist" aria-label={t.metrics.period}>
              {METRICS_WEEKS.map((w) => (
                <button key={w} type="button" role="tab" aria-selected={weeks === w} className={weeks === w ? 'on' : ''} onClick={() => setWeeks(w)}>
                  {t.metrics.weeks(w)}
                </button>
              ))}
            </div>
            <div className="seg" role="tablist">
              {(['mine', 'team'] as const).map((s) => (
                <button key={s} type="button" role="tab" aria-selected={scope === s} className={scope === s ? 'on' : ''} onClick={() => setScope(s)}>
                  {t.metrics.scope[s]}
                </button>
              ))}
            </div>
            <span className="fill" />
            {q.isPlaceholderData ? <LoadingStatus label={loading} /> : <span>{t.metrics.compared(weeks)}</span>}
            <button type="button" className="btn ghost" disabled={refresh.isPending || q.isFetching} onClick={() => refresh.mutate()}
              aria-busy={refresh.isPending || q.isFetching}>
              <Icon name="refresh" className={refresh.isPending || q.isFetching ? 'spin' : undefined} />
              {t.metrics.refresh}
            </button>
          </div>
          {q.error && <div className="errline">{errorText(q.error)}</div>}
          {m?.synced.error && <div className="errline" title={m.synced.error}>{github ? t.github.metricsFailed : t.metrics.syncFailed}</div>}
          {q.isLoading && <MetricsSkeleton loading={loading} />}
          {m && <Board m={m} />}
        </div>
      </main>
    </Shell>
  )
}

function MetricsSkeleton({ loading }: { loading: string }) {
  return (
    <>
      <div className="kpi" aria-hidden="true">
        {Object.values(t.metrics.kpi).map((label) => <div key={label}>
          <div className="l">{label}</div>
          <div className="v"><SkeletonLine width="2.2em" height={20} /></div>
          <div className="dl"><SkeletonLine width="10ch" height={7} /></div>
        </div>)}
      </div>
      <div className="panel">
        <LoadingStatus label={loading} />
        <div aria-hidden="true" className="skeleton-timetable">
          {['74%', '61%', '87%', '65%', '82%', '56%'].map((width) => <div key={width}>
            <SkeletonLine width={width} /><SkeletonLine width="100%" height={5} />
          </div>)}
        </div>
      </div>
      <div className="row3" aria-hidden="true">
        {[t.metrics.throughput, t.metrics.sizes, t.metrics.firstTry].map((label) => (
          <div key={label}><h2>{label}</h2><div className="skeleton-plot" /></div>
        ))}
      </div>
    </>
  )
}

function Board({ m }: { m: RepoMetrics }) {
  return (
    <>
      <div className="kpi">
        {m.kpis.map((k) => (
          <KpiCell key={k.id} k={k} onsetStep={m.onset?.step ?? m.flaky[0]?.step} />
        ))}
      </div>
      {m.merged === 0 ? (
        <p className="mloading">{t.metrics.empty}</p>
      ) : (
        <>
          <div className="panel">
            <h2>
              {t.metrics.timetable(m.timetable.length)} <small>{t.metrics.timetableSub}</small>
            </h2>
            <div className="lg">
              {t.metrics.stages.map((s, i) => (
                <span key={s}>
                  <i style={{ background: STAGE_FILL[i] }} />
                  {s}
                </span>
              ))}
            </div>
            <Timetable m={m} />
            {m.insight && (
              <div className="callout">
                {t.metrics.insight(t.metrics.insightStage[m.insight.stage], Math.round(m.insight.share * 100))}
                {m.insight.bigSlower && t.metrics.bigSlower(m.insight.bigSlower.toLocaleString(t.locale))}
              </div>
            )}
          </div>
          <div className="row3">
            <div>
              <h2>{t.metrics.throughput}</h2>
              <div className="s">{t.metrics.throughputSub}</div>
              <Throughput weekly={m.weekly} />
            </div>
            <div>
              <h2>{t.metrics.sizes}</h2>
              <div className="s">{t.metrics.sizesSub}</div>
              <Sizes sizes={m.sizes} />
            </div>
            <div>
              <h2>{t.metrics.firstTry}</h2>
              <div className="s">{t.metrics.firstTrySub}</div>
              <FirstTry weekly={m.weekly} onset={m.onset} />
            </div>
          </div>
        </>
      )}
      <div className="row3">
        <div>
          <h2>{t.metrics.flaky}</h2>
          <div className="s">{t.metrics.flakySub}</div>
          {m.flaky.length ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t.metrics.flakyCols.step}</th>
                  <th className="r">{t.metrics.flakyCols.failed}</th>
                  <th className="r">{t.metrics.flakyCols.helped}</th>
                  <th className="r">{t.metrics.flakyCols.median}</th>
                </tr>
              </thead>
              <tbody>
                {m.flaky.map((f) => (
                  <tr key={f.step}>
                    <td className="mono">{f.step}</td>
                    <td className="r">{f.failed}</td>
                    <td className={f.rerunHelped ? 'r warn' : 'r'}>{f.rerunHelped}</td>
                    <td className="r">{f.medianSec != null ? dur(f.medianSec) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="quiet">{t.metrics.noFlaky}</p>
          )}
        </div>
        <div>
          <h2>{t.metrics.rules}</h2>
          <div className="s">{t.metrics.rulesSub(m.assessed)}</div>
          {m.rules.length ? <Rules rules={m.rules} /> : <p className="quiet">{t.metrics.noRules}</p>}
        </div>
        <div>
          <h2>{t.metrics.reviewers}</h2>
          <div className="s">{t.metrics.reviewersSub}</div>
          <Reviewers m={m} />
        </div>
      </div>
      <div className="dnote">
        <span>{isGitHubRepo(m.repoId) ? t.github.metricsSources : t.metrics.sources}</span>
        <span className="fill" />
        {m.synced.at && <span>{t.metrics.synced(clock(m.synced.at), m.synced.prs)}</span>}
      </div>
    </>
  )
}

function KpiCell({ k, onsetStep }: { k: Kpi; onsetStep: string | undefined }) {
  const v = k.value
  let value: React.ReactNode = '—'
  let delta: React.ReactNode = t.metrics.noPrevious
  const signed = (n: number, text: string) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${text}`
  if (v != null) {
    switch (k.id) {
      case 'cycle':
      case 'firstReview':
        value = span(v)
        if (k.previous != null) delta = <><b>{signed(v - k.previous, span(Math.abs(v - k.previous)))}</b> {t.metrics.vsPrevious}</>
        break
      case 'merged':
        value = v.toLocaleString(t.locale)
        if (k.previous != null) delta = <><b>{signed(v - k.previous, Math.abs(Math.round((v - k.previous) * 10) / 10).toLocaleString(t.locale))}</b> {t.metrics.vsPrevious}</>
        break
      case 'size':
        value = <>{Math.round(v)}<small>{t.metrics.linesUnit}</small></>
        if (k.previous != null) delta = t.metrics.was(String(Math.round(k.previous)))
        break
      case 'firstTry':
        value = <>{Math.round(v * 100)}<small>%</small></>
        if (k.previous != null) {
          delta = (
            <>
              <b>{t.metrics.pp(Math.round((v - k.previous) * 100))}</b> {t.metrics.vsPrevious}
              {k.worse && onsetStep && <> · <span className="mono">{onsetStep}</span></>}
            </>
          )
        }
        break
    }
  }
  return (
    <div className={k.worse ? 'w' : ''}>
      <div className="l">{t.metrics.kpi[k.id]}</div>
      <div className="v">{value}</div>
      <div className="dl">{delta}</div>
    </div>
  )
}

function Timetable({ m }: { m: RepoMetrics }) {
  const to = Date.parse(m.to)
  const rows = m.timetable.map((r) => {
    const end = (to - Date.parse(r.closedOn)) / DAY
    const total = r.stages[0] + r.stages[1] + r.stages[2]
    return { ...r, end, total }
  })
  const span0 = Math.max(7, ...rows.map((r) => r.end + r.total / 24))
  const D = Math.ceil(span0 / 7) * 7
  const RH = 24
  const BH = 14
  const T = 22
  const height = T + rows.length * RH + 4
  return (
    <Chart height={height} label={t.metrics.timetable(rows.length)}>
      {(W) => {
        const L = Math.min(260, Math.round(W * 0.26))
        const R = 72
        const x = (d: number) => L + ((D - d) / D) * (W - L - R)
        const ticks = Array.from({ length: D / 7 + 1 }, (_, i) => i * 7)
        return (
          <>
            {ticks.map((d) => (
              <g key={d}>
                <line className="grid" x1={x(d)} x2={x(d)} y1={T - 6} y2={T + rows.length * RH} />
                <text x={x(d)} y={T - 10} textAnchor="middle">
                  {t.metrics.daysAgo(d)}
                </text>
              </g>
            ))}
            {rows.map((r, i) => {
              const y = T + i * RH + (RH - BH) / 2
              let start = r.end + r.total / 24
              return (
                <g key={r.key} className="clickrow" onClick={() => go({ screen: 'pr', key: r.key })}>
                  <text x={0} y={y + 11} className="prn">
                    #{r.id}
                  </text>
                  <text x={44} y={y + 11} className="pr">
                    {clip(r.title, Math.floor((L - 56) / 6.6))}
                  </text>
                  {r.stages.map((h, k) => {
                    const x0 = x(start)
                    start -= h / 24
                    const x1 = x(start)
                    const gap = (k ? 1 : 0) + (k < 2 ? 1 : 0)
                    return <HBar key={k} x={x0 + (k ? 1 : 0)} y={y} w={x1 - x0 - gap} h={BH} fill={STAGE_FILL[k] as string} round={k === 2} title={`#${r.id} · ${t.metrics.stages[k]}: ${span(h)}`} />
                  })}
                  <text x={x(r.end) + 8} y={y + 11} className={r.total > 48 ? 'lab' : ''}>
                    {span(r.total)}
                  </text>
                </g>
              )
            })}
          </>
        )
      }}
    </Chart>
  )
}

function clip(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s
}

const monthOf = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(t.locale, { month: 'short' })

/** Month names under the weeks where a month starts. */
function monthLabels(weekly: WeekPoint[]): (string | null)[] {
  return weekly.map((w, i) => (i === 0 || monthOf(w.start) !== monthOf((weekly[i - 1] as WeekPoint).start) ? monthOf(w.start) : null))
}

const H = 170
const BASE = 146
const TOP = 10

export function Throughput({ weekly, height = H }: { weekly: WeekPoint[]; height?: number }) {
  const baseline = height - (H - BASE)
  const max = niceMax(Math.max(...weekly.map((w) => w.merged)))
  const labels = monthLabels(weekly)
  const last = weekly.length - 1
  return (
    <Chart height={height} label={t.metrics.throughput}>
      {(W) => {
        const l = 24
        const step = (W - l - 8) / weekly.length
        const bw = Math.max(4, Math.min(16, step * 0.6))
        const y = (n: number) => baseline - (n / max) * (baseline - TOP)
        return (
          <>
            {[0, max / 2, max].map((n) => (
              <g key={n}>
                <line className={n ? 'grid' : 'base'} x1={l} x2={W} y1={y(n)} y2={y(n)} />
                <text x={l - 6} y={y(n) + 4} textAnchor="end">{n}</text>
              </g>
            ))}
            {weekly.map((w, i) => (
              <VBar key={w.start} x={l + i * step + (step - bw) / 2} y={y(w.merged)} w={bw} h={baseline - y(w.merged)} fill="var(--viz-2)" title={`${w.start}: ${w.merged} PR`} />
            ))}
            {weekly[last] && (
              <text x={l + last * step + step / 2} y={y(weekly[last].merged) - 6} textAnchor="middle" className="lab">
                {weekly[last].merged}
              </text>
            )}
            {labels.map((m, i) => m && <text key={i} x={l + i * step + step / 2} y={baseline + 16} textAnchor="middle">{m}</text>)}
          </>
        )
      }}
    </Chart>
  )
}

const BUCKET_LABEL: Record<RepoMetrics['sizes'][number]['bucket'], string> = {
  '<50': '< 50',
  '50-200': '50–200',
  '200-400': '200–400',
  '400-800': '400–800',
  '800+': '800+'
}

function Sizes({ sizes }: { sizes: RepoMetrics['sizes'] }) {
  const max = niceMax(Math.max(...sizes.map((s) => s.count)))
  return (
    <Chart height={H} label={t.metrics.sizes}>
      {(W) => {
        const l = 24
        const step = (W - l - 8) / sizes.length
        const bw = Math.min(28, step * 0.5)
        const y = (n: number) => BASE - (n / max) * (BASE - TOP)
        return (
          <>
            {[0, max / 2, max].map((n) => (
              <g key={n}>
                <line className={n ? 'grid' : 'base'} x1={l} x2={W} y1={y(n)} y2={y(n)} />
                <text x={l - 6} y={y(n) + 4} textAnchor="end">{n}</text>
              </g>
            ))}
            {sizes.map((s, i) => {
              const big = i >= 3
              const cx = l + i * step + step / 2
              return (
                <g key={s.bucket}>
                  <VBar x={cx - bw / 2} y={y(s.count)} w={bw} h={BASE - y(s.count)} fill={big ? 'var(--warn)' : 'var(--viz-2)'} title={`${BUCKET_LABEL[s.bucket]} ${t.metrics.linesUnit}: ${s.count} PR${big ? ` · > ${BIG_PR_LINES}` : ''}`} />
                  <text x={cx} y={BASE + 16} textAnchor="middle">{BUCKET_LABEL[s.bucket]}</text>
                  {s.count > 0 && <text x={cx} y={y(s.count) - 6} textAnchor="middle" className="lab">{s.count}</text>}
                </g>
              )
            })}
          </>
        )
      }}
    </Chart>
  )
}

function FirstTry({ weekly, onset }: { weekly: WeekPoint[]; onset: RepoMetrics['onset'] }) {
  const pts = weekly.map((w, i) => ({ i, v: w.firstTry, start: w.start })).filter((p): p is { i: number; v: number; start: string } => p.v != null)
  const lo = Math.min(50, Math.floor(Math.min(...pts.map((p) => p.v * 100), 100) / 25) * 25)
  const labels = monthLabels(weekly)
  const onsetAt = onset ? weekly.findIndex((w) => w.start === onset.week) : -1
  return (
    <Chart height={H} label={t.metrics.firstTry}>
      {(W) => {
        const l = 30
        const x = (i: number) => l + 6 + (weekly.length > 1 ? (i * (W - l - 40)) / (weekly.length - 1) : 0)
        const y = (p: number) => BASE - ((p * 100 - lo) / (100 - lo)) * (BASE - TOP)
        const line = pts.map((p, n) => `${n ? 'L' : 'M'}${x(p.i)},${y(p.v)}`).join('')
        const first = pts[0]
        const end = pts[pts.length - 1]
        const ticks = [lo, (lo + 100) / 2, 100]
        // the onset note goes left of its line when it would run past the right edge
        const left = !!onset && x(Math.max(0, onsetAt)) + 5 + t.metrics.onset(onset.step).length * 6.2 > W
        return (
          <>
            {ticks.map((p) => (
              <g key={p}>
                <line className={p > lo ? 'grid' : 'base'} x1={l} x2={W} y1={y(p / 100)} y2={y(p / 100)} />
                <text x={l - 6} y={y(p / 100) + 4} textAnchor="end">{p}%</text>
              </g>
            ))}
            {first && end && <path d={`${line}L${x(end.i)},${BASE}L${x(first.i)},${BASE}z`} fill="var(--viz-area)" />}
            {line && <path d={line} fill="none" stroke="var(--viz-2)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
            {pts.map((p) => (
              <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={p === end ? 4 : 2.5} fill="var(--viz-2)" stroke="var(--paper)" strokeWidth={p === end ? 2 : 0}>
                <title>{`${p.start}: ${pct(p.v)}`}</title>
              </circle>
            ))}
            {end && <text x={x(end.i)} y={y(end.v) - 9} textAnchor="middle" className="lab">{pct(end.v)}</text>}
            {onset && onsetAt >= 0 && (
              <g className="onset">
                <line x1={x(onsetAt)} x2={x(onsetAt)} y1={TOP} y2={BASE} />
                <text x={left ? x(onsetAt) - 5 : x(onsetAt) + 5} y={BASE - 8} textAnchor={left ? 'end' : 'start'}>
                  {t.metrics.onset(onset.step)}
                </text>
              </g>
            )}
            {labels.map((m, i) => m && <text key={i} x={x(i)} y={BASE + 16} textAnchor="middle">{m}</text>)}
          </>
        )
      }}
    </Chart>
  )
}

function Rules({ rules }: { rules: RepoMetrics['rules'] }) {
  const shown = rules.slice(0, 5)
  const RH = 33
  return (
    <Chart height={shown.length * RH} label={t.metrics.rules}>
      {(W) => {
        const max = Math.max(...shown.map((r) => r.share), 0.01)
        return shown.map((r, i) => {
          const y = i * RH
          const w = (r.share / max) * (W - 44)
          return (
            <g key={r.title}>
              <text x={0} y={y + 11} className="pr">{clip(r.title, Math.floor(W / 6.6))}</text>
              <HBar x={0} y={y + 18} w={w} h={8} fill="var(--viz-2)" title={`${r.title}: ${r.prs} PR`} />
              <text x={w + 6} y={y + 26} className="lab">{pct(r.share)}</text>
            </g>
          )
        })
      }}
    </Chart>
  )
}

function Reviewers({ m }: { m: RepoMetrics }) {
  const people = m.reviewers.filter((r) => !r.bot)
  const firsts = people.map((r) => r.medianFirstHours).filter((h): h is number => h != null).sort((a, b) => a - b)
  const mid = firsts.length ? (firsts[Math.floor(firsts.length / 2)] as number) : null
  return (
    <table className="tbl">
      <thead>
        <tr>
          <th>{t.metrics.reviewerCols.name}</th>
          <th className="r">{t.metrics.reviewerCols.reviews}</th>
          <th className="r">{t.metrics.reviewerCols.first}</th>
          <th className="r">{t.metrics.reviewerCols.approvals}</th>
        </tr>
      </thead>
      <tbody>
        {m.reviewers.slice(0, 6).map((r) => {
          // a person much slower than the team's middle reviewer is worth a look
          const slow = !r.bot && mid != null && r.medianFirstHours != null && people.length > 1 && r.medianFirstHours > mid * 2 && r.medianFirstHours > 4
          return (
            <tr key={r.name}>
              <td>{r.name}</td>
              <td className="r">{r.reviews}</td>
              <td className={slow ? 'r warn' : 'r'}>{r.medianFirstHours != null ? span(r.medianFirstHours) : '—'}</td>
              <td className="r">{r.bot ? '—' : r.approvals}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

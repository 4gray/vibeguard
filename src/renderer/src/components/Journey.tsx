import type { JourneyStop, Stages } from '@shared/types'
import { LoadingStatus, SkeletonLine } from './Skeleton'
import { t } from '../i18n'
import { errorText, usePrJourney } from '../lib/api'
import { pct, span, thousands, usd } from '../lib/format'
import { Chart, HBar, STAGE_FILL } from './charts'

/** The PR's "Path" tab: where it stopped, how it compares with the repo, what the agent cost on it. */
export function JourneyTab({ prKey }: { prKey: string }) {
  const q = usePrJourney(prKey, true)
  const j = q.data
  if (q.error) return <div className="errline">{errorText(q.error)}</div>
  if (!j) return (
    <div className="journey">
      <div className="cmp" aria-hidden="true">
        {[t.journey.open, t.journey.size, t.journey.rounds, t.journey.runs].map((label) => <div key={label}>
          <div className="l">{label}</div>
          <div className="v"><SkeletonLine width="2em" height={16} /></div>
          <SkeletonLine width="8ch" height={7} />
        </div>)}
      </div>
      <h3>{t.journey.stops}</h3>
      <LoadingStatus label={t.journey.loading} />
    </div>
  )
  const repo = j.repo
  const slow = !!repo && j.openHours > repo.openHours * 1.5
  const big = !!repo && j.repo !== null && repo.sizePercentile >= 0.8
  return (
    <div className="journey">
      <div className="cmp">
        <div className={slow ? 'w' : ''}>
          <div className="l">{j.stops.some((s) => s.kind === 'merged' || s.kind === 'declined') ? t.journey.openFor : t.journey.open}</div>
          <div className="v">{span(j.openHours)}</div>
          <div className="dl">{repo ? t.journey.median(span(repo.openHours)) : '—'}</div>
        </div>
        <div className={big ? 'w' : ''}>
          <div className="l">{t.journey.size}</div>
          <div className="v">
            {j.lines}
            <small>{t.metrics.linesUnit}</small>
          </div>
          <div className="dl">{repo ? t.journey.bigger(Math.round(repo.sizePercentile * 100)) : '—'}</div>
        </div>
        <div className={repo && j.rounds > repo.rounds + 1 ? 'w' : ''}>
          <div className="l">{t.journey.rounds}</div>
          <div className="v">{j.rounds}</div>
          <div className="dl">{repo ? t.journey.usually(String(repo.rounds)) : '—'}</div>
        </div>
        <div className={j.failedRuns ? 'w' : ''}>
          <div className="l">{t.journey.runs}</div>
          <div className="v">{j.runs}</div>
          <div className="dl">
            {!j.runs ? t.journey.noRuns : j.failedRuns && j.failedStep ? <>{t.journey.failedOn(j.failedRuns, '')}<span className="mono">{j.failedStep}</span></> : t.journey.allGreen}
          </div>
        </div>
      </div>
      {!repo && <p className="quiet small">{t.journey.noBaseline}</p>}

      <h3>{t.journey.stops}</h3>
      <Stops stops={j.stops} />

      <div className="pjcols">
        <div>
          <h3>
            {t.journey.where} <small>{span(j.openHours)}</small>
          </h3>
          <Split mine={j.stages} repo={repo?.stages ?? null} />
          <div className="help">{t.journey.whereNote(t.metrics.stages[maxAt(j.stages)].toLowerCase())}</div>
        </div>
        <div>
          <h3>
            {t.journey.spend} <small>{t.journey.spendSub}</small>
          </h3>
          {j.spend.length ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t.journey.spendCols.what}</th>
                  <th className="r">{t.journey.spendCols.runs}</th>
                  <th className="r">{t.journey.spendCols.tokens}</th>
                  <th className="r">$</th>
                </tr>
              </thead>
              <tbody>
                {j.spend.map((s) => (
                  <tr key={s.kind}>
                    <td>{t.journey.spendKind[s.kind]}</td>
                    <td className="r">{s.runs}</td>
                    <td className="r">{thousands(s.tokens)}</td>
                    <td className="r">{usd(s.usd).slice(1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="quiet small">{t.journey.noSpend}</p>
          )}
        </div>
      </div>
    </div>
  )
}

const maxAt = (s: Stages): 0 | 1 | 2 => s.indexOf(Math.max(...s)) as 0 | 1 | 2

function stopLabel(s: JourneyStop): string {
  const base = t.journey.stop[s.kind]
  if (!s.count || s.count < 2) return base
  return s.kind === 'push' ? `${base} · ${t.journey.pushes(s.count)}` : `${base} ${t.journey.times(s.count)}`
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(t.locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' })
}

/** The stops on one line, placed by time but never closer than a label's width. */
function Stops({ stops }: { stops: JourneyStop[] }) {
  const Y = 50
  return (
    <Chart height={110} label={t.journey.stops}>
      {(W) => {
        const l = 8
        const r = 8
        const t0 = Date.parse(stops[0]?.at ?? '')
        const t1 = Date.parse(stops[stops.length - 1]?.at ?? '')
        const scale = (ms: number) => (t1 > t0 ? (ms - t0) / (t1 - t0) : 0)
        const gap = Math.min(110, (W - l - r) / Math.max(1, stops.length - 1))
        const xs: number[] = []
        stops.forEach((s, i) => {
          const want = l + scale(Date.parse(s.at)) * (W - l - r)
          xs.push(i ? Math.max(want, (xs[i - 1] as number) + gap) : l)
        })
        // pushing stops apart can overrun the right edge: squeeze back into the width
        const last = xs[xs.length - 1] ?? l
        const k = last > W - r ? (W - r - l) / (last - l) : 1
        const x = (i: number) => l + ((xs[i] as number) - l) * k
        return (
          <>
            <line x1={x(0)} x2={x(stops.length - 1)} y1={Y} y2={Y} stroke="var(--ink-3)" strokeWidth={1.5} />
            {stops.map((s, i) => {
              const bad = s.kind === 'pipeline-failed' || s.kind === 'changes-requested'
              const open = s.kind === 'now'
              const up = i % 2 === 1
              const anchor = i === 0 ? 'start' : i === stops.length - 1 ? 'end' : 'middle'
              const sub = s.who ?? when(s.at)
              return (
                <g key={`${s.kind}-${s.at}-${i}`}>
                  <circle
                    cx={x(i)}
                    cy={Y}
                    r={5}
                    fill={open ? 'var(--paper)' : bad ? 'var(--fail)' : 'var(--ink-2)'}
                    stroke={open ? 'var(--ink-2)' : 'var(--paper)'}
                    strokeWidth={open ? 1.5 : 2}
                  >
                    <title>{`${stopLabel(s)} · ${when(s.at)}${s.who ? ` · ${s.who}` : ''}`}</title>
                  </circle>
                  <text x={x(i)} y={up ? Y - 16 : Y + 24} textAnchor={anchor} className="pr" style={bad ? { fill: 'var(--fail)' } : undefined}>
                    {stopLabel(s)}
                  </text>
                  <text x={x(i)} y={up ? Y - 30 : Y + 39} textAnchor={anchor} className={s.kind === 'pipeline-failed' ? 'mono' : undefined}>
                    {sub}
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

/** This PR's time split next to the repo's median split. */
function Split({ mine, repo }: { mine: Stages; repo: Stages | null }) {
  const rows: [string, Stages][] = [[t.journey.thisPr, mine], ...(repo ? [[t.journey.repoMedian, repo] as [string, Stages]] : [])]
  const max = Math.max(...rows.map(([, s]) => s[0] + s[1] + s[2]), 1)
  return (
    <>
      <div className="panel" style={{ margin: '4px 0 6px' }}>
        <div className="lg">
          {t.metrics.stages.map((s, i) => (
            <span key={s}>
              <i style={{ background: STAGE_FILL[i] }} />
              {s}
            </span>
          ))}
        </div>
      </div>
      <Chart height={rows.length * 28} label={t.journey.where}>
        {(W) => {
          const L = 110
          const room = W - L - 70
          return rows.map(([name, seg], i) => {
            const y = i * 28 + 4
            let x0 = L
            const total = seg[0] + seg[1] + seg[2]
            return (
              <g key={name}>
                <text x={0} y={y + 11} className="pr">{name}</text>
                {seg.map((h, k) => {
                  const w = (h / max) * room
                  const bar = <HBar key={k} x={x0 + (k ? 1 : 0)} y={y} w={w - (k ? 1 : 0) - (k < 2 ? 1 : 0)} h={14} fill={STAGE_FILL[k] as string} round={k === 2} title={`${t.metrics.stages[k]}: ${span(h)} (${pct(total ? h / total : 0)})`} />
                  x0 += w
                  return h > 0 ? bar : null
                })}
                <text x={x0 + 8} y={y + 11} className={i ? '' : 'lab'}>{span(total)}</text>
              </g>
            )
          })
        }}
      </Chart>
    </>
  )
}

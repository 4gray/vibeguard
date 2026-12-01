import { useLayoutEffect, useRef, useState } from 'react'
import type { GateId, GateState } from '@shared/types'
import { t } from '../i18n'
import { Throughput } from '../screens/Metrics'
import { gateClass, Icon, Priority } from './ui'
import './welcome-tour.css'

const refundPr = {
  id: 413, source: 'refunds/2-service', destination: 'refunds/1-model', failure: 'refund.integration.test.ts:41'
}

const steps = [
  [t.tour.title, t.tour.intro, t.list.titles.mine],
  [t.tour.inboxTitle, t.tour.inboxBody, t.rail.inbox],
  [t.tour.healthTitle, t.tour.healthBody, t.repoTabs.health],
  [t.tour.metricsTitle, t.tour.metricsBody, t.repoTabs.metrics],
  [t.tour.chatTitle, t.tour.chatBody, t.detail.chatTitle(refundPr.id)]
] as const

const gates: [GateId, GateState][] = [
  ['pipeline', 'fail'], ['review', 'pending'], ['bugbot', 'fail'], ['rules', 'fail'], ['merge', 'pass']
]
const hotFiles = [['refund.service.ts', 41], ['charge.ts', 31], ['batch.ts', 25]] as const
const weekly = [4, 6, 3, 5, 7, 5, 8, 6].map((merged, i) => ({
  start: new Date(Date.UTC(2026, 8, 7 + i * 7)).toISOString().slice(0, 10), merged, firstTry: null
}))

function Preview({ index }: { index: number }) {
  switch (index) {
    case 0:
      return <>
        <div className="tour-pr"><span className="quiet">#{refundPr.id}</span> {t.tour.refund}</div>
        <div className="mono quiet">{refundPr.source} → {refundPr.destination}</div>
        <div className="tour-gates">{gates.map(([id, state]) => (
          <div key={id}><span className="gates" aria-hidden><i className={gateClass(state)} /></span>
            <b>{t.gates.names[id]}</b><span className={state === 'fail' ? 'bad' : 'quiet'}>{t.shell.gateStates[state]}</span>
          </div>
        ))}</div>
      </>
    case 1:
      return <div className="tour-inbox">
        <div><Priority p={1} /><span>{t.tour.followTest}</span><small>{t.repoTabs.health}</small></div>
        <div><Priority p={2} /><span>{t.tour.followDoc}</span><small>#{refundPr.id}</small></div>
      </div>
    case 2:
      return <>
        <div className="tour-caption"><b>{t.health.hot}</b><small>{t.tour.commits}</small></div>
        <div className="hot">{hotFiles.map(([file, changes]) => (
          <div className="r" key={file}><span className="mono">{file}</span>
            <span className="warn">{file === 'batch.ts' && t.health.noTest}</span>
            <span className="bar" style={{ width: changes / hotFiles[0][1] * 100 + '%' }} />
            <span className="v">{changes}</span>
          </div>
        ))}</div>
      </>
    case 3:
      return <>
        <div className="tour-caption"><b>{t.metrics.throughput}</b><small>{t.metrics.scope.team}</small></div>
        <Throughput weekly={weekly} height={112} />
      </>
    default:
      return <>
        <div className="tour-question">{t.tour.question}</div>
        <div className="tour-caption"><b>{t.agentVia.fake}</b><small className="mono">{refundPr.failure}</small></div>
        <p className="tour-answer">{t.tour.answer}</p>
      </>
  }
}

export function WelcomeTour({ onDismiss }: { onDismiss: () => void }) {
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const [title, body, section] = steps[index]!
  const last = index === steps.length - 1
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    primary.current?.focus()
    return () => node.close()
  }, [])

  return <dialog className="welcome-tour" ref={dialog} aria-labelledby="tour-title" aria-describedby="tour-body"
    onKeyDown={(event) => event.stopPropagation()}
    onCancel={(event) => { event.preventDefault(); onDismiss() }}>
    <div className="tour-copy" aria-live="polite" aria-atomic="true">
      <h1 id="tour-title">{title}</h1>
      <p id="tour-body">{body}</p>
    </div>
    <figure className="tour-preview" key={section}>
      <figcaption><strong>{section}</strong><span>{t.shell.demo}</span></figcaption>
      <div className="tour-example"><Preview index={index} /></div>
    </figure>
    <footer className="tour-nav">
      <span>{t.tour.progress(index + 1, steps.length)}</span>
      <button type="button" className="btn ghost" onClick={onDismiss}>{t.tour.skip}</button>
      {index > 0 && <button type="button" className="btn" onClick={() => { if (index === 1) primary.current?.focus(); setIndex(index - 1) }}>{t.tour.back}</button>}
      <button type="button" className="btn primary" ref={primary} onClick={() => last ? onDismiss() : setIndex(index + 1)}>
        {last ? t.tour.finish : t.tour.next}{!last && <Icon name="chevR" />}
      </button>
    </footer>
  </dialog>
}

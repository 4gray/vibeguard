import type { FollowUpPriority, Gate, Readiness } from '@shared/types'
import { PRIORITY_LABEL } from '@shared/domain/followups'
import { t } from '../i18n'

const PATHS = {
  sidebar: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></></g>,
  panelR: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></></g>,
  chevL: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M15 18l-6-6 6-6"/></g>,
  chevR: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M9 18l6-6-6-6"/></g>,
  chevUD: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M7 15l5 5 5-5M7 9l5-5 5 5"/></g>,
  inbox: <g transform="scale(0.666667)" strokeWidth="1.65"><><path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13l2.5 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z"/></></g>,
  memory: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M6 3h12v18l-6-4-6 4z"/></g>,
  pr: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V9a3 3 0 0 0-3-3h-4M13 3.5L10.5 6 13 8.5"/></></g>,
  eye: <g transform="scale(0.666667)" strokeWidth="1.65"><><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></></g>,
  block: <g transform="scale(0.666667)" strokeWidth="1.65"><><path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9z"/><path d="M12 8v4M12 16h.01"/></></g>,
  repo: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></g>,
  layers: <g transform="scale(0.666667)" strokeWidth="1.65"><><path d="M12 3L2 8l10 5 10-5z"/><path d="M2 16l10 5 10-5M2 12l10 5 10-5"/></></g>,
  branch: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="6" cy="5.5" r="2.5"/><circle cx="6" cy="18.5" r="2.5"/><circle cx="18" cy="7.5" r="2.5"/><path d="M6 8v8M18 10a6 6 0 0 1-6 6H8.5"/></></g>,
  cpu: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></></g>,
  plug: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M12 22v-5M9 8V2M15 8V2M18 8v4a6 6 0 0 1-12 0V8z"/></g>,
  wallet: <g transform="scale(0.666667)" strokeWidth="1.65"><><path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v3h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2"/><path d="M3 6v13a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/></></g>,
  building: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M12 6h.01M16 6h.01M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01"/></></g>,
  contrast: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></></g>,
  key: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></></g>,
  flask: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3M7 15h10"/></g>,
  columns: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/></></g>,
  flow: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v3a3 3 0 0 0 3 3h6"/></></g>,
  bug: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="8" y="6" width="8" height="14" rx="4"/><path d="M12 20v-9M2 13h6M16 13h6M4 7l4 2M20 7l-4 2M4 19l4-2M20 19l-4-2M9.5 3l1.5 3M14.5 3L13 6"/></></g>,
  users: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0M16 3.1a4 4 0 0 1 0 7.8M22 21a7 7 0 0 0-5-6.7"/></></g>,
  link: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></g>,
  doc: <g transform="scale(0.666667)" strokeWidth="1.65"><><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></></g>,
  copy: <g transform="scale(0.666667)" strokeWidth="1.65"><><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M15 9V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h4"/></></g>,
  info: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></></g>,
  clock: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></></g>,
  dots: <g transform="scale(0.666667)" strokeWidth="1.65"><><circle cx="5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="19" cy="12" r="1" fill="currentColor"/></></g>,
  rules: <g transform="scale(0.666667)" strokeWidth="1.65"><path d="M3 6l1.5 1.5L7 5M3 13l1.5 1.5L7 12M11 6h10M11 13h10M11 20h10"/></g>,
  search: (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </>
  ),
  check: <path d="M3 8.5 6.5 12 13 4.5" />,
  cross: <path d="M4 4l8 8M12 4l-8 8" />,
  ext: <path d="M9 3h4v4M13 3 7.5 8.5M11 9.5V13H3V5h3.5" />,
  refresh: (
    <>
      <path d="M13 3v3.5H9.5M3 13V9.5h3.5" />
      <path d="M12.6 6.5A5 5 0 0 0 3.6 6M3.4 9.5a5 5 0 0 0 9 .5" />
    </>
  ),
  chev: <path d="M5 6.5 8 9.5l3-3" />,
  send: <path d="M3 8h10M9 4l4 4-4 4" />,
  chat: <path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5V11h.5" />,
  expand: <path d="M9.5 3H13v3.5M13 3 9 7M6.5 13H3V9.5M3 13l4-4" />,
  shrink: <path d="M13 3 9.5 6.5M9.5 3.5v3h3M3 13l3.5-3.5M6.5 12.5v-3h-3" />,
  bell: <path d="M4 11V7a4 4 0 0 1 8 0v4l1 1.5H3L4 11ZM6.5 14h3" />,
  code: <path d="M6 4.5 2.5 8 6 11.5M10 4.5l3.5 3.5-3.5 3.5" />,
  stop: <rect x="4.5" y="4.5" width="7" height="7" rx="1" />,
  gear: (
    <>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
    </>
  ),
  /** a "Next" line under an agent answer */
  next: <path d="M4 3v4.5A1.5 1.5 0 0 0 5.5 9H12M9.5 6.5 12 9l-2.5 2.5" />,
  plus: <path d="M8 3.5v9M3.5 8h9" />
}

export type IconName = keyof typeof PATHS

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg className={`i${className ? ` ${className}` : ''}`} viewBox="0 0 16 16" aria-hidden="true">
      {PATHS[name]}
    </svg>
  )
}

const GATE_CLASS: Record<Gate['state'], string> = { pass: '', fail: 'x', warn: 'w', pending: 'o' }

/** Five ticks, filled = passed, in the fixed gate order. */
export function GateTicks({ readiness }: { readiness: Readiness }) {
  const title = readiness.gates.map((g) => `${t.gates.names[g.id]}: ${t.shell.gateStates[g.state]}`).join(' · ')
  return (
    <span className="gates" title={title} aria-label={title}>
      {readiness.gates.map((g) => (
        <i key={g.id} className={GATE_CLASS[g.state]} />
      ))}
    </span>
  )
}

export function gateClass(state: Gate['state']): string {
  return GATE_CLASS[state]
}

/** Readiness summary as words, coloured only when it needs action. */
export function readinessText(r: Readiness): { text: string; cls: string } {
  const s = r.summary
  if (s.kind === 'ready') return { text: t.readiness.ready, cls: '' }
  if (s.kind === 'blockers') return { text: t.readiness.blockers(s.count), cls: 'bad' }
  if (s.gate === 'merge') {
    const merge = r.gates.find((g) => g.id === 'merge')?.detail
    if (merge?.gate === 'merge' && !merge.hasConflicts && merge.state) {
      return { text: t.github.merge[merge.state], cls: s.state === 'fail' ? 'bad' : 'quiet' }
    }
  }
  if (s.state === 'fail') return { text: t.readiness.fail[s.gate], cls: 'bad' }
  return { text: t.readiness.pending[s.gate], cls: s.gate === 'review' ? '' : 'quiet' }
}

export function readinessShort(r: Readiness): { text: string; fail: boolean } {
  const s = r.summary
  if (s.kind === 'ready') return { text: t.readiness.short.ready, fail: false }
  if (s.kind === 'blockers') return { text: t.readiness.short.blockers(s.count), fail: true }
  if (s.state === 'fail') {
    const merge = r.gates.find((g) => g.id === 'merge')?.detail
    if (s.gate === 'merge' && merge?.gate === 'merge' && !merge.hasConflicts && merge.state) return { text: t.gates.names.merge, fail: true }
    return { text: t.readiness.short.fail[s.gate], fail: true }
  }
  return { text: t.readiness.short.pending[s.gate], fail: false }
}

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`sw${on ? '' : ' off'}`}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  )
}

export function SelectField<T extends string>({
  value,
  options,
  onChange,
  label,
  id,
  disabled
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
  id?: string
  disabled?: boolean
}) {
  const current = options.find((o) => o.value === value)?.label ?? value
  return (
    <div className="input">
      <span className="val">{current}</span>
      <Icon name="chev" />
      <select id={id} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}

/** P0 brick, P1 ochre, P2 ink, P3 faint: the same signal colours as the rest of the app. */
export function Priority({ p }: { p: FollowUpPriority }) {
  return (
    <span className={`pri p${p}`} title={t.followUps.priorityHelp[p]}>
      {PRIORITY_LABEL[p]}
    </span>
  )
}

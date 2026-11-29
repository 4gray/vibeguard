import type { ReactNode } from 'react'
import type { FollowUpPriority, Gate, Readiness } from '@shared/types'
import { PRIORITY_LABEL } from '@shared/domain/followups'
import { t } from '../i18n'

const PATHS = {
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

export function Icon({ name, className }: { name: keyof typeof PATHS; className?: string }) {
  return (
    <svg className={`i${className ? ` ${className}` : ''}`} viewBox="0 0 16 16" aria-hidden="true">
      {PATHS[name]}
    </svg>
  )
}

const GATE_CLASS: Record<Gate['state'], string> = { pass: '', fail: 'x', warn: 'w', pending: 'o' }

/** Five ticks, filled = passed, in the fixed gate order. */
export function GateTicks({ readiness }: { readiness: Readiness }) {
  const title = readiness.gates.map((g) => `${t.gates.names[g.id]}: ${g.state}`).join(' · ')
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
  if (s.state === 'fail') return { text: t.readiness.fail[s.gate], cls: 'bad' }
  return { text: t.readiness.pending[s.gate], cls: s.gate === 'review' ? '' : 'quiet' }
}

export function readinessShort(r: Readiness): { text: string; fail: boolean } {
  const s = r.summary
  if (s.kind === 'ready') return { text: t.readiness.short.ready, fail: false }
  if (s.kind === 'blockers') return { text: t.readiness.short.blockers(s.count), fail: true }
  if (s.state === 'fail') return { text: t.readiness.short.fail[s.gate], fail: true }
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
  label
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  label: string
}) {
  const current = options.find((o) => o.value === value)?.label ?? value
  return (
    <div className="input">
      <span className="val">{current}</span>
      <Icon name="chev" />
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  )
}

export function RailItem({
  on,
  onClick,
  children,
  count,
  countFail,
  className,
  disabled,
  title
}: {
  on?: boolean
  onClick?: () => void
  children: ReactNode
  count?: ReactNode
  countFail?: boolean
  className?: string
  disabled?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      className={`item${on ? ' on' : ''}${className ? ` ${className}` : ''}`}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-current={on ? 'page' : undefined}
    >
      <span>{on ? <b>{children}</b> : children}</span>
      {count !== undefined && <span className={`c${countFail ? ' f' : ''}`}>{count}</span>}
    </button>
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

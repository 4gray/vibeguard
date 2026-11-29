import { t } from '../i18n'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Compact relative time as in the mockup: "40 min", "2 h", "yesterday", "3 days". */
export function relative(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - Date.parse(iso))
  if (diff < MIN) return t.time.justNow
  if (diff < HOUR) return t.time.minutes(Math.round(diff / MIN))
  if (diff < DAY) return t.time.hours(Math.round(diff / HOUR))
  const days = Math.round(diff / DAY)
  if (days === 1) return t.time.yesterday
  if (days < 30) return t.time.days(days)
  return new Date(iso).toLocaleDateString(t.locale, { day: 'numeric', month: 'short' })
}

/** "1 h ago", "40 min ago", "yesterday". */
export function ago(iso: string, now = Date.now()): string {
  const r = relative(iso, now)
  return r === t.time.yesterday || r === t.time.justNow ? r : t.time.ago(r)
}

export function duration(sec?: number): string {
  if (sec == null) return ''
  if (sec < 60) return t.time.seconds(sec)
  return t.time.minSec(Math.floor(sec / 60), sec % 60)
}

/** Compact duration for columns and headers: never wraps, reads at a glance. */
export function dur(sec?: number): string {
  if (sec == null) return ''
  const n = Math.max(0, Math.round(sec))
  return t.time.compact(Math.floor(n / 3600), Math.floor((n % 3600) / 60), n % 60)
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString(t.locale, { hour: '2-digit', minute: '2-digit' })
}

export function longDate(ms: number): string {
  return new Date(ms).toLocaleDateString(t.locale, { day: 'numeric', month: 'long', year: 'numeric' })
}

export function shortDate(isoDay: string): string {
  return new Date(`${isoDay}T12:00:00`).toLocaleDateString(t.locale, { weekday: 'short', day: 'numeric', month: 'short' })
}

/** 412000 → "412k", 1 200 000 → "1.2M" (per locale) */
export function thousands(n: number): string {
  if (n >= 1_000_000) return t.time.millions((n / 1_000_000).toLocaleString(t.locale, { maximumFractionDigits: 1 }))
  if (n >= 1000) return t.time.thousands(Math.round(n / 1000))
  return String(n)
}

export function usd(n: number): string {
  return `$${n.toFixed(2)}`
}

export function sha7(s: string): string {
  return s.slice(0, 7)
}

export function points(n: number): string {
  if (n === 0) return '−0'
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`
}

/** Short display for a file in a risk factor: basename, or its folder for index files. */
export function shortPath(p: string): string {
  const parts = p.split('/')
  const base = parts[parts.length - 1] ?? p
  if (/^index\.\w+$/.test(base) && parts.length > 1) return parts.slice(-3, -1).join('/')
  return base
}

export function initials(name: string): string {
  return (
    name
      .split(/[\s.]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '··'
  )
}

export function homeShort(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~')
}

/** Hours as "1 d 6 h", "7 h 40 min", "25 min": for spans of PR time. */
export function span(hours: number): string {
  const total = Math.max(0, Math.round(hours * 60))
  const d = Math.floor(total / 1440)
  const h = Math.floor((total % 1440) / 60)
  const m = total % 60
  return t.span(d, h, d ? 0 : m)
}

/** 0.714 → "71%" */
export function pct(share: number): string {
  return `${Math.round(share * 100)}%`
}

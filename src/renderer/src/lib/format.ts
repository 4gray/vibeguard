import { plural } from '../i18n'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** Compact relative time as in the mockup: "40 мин", "2 ч", "вчера", "3 дня". */
export function relative(iso: string, now = Date.now()): string {
  const diff = Math.max(0, now - Date.parse(iso))
  if (diff < MIN) return 'только что'
  if (diff < HOUR) return `${Math.round(diff / MIN)} мин`
  if (diff < DAY) return `${Math.round(diff / HOUR)} ч`
  const days = Math.round(diff / DAY)
  if (days === 1) return 'вчера'
  if (days < 30) return `${days} ${plural(days, 'день', 'дня', 'дней')}`
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })
}

/** "1 ч назад", "40 мин назад", "вчера". */
export function ago(iso: string, now = Date.now()): string {
  const r = relative(iso, now)
  return r === 'вчера' || r === 'только что' ? r : `${r} назад`
}

export function duration(sec?: number): string {
  if (sec == null) return ''
  if (sec < 60) return `${sec} с`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return s ? `${m} мин ${s} с` : `${m} мин`
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
}

/** 412000 → "412 тыс.", 1 200 000 → "1,2 млн" */
export function thousands(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 1 })} млн`
  if (n >= 1000) return `${Math.round(n / 1000)} тыс.`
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

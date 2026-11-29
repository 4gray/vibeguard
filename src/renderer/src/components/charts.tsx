// Small SVG charts for the metrics. Drawn at the element's real width so text stays 11px,
// one slate ramp for data (--viz-1…3), --warn only for what needs a look. No chart library.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/** Width of the element, following resizes. */
export function useWidth<T extends HTMLElement>(initial = 600): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null)
  const [w, setW] = useState(initial)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setW(el.clientWidth || initial)
    const ro = new ResizeObserver(([e]) => e && setW(Math.round(e.contentRect.width) || initial))
    ro.observe(el)
    return () => ro.disconnect()
  }, [initial])
  return [ref, w]
}

/** A chart box: measures itself and hands the width to the drawing. */
export function Chart({ height, label, children }: { height: number; label: string; children: (width: number) => ReactNode }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  return (
    <div ref={ref} className="chartbox">
      <svg className="ch" width={w} height={height} viewBox={`0 0 ${w} ${height}`} role="img" aria-label={label}>
        {children(w)}
      </svg>
    </div>
  )
}

/** Horizontal bar, rounded only at the data end. */
export function HBar({ x, y, w, h, fill, round = true, title }: { x: number; y: number; w: number; h: number; fill: string; round?: boolean; title?: string }) {
  const width = Math.max(1, w)
  const r = round ? Math.min(4, width / 2, h / 2) : 0
  const d = r
    ? `M${x},${y}h${width - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 -${r},${r}h-${width - r}z`
    : `M${x},${y}h${width}v${h}h-${width}z`
  return <path d={d} fill={fill}>{title && <title>{title}</title>}</path>
}

/** Vertical bar standing on the baseline, rounded at the top. */
export function VBar({ x, y, w, h, fill, title }: { x: number; y: number; w: number; h: number; fill: string; title?: string }) {
  if (h <= 0) return null
  const r = Math.min(4, w / 2, h)
  const d = `M${x},${y + h}v-${h - r}a${r},${r} 0 0 1 ${r},-${r}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - r}z`
  return <path d={d} fill={fill}>{title && <title>{title}</title>}</path>
}

/** A rounded axis maximum and its ticks: 0, half, max. */
export function niceMax(v: number, min = 4): number {
  const m = Math.max(min, v)
  const step = m <= 10 ? 2 : m <= 20 ? 5 : m <= 50 ? 10 : m <= 100 ? 20 : 50
  return Math.ceil(m / step) * step
}

export const STAGE_FILL = ['var(--viz-1)', 'var(--viz-2)', 'var(--viz-3)'] as const

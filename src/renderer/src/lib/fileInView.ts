import { useCallback, useEffect, useRef, useState } from 'react'

/** How far below the top of the scrolling column a file's header counts as "in view": past the sticky bars. */
const LINE = 120

/**
 * Tracks which file of a diff column is being read: the last file whose header has
 * scrolled up past the line under the sticky bars, or the last file once the column
 * hits the bottom. Pass `paths` and `anchorOf` stable (memoized, module-level): a new
 * value re-attaches the listeners.
 * `jump` scrolls to a file and holds the highlight on it until the
 * scroll settles, so the tree does not flicker through the files in between.
 */
export function useFileInView(paths: readonly string[], anchorOf: (path: string) => string, container: string) {
  const [current, setCurrent] = useState<string | null>(null)
  const held = useRef<string | null>(null)

  useEffect(() => {
    const root = document.querySelector<HTMLElement>(container)
    if (!root || !paths.length) return
    let frame = 0
    const measure = () => {
      frame = 0
      if (held.current) return
      const top = root.getBoundingClientRect().top + LINE
      let at: string | null = paths[0] ?? null
      for (const p of paths) {
        const el = document.getElementById(anchorOf(p))
        if (!el) continue
        if (el.getBoundingClientRect().top <= top) at = p
        else break
      }
      if (root.scrollTop > 0 && root.scrollTop + root.clientHeight >= root.scrollHeight - 2) at = paths.at(-1) ?? at
      setCurrent(at)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    const settle = () => {
      held.current = null
      onScroll()
    }
    onScroll()
    root.addEventListener('scroll', onScroll, { passive: true })
    root.addEventListener('scrollend', settle)
    window.addEventListener('resize', onScroll)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      root.removeEventListener('scroll', onScroll)
      root.removeEventListener('scrollend', settle)
      window.removeEventListener('resize', onScroll)
    }
  }, [paths, anchorOf, container])

  const jump = useCallback((path: string) => {
    const el = document.getElementById(anchorOf(path))
    if (!el) return
    held.current = path
    setCurrent(path)
    const root = document.querySelector<HTMLElement>(container)
    const near = root ? Math.abs(el.getBoundingClientRect().top - root.getBoundingClientRect().top) < root.clientHeight * 2 : false
    if (near) {
      el.scrollIntoView({ block: 'start', behavior: 'smooth' })
    } else {
      // far jumps go straight there: files skipped on the way are drawn lazily (content-visibility)
      // and only get their real height once seen, so settle again until the target stops moving
      el.scrollIntoView({ block: 'start' })
      let last = NaN
      let tries = 0
      const settle = () => {
        const top = el.getBoundingClientRect().top
        if (top !== last && tries++ < 6) {
          last = top
          el.scrollIntoView({ block: 'start' })
          requestAnimationFrame(settle)
        }
      }
      requestAnimationFrame(settle)
    }
    // no scroll happens when the file is already in place, so no scrollend either
    window.setTimeout(() => {
      if (held.current === path) held.current = null
    }, 900)
  }, [anchorOf, container])

  return { current: current !== null && paths.includes(current) ? current : null, jump }
}

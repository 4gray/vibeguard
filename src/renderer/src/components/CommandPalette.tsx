import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { PrListResult, PrRow } from '@shared/ipc'
import { t } from '../i18n'
import { api, errorText } from '../lib/api'
import { go } from '../lib/route'
import { Icon, readinessText, type IconName } from './ui'

export type Command = { label: string; icon: IconName; hint?: string; run: () => void }
type Result = Command & { id: string; search: string; pr?: string; tone?: string }

const titles = [t.shell.pullRequests, t.shell.ticketsBranches, t.shell.actions]

export function CommandPalette({ data, commands, onClose, trigger }: {
  data: PrListResult | undefined
  commands: Command[]
  onClose: () => void
  trigger: RefObject<HTMLButtonElement | null>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | undefined>()
  const qc = useQueryClient()
  const rows = new Map<string, PrRow>()
  const lists = [data, ...qc.getQueriesData<PrListResult>({ queryKey: ['prs'] }).map(([, result]) => result)]
  for (const list of lists) {
    for (const group of list?.groups ?? []) {
      for (const row of group.rows) if (!rows.has(row.key)) rows.set(row.key, row)
    }
  }

  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const matches = (value: string) => terms.every((term) => value.toLocaleLowerCase().includes(term))
  const openPr = (key: string) => go({ screen: 'pr', key })
  const pullRequests: Result[] = [...rows.values()].map<Result>((row) => {
    const label = '#' + row.id + ' ' + row.title
    const state = row.state === 'OPEN' ? readinessText(row.readiness) : { text: t.list.tabs[row.state], cls: '' }
    return {
      id: row.key, label, search: [label, row.repo, row.jiraKey, row.sourceBranch, row.destinationBranch, state.text].join(' '),
      icon: 'pr', hint: state.text + ' · ' + row.repo, tone: state.cls, pr: row.key, run: () => openPr(row.key)
    }
  }).filter((row) => matches(row.search)).slice(0, 8)
  const links: Result[] = []
  for (const epic of data?.rail.epics ?? []) {
    const label = epic.key + ' · ' + epic.title
    links.push({ id: 'epic:' + epic.key, label, search: label, icon: 'layers', hint: t.list.stackCount(epic.count),
      run: () => go({ screen: 'list', filter: { kind: 'epic', key: epic.key } }) })
  }
  for (const row of rows.values()) {
    const result = { pr: row.key, hint: row.repo + ' · #' + row.id, run: () => openPr(row.key) }
    if (row.jiraKey) links.push({ ...result, id: 'jira:' + row.key, label: row.jiraKey, search: row.jiraKey, icon: 'link' })
    links.push({ ...result, id: 'branch:' + row.key, label: row.sourceBranch, search: row.sourceBranch, icon: 'branch' })
  }
  const actions = commands.map<Result>((command) => ({ ...command, search: command.label, id: 'cmd:' + command.label }))
  const related = links.filter((row) => matches(row.search)).slice(0, 5)
  const matchingActions = actions.filter((action) => matches(action.search))
  const groups = [pullRequests, related,
    !matchingActions.length && (pullRequests.length || related.length) ? actions.slice(0, 3) : matchingActions]
  const results = groups.flat()
  const index = Math.max(0, results.findIndex((result) => result.id === picked))
  const current = results[index]
  const cursor = useMutation({ mutationFn: (key: string) => api.openInCursor(key), onSuccess: onClose })

  useEffect(() => {
    const node = dialog.current
    const restore = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : trigger.current
    node?.showModal()
    input.current?.focus()
    return () => {
      node?.close()
      if (restore?.isConnected) restore.focus()
    }
  }, [trigger])

  const execute = (result: Result, inCursor: boolean) => {
    if (inCursor && result.pr) {
      cursor.mutate(result.pr)
    } else {
      onClose()
      result.run()
    }
  }

  const keyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!results.length) return
      const next = results[(index + (event.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length]
      setPicked(next?.id)
      if (next) document.getElementById('command-' + next.id)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter' && current && !cursor.isPending) {
      event.preventDefault()
      execute(current, event.metaKey || event.ctrlKey)
    } else if (event.key === 'Tab') {
      event.preventDefault()
      input.current?.focus()
    }
  }
  return (
    <dialog ref={dialog} className="command-palette" aria-label={t.shell.palette}
      onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose() }}
      onClick={(event) => { if (event.currentTarget === event.target) onClose() }}
      onKeyDown={keyDown}>
      <div className="command-inner">
        <div className="command-search"><Icon name="search" />
          <input ref={input} value={query} onChange={(event) => { setQuery(event.target.value); setPicked(undefined); cursor.reset() }}
            role="combobox" aria-expanded="true" aria-controls="command-results" aria-autocomplete="list"
            aria-activedescendant={current ? 'command-' + current.id : undefined} placeholder={t.shell.search} aria-label={t.shell.search} />
        </div>
        <div className="command-results" id="command-results" role="listbox" aria-label={t.shell.search}>
          {!results.length && <p className="placeholder">{t.shell.noResults}</p>}
          {groups.map((group, i) => !!group.length && (
            <div key={titles[i]} role="group" aria-label={titles[i]}>
              <h6>{titles[i]}</h6>
              {group.map((result) => (
                <button key={result.id} id={'command-' + result.id} type="button" className="command-result"
                  role="option" aria-selected={current?.id === result.id} tabIndex={-1}
                  onMouseMove={() => setPicked(result.id)} onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => execute(result, event.metaKey || event.ctrlKey)}>
                  <Icon name={result.icon} /><span>{result.label}</span><small className={result.tone}>{result.hint}</small>
                </button>
              ))}
            </div>
          ))}
        </div>
        {cursor.error && <p className="bad command-error" role="alert">{errorText(cursor.error)}</p>}
        <footer><span>↑↓ {t.shell.move}</span><span>↵ {t.shell.open}</span><span>⌘↵ {t.shell.cursor}</span><span className="esc">{t.shell.esc}</span></footer>
      </div>
    </dialog>
  )
}

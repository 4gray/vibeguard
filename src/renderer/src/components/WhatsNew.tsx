import { useLayoutEffect, useRef } from 'react'
import { t } from '../i18n'
import type { ReleaseNotes } from '../lib/releaseNotes'
import './whats-new.css'

interface Props {
  version: string
  notes: ReleaseNotes | undefined
  onDismiss: () => void
}

export function WhatsNew({ version, notes, onDismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    close.current?.focus()
    return () => node.close()
  }, [])

  return (
    <dialog className="whats-new" ref={dialog} aria-labelledby="whats-new-title" aria-describedby="whats-new-version"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); onDismiss() }}>
      <header className="whats-new-header">
        <h1 id="whats-new-title">{t.whatsNew.title}</h1>
        <p id="whats-new-version">{t.whatsNew.version(version)}</p>
      </header>
      <section className="whats-new-body" tabIndex={0} aria-label={t.whatsNew.changes}>
        {notes?.changes.length ? (
          <ul className="whats-new-changes">
            {notes.changes.map(({ title, detail }) => <li key={title}><h2>{title}</h2><p>{detail}</p></li>)}
          </ul>
        ) : <p>{t.whatsNew.empty}</p>}
        {notes?.images?.map(({ src, alt }) => <img key={src} src={src} alt={alt} />)}
      </section>
      <footer className="whats-new-footer">
        <button type="button" className="btn primary" ref={close} onClick={onDismiss}>{t.whatsNew.close}</button>
      </footer>
    </dialog>
  )
}

import { t } from '../i18n'
import agentScreenshot from '../assets/releases/1.1.0-agent.png?url'
import inboxScreenshot from '../assets/releases/1.2.0-inbox.png?url'

export interface ReleaseNotes {
  changes: readonly { title: string; detail: string }[]
  images?: readonly { src: string; alt: string }[]
}

const releases: readonly { version: string; notes: ReleaseNotes }[] = [
  {
    version: '1.2.0',
    notes: {
      changes: t.whatsNew.release120,
      images: [{ src: inboxScreenshot, alt: t.whatsNew.release120InboxScreenshot }]
    }
  },
  {
    version: '1.1.0',
    notes: {
      changes: t.whatsNew.release110,
      images: [{ src: agentScreenshot, alt: t.whatsNew.release110AgentScreenshot }]
    }
  }
]

export function notesForVersion(version: string): ReleaseNotes | undefined {
  return releases.find((release) => release.version === version)?.notes
}

export function isNewRelease(version: string, lastVersion: string | null): boolean {
  // Published releases use stable numeric versions.
  return lastVersion === null || version.localeCompare(lastVersion, 'en', { numeric: true }) > 0
}

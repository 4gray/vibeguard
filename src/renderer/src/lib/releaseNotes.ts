import { t } from '../i18n'

export interface ReleaseNotes {
  changes: readonly { title: string; detail: string }[]
  images?: readonly { src: string; alt: string }[]
}

const releases: readonly { version: string | null; notes: ReleaseNotes }[] = [
  { version: null, notes: { changes: t.whatsNew.githubAndCodex } }
]

export function notesForVersion(version: string): ReleaseNotes | undefined {
  return releases.find((release) => release.version === version)?.notes
}

export function isNewRelease(version: string, lastVersion: string | null): boolean {
  // Published releases use stable numeric versions.
  return lastVersion === null || version.localeCompare(lastVersion, 'en', { numeric: true }) > 0
}

const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

export function updateFeed(platform: NodeJS.Platform, arch: string, version: string): string | undefined {
  if (platform !== 'darwin' || (arch !== 'arm64' && arch !== 'x64')) return
  return `https://update.electronjs.org/4gray/vibeguard/darwin-${arch}/${encodeURIComponent(version)}`
}

interface Updater {
  checkForUpdates(): void
  quitAndInstall(): void
  on(event: 'error', listener: (error: Error) => void): void
  on(event: 'update-available' | 'update-not-available', listener: () => void): void
  on(event: 'update-downloaded', listener: (event: unknown, notes: string, name: string, date: Date, url: string) => void): void
}

interface UpdateFeedback {
  downloading(): void
  current(): void
  failed(): void
  ready(version: string): Promise<boolean>
  log(error: unknown): void
}

export function startUpdateChecks(updater: Updater, feedback: UpdateFeedback): () => void {
  let checking = false
  let downloading = false
  let manual = false
  let downloaded: string | undefined
  let prompting = false
  let installing = false

  function failed(error: unknown): void {
    feedback.log(error)
    if (manual || installing) feedback.failed()
    checking = downloading = manual = installing = false
    downloaded = undefined
  }

  async function offerRestart(version: string): Promise<void> {
    if (prompting || installing) return
    prompting = true
    try {
      if (await feedback.ready(version)) {
        installing = true
        updater.quitAndInstall()
      }
    } catch (error) {
      failed(error)
    } finally {
      prompting = false
    }
  }

  function check(interactive = false): void {
    if (downloaded !== undefined) {
      if (interactive) void offerRestart(downloaded)
      return
    }
    if (interactive) manual = true
    if (checking) {
      if (interactive && downloading) feedback.downloading()
      return
    }
    checking = true
    try {
      updater.checkForUpdates()
    } catch (error) {
      failed(error)
    }
  }

  updater.on('error', failed)
  updater.on('update-available', () => {
    downloading = true
    if (manual) feedback.downloading()
  })
  updater.on('update-not-available', () => {
    if (manual) feedback.current()
    checking = downloading = manual = false
  })
  updater.on('update-downloaded', (_event, _notes, name, _date, url) => {
    const version = /\/VibeGuard-(\d+\.\d+\.\d+)-mac-(?:arm64|x64)\.zip$/.exec(url)?.[1] ?? name
    downloaded = version
    checking = downloading = manual = false
    void offerRestart(version)
  })
  check()
  setInterval(check, CHECK_INTERVAL_MS).unref()
  return () => check(true)
}

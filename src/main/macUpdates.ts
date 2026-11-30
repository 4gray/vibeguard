import { app, autoUpdater, BrowserWindow, dialog, Menu, MenuItem } from 'electron'
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import type { UiLanguage } from '@shared/types'
import { updates as en } from '../renderer/src/i18n/en'
import { updates as ru } from '../renderer/src/i18n/ru'
import { startUpdateChecks, updateFeed } from './updates'

const verifySignature = promisify(execFile)
const officialSignature = 'anchor apple generic and identifier "com.fourgray.vibeguard" and certificate leaf[subject.OU] = "CSX8YFB2DM" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'

export async function setupMacUpdates(language: () => UiLanguage): Promise<(() => void) | undefined> {
  if (!app.isPackaged || process.env.VG_SCREENSHOTS) return
  const url = updateFeed(process.platform, process.arch, app.getVersion())
  if (!url) return

  const bundle = resolve(process.execPath, '../../..')
  try {
    await verifySignature('/usr/bin/codesign', ['--verify', `-R=${officialSignature}`, bundle])
  } catch {
    // Local ad-hoc builds cannot install Developer ID updates.
    return
  }

  const strings = () => language() === 'ru' ? ru : en
  const show = (options: Electron.MessageBoxOptions) => {
    const window = BrowserWindow.getFocusedWindow()
    return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)
  }
  const status = (message: string) => {
    void show({ type: 'info', message, buttons: [strings().ok] })
      .catch((error: unknown) => console.error('[vibeguard] Update dialog:', error))
  }
  const log = (error: unknown) => console.error('[vibeguard] Update:', error)

  autoUpdater.setFeedURL({ url })
  const check = startUpdateChecks(autoUpdater, {
    downloading: () => status(strings().downloading),
    current: () => status(strings().current(app.getVersion())),
    failed: () => status(strings().failed),
    ready: async (version) => {
      const t = strings()
      const { response } = await show({
        type: 'info',
        message: t.ready(version),
        detail: t.restartDetail,
        buttons: [t.restart, t.later],
        defaultId: 1,
        cancelId: 1,
        noLink: true
      })
      return response === 0
    },
    log
  })

  const menu = Menu.getApplicationMenu()
  const item = new MenuItem({ label: strings().check, click: check })
  menu?.items[0]?.submenu?.insert(1, item)
  Menu.setApplicationMenu(menu)
  return () => {
    item.label = strings().check
    Menu.setApplicationMenu(menu)
  }
}

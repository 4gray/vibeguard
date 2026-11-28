import { app, BrowserWindow, dialog, ipcMain, safeStorage, shell } from 'electron'
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { API_METHODS, IPC_EVENT, IPC_PREFIX, type VibeApi } from '@shared/ipc'
import { AppController, type Platform } from './app'
import { MemoryStore } from './store/memory'
import { SqliteStore } from './store/sqlite'
import type { Store } from './store/types'
import { SecretVault } from './secrets'

async function openStore(): Promise<Store> {
  const dir = app.getPath('userData')
  await mkdir(dir, { recursive: true })
  try {
    const { default: Database } = await import('better-sqlite3')
    return new SqliteStore(Database, join(dir, 'vibeguard.sqlite'))
  } catch (e) {
    // native module not built for this Electron: keep the app usable, nothing persists
    console.error('[vibeguard] SQLite unavailable, using in-memory store:', e)
    return new MemoryStore()
  }
}

/** Opens a folder in the Cursor app: `open -a Cursor` on macOS, the `cursor` CLI elsewhere. */
function openInCursor(path: string): Promise<void> {
  const [cmd, args] = process.platform === 'darwin' ? ['open', ['-a', 'Cursor', path]] : ['cursor', [path]]
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
    child.once('error', () => reject(new Error('cursor-not-installed')))
    child.once('exit', (code) => (code === 0 || code === null ? resolve() : reject(new Error('cursor-not-installed'))))
    child.unref()
  })
}

/** Runtime icon: window icon on Windows/Linux, Dock icon while running unpackaged on macOS. */
const ICON_PATH = join(app.getAppPath(), 'resources/icon.png')

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    title: 'VibeGuard',
    backgroundColor: '#f4f3ef',
    ...(process.platform !== 'darwin' ? { icon: ICON_PATH } : {}),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 17 } }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(process.env.ELECTRON_RENDERER_URL ?? 'file://')) e.preventDefault()
  })
  return win
}

function loadRenderer(win: BrowserWindow, hash = ''): Promise<void> {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) return win.loadURL(`${devUrl}#${hash}`)
  return win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
}

/** Dev helper: VG_SCREENSHOTS=<dir> captures the three main screens and quits. */
async function captureScreens(win: BrowserWindow, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  const shots: [string, string][] = [
    ['1-pr-list', '/list'],
    ['2-pr-detail', '/pr/' + encodeURIComponent('acme/payments-api#413')],
    ['3-repo-settings', '/settings/' + encodeURIComponent('acme/payments-api')],
    ['4-connections', '/account']
  ]
  for (const [name, hash] of shots) {
    await loadRenderer(win, hash)
    await new Promise((r) => setTimeout(r, 1500))
    const img = await win.webContents.capturePage()
    await writeFile(join(dir, `${name}.png`), img.toPNG())
  }
}

app.whenReady().then(async () => {
  // packaged macOS builds take the icon from build/icon.icns in the bundle
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(ICON_PATH)
  const store = await openStore()
  const platform: Platform = {
    pickFolder: async () => {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    saveFile: async (defaultPath, content) => {
      const r = await dialog.showSaveDialog({ defaultPath, filters: [{ name: 'YAML', extensions: ['yaml', 'yml'] }] })
      if (r.canceled || !r.filePath) return null
      await writeFile(r.filePath, content, 'utf8')
      return r.filePath
    },
    openExternal: (url) => shell.openExternal(url),
    openInCursor: (path) => openInCursor(path)
  }
  const controller = new AppController({
    store,
    vault: new SecretVault(store, safeStorage),
    platform,
    fixturesDir: app.isPackaged
      ? join(process.resourcesPath, 'fixtures/sample-repos')
      : join(app.getAppPath(), 'fixtures/sample-repos'),
    agentDelayMs: 600,
    emit: (e) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC_EVENT, e)
    }
  })
  const api = controller.api()
  for (const name of API_METHODS) {
    ipcMain.handle(IPC_PREFIX + name, (_e, ...args: unknown[]) =>
      (api[name] as (...a: unknown[]) => Promise<unknown>)(...args)
    )
  }

  const win = createWindow()
  const shotsDir = process.env.VG_SCREENSHOTS
  if (shotsDir) {
    win.setSize(1440, 900)
    await captureScreens(win, shotsDir)
    app.quit()
    return
  }
  await loadRenderer(win, '/list')

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void loadRenderer(createWindow(), '/list')
  })
  app.on('will-quit', () => store.close())
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

export type { VibeApi }

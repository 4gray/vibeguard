import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, MenuItem, nativeTheme, Notification, safeStorage, shell } from 'electron'
import { spawn } from 'node:child_process'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { API_METHODS, IPC_EVENT, IPC_PREFIX, type VibeApi } from '@shared/ipc'
import { captureSocketPath, serveCapture } from './captureSocket'
import { AppController, type Platform } from './app'
import { MemoryStore } from './store/memory'
import { SqliteStore } from './store/sqlite'
import type { Store } from './store/types'
import { SecretVault } from './secrets'
import { githubRegistration } from './providers/github/session'
import { noticeText, watchMoreText, watchText } from './notify'
import { setupMacUpdates } from './macUpdates'
import type { WatchEvent } from '@shared/domain/watch'
import { normalizeAppearance, palette, type Appearance } from '@shared/themes'
import { en } from '../renderer/src/i18n/en'
import { ru } from '../renderer/src/i18n/ru'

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

/** The Cursor app in /Applications or ~/Applications on macOS, the `cursor` CLI on the PATH elsewhere. */
async function cursorAppInstalled(): Promise<boolean> {
  if (process.platform === 'darwin') {
    for (const dir of ['/Applications', join(app.getPath('home'), 'Applications')]) {
      if (await access(join(dir, 'Cursor.app')).then(() => true, () => false)) return true
    }
    return false
  }
  return new Promise((resolve) => {
    const child = spawn(process.platform === 'win32' ? 'where' : 'which', ['cursor'], { stdio: 'ignore' })
    child.once('error', () => resolve(false))
    child.once('exit', (code) => resolve(code === 0))
  })
}

/** Runtime icon: window icon on Windows/Linux, Dock icon while running unpackaged on macOS. */
const ICON_PATH = join(app.getAppPath(), 'resources/icon.png')

/** window background before the renderer paints, so switching never flashes the other scheme */
function windowBackground(a: Appearance): string {
  return palette(a, nativeTheme.shouldUseDarkColors).paper
}

function paintWindows(a: Appearance): void {
  for (const w of BrowserWindow.getAllWindows()) w.setBackgroundColor(windowBackground(a))
}

function applyAppearance(a: Appearance): void {
  nativeTheme.themeSource = a.mode
  paintWindows(a)
}

function createWindow(appearance: Appearance): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 760,
    show: false,
    title: 'VibeGuard',
    backgroundColor: windowBackground(appearance),
    ...(process.platform !== 'darwin' ? { icon: ICON_PATH } : {}),
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 18, y: 17 } }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      additionalArguments: [`--vg-version=${app.getVersion()}`],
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

/** Dev helper: VG_SCREENSHOTS=<dir> captures the main screens and quits; VG_APPEARANCE=slate:dark picks the theme. */
async function captureScreens(win: BrowserWindow, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  // VG_SHOTS=2,l1 captures only the shots whose names start with those prefixes
  const detail = '/pr/' + encodeURIComponent('acme/payments-api#413')
  // [file, route, script to run before the capture]
  const shots: [string, string, string?][] = [
    ['1-pr-list', '/list'],
    ['2-pr-detail', detail],
    ['3-repo-settings', '/settings/' + encodeURIComponent('acme/payments-api')],
    ['4-connections', '/account'],
    ['7-appearance', '/appearance'],
    ['9-inbox', '/inbox/new'],
    ['memory', '/memory/proposed'],
    ['n1-notifications', '/notifications'],
    ['n2-test-toast', '/list', `window.vibe.testNotification()`],
    // "Fix" on review notes: the notes with their links, then the change a Fix opens
    ['f1-fix-notes', detail, `
      document.querySelector('#pr-fold-review .fold-head[aria-expanded="false"]')?.click();
      setTimeout(() => document.querySelector('#pr-fold-bugbot')?.scrollIntoView({ block: 'start' }), 150)
    `],
    ['f2-fix-change', detail, `document.querySelector('.bugbot-finding .fix-link')?.click()`],
    // commit after Apply: Fix, Apply, then the commit form with the suggested message; then committed
    ['k1-commit', detail, `
      document.querySelector('.bugbot-finding .fix-link')?.click();
      setTimeout(() => document.querySelector('.applyband .btn.primary')?.click(), 2500);
      setTimeout(() => document.querySelector('.commitpanel')?.scrollIntoView({ block: 'center' }), 3500)
    `],
    ['k2-committed', detail, `
      document.querySelector('.bugbot-finding .fix-link')?.click();
      setTimeout(() => document.querySelector('.applyband .btn.primary')?.click(), 2500);
      setTimeout(() => document.querySelector('.commitpanel .btn.primary')?.click(), 3500);
      setTimeout(() => document.querySelector('.commitpanel')?.scrollIntoView({ block: 'center' }), 4000)
    `],
    ['s1-self-check', '/self-check', `document.querySelector('.sc-actions .btn.primary')?.click()`],
    ['8-pr-files', detail, `document.querySelectorAll('[role="tab"]')[1]?.click(); setTimeout(() => document.querySelectorAll('.df')[1]?.scrollIntoView(), 300)`],
    ['l1-step-log', `${detail}/log/${encodeURIComponent('{pipe-1873}')}/${encodeURIComponent('{step-test-integration}')}`],
    [
      'l2-step-log-search',
      `${detail}/log/${encodeURIComponent('{pipe-1873}')}/${encodeURIComponent('{step-test-integration}')}`,
      `const i = document.querySelector('.logbar input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, 'refund'); i.dispatchEvent(new Event('input', { bubbles: true })); i.focus()`
    ],
    [
      'l4-step-log-ask',
      `${detail}/log/${encodeURIComponent('{pipe-1873}')}/${encodeURIComponent('{step-test-integration}')}`,
      `document.querySelector('.la-start .btn')?.click();
       setTimeout(() => {
         const ta = document.querySelector('.logask textarea');
         Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Why did this fail?');
         ta.dispatchEvent(new Event('input', { bubbles: true }));
         setTimeout(() => {
           document.querySelector('.logask .btn.primary')?.click();
           setTimeout(() => {
             document.querySelector('.la-start .btn')?.click();
             setTimeout(() => {
               const t2 = document.querySelector('.logask textarea');
               Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t2, 'Can it retry with the same key safely?');
               t2.dispatchEvent(new Event('input', { bubbles: true }));
             }, 150);
           }, 1500);
         }, 150);
       }, 150)`
    ],
    // PR chat: conversations by source, a thread with its follow-up, a follow-up being written
    ['c1-chat-threads', detail, `document.querySelectorAll('.chatfilter button')[0]?.click(); document.querySelectorAll('.cthread')[0]?.scrollIntoView({ block: 'start' })`],
    ['c2-chat-filter', detail, `document.querySelectorAll('.chatfilter button')[1]?.click()`],
    [
      'c3-chat-follow-up',
      detail,
      `document.querySelectorAll('.chatfilter button')[0]?.click();
       setTimeout(() => {
         const th = document.querySelectorAll('.cthread')[0];
         th?.querySelector('.tfoot .fold')?.click();
         setTimeout(() => {
           th?.querySelector('.tfoot .linkish:last-child')?.click();
           setTimeout(() => {
             th?.scrollIntoView({ block: 'end' });
             const ta = document.querySelector('.chatpanel .compose textarea');
             Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, 'Would a unique index alone be enough?');
             ta.dispatchEvent(new Event('input', { bubbles: true }));
           }, 150)
         }, 150)
       }, 150)`
    ],
    [
      'c4-note-thread-link',
      detail,
      `document.querySelectorAll('.chatfilter button')[0]?.click(); document.querySelectorAll('[role="tab"]')[1]?.click(); setTimeout(() => document.querySelector('.note .thread-link')?.scrollIntoView({ block: 'center' }), 400)`
    ],
    [
      'l3-step-log-running',
      '/pr/' + encodeURIComponent('acme/payments-api#414') + `/log/${encodeURIComponent('{pipe-1876}')}/${encodeURIComponent('{step-lint-and-typecheck}')}`
    ],
  ]
  const only = process.env.VG_SHOTS?.split(',').map((x) => x.trim() + '-')
  for (const [name, hash, script] of shots) {
    if (only && !only.some((o) => name.startsWith(o))) continue
    await loadRenderer(win, hash)
    await new Promise((r) => setTimeout(r, 1500))
    // Capture the requested workspace screen without changing the profile's tour preference.
    await win.webContents.executeJavaScript("document.querySelector('dialog.welcome-tour[open]')?.close()")
    if (script) {
      await win.webContents.executeJavaScript(script)
      await new Promise((r) => setTimeout(r, name.startsWith('l4-') || name.startsWith('s1-') || name.startsWith('f2-') ? 3000 : name.startsWith('k') ? 4800 : 800))
    }
    const img = await win.webContents.capturePage()
    await writeFile(join(dir, `${name}.png`), img.toPNG())
  }
}

const requestedProfile = app.commandLine.getSwitchValue('user-data-dir')
if (requestedProfile && isAbsolute(requestedProfile)) app.setPath('userData', requestedProfile)
const primary = app.requestSingleInstanceLock()
let pendingCaptureUrl: string | undefined = process.argv.find((arg) => arg.startsWith('vibeguard://'))
let openCaptureUrl: ((url: string) => void) | undefined
const routeCapture = (url: string): void => {
  if (openCaptureUrl) openCaptureUrl(url)
  else pendingCaptureUrl = url
}
app.on('open-url', (event, url) => {
  event.preventDefault()
  routeCapture(url)
})
app.on('second-instance', (_event, args) => {
  const url = args.find((arg) => arg.startsWith('vibeguard://'))
  if (url) routeCapture(url)
  else BrowserWindow.getAllWindows()[0]?.focus()
})
if (!primary) app.quit()

if (primary) void app.whenReady().then(async () => {
  // packaged macOS builds take the icon from build/icon.icns in the bundle
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(ICON_PATH)
  const store = await openStore()
  const profile = app.getPath('userData')
  const socketPath = captureSocketPath(profile)
  const captureSupported = process.platform === 'darwin' && app.isPackaged && !process.env.VG_SCREENSHOTS
  const platform: Platform = {
    durableCapture: store instanceof SqliteStore,
    captureConfig: () => captureSupported ? JSON.stringify({
      mcpServers: {
        vibeguard: {
          type: 'stdio', command: process.execPath,
          args: [join(__dirname, 'captureHelper.js'), socketPath, resolve(process.execPath, '../../..'), profile],
          env: { ELECTRON_RUN_AS_NODE: '1' }
        }
      }
    }, null, 2) : null,
    pickFolder: async () => {
      const r = await dialog.showOpenDialog({ properties: ['openDirectory'] })
      return r.canceled ? null : (r.filePaths[0] ?? null)
    },
    saveFile: async (defaultPath, content, kind = 'yaml') => {
      const filters = kind === 'markdown' ? [{ name: 'Markdown', extensions: ['md'] }] : [{ name: 'YAML', extensions: ['yaml', 'yml'] }]
      const r = await dialog.showSaveDialog({ defaultPath, filters })
      if (r.canceled || !r.filePath) return null
      await writeFile(r.filePath, content, 'utf8')
      return r.filePath
    },
    openExternal: (url) => shell.openExternal(url),
    openInCursor: (path) => openInCursor(path),
    revealPath: (path) => shell.showItemInFolder(path),
    writeClipboard: (text) => clipboard.writeText(text),
    applyAppearance,
    env: () => ({
      app: app.getVersion(),
      electron: process.versions.electron ?? '?',
      os: `${process.platform} ${process.getSystemVersion?.() ?? ''}`.trim(),
      arch: process.arch,
      packaged: String(app.isPackaged)
    }),
    cursorApp: () => cursorAppInstalled()
  }
  const controller = new AppController({
    store,
    vault: new SecretVault(store, safeStorage),
    githubRegistration: githubRegistration(
      process.env.VG_GITHUB_APP_CLIENT_ID ?? import.meta.env.MAIN_VITE_GITHUB_APP_CLIENT_ID,
      process.env.VG_GITHUB_APP_INSTALL_URL ?? import.meta.env.MAIN_VITE_GITHUB_APP_INSTALL_URL
    ),
    platform,
    fixturesDir: app.isPackaged
      ? join(process.resourcesPath, 'fixtures/sample-repos')
      : join(app.getAppPath(), 'fixtures/sample-repos'),
    agentDelayMs: 600,
    watch: true,
    worktreeSweep: true,
    emit: (e) => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC_EVENT, e)
      if (e.type === 'assess-finished') systemNotice(e.notice)
      if (e.type === 'watch') watchNotice(e.events, e.badge)
    }
  })
  /**
   * What the watcher found: a system notification when the app is in the background (the window
   * shows its own toasts), at most three, then one that sums up the rest. A test always shows.
   */
  const watchNotice = (events: WatchEvent[], badge: number): void => {
    if (process.platform === 'darwin') app.setBadgeCount(badge)
    if (!Notification.isSupported()) return
    const shown = events.filter((e) => e.test || !BrowserWindow.getFocusedWindow())
    const lang = controller.language
    for (const e of shown.slice(0, 3)) {
      const note = new Notification({ ...watchText(e, lang), silent: e.kind !== 'ready' && e.kind !== 'pipeline-failed' && e.kind !== 'changes-requested' })
      note.on('click', () => {
        const w = BrowserWindow.getAllWindows()[0]
        if (!w) return
        if (w.isMinimized()) w.restore()
        w.show()
        w.focus()
        if (e.prKey) w.webContents.send(IPC_EVENT, { type: 'open-pr', prKey: e.prKey })
      })
      note.show()
    }
    if (shown.length > 3) new Notification(watchMoreText(shown.length - 3, lang)).show()
  }

  /** In the background, a finished assessment also shows as a system notification; a click opens the PR. */
  const systemNotice = (n: Parameters<typeof noticeText>[0]): void => {
    if (BrowserWindow.getFocusedWindow() || !Notification.isSupported()) return
    const note = new Notification({ ...noticeText(n, controller.language), silent: n.outcome === 'done' })
    note.on('click', () => {
      const w = BrowserWindow.getAllWindows()[0]
      if (!w) return
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
      w.webContents.send(IPC_EVENT, { type: 'open-pr', prKey: n.prKey })
    })
    note.show()
  }
  const api = controller.api()
  let refreshWhatsNewMenu: (() => void) | undefined
  let refreshUpdateMenu: (() => void) | undefined
  const setLanguage = api.setLanguage
  api.setLanguage = async (language) => {
    const account = await setLanguage(language)
    refreshWhatsNewMenu?.()
    refreshUpdateMenu?.()
    return account
  }
  for (const name of API_METHODS) {
    ipcMain.handle(IPC_PREFIX + name, (_e, ...args: unknown[]) =>
      (api[name] as (...a: unknown[]) => Promise<unknown>)(...args)
    )
  }

  const appearance = controller.appearance()
  nativeTheme.themeSource = appearance.mode
  // the OS switched light/dark while the mode is "system"
  nativeTheme.on('updated', () => paintWindows(controller.appearance()))
  let win = createWindow(appearance)
  const shotsDir = process.env.VG_SCREENSHOTS
  if (shotsDir) {
    if (process.env.VG_APPEARANCE) {
      // the renderer reads the theme from localStorage at startup: store it, then open a fresh window
      const [theme, mode] = process.env.VG_APPEARANCE.split(':')
      const a = normalizeAppearance({ theme, mode })
      await loadRenderer(win, '/list')
      await win.webContents.executeJavaScript(`localStorage.setItem('vg.appearance', ${JSON.stringify(JSON.stringify(a))})`)
      applyAppearance(a)
      // open the new window first: closing the last one quits the app on Linux and Windows
      const old = win
      win = createWindow(a)
      old.destroy()
    }
    win.setSize(1440, 900)
    await captureScreens(win, shotsDir)
    app.quit()
    return
  }
  if (captureSupported) {
    try {
      const stopCapture = await serveCapture(socketPath, (input) => controller.capture(input))
      app.on('will-quit', stopCapture)
    } catch (error) {
      console.error('[vibeguard] Local capture service:', error)
    }
  }
  const initial = pendingCaptureUrl ? controller.captureRoute(pendingCaptureUrl) : null
  pendingCaptureUrl = undefined
  await loadRenderer(win, initial ?? '/list')
  openCaptureUrl = (url) => {
    const route = controller.captureRoute(url)
    if (!route) return
    const window = BrowserWindow.getAllWindows()[0]
    if (!window) {
      void loadRenderer(createWindow(controller.appearance()), route)
      return
    }
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    window.webContents.send(IPC_EVENT, { type: 'open-requirement-route', route })
  }
  if (pendingCaptureUrl) openCaptureUrl(pendingCaptureUrl)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void loadRenderer(createWindow(controller.appearance()), '/list')
  })
  app.on('will-quit', () => {
    controller.dispose()
    store.close()
  })

  const menu = Menu.getApplicationMenu()
  const submenu = process.platform === 'darwin' ? menu?.items[0]?.submenu : menu?.items.find((item) => item.role === 'help')?.submenu
  if (menu && submenu) {
    const label = () => (controller.language === 'ru' ? ru : en).whatsNew.title
    const item = new MenuItem({
      id: 'whats-new',
      label: label(),
      click: () => {
        const window = BrowserWindow.getAllWindows()[0]
        if (!window) {
          void loadRenderer(createWindow(controller.appearance()), '/list/whats-new')
          return
        }
        if (window.isMinimized()) window.restore()
        window.show()
        window.focus()
        window.webContents.send(IPC_EVENT, { type: 'open-whats-new' })
      }
    })
    submenu.insert(process.platform === 'darwin' ? 1 : 0, item)
    refreshWhatsNewMenu = () => {
      item.label = label()
      Menu.setApplicationMenu(menu)
    }
    refreshWhatsNewMenu()
  }
  void setupMacUpdates(() => controller.language)
    .then((refreshMenu) => { refreshUpdateMenu = refreshMenu })
    .catch((error: unknown) => console.error('[vibeguard] Update setup:', error))
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

export type { VibeApi }

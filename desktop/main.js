'use strict'
/* Esterea POS — desktop app for the shop's tills.
   It opens the live admin at estereahome.com, so products, stock, sales and
   reports are always the production data and the screen is the same POS the
   team already uses. What the website can't do — print straight to a
   thermal printer and kick the cash drawer — comes through the narrow
   bridge in preload.js, which only the Esterea site may call. */
const { app, BrowserWindow, ipcMain, shell, Menu, session, powerSaveBlocker } = require('electron')
const path = require('path')
const { Config } = require('./lib/config')
const { createLog } = require('./lib/log')
const { createHardware } = require('./lib/hardware')
const { createUpdater } = require('./lib/updater')

const START_URL = process.env.ESTEREA_URL || 'https://www.estereahome.com/?source=desktop#/admin'
const ORIGINS = new Set(['https://www.estereahome.com', 'https://estereahome.com'])
if (process.env.ESTEREA_URL) ORIGINS.add(new URL(process.env.ESTEREA_URL).origin)
const DEBUG = !app.isPackaged || process.env.ESTEREA_DEBUG === '1'

if (process.env.ESTEREA_USER_DATA) app.setPath('userData', process.env.ESTEREA_USER_DATA)   // tests
if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0) }

let win = null
const isTrusted = url => { try { return ORIGINS.has(new URL(url).origin) } catch { return false } }

app.whenReady().then(() => {
  const dir = app.getPath('userData')
  const config = new Config(dir)
  const log = createLog(path.join(dir, 'logs'))
  const hardware = createHardware({
    config, log, BrowserWindow,
    simDir: path.join(dir, 'simulated-prints'),
    scriptPath: path.join(__dirname, 'lib', 'raw-print.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep),
  })
  const updater = createUpdater({ app, log, broadcast: s => win && !win.isDestroyed() && win.webContents.send('update:state', s) })
  log.info('app started', { version: app.getVersion(), platform: process.platform })

  const cfg = config.get()
  if (cfg.app.keepAwake) powerSaveBlocker.start('prevent-display-sleep')
  if (app.isPackaged && process.platform === 'win32') app.setLoginItemSettings({ openAtLogin: cfg.app.openAtLogin })

  // the POS needs no camera, microphone, location or notifications
  session.fromPartition('persist:esterea').setPermissionRequestHandler((_wc, _perm, cb) => cb(false))

  // ─── bridge ───
  const handle = (channel, fn) => ipcMain.handle(channel, async (e, ...args) => {
    if (!isTrusted(e.senderFrame?.url)) throw new Error('This page may not use the POS hardware')
    return fn(...args)
  })
  handle('hw:info', () => ({ version: app.getVersion(), platform: process.platform, arch: process.arch, packaged: app.isPackaged, logFile: log.file }))
  handle('hw:getConfig', () => config.get())
  handle('hw:setConfig', patch => {
    const next = config.set(patch)
    if (app.isPackaged && process.platform === 'win32') app.setLoginItemSettings({ openAtLogin: next.app.openAtLogin })
    log.info('settings changed')
    return next
  })
  handle('hw:listPrinters', async () => (await win.webContents.getPrintersAsync())
    .map(p => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault })))
  handle('hw:printReceipt', model => hardware.print(model))
  handle('hw:previewReceipt', model => hardware.preview(model))
  handle('hw:testPrint', () => hardware.testPrint())
  handle('hw:openDrawer', opts => hardware.openDrawer(opts))
  handle('hw:testDrawer', () => hardware.openDrawer({ reason: 'test', by: 'POS Hardware test', role: 'Admin' }))
  handle('hw:log', () => log.tail(200))
  handle('app:toggleFullscreen', () => { win.setFullScreen(!win.isFullScreen()); return { fullscreen: win.isFullScreen() } })
  handle('app:checkUpdates', () => updater.check())
  handle('app:installUpdate', () => updater.install())
  handle('app:updateState', () => updater.state())

  createWindow(cfg)
  updater.start()
})

function createWindow(cfg) {
  win = new BrowserWindow({
    width: 1366, height: 860, minWidth: 1024, minHeight: 640,
    title: 'Esterea POS', backgroundColor: '#f6f5ef', show: false, autoHideMenuBar: true,
    fullscreen: !!cfg.app.startFullscreen && !process.env.ESTEREA_WINDOWED,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      partition: 'persist:esterea',          // stays signed in across restarts
      spellcheck: false, devTools: DEBUG,
    },
  })
  win.once('ready-to-show', () => win.show())

  const wc = win.webContents
  // stay on the Esterea site; anything else opens in the normal browser
  wc.on('will-navigate', (e, url) => {
    if (isTrusted(url) || url.startsWith('file:')) return
    e.preventDefault()
    if (/^https?:/.test(url)) shell.openExternal(url)
  })
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3) return                     // -3 = aborted by a newer navigation
    win.loadFile(path.join(__dirname, 'offline.html'), { query: { url: START_URL, reason: desc } })
  })
  wc.on('render-process-gone', () => win.loadURL(START_URL))   // recover instead of a white screen

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    { label: 'View', submenu: [
      { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => wc.reload() },
      { label: 'Full Screen', accelerator: process.platform === 'darwin' ? 'Ctrl+Cmd+F' : 'F11', click: () => win.setFullScreen(!win.isFullScreen()) },
      { type: 'separator' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'resetZoom' },
      ...(DEBUG ? [{ role: 'toggleDevTools' }] : []),
    ] },
    { role: 'editMenu' },
  ]))

  win.loadURL(START_URL)
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } })
app.on('window-all-closed', () => app.quit())

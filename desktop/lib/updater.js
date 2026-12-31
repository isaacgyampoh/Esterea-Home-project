'use strict'
/* Automatic updates from the GitHub release (electron-updater). New
   versions download in the background and install when the app is next
   closed, or at once from POS Hardware — never in the middle of a sale. */
function createUpdater({ app, log, broadcast }) {
  let st = { status: 'idle', current: app.getVersion() }
  const set = patch => { st = { ...st, ...patch }; broadcast(st); return st }

  // macOS will only apply signed updates; the Mac build is for testing.
  const supported = app.isPackaged && process.platform === 'win32'
  if (!supported) {
    st = { ...st, status: 'unsupported', reason: app.isPackaged ? 'Automatic updates are for the Windows app' : 'Development build' }
    return { start() {}, check: async () => st, install: async () => st, state: () => st }
  }

  const { autoUpdater } = require('electron-updater')
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = { info: m => log.info('updater ' + m), warn: m => log.info('updater ' + m), error: m => log.error('updater ' + m), debug: () => {} }
  autoUpdater.on('checking-for-update', () => set({ status: 'checking', error: null }))
  autoUpdater.on('update-not-available', () => set({ status: 'current', checkedAt: new Date().toISOString() }))
  autoUpdater.on('update-available', i => set({ status: 'downloading', version: i.version, progress: 0 }))
  autoUpdater.on('download-progress', p => set({ status: 'downloading', progress: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', i => set({ status: 'ready', version: i.version, progress: 100 }))
  autoUpdater.on('error', e => set({ status: 'error', error: String(e?.message || e).split('\n')[0] }))

  const check = async () => { try { await autoUpdater.checkForUpdates() } catch (e) { set({ status: 'error', error: e.message }) } return st }
  return {
    start() { setTimeout(check, 15000); setInterval(check, 4 * 60 * 60 * 1000) },
    check,
    install: async () => { if (st.status === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); return st },
    state: () => st,
  }
}
module.exports = { createUpdater }

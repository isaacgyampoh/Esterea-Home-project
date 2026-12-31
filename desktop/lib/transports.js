'use strict'
const net = require('net')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFile } = require('child_process')

const run = (cmd, args, opts) => new Promise((resolve, reject) => {
  execFile(cmd, args, { windowsHide: true, timeout: 20000, ...opts }, (err, stdout, stderr) => {
    if (err) { err.stdout = String(stdout || ''); err.stderr = String(stderr || ''); reject(err) }
    else resolve(String(stdout || ''))
  })
})

function tmpFile(buf) {
  const f = path.join(os.tmpdir(), `esterea-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.bin`)
  fs.writeFileSync(f, buf)
  return f
}

/* ESC/POS over TCP — network thermal printers listen on port 9100. */
function sendNetwork(host, port, buf, { timeout = 6000 } = {}) {
  return new Promise((resolve, reject) => {
    if (!host) return reject(new Error('No printer IP address set'))
    let done = false
    const finish = err => { if (done) return; done = true; sock.destroy(); err ? reject(err) : resolve() }
    const sock = net.createConnection({ host, port: Number(port) || 9100 })
    sock.setTimeout(timeout, () => finish(new Error(`Printer at ${host}:${port || 9100} did not respond`)))
    sock.on('error', e => finish(new Error(e.code === 'ECONNREFUSED' ? `Printer at ${host}:${port || 9100} refused the connection — is it on?`
      : e.code === 'EHOSTUNREACH' || e.code === 'ENETUNREACH' ? `Printer at ${host} is not reachable on this network` : e.message)))
    sock.on('connect', () => sock.end(buf, () => setTimeout(() => finish(), 150)))
  })
}

/* Raw bytes to an installed printer queue. */
async function sendRaw(printerName, buf, { scriptPath } = {}) {
  if (!printerName) throw new Error('No printer selected')
  const file = tmpFile(buf)
  try {
    if (process.platform === 'win32') {
      try {
        const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
          '-File', scriptPath, '-PrinterName', printerName, '-Path', file])
        if (!/\bOK\b/.test(out)) throw new Error(out.trim() || 'Printer did not accept the job')
      } catch (e) {
        const msg = (e.stdout || '').trim() || (e.stderr || '').trim() || e.message
        throw new Error(msg.split('\n')[0])
      }
    } else {
      await run('lp', ['-d', printerName, '-o', 'raw', file]).catch(e => { throw new Error((e.stderr || e.message).trim().split('\n')[0]) })
    }
  } finally { fs.rm(file, { force: true }, () => {}) }
}

/* Through the printer's own driver, silently (no dialog), sized to the roll. */
function printHtml(BrowserWindow, html, { deviceName, paperMm = 80, copies = 1 } = {}) {
  return new Promise((resolve, reject) => {
    const w = new BrowserWindow({ show: false, width: 400, height: 800, webPreferences: { sandbox: true, javascript: true } })
    const close = () => { if (!w.isDestroyed()) w.destroy() }
    const timer = setTimeout(() => { close(); reject(new Error('Printing timed out')) }, 30000)
    w.webContents.once('did-finish-load', async () => {
      try {
        const px = await w.webContents.executeJavaScript('document.body.scrollHeight')
        const heightMicrons = Math.max(60000, Math.ceil((px / 3.7795 + 8) * 1000))
        w.webContents.print({
          silent: true, deviceName: deviceName || undefined, printBackground: false, copies,
          margins: { marginType: 'none' }, pageSize: { width: paperMm * 1000, height: heightMicrons },
        }, (ok, reason) => {
          clearTimeout(timer); close()
          ok ? resolve() : reject(new Error(reason === 'cancelled' ? 'Printing was cancelled' : `Printer error: ${reason || 'unknown'}`))
        })
      } catch (e) { clearTimeout(timer); close(); reject(e) }
    })
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  })
}

/* No hardware yet: keep what would have been printed, as bytes and text. */
function simulate(dir, kind, buf, text) {
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const base = path.join(dir, `${stamp}-${kind}`)
  fs.writeFileSync(base + '.bin', buf)
  if (text != null) fs.writeFileSync(base + '.txt', text)
  return base
}

module.exports = { sendNetwork, sendRaw, printHtml, simulate }

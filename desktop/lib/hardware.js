'use strict'
const path = require('path')
const receipt = require('./receipt')
const { Escpos } = require('./escpos')
const T = require('./transports')

const MANAGER_ROLES = ['Admin', 'Owner', 'Manager']
const TRANSIENT = /did not respond|refused|not reachable|timed out|ECONNRESET|EPIPE/i

/* Receipt printing and the cash drawer, for whatever printer this till has.
   deps: { config, log, BrowserWindow, simDir, scriptPath, transports? } */
function createHardware(deps) {
  const t = deps.transports || T
  let queue = Promise.resolve()
  // one job at a time: two receipts must never interleave on one printer
  const serial = fn => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p }

  async function sendBytes(cfg, buf, text, kind) {
    const p = cfg.printer
    switch (p.type) {
      case 'escpos-network': return t.sendNetwork(p.host, p.port, buf)
      case 'escpos-usb':     return t.sendRaw(p.name, buf, { scriptPath: deps.scriptPath })
      case 'system':         return t.sendRaw(p.name, buf, { scriptPath: deps.scriptPath })   // drawer kick only
      case 'simulator':      deps.lastSim = t.simulate(deps.simDir, kind, buf, text); return
      default: throw new Error('No receipt printer is set up — choose one in POS Hardware')
    }
  }

  async function printOnce(model, cfg) {
    const lay = receipt.layout(model, cfg)
    const text = receipt.toText(lay)
    if (cfg.printer.type === 'none') throw new Error('No receipt printer is set up — choose one in POS Hardware')
    for (let i = 0; i < cfg.printer.copies; i++) {
      if (cfg.printer.type === 'system') {
        await t.printHtml(deps.BrowserWindow, receipt.toHtml(lay, cfg), { deviceName: cfg.printer.name, paperMm: cfg.printer.paper })
      } else {
        await sendBytes(cfg, receipt.toEscpos(lay, cfg), text, 'receipt')
      }
    }
    return text
  }

  const withRetry = async fn => {
    try { return await fn() } catch (e) {
      if (!TRANSIENT.test(e.message)) throw e
      await new Promise(r => setTimeout(r, deps.retryDelayMs ?? 1500))
      return fn()
    }
  }

  return {
    preview(model, cfgOverride) {
      const cfg = cfgOverride || deps.config.get()
      const lay = receipt.layout(model || sampleReceipt(), cfg)
      return { text: receipt.toText(lay), width: lay.width, html: receipt.toHtml(lay, cfg) }
    },

    print(model) {
      return serial(async () => {
        const cfg = deps.config.get()
        try {
          await withRetry(() => printOnce(model, cfg))
          deps.log.info('receipt printed', { receipt: model.receiptNo, via: cfg.printer.type, reprint: !!model.reprint })
          return { ok: true, via: cfg.printer.type, simulated: cfg.printer.type === 'simulator' ? deps.lastSim : undefined }
        } catch (e) {
          deps.log.error('receipt failed', { receipt: model.receiptNo, via: cfg.printer.type, error: e.message })
          return { ok: false, error: e.message }
        }
      })
    },

    openDrawer({ reason = 'manual', by = '', role = '' } = {}) {
      return serial(async () => {
        const cfg = deps.config.get()
        if (!cfg.drawer.enabled) return { ok: false, error: 'The cash drawer is turned off in POS Hardware' }
        if (reason === 'manual' && !MANAGER_ROLES.includes(role)) {
          deps.log.error('drawer refused', { reason, by, role })
          return { ok: false, error: 'Only a manager can open the cash drawer' }
        }
        if (cfg.printer.type === 'none') return { ok: false, error: 'The drawer opens through the receipt printer — set one up first' }
        const buf = new Escpos().init().drawer(cfg.drawer.pin, cfg.drawer.onMs, cfg.drawer.offMs).build()
        try {
          await withRetry(() => sendBytes(cfg, buf, `[cash drawer kick: pin ${cfg.drawer.pin}, reason ${reason}, by ${by || '-'}]`, 'drawer'))
          deps.log.info('drawer opened', { reason, by, role })
          return { ok: true, simulated: cfg.printer.type === 'simulator' ? deps.lastSim : undefined }
        } catch (e) {
          deps.log.error('drawer failed', { reason, by, error: e.message })
          return { ok: false, error: e.message }
        }
      })
    },

    testPrint() {
      const m = sampleReceipt()
      m.receiptNo = 'TEST-PRINT'
      return this.print(m)
    },
  }
}

function sampleReceipt() {
  return {
    receiptNo: 'POS-SAMPLE', date: new Date().toISOString(), customer: 'Walk-in', staff: 'Test',
    items: [
      { name: '6ft 26D Christmas Tree', qty: 1, price: 1528 },
      { name: 'Bedside Table Lamp — warm white with ceramic base', qty: 2, price: 500 },
    ],
    subtotal: 2528, discount: 28, total: 2500, payment: 'Cash',
  }
}

module.exports = { createHardware, sampleReceipt, MANAGER_ROLES }

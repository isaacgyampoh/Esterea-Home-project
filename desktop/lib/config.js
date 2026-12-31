'use strict'
const fs = require('fs')
const path = require('path')

/* Per-till settings, kept on this machine (each till has its own printer). */
const DEFAULTS = Object.freeze({
  printer: {
    type: 'simulator',        // system | escpos-usb | escpos-network | simulator | none
    name: '',                 // installed printer queue (system, escpos-usb)
    host: '', port: 9100,     // escpos-network
    paper: 80,                // 80 | 58 (mm)
    charsPerLine: 0,          // 0 = automatic: 48 on 80mm, 32 on 58mm
    copies: 1,
  },
  autoPrint: true,
  receipt: {
    header: ['Esterea Home', 'Accra, Ghana - 0547927722'],
    footer: ['Thank you for shopping with us!', 'estereahome.com'],
    showStaff: true, showCustomer: true, cut: true, feedLines: 4,
  },
  drawer: {
    enabled: true, openOnCash: true,
    pin: 2, onMs: 50, offMs: 500,   // drawer kick through the receipt printer
  },
  app: { startFullscreen: true, keepAwake: true, openAtLogin: true },
})

const isObj = v => v && typeof v === 'object' && !Array.isArray(v)
function merge(base, patch) {
  const out = { ...base }
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in base)) continue                          // ignore unknown keys
    out[k] = isObj(base[k]) ? merge(base[k], isObj(v) ? v : {}) : v
  }
  return out
}

function sanitize(c) {
  const p = c.printer
  if (!['system', 'escpos-usb', 'escpos-network', 'simulator', 'none'].includes(p.type)) p.type = DEFAULTS.printer.type
  p.paper = Number(p.paper) === 58 ? 58 : 80
  p.port = Math.min(65535, Math.max(1, Number(p.port) || 9100))
  p.copies = Math.min(5, Math.max(1, Math.round(Number(p.copies) || 1)))
  p.charsPerLine = Math.min(64, Math.max(0, Math.round(Number(p.charsPerLine) || 0)))
  p.name = String(p.name || '').slice(0, 200); p.host = String(p.host || '').trim().slice(0, 100)
  const r = c.receipt
  for (const k of ['header', 'footer']) r[k] = (Array.isArray(r[k]) ? r[k] : String(r[k] || '').split('\n')).map(s => String(s).slice(0, 80)).filter(s => s.trim()).slice(0, 6)
  r.feedLines = Math.min(10, Math.max(0, Math.round(Number(r.feedLines) || 0)))
  const d = c.drawer
  d.pin = Number(d.pin) === 5 ? 5 : 2
  d.onMs = Math.min(510, Math.max(2, Number(d.onMs) || 50)); d.offMs = Math.min(510, Math.max(2, Number(d.offMs) || 500))
  for (const [k, v] of Object.entries({ autoPrint: c, enabled: d, openOnCash: d, showStaff: r, showCustomer: r, cut: r })) v[k] = !!v[k]
  for (const k of Object.keys(c.app)) c.app[k] = !!c.app[k]
  return c
}

class Config {
  constructor(dir) { this.file = path.join(dir, 'hardware.json'); this.data = this.load() }
  load() {
    try { return sanitize(merge(DEFAULTS, JSON.parse(fs.readFileSync(this.file, 'utf8')))) }
    catch { return sanitize(merge(DEFAULTS, {})) }
  }
  get() { return JSON.parse(JSON.stringify(this.data)) }
  set(patch) {
    this.data = sanitize(merge(this.data, patch))
    fs.mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2))
    fs.renameSync(tmp, this.file)                       // never a half-written file
    return this.get()
  }
}

module.exports = { Config, DEFAULTS, merge, sanitize }

'use strict'
/* Minimal ESC/POS encoder: the subset every 58mm/80mm thermal printer
   (Epson TM, Xprinter, Rongta, HPRT, Sunmi, built-in POS printers) shares. */

const ESC = 0x1b, GS = 0x1d

// Thermal printers print a single-byte code page; keep receipts in plain
// ASCII so they look the same on every model. The cedi sign has no glyph in
// any common printer code page, so amounts read "GHS".
const MAP = { '₵': 'GHS', '—': '-', '–': '-', '−': '-', '×': 'x', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '·': '-', '•': '*', '\u00a0': ' ', '\t': ' ' }
function toAscii(s) {
  return String(s ?? '')
    .replace(/[₵—–−×‘’“”…·•\u00a0\t]/g, c => MAP[c])
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]/g, '?')
}

class Escpos {
  constructor() { this.parts = [] }
  raw(bytes) { this.parts.push(Buffer.from(bytes)); return this }
  init() { return this.raw([ESC, 0x40]).raw([ESC, 0x74, 0x00]) }          // reset, code page PC437
  align(a) { return this.raw([ESC, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0]) }
  bold(on) { return this.raw([ESC, 0x45, on ? 1 : 0]) }
  size(w = 1, h = 1) { return this.raw([GS, 0x21, ((w - 1) << 4) | (h - 1)]) }
  text(s) { this.parts.push(Buffer.from(toAscii(s), 'ascii')); return this }
  line(s = '') { return this.text(s + '\n') }
  feed(n = 1) { return this.raw([ESC, 0x64, Math.max(0, Math.min(255, n))]) }
  cut() { return this.raw([GS, 0x56, 0x42, 0x00]) }                      // feed to cutter, partial cut
  /* Cash drawer kick through the printer's RJ11/RJ12 port.
     pin 2 (most drawers) or pin 5; on/off times in milliseconds. */
  drawer(pin = 2, onMs = 50, offMs = 500) {
    const t = ms => Math.max(1, Math.min(255, Math.round(ms / 2)))
    return this.raw([ESC, 0x70, pin === 5 ? 1 : 0, t(onMs), t(offMs)])
  }
  build() { return Buffer.concat(this.parts) }
}

module.exports = { Escpos, toAscii, ESC, GS }

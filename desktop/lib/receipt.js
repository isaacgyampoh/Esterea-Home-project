'use strict'
/* One receipt layout, three outputs: ESC/POS bytes (raw and network
   printers), plain text (preview and simulator) and HTML (printers driven
   through the Windows/macOS driver). */
const { Escpos, toAscii } = require('./escpos')

const money = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const charsFor = cfg => Number(cfg.printer?.charsPerLine) || (Number(cfg.printer?.paper) === 58 ? 32 : 48)

function wrap(text, width) {
  const words = toAscii(text).split(/\s+/).filter(Boolean)
  const out = []
  let cur = ''
  for (let w of words) {
    while (w.length > width) { if (cur) { out.push(cur); cur = '' } out.push(w.slice(0, width)); w = w.slice(width) }
    if (!cur) cur = w
    else if (cur.length + 1 + w.length <= width) cur += ' ' + w
    else { out.push(cur); cur = w }
  }
  if (cur) out.push(cur)
  return out.length ? out : ['']
}

// left text + right text on one line; whichever is too long is shortened
function lr(left, right, width) {
  let l = toAscii(left), r = toAscii(right)
  if (l.length + 1 + r.length > width) {
    const maxR = width - Math.min(l.length, Math.ceil(width / 3)) - 1
    if (r.length > maxR) r = r.slice(0, Math.max(1, maxR - 1)) + '.'
    const room = width - r.length - 1
    if (l.length > room) l = l.slice(0, Math.max(0, room - 1)) + '.'
  }
  return l + ' '.repeat(Math.max(1, width - l.length - r.length)) + r
}

function fmtDate(iso) {
  const d = iso ? new Date(iso) : new Date()
  if (isNaN(d)) return String(iso || '')
  const p = n => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/* rows: { t: text, align, bold, big } — big = double height (keeps width) */
function layout(r, cfg) {
  const W = charsFor(cfg), L = cfg.receipt || {}
  const rows = []
  const add = (t, o = {}) => rows.push({ t, align: o.align || 'left', bold: !!o.bold, big: !!o.big, title: !!o.title })
  const rule = ch => add(ch.repeat(W))

  const header = (L.header && L.header.length ? L.header : ['Esterea Home', 'Accra, Ghana - 0547927722'])
  header.forEach((h, i) => wrap(h, i === 0 ? Math.floor(W / 2) : W).forEach(x => add(x, { align: 'center', bold: i === 0, title: i === 0 })))
  if (r.reprint) add('*** REPRINT ***', { align: 'center', bold: true })
  if (r.voided) add('*** VOID - NOT A VALID RECEIPT ***'.slice(0, W), { align: 'center', bold: true })
  rule('-')
  add(lr('Receipt', r.receiptNo || '', W))
  add(lr('Date', fmtDate(r.date), W))
  if (L.showStaff !== false && r.staff) add(lr('Served by', r.staff, W))
  if (L.showCustomer !== false && r.customer) add(lr('Customer', r.customer, W))
  rule('-')
  for (const it of r.items || []) {
    wrap(it.name, W).forEach(x => add(x))
    add(lr(`  ${it.qty} x ${money(it.price)}`, money(it.qty * it.price), W))
  }
  rule('-')
  add(lr('Subtotal', money(r.subtotal), W))
  if (Number(r.discount) > 0) add(lr('Discount', '-' + money(r.discount), W))
  add(lr('TOTAL GHS', money(r.total), W), { bold: true, big: true })
  if (r.payment) add(lr('Paid by', r.payment, W))
  rule('-')
  const footer = (L.footer && L.footer.length ? L.footer : ['Thank you for shopping with us!', 'estereahome.com'])
  footer.forEach(f => wrap(f, W).forEach(x => add(x, { align: 'center' })))
  return { rows, width: W }
}

function toText({ rows, width }) {
  return rows.map(x => {
    if (x.align === 'center') { const pad = Math.max(0, Math.floor((width - x.t.length) / 2)); return ' '.repeat(pad) + x.t }
    if (x.align === 'right') return x.t.padStart(width)
    return x.t
  }).join('\n')
}

function toEscpos(lay, cfg, { drawer = false } = {}) {
  const e = new Escpos().init()
  if (drawer) e.drawer(cfg.drawer?.pin, cfg.drawer?.onMs, cfg.drawer?.offMs)
  for (const x of lay.rows) {
    e.align(x.align).bold(x.bold || x.title)
    if (x.title) e.size(2, 2)
    else if (x.big) e.size(1, 2)
    e.line(x.t)
    if (x.title || x.big) e.size(1, 1)
  }
  e.bold(false).align('left').feed(Math.max(0, Number(cfg.receipt?.feedLines ?? 4)))
  if (cfg.receipt?.cut !== false) e.cut()
  return e.build()
}

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
function toHtml(lay, cfg) {
  const mm = Number(cfg.printer?.paper) === 58 ? 58 : 80
  const pad = mm === 58 ? 2 : 3
  // size the monospace font so exactly one line of `width` characters
  // fills the printable width (a monospace glyph is ~0.6em wide)
  const fontPx = (((mm - 2 * pad) / lay.width) / 0.6) * 3.7795
  const body = lay.rows.map(x =>
    `<div class="${x.align}${x.bold ? ' b' : ''}${x.big ? ' big' : ''}${x.title ? ' title' : ''}">${esc(x.t) || '&nbsp;'}</div>`).join('')
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { size: ${mm}mm auto; margin: 0 }
    html, body { margin: 0; padding: 0; background: #fff; color: #000 }
    body { width: ${mm}mm; padding: 2mm ${pad}mm 6mm; box-sizing: border-box; overflow: hidden;
           font: ${fontPx.toFixed(2)}px/1.35 "Consolas", "Courier New", ui-monospace, monospace; white-space: pre }
    .center { text-align: center } .right { text-align: right } .b { font-weight: 700 }
    .big { transform: scaleY(1.7); transform-origin: top left; margin-bottom: .55em }
    .title { font-size: 2em; line-height: 1.2 }
  </style></head><body>${body}</body></html>`
}

module.exports = { layout, toText, toEscpos, toHtml, wrap, lr, money, charsFor }

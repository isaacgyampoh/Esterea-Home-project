'use strict'
const test = require('node:test')
const assert = require('node:assert')
const { layout, toText, toEscpos, toHtml } = require('../lib/receipt')
const { toAscii, Escpos } = require('../lib/escpos')
const { DEFAULTS, merge, sanitize } = require('../lib/config')
const { decode } = require('../scripts/decode')
const { sampleReceipt } = require('../lib/hardware')

const cfg = (paper, extra = {}) => sanitize(merge(DEFAULTS, { printer: { paper }, ...extra }))

for (const paper of [58, 80]) {
  test(`${paper}mm: no line is wider than the paper`, () => {
    const lay = layout({ ...sampleReceipt(), customer: 'A very long customer name that keeps on going', items: [{ name: 'X'.repeat(90), qty: 12, price: 123456.78 }] }, cfg(paper))
    const width = paper === 58 ? 32 : 48
    assert.equal(lay.width, width)
    for (const line of toText(lay).split('\n')) assert.ok(line.length <= width, `"${line}" is ${line.length} > ${width}`)
  })
}

test('totals, payment, staff and footer are on the receipt', () => {
  const text = toText(layout(sampleReceipt(), cfg(80)))
  assert.match(text, /TOTAL GHS\s+2,500\.00/)
  assert.match(text, /Discount\s+-28\.00/)
  assert.match(text, /Paid by\s+Cash/)
  assert.match(text, /Served by\s+Test/)
  assert.match(text, /Thank you for shopping with us!/)
})

test('reprints and voids are marked', () => {
  assert.match(toText(layout({ ...sampleReceipt(), reprint: true }, cfg(80))), /\*\*\* REPRINT \*\*\*/)
  assert.match(toText(layout({ ...sampleReceipt(), voided: true }, cfg(58))), /VOID/)
})

test('cedi sign, accents and dashes become printable ASCII', () => {
  assert.equal(toAscii('GH₵ 5 — Décor × 2’s'), "GHGHS 5 - Decor x 2's")
  for (const b of toEscpos(layout({ ...sampleReceipt(), customer: 'Ẹ̀ṣọ́ — ₵' }, cfg(80)), cfg(80))) assert.ok(b < 0x80)
})

test('ESC/POS output: init, text, feed and cut; decodes back to the same text', () => {
  const c = cfg(80)
  const lay = layout(sampleReceipt(), c)
  const d = decode(toEscpos(lay, c))
  assert.equal(d.commands[0], 'init')
  assert.ok(d.commands.includes('cut'))
  assert.ok(!d.commands.some(x => x.startsWith('drawer')), 'a receipt alone never opens the drawer')
  assert.ok(d.text.includes('TOTAL GHS'))
})

test('no cut when the printer has no cutter', () => {
  const c = cfg(80, { receipt: { cut: false } })
  assert.ok(!decode(toEscpos(layout(sampleReceipt(), c), c)).commands.includes('cut'))
})

test('drawer kick bytes: pin 2 and pin 5', () => {
  assert.deepEqual([...new Escpos().drawer(2, 50, 500).build()], [0x1b, 0x70, 0, 25, 250])
  assert.deepEqual([...new Escpos().drawer(5, 100, 200).build()], [0x1b, 0x70, 1, 50, 100])
})

test('HTML receipt is sized to the roll', () => {
  assert.match(toHtml(layout(sampleReceipt(), cfg(58)), cfg(58)), /size: 58mm auto/)
  assert.match(toHtml(layout(sampleReceipt(), cfg(80)), cfg(80)), /width: 80mm/)
})

test('config: unknown keys ignored, bad values corrected', () => {
  const c = sanitize(merge(DEFAULTS, { evil: 1, printer: { type: 'laser', paper: 99, port: 'x', copies: 50 }, receipt: { header: 'A\n\nB' } }))
  assert.equal(c.evil, undefined)
  assert.equal(c.printer.type, 'simulator')
  assert.equal(c.printer.paper, 80)
  assert.equal(c.printer.port, 9100)
  assert.equal(c.printer.copies, 5)
  assert.deepEqual(c.receipt.header, ['A', 'B'])
})

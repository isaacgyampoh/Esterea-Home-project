'use strict'
const test = require('node:test')
const assert = require('node:assert')
const net = require('net')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { createHardware, sampleReceipt } = require('../lib/hardware')
const { Config } = require('../lib/config')
const T = require('../lib/transports')
const { decode } = require('../scripts/decode')

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'esterea-test-'))
const silentLog = () => { const lines = []; return { lines, info: (m, e) => lines.push(['info', m, e]), error: (m, e) => lines.push(['error', m, e]), tail: () => [] } }

function fakePrinter() {
  const jobs = []
  const server = net.createServer(sock => { const c = []; sock.on('data', d => c.push(d)); sock.on('end', () => jobs.push(Buffer.concat(c))) })
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, jobs, port: server.address().port })))
}
const settle = () => new Promise(r => setTimeout(r, 250))

test('network printer: receipt arrives intact, drawer kick arrives for cash', async () => {
  const p = await fakePrinter()
  const config = new Config(tmp()); config.set({ printer: { type: 'escpos-network', host: '127.0.0.1', port: p.port } })
  const hw = createHardware({ config, log: silentLog() })
  assert.deepEqual(await hw.print(sampleReceipt()), { ok: true, via: 'escpos-network', simulated: undefined })
  assert.equal((await hw.openDrawer({ reason: 'sale', by: 'Ama', role: 'Cashier' })).ok, true)
  await settle()
  assert.equal(p.jobs.length, 2)
  assert.match(decode(p.jobs[0]).text, /TOTAL GHS\s+2,500\.00/)
  assert.ok(decode(p.jobs[1]).commands.includes('drawer:pin2:50ms/500ms'))
  p.server.close()
})

test('printer switched off: clear error, no exception, retried once', async () => {
  const p = await fakePrinter(); const port = p.port; p.server.close()
  const config = new Config(tmp()); config.set({ printer: { type: 'escpos-network', host: '127.0.0.1', port } })
  const log = silentLog()
  const hw = createHardware({ config, log, retryDelayMs: 10 })
  const r = await hw.print(sampleReceipt())
  assert.equal(r.ok, false)
  assert.match(r.error, /refused the connection/)
  assert.ok(log.lines.some(l => l[0] === 'error' && l[1] === 'receipt failed'))
})

test('transient failure then success: the one retry prints it', async () => {
  let calls = 0
  const transports = { ...T, sendNetwork: async () => { if (++calls === 1) throw new Error('Printer at x did not respond') } }
  const config = new Config(tmp()); config.set({ printer: { type: 'escpos-network', host: 'x' } })
  const hw = createHardware({ config, log: silentLog(), transports, retryDelayMs: 10 })
  assert.equal((await hw.print(sampleReceipt())).ok, true)
  assert.equal(calls, 2)
})

test('manual drawer opening is for managers only', async () => {
  const config = new Config(tmp())
  const hw = createHardware({ config, log: silentLog(), simDir: tmp() })
  const cashier = await hw.openDrawer({ reason: 'manual', by: 'Kofi', role: 'Cashier' })
  assert.equal(cashier.ok, false); assert.match(cashier.error, /manager/)
  assert.equal((await hw.openDrawer({ reason: 'manual', by: 'Esi', role: 'Manager' })).ok, true)
  assert.equal((await hw.openDrawer({ reason: 'sale', by: 'Kofi', role: 'Cashier' })).ok, true, 'a cash sale opens it for anyone')
})

test('drawer turned off or no printer: refused with a reason', async () => {
  const config = new Config(tmp()); config.set({ drawer: { enabled: false } })
  const hw = createHardware({ config, log: silentLog(), simDir: tmp() })
  assert.match((await hw.openDrawer({ reason: 'sale' })).error, /turned off/)
  config.set({ drawer: { enabled: true }, printer: { type: 'none' } })
  assert.match((await hw.openDrawer({ reason: 'sale' })).error, /receipt printer/)
  assert.match((await hw.print(sampleReceipt())).error, /No receipt printer/)
})

test('simulator writes the bytes and a readable copy', async () => {
  const dir = tmp()
  const config = new Config(tmp())
  const hw = createHardware({ config, log: silentLog(), simDir: dir })
  const r = await hw.print({ ...sampleReceipt(), receiptNo: 'POS-SIM1' })
  assert.ok(r.ok && r.simulated)
  assert.match(fs.readFileSync(r.simulated + '.txt', 'utf8'), /POS-SIM1/)
  assert.match(decode(fs.readFileSync(r.simulated + '.bin')).text, /POS-SIM1/)
})

test('print jobs never interleave', async () => {
  const order = []
  const transports = { ...T, sendNetwork: async (_h, _p, buf) => { const id = decode(buf).text.match(/POS-\d/)[0]; order.push('start ' + id); await new Promise(r => setTimeout(r, 30)); order.push('end ' + id) } }
  const config = new Config(tmp()); config.set({ printer: { type: 'escpos-network', host: 'x' } })
  const hw = createHardware({ config, log: silentLog(), transports })
  await Promise.all([1, 2, 3].map(n => hw.print({ ...sampleReceipt(), receiptNo: 'POS-' + n })))
  assert.deepEqual(order, ['start POS-1', 'end POS-1', 'start POS-2', 'end POS-2', 'start POS-3', 'end POS-3'])
})

test('copies setting prints that many', async () => {
  let n = 0
  const transports = { ...T, sendNetwork: async () => { n++ } }
  const config = new Config(tmp()); config.set({ printer: { type: 'escpos-network', host: 'x', copies: 2 } })
  await createHardware({ config, log: silentLog(), transports }).print(sampleReceipt())
  assert.equal(n, 2)
})

test('settings survive a restart and a corrupt file falls back to defaults', () => {
  const dir = tmp()
  new Config(dir).set({ printer: { paper: 58, name: 'XP-58' } })
  assert.equal(new Config(dir).get().printer.paper, 58)
  fs.writeFileSync(path.join(dir, 'hardware.json'), '{not json')
  assert.equal(new Config(dir).get().printer.paper, 80)
})

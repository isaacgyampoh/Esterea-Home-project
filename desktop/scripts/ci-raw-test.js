'use strict'
/* CI only (Windows): send a receipt and a drawer kick through the real
   Windows print spooler (raw-print.ps1) to a printer whose port is a file,
   then check the spooler delivered our ESC/POS bytes unchanged.
   Usage: node scripts/ci-raw-test.js "<printer name>" "<port file>" */
const fs = require('fs')
const path = require('path')
const { sendRaw } = require('../lib/transports')
const { layout, toEscpos } = require('../lib/receipt')
const { Escpos } = require('../lib/escpos')
const { DEFAULTS, merge, sanitize } = require('../lib/config')
const { sampleReceipt } = require('../lib/hardware')
const { decode } = require('./decode')

const [printer, portFile] = process.argv.slice(2)
const scriptPath = path.join(__dirname, '..', 'lib', 'raw-print.ps1')
const cfg = sanitize(merge(DEFAULTS, { printer: { paper: 80 } }))
const receipt = toEscpos(layout({ ...sampleReceipt(), receiptNo: 'POS-CI-RAW' }, cfg), cfg)
const kick = new Escpos().init().drawer(2, 50, 500).build()

const waitFor = async (pred, ms = 20000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (pred()) return true; await new Promise(r => setTimeout(r, 250)) }
  return false
}
const read = () => (fs.existsSync(portFile) ? fs.readFileSync(portFile) : Buffer.alloc(0))

;(async () => {
  await sendRaw(printer, receipt, { scriptPath })
  if (!(await waitFor(() => read().length >= receipt.length))) throw new Error('Spooler never wrote the receipt to the port')
  const got = read()
  if (!got.subarray(0, receipt.length).equals(receipt)) throw new Error('Receipt bytes changed on the way through the spooler')
  console.log('receipt OK:', decode(got).text.split('\n').find(l => l.includes('TOTAL')))

  fs.rmSync(portFile, { force: true })
  await sendRaw(printer, kick, { scriptPath })
  if (!(await waitFor(() => read().length >= kick.length))) throw new Error('Spooler never wrote the drawer kick')
  if (!read().subarray(0, kick.length).equals(kick)) throw new Error('Drawer kick bytes changed')
  console.log('drawer kick OK:', decode(read()).commands.join(', '))

  try { await sendRaw('No Such Printer', receipt, { scriptPath }); throw new Error('expected a failure') }
  catch (e) { if (!/Cannot open printer/.test(e.message)) throw e; console.log('missing printer reported:', e.message) }
})().catch(e => { console.error(e); process.exit(1) })

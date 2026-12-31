'use strict'
/* A pretend network receipt printer for testing before the real one
   arrives. Point the POS at this computer's IP, port 9100 (POS Hardware →
   ESC/POS network printer) and every receipt and drawer kick is shown here.
   Usage: npm run sim-printer [-- --port 9100] [-- --offline] */
const net = require('net')
const { decode } = require('./decode')
const port = Number(process.argv.find((a, i, all) => all[i - 1] === '--port')) || 9100
if (process.argv.includes('--offline')) { console.log('Simulating a switched-off printer: nothing is listening.'); process.exit(0) }

net.createServer(sock => {
  const chunks = []
  sock.on('data', d => chunks.push(d))
  sock.on('end', () => {
    const r = decode(Buffer.concat(chunks))
    console.log(`\n──── ${new Date().toLocaleTimeString()} from ${sock.remoteAddress} ────`)
    if (r.text.trim()) console.log(r.text.replace(/\n+$/, ''))
    console.log('commands:', r.commands.filter(c => !c.startsWith('align') && !c.startsWith('bold')).join(', '))
    if (r.commands.some(c => c.startsWith('drawer'))) console.log('💰 CASH DRAWER WOULD OPEN')
  })
}).listen(port, () => console.log(`Simulated ESC/POS printer listening on port ${port}`))

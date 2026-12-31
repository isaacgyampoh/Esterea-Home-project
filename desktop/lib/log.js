'use strict'
const fs = require('fs')
const path = require('path')

/* Append-only log of prints, drawer openings and faults (rotates at 2 MB). */
function createLog(dir) {
  const file = path.join(dir, 'pos.log')
  fs.mkdirSync(dir, { recursive: true })
  const write = (level, msg, extra) => {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size > 2 * 1024 * 1024) fs.renameSync(file, file + '.1')
      fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${msg}${extra ? ' ' + JSON.stringify(extra) : ''}\n`)
    } catch { /* logging must never break printing */ }
  }
  return {
    file,
    info: (m, e) => write('INFO', m, e),
    error: (m, e) => write('ERROR', m, e),
    tail(n = 200) { try { return fs.readFileSync(file, 'utf8').trim().split('\n').slice(-n) } catch { return [] } },
  }
}
module.exports = { createLog }

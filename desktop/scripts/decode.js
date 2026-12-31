'use strict'
/* Turn ESC/POS bytes back into readable text + a list of commands, so a
   simulated print can be checked without paper. */
function decode(buf) {
  const out = { text: '', commands: [] }
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i]
    if (b === 0x1b) {
      const c = buf[i + 1]
      if (c === 0x40) { out.commands.push('init'); i += 1 }
      else if (c === 0x74) { out.commands.push(`codepage:${buf[i + 2]}`); i += 2 }
      else if (c === 0x61) { out.commands.push(`align:${['left', 'center', 'right'][buf[i + 2]]}`); i += 2 }
      else if (c === 0x45) { out.commands.push(`bold:${buf[i + 2]}`); i += 2 }
      else if (c === 0x64) { out.commands.push(`feed:${buf[i + 2]}`); out.text += '\n'.repeat(buf[i + 2]); i += 2 }
      else if (c === 0x70) { out.commands.push(`drawer:pin${buf[i + 2] === 1 ? 5 : 2}:${buf[i + 3] * 2}ms/${buf[i + 4] * 2}ms`); i += 4 }
      else { out.commands.push(`esc:${c}`); i += 1 }
    } else if (b === 0x1d) {
      const c = buf[i + 1]
      if (c === 0x21) { out.commands.push(`size:${(buf[i + 2] >> 4) + 1}x${(buf[i + 2] & 15) + 1}`); i += 2 }
      else if (c === 0x56) { out.commands.push('cut'); i += 3 }
      else { out.commands.push(`gs:${c}`); i += 1 }
    } else out.text += String.fromCharCode(b)
  }
  return out
}
module.exports = { decode }

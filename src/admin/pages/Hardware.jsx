import { useEffect, useState } from 'react'
import { toast } from '../lib/hooks'
import {
  isDesktopApp, getHardwareConfig, setHardwareConfig, listPrinters, appInfo, testPrint, testDrawer,
  checkForUpdates, installUpdate, toggleFullscreen, useUpdateState,
} from '../lib/hardware'
import { Button, Input, NumberInput, Select, Toggle, TextArea, Spinner } from '../ui'
import { PageHeader, Panel } from '../ui/Layout'

const TYPES = [
  { value: 'system', label: 'Installed printer (Windows / macOS driver)' },
  { value: 'escpos-usb', label: 'ESC/POS printer — USB or built-in (raw)' },
  { value: 'escpos-network', label: 'ESC/POS network printer (IP address)' },
  { value: 'simulator', label: 'Simulator — no printer attached yet' },
  { value: 'none', label: 'No receipt printer' },
]
const HELP = {
  system: 'Prints through the printer’s own driver, sized to the roll. Works with any printer installed in Windows. The cash drawer is kicked through the same printer.',
  'escpos-usb': 'Sends ESC/POS straight to the printer through Windows, bypassing the driver. Best for USB thermal printers and the built-in printer of an all-in-one POS. Pick its name below.',
  'escpos-network': 'For Ethernet / Wi-Fi printers. Print the printer’s self-test page (hold FEED while switching it on) to find its IP address.',
  simulator: 'Receipts and drawer kicks are saved to files instead of printed, so everything can be tested before the hardware arrives.',
  none: 'No receipts are printed and the cash drawer cannot open.',
}

function UpdateRow() {
  const st = useUpdateState()
  if (!st) return null
  const label = {
    checking: 'Checking for updates…', current: 'Up to date', downloading: `Downloading ${st.version || 'update'}… ${st.progress ?? 0}%`,
    ready: `Version ${st.version} is ready`, error: `Update check failed: ${st.error}`, unsupported: st.reason, idle: 'Not checked yet',
  }[st.status] || st.status
  return (
    <div className="toggle-row" style={{ marginTop: 10 }}>
      <div><div className="toggle-row__label">Updates</div><div className="toggle-row__sub">{label}</div></div>
      {st.status === 'ready'
        ? <Button size="sm" onClick={installUpdate}>Restart & update</Button>
        : st.status !== 'unsupported' && <Button size="sm" variant="line" disabled={st.status === 'checking' || st.status === 'downloading'} onClick={checkForUpdates}>Check now</Button>}
    </div>
  )
}

export default function Hardware({ onNav }) {
  const desktop = isDesktopApp()
  const [cfg, setCfg] = useState(null)
  const [info, setInfo] = useState(null)
  const [printers, setPrinters] = useState([])
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState('')
  const [preview, setPreview] = useState('')

  useEffect(() => {
    if (!desktop) return
    getHardwareConfig().then(setCfg)
    appInfo().then(setInfo)
    listPrinters().then(p => setPrinters(Array.isArray(p) ? p : []))
    window.esterea.previewReceipt(null).then(r => setPreview(r.text), () => {})
  }, [desktop])

  if (!desktop) {
    return (
      <div>
        <PageHeader title="POS Hardware" subtitle="Receipt printers, cash drawers and barcode scanners" />
        <Panel pad>
          <p style={{ fontSize: 14, fontWeight: 700, marginBottom: 6 }}>Printers and cash drawers are set up in the Esterea POS desktop app</p>
          <p style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.6, marginBottom: 14 }}>
            Each till keeps its own printer settings, so open this page in the desktop app on that till. In a browser or on a phone, receipts print through the browser’s print dialog. Barcode scanners work everywhere: plug one in and scan on the POS screen.
          </p>
          <Button icon="download" onClick={() => onNav?.('install')}>Get the desktop app</Button>
        </Panel>
      </div>
    )
  }
  if (!cfg) return <Spinner />

  const set = (section, patch) => { setCfg(c => ({ ...c, [section]: typeof patch === 'object' && !Array.isArray(patch) ? { ...c[section], ...patch } : patch })); setDirty(true) }
  const p = cfg.printer, d = cfg.drawer, r = cfg.receipt

  async function save(quiet) {
    setSaving(true)
    const next = await setHardwareConfig(cfg)
    setSaving(false)
    if (next?.ok === false) return toast(next.error, 'bad')
    setCfg(next); setDirty(false)
    if (!quiet) toast('Hardware settings saved', 'good')
    const pv = await window.esterea.previewReceipt(null).catch(() => null)
    if (pv) setPreview(pv.text)
    return true
  }
  async function run(kind) {
    if (dirty && !(await save(true))) return
    setTesting(kind)
    const res = kind === 'print' ? await testPrint() : await testDrawer()
    setTesting('')
    const what = kind === 'print' ? 'Test receipt' : 'Cash drawer'
    if (!res.ok) return toast(`${what} failed: ${res.error}`, 'bad')
    toast(res.simulated ? `${what} simulated — saved to ${res.simulated}.txt` : kind === 'print' ? 'Test receipt sent to the printer' : 'Cash drawer opened', 'good')
  }

  const printerOptions = printers.map(x => ({ value: x.name, label: x.displayName + (x.isDefault ? ' (default)' : '') }))

  return (
    <div>
      <PageHeader title="POS Hardware" subtitle={`This till · Esterea POS ${info?.version || ''}`}
        action={<Button disabled={!dirty || saving} onClick={() => save()}>{saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}</Button>} />

      <div className="grid2-wide">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <Panel title="Receipt printer" pad>
            <Select label="Connection" value={p.type} onChange={v => set('printer', { type: v })} options={TYPES} />
            <p style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.55, margin: '-6px 0 14px' }}>{HELP[p.type]}</p>
            {(p.type === 'system' || p.type === 'escpos-usb') && (
              printerOptions.length
                ? <Select label="Printer" value={p.name} onChange={v => set('printer', { name: v })} options={printerOptions} placeholder="Choose the receipt printer…" />
                : <p style={{ fontSize: 12.5, color: 'var(--bad)', marginBottom: 14 }}>No printers are installed on this computer. Install the printer’s Windows driver, then reopen this page.</p>
            )}
            {p.type === 'escpos-network' && (
              <div className="formgrid-2">
                <Input label="Printer IP address" value={p.host} onChange={e => set('printer', { host: e.target.value })} placeholder="e.g. 192.168.1.87" />
                <NumberInput label="Port" step="1" value={p.port} onChange={v => set('printer', { port: v })} />
              </div>
            )}
            {p.type !== 'none' && (
              <div className="formgrid-2">
                <Select label="Paper width" value={String(p.paper)} onChange={v => set('printer', { paper: Number(v) })}
                  options={[{ value: '80', label: '80 mm (48 characters)' }, { value: '58', label: '58 mm (32 characters)' }]} />
                <NumberInput label="Copies" step="1" value={p.copies} onChange={v => set('printer', { copies: v })} />
              </div>
            )}
            <Toggle on={cfg.autoPrint} onToggle={() => set('autoPrint', !cfg.autoPrint)} label="Print automatically after each sale" sub="Off: print from the Sale Complete screen when the customer wants one" />
            <div style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
              <Button variant="line" icon="print" disabled={p.type === 'none' || !!testing} onClick={() => run('print')}>{testing === 'print' ? 'Printing…' : 'Test print'}</Button>
            </div>
          </Panel>

          <Panel title="Cash drawer" pad>
            <p style={{ fontSize: 12, color: 'var(--ink-2)', lineHeight: 1.55, marginBottom: 12 }}>The drawer plugs into the receipt printer (RJ11/RJ12 “DK” port) and opens when the printer sends it a pulse.</p>
            <Toggle on={d.enabled} onToggle={() => set('drawer', { enabled: !d.enabled })} label="Cash drawer connected" />
            <div style={{ height: 8 }} />
            <Toggle on={d.openOnCash} onToggle={() => set('drawer', { openOnCash: !d.openOnCash })} label="Open automatically for cash sales" sub="Card and MoMo sales never open it. Opening by hand is for managers only." />
            <div className="formgrid-3" style={{ marginTop: 14 }}>
              <Select label="Drawer pin" value={String(d.pin)} onChange={v => set('drawer', { pin: Number(v) })} options={[{ value: '2', label: 'Pin 2 (most)' }, { value: '5', label: 'Pin 5' }]} />
              <NumberInput label="Pulse on (ms)" step="1" value={d.onMs} onChange={v => set('drawer', { onMs: v })} />
              <NumberInput label="Pulse off (ms)" step="1" value={d.offMs} onChange={v => set('drawer', { offMs: v })} />
            </div>
            <Button variant="line" icon="pos" disabled={!d.enabled || p.type === 'none' || !!testing} onClick={() => run('drawer')}>{testing === 'drawer' ? 'Opening…' : 'Test cash drawer'}</Button>
          </Panel>

          <Panel title="Receipt layout" pad>
            <TextArea label="Header lines" hint="(first line is printed large)" rows={3} value={(r.header || []).join('\n')} onChange={e => set('receipt', { header: e.target.value.split('\n') })} />
            <TextArea label="Footer lines" rows={2} value={(r.footer || []).join('\n')} onChange={e => set('receipt', { footer: e.target.value.split('\n') })} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Toggle on={r.showStaff} onToggle={() => set('receipt', { showStaff: !r.showStaff })} label="Show who served the customer" />
              <Toggle on={r.showCustomer} onToggle={() => set('receipt', { showCustomer: !r.showCustomer })} label="Show customer name" />
              <Toggle on={r.cut} onToggle={() => set('receipt', { cut: !r.cut })} label="Cut the paper after each receipt" sub="Turn off for printers without a cutter" />
            </div>
            <div style={{ marginTop: 14, maxWidth: 200 }}>
              <NumberInput label="Blank lines before cut" step="1" value={r.feedLines} onChange={v => set('receipt', { feedLines: v })} />
            </div>
          </Panel>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <Panel title="Receipt preview" pad>
            <pre style={{ fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: p.paper === 58 ? 11.5 : 10, lineHeight: 1.45, background: '#fff', border: '1px dashed var(--line)', borderRadius: 8, padding: '14px 12px', overflowX: 'auto', margin: 0 }}>{preview || '…'}</pre>
            <p style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 8 }}>Save to update the preview. Amounts print as GHS: thermal printers have no cedi sign.</p>
          </Panel>
          <Panel title="Barcode scanner" pad>
            <p style={{ fontSize: 12.5, color: 'var(--ink-2)', lineHeight: 1.6 }}>
              USB and Bluetooth scanners need no setup. Plug one in, open <b>POS</b> and scan: the product goes straight into the cart. Give each product its barcode in <b>Products → Edit → Barcode</b> (scan it into the box).
            </p>
          </Panel>
          <Panel title="This app" pad>
            <Toggle on={cfg.app.startFullscreen} onToggle={() => set('app', { startFullscreen: !cfg.app.startFullscreen })} label="Start in full screen" sub="F11 switches at any time" />
            <div style={{ height: 8 }} />
            <Toggle on={cfg.app.openAtLogin} onToggle={() => set('app', { openAtLogin: !cfg.app.openAtLogin })} label="Open when Windows starts" />
            <div style={{ height: 8 }} />
            <Toggle on={cfg.app.keepAwake} onToggle={() => set('app', { keepAwake: !cfg.app.keepAwake })} label="Keep the screen on" sub="Takes effect next time the app opens" />
            <UpdateRow />
            <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
              <Button variant="line" onClick={toggleFullscreen}>Full screen on / off</Button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { FULL_ACCESS_ROLES } from './auth'

/* ─── POS hardware ───
   In the Esterea POS desktop app, window.esterea is the bridge to the
   receipt printer and cash drawer (desktop/preload.js). In a browser or the
   PWA it is absent: receipts fall back to the browser's print dialog and
   there is no drawer. Every call resolves to { ok, error } and never
   throws, so a printer fault can never get in the way of a sale. */

const bridge = () => (typeof window !== 'undefined' && window.esterea?.isDesktop ? window.esterea : null)
export const isDesktopApp = () => !!bridge()

export const STORE = { name: 'Esterea Home', address: 'Accra, Ghana', phone: '0547927722', website: 'estereahome.com' }

export function receiptFromSale(sale, { reprint = false } = {}) {
  return {
    receiptNo: sale.receipt_no,
    date: sale.date,
    customer: sale.customer_name || 'Walk-in',
    customerPhone: sale.customer_phone || '',
    staff: sale.staff_name || '',
    items: (sale.items || []).map(it => ({ name: it.name, qty: Number(it.qty) || 0, price: Number(it.price) || 0 })),
    subtotal: Number(sale.subtotal) || 0,
    discount: Number(sale.discount) || 0,
    total: Number(sale.total) || 0,
    payment: sale.payment,
    voided: !!sale.voided,
    reprint,
  }
}

const safe = async (fn, fallback = { ok: false, error: 'Not available outside the desktop app' }) => {
  const hw = bridge()
  if (!hw) return fallback
  try { return (await fn(hw)) ?? { ok: true } } catch (e) { return { ok: false, error: e?.message || String(e) } }
}

export const getHardwareConfig = () => safe(hw => hw.getConfig(), null)
export const setHardwareConfig = patch => safe(hw => hw.setConfig(patch))
export const listPrinters      = () => safe(hw => hw.listPrinters(), [])
export const appInfo           = () => safe(hw => hw.info(), null)
export const testPrint         = () => safe(hw => hw.testPrint())
export const testDrawer        = () => safe(hw => hw.testDrawer())
export const checkForUpdates   = () => safe(hw => hw.checkForUpdates())
export const installUpdate     = () => safe(hw => hw.installUpdate())
export const toggleFullscreen  = () => safe(hw => hw.toggleFullscreen())

export const printReceipt = (sale, opts) => safe(hw => hw.printReceipt(receiptFromSale(sale, opts)), { ok: false, browser: true })

/* reason: 'sale' (automatic, cash) | 'manual' | 'test' */
export const openDrawer = (reason, session) => safe(hw => hw.openDrawer({ reason, by: session?.name || '', role: session?.role || '' }))

// Opening the drawer by hand is for managers; cashiers get it only with a cash sale.
export const canOpenDrawer = session => FULL_ACCESS_ROLES.includes(session?.role)

/* After a sale is saved: drawer first (cash needs change), then receipt.
   Returns what happened so the till can offer a reprint. */
export async function afterSale(sale, session) {
  const cfg = await getHardwareConfig()
  if (!cfg) return { desktop: false }
  const out = { desktop: true, printed: null, drawer: null }
  if (sale.payment === 'Cash' && cfg.drawer?.enabled && cfg.drawer?.openOnCash) out.drawer = await openDrawer('sale', session)
  if (cfg.autoPrint) out.printed = await printReceipt(sale)
  return out
}

export function useUpdateState() {
  const [state, setState] = useState(null)
  useEffect(() => {
    const hw = bridge()
    if (!hw?.onUpdateState) return
    hw.getUpdateState?.().then(setState, () => {})
    return hw.onUpdateState(setState)
  }, [])
  return state
}

/* ─── Barcode scanners ───
   USB and Bluetooth scanners type the code like a very fast keyboard and
   finish with Enter. Keys arriving under ~50ms apart are treated as a scan;
   a person typing is far slower. Works in the browser and the desktop app. */
export function useBarcodeScanner(onScan, { minLength = 4, gapMs = 50 } = {}) {
  const cb = useRef(onScan)
  useEffect(() => { cb.current = onScan })
  useEffect(() => {
    let buf = '', last = 0
    const onKey = e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const now = performance.now()
      if (now - last > gapMs) buf = ''
      last = now
      if (e.key === 'Enter') {
        if (buf.length >= minLength) { e.preventDefault(); e.stopPropagation(); cb.current(buf) }
        buf = ''
        return
      }
      if (e.key.length === 1) buf += e.key
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [minLength, gapMs])
}

/* Find what a scanned code refers to: product barcode, a variant's
   barcode, or the product id (for labels printed from the admin). */
export function findByBarcode(products, code) {
  const c = String(code).trim()
  if (!c) return null
  for (const p of products || []) {
    if (p.barcode && String(p.barcode).trim() === c) return { product: p, variant: null }
    const v = (Array.isArray(p.variants) ? p.variants : []).find(x => x.barcode && String(x.barcode).trim() === c)
    if (v) return { product: p, variant: v }
    if (p.id === c) return { product: p, variant: null }
  }
  return null
}

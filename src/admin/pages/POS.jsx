import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { ghs, isoNow, fmtDateTime, fmtPhone, shortId } from '../lib/format'
import { saveSale, newSaleId } from '../lib/sales'
import { afterSale, printReceipt, openDrawer, canOpenDrawer, isDesktopApp, useBarcodeScanner, findByBarcode } from '../lib/hardware'
import { cdn } from '../lib/cloudinary'
import { useAsync, toast } from '../lib/hooks'
import { SearchBar, Spinner, Empty, Button, Badge } from '../ui'
import { PageHeader } from '../ui/Layout'
import Modal from '../ui/Modal'

// Add a walk-in to Customers the first time their phone is given at the till.
// Best-effort: a failure here must never get in the way of the sale.
async function rememberCustomer(name, phone) {
  try {
    const digits = fmtPhone(phone)
    if (digits.length < 9) return
    const { data } = await supabase.from('customers').select('id').in('phone', [phone, digits]).limit(1)
    if (data?.length) return
    await supabase.from('customers').insert({ name: name || 'Walk-in', phone: digits, notes: 'Added from POS' })
  } catch (e) { console.warn('[pos] customer not saved', e) }
}

export default function POS({ session }) {
  const { data: products, loading, reload } = useAsync(async () => {
    const { data } = await supabase.from('products').select('*').gt('quantity', 0).order('name')
    return data || []
  })
  const [search, setSearch] = useState('')
  const [cart, setCart] = useState([])
  const [payment, setPayment] = useState('Cash')
  const [customer, setCustomer] = useState('')
  const [phone, setPhone] = useState('')
  const [discount, setDiscount] = useState(0)
  const [saving, setSaving] = useState(false)
  const [lastSale, setLastSale] = useState(null)
  const [cartOpen, setCartOpen] = useState(false)   // phones: cart is a bottom sheet

  const q = search.trim().toLowerCase()
  const list = (products || []).filter(p => !q || p.name.toLowerCase().includes(q) || (p.barcode && String(p.barcode).toLowerCase() === q))
  const [printState, setPrintState] = useState(null)   // result of the last receipt print

  const [variantPick, setVariantPick] = useState(null) // product awaiting variant choice

  const addToCart = (p, variant) => setCart(c => {
    const lineId = variant ? `${p.id}::${variant.name}` : p.id
    const max = variant ? (variant.quantity || 0) : p.quantity
    const ex = c.find(x => x.lineId === lineId)
    if (ex) return c.map(x => x.lineId === lineId ? { ...x, qty: Math.min(x.qty + 1, x.max) } : x)
    return [...c, { lineId, id: p.id, variantName: variant?.name || null, name: variant ? `${p.name} — ${variant.name}` : p.name, price: p.price, cost: p.cost_price || 0, qty: 1, max }]
  })
  const add = p => {
    const variants = Array.isArray(p.variants) ? p.variants : []
    if (variants.length > 0) setVariantPick(p)
    else addToCart(p)
  }
  const setQty = (lineId, d) => setCart(c => c.flatMap(x => {
    if (x.lineId !== lineId) return [x]
    const q = x.qty + d
    if (q <= 0) return []
    return [{ ...x, qty: Math.min(q, x.max) }]
  }))

  const subtotal = cart.reduce((a, x) => a + x.price * x.qty, 0)
  const disc = Math.min(Math.max(0, discount), subtotal)   // a discount can't exceed the sale
  const total = subtotal - disc
  const profit = cart.reduce((a, x) => a + (x.price - x.cost) * x.qty, 0) - disc
  const units = cart.reduce((a, x) => a + x.qty, 0)

  // One attempt = one sale id, reused on every retry of this exact cart, so
  // a double tap or a lost response can never record the sale twice. Any
  // change to the cart starts a fresh attempt.
  const pending = useRef(null)
  const busy = useRef(false)
  useEffect(() => { pending.current = null }, [cart, disc, payment, customer, phone])

  async function complete() {
    if (!cart.length || busy.current) return
    busy.current = true
    setSaving(true)
    if (!pending.current) pending.current = { id: newSaleId(), receipt_no: shortId('POS'), date: isoNow(), stockDone: false }
    const at = pending.current
    const sale = {
      id: at.id, receipt_no: at.receipt_no, date: at.date,
      items: cart.map(x => ({ id: x.id, name: x.name, variant: x.variantName, price: x.price, qty: x.qty })),
      subtotal, discount: disc, total, profit,
      payment, customer_name: customer.trim() || null, customer_phone: phone.trim() || null,
      staff_id: session?.id || null, staff_name: session?.name || 'Admin',
      voided: false,
    }
    const res = await saveSale(sale, at)
    busy.current = false
    setSaving(false)
    if (!res.ok) {
      // Nothing is lost: the same tap again retries this same sale.
      return toast(`Sale not confirmed: ${res.error?.message || 'connection problem'}. Tap Complete Sale to retry — it will not be charged twice.`, 'bad')
    }
    pending.current = null
    if (sale.customer_phone) rememberCustomer(sale.customer_name, sale.customer_phone)
    if (res.stockErr) toast(`Sale saved, but stock did not update: ${res.stockErr.message}`, 'bad')
    else toast(res.duplicate ? `Sale already recorded · ${ghs(total)}` : `Sale complete · ${ghs(total)}`, 'good')
    setLastSale(sale)
    setPrintState(null)
    setCartOpen(false)
    setCart([]); setDiscount(0); setCustomer(''); setPhone(''); reload()

    // Hardware runs after the sale is safely saved; a fault here only
    // affects the receipt, never the sale.
    const hw = await afterSale(sale, session)
    if (hw.drawer && !hw.drawer.ok) toast(`Cash drawer did not open: ${hw.drawer.error}`, 'bad')
    if (hw.printed) {
      setPrintState(hw.printed)
      if (!hw.printed.ok) toast(`Receipt did not print: ${hw.printed.error}. Use Reprint.`, 'bad')
    }
  }

  async function reprint(sale) {
    if (!isDesktopApp()) return window.print()
    setPrintState({ printing: true })
    const r = await printReceipt(sale, { reprint: printState?.ok === true })
    setPrintState(r)
    toast(r.ok ? 'Receipt printed' : `Receipt did not print: ${r.error}`, r.ok ? 'good' : 'bad')
  }

  async function manualDrawer() {
    const r = await openDrawer('manual', session)
    toast(r.ok ? 'Cash drawer opened' : `Cash drawer did not open: ${r.error}`, r.ok ? 'good' : 'bad')
  }

  useBarcodeScanner(code => {
    const hit = findByBarcode(products, code)
    // the scanner also typed into the search box if it had focus
    setSearch(s => (s.endsWith(code) ? s.slice(0, -code.length) : s))
    if (!hit) return toast(`No product with barcode ${code}`, 'bad')
    if (hit.variant) addToCart(hit.product, hit.variant)
    else add(hit.product)
    toast(`${hit.product.name} added`)
  })

  return (
    <div>
      <PageHeader title="Point of Sale" subtitle="In-store sales terminal · scan a barcode or tap a product"
        action={isDesktopApp() && canOpenDrawer(session) ? <Button variant="line" icon="pos" onClick={manualDrawer}>Open Drawer</Button> : null} />
      <div className="pos">
        <div className="pos__main">
          <div className="mb18"><SearchBar value={search} onChange={setSearch} placeholder="Search products…" /></div>
          {loading ? <Spinner /> : list.length === 0 ? (
            <Empty icon="box" title={products?.length ? 'No products match' : 'No products in stock'} sub="Add products with stock to sell them here." />
          ) : (
            <div className="pos__grid">
              {list.map(p => (
                <button key={p.id} className="pos__card" onClick={() => add(p)}>
                  {p.image ? <img src={cdn(p.image, 240)} alt="" /> : <div className="pos__cardph">E</div>}
                  <div className="pos__cardname">{p.name}</div>
                  <div className="pos__cardprice">{ghs(p.price)}</div>
                  <div className="pos__cardstock">{p.quantity} in stock</div>
                </button>
              ))}
            </div>
          )}
        </div>

        {cartOpen && <div className="pos__scrim" onClick={() => setCartOpen(false)} />}
        <aside className={`pos__cart${cartOpen ? ' pos__cart--open' : ''}`}>
          <div className="cart__head">
            <span>Cart</span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {cart.length > 0 && <span className="cart__count">{units}</span>}
              <button className="cart__close" onClick={() => setCartOpen(false)} aria-label="Close cart">×</button>
            </span>
          </div>
          <div className="cart__body">
            {cart.length === 0 ? <div className="cart__empty">Tap a product to add</div> : cart.map(x => (
              <div key={x.lineId} className="cart__line">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="cart__name">{x.name}</div>
                  <div className="cart__price">{ghs(x.price)}</div>
                </div>
                <button className="cart__qbtn" onClick={() => setQty(x.lineId, -1)} aria-label="Less">−</button>
                <span className="cart__qnum">{x.qty}</span>
                <button className="cart__qbtn" onClick={() => setQty(x.lineId, +1)} aria-label="More">+</button>
              </div>
            ))}
          </div>
          <div className="cart__foot">
            <div className="cart__totrow"><span>Subtotal</span><span>{ghs(subtotal)}</span></div>
            <div className="cart__totrow">
              <span>Discount</span>
              <input className="cart__disc" type="number" inputMode="decimal" min="0" value={discount === 0 ? '' : discount} placeholder="0.00" onChange={e => setDiscount(Number(e.target.value) || 0)} />
            </div>
            <div className="cart__total"><span>TOTAL</span><b>{ghs(total)}</b></div>
            {profit > 0 && <div className="cart__profit">Profit: {ghs(profit)}</div>}
            <div className="cart__pays">
              {['Cash', 'MoMo', 'Paystack'].map(m => (
                <button key={m} className={`cart__pay${payment === m ? ' cart__pay--on' : ''}`} onClick={() => setPayment(m)}>{m}</button>
              ))}
            </div>
            <input className="cart__input" placeholder="Customer name (optional)" value={customer} onChange={e => setCustomer(e.target.value)} />
            <input className="cart__input" type="tel" inputMode="tel" placeholder="Phone (optional)" value={phone} onChange={e => setPhone(e.target.value)} />
            <button className="cart__cta" disabled={!cart.length || saving} onClick={complete}>
              {saving ? 'Processing…' : `Complete Sale · ${ghs(total)}`}
            </button>
          </div>
        </aside>
      </div>

      {/* Phones: sticky bar to reach the cart without scrolling past every product */}
      {!cartOpen && (
        <button className="pos__bar" onClick={() => setCartOpen(true)}>
          <span className="pos__barcount">{units}</span>
          <span className="pos__barlabel">{units ? 'View cart' : 'Cart is empty'}</span>
          <b>{ghs(total)}</b>
        </button>
      )}

      {variantPick && (
        <Modal title={`Choose ${variantPick.variant_label || 'option'}`} onClose={() => setVariantPick(null)} size="sm"
          footer={<Button variant="line" onClick={() => setVariantPick(null)}>Cancel</Button>}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 14 }}>{variantPick.name}</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(90px,1fr))', gap: 10 }}>
            {(variantPick.variants || []).map((v, i) => {
              const out = (v.quantity || 0) <= 0
              return (
                <button key={i} disabled={out} onClick={() => { addToCart(variantPick, v); setVariantPick(null) }}
                  style={{ border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden', cursor: out ? 'not-allowed' : 'pointer', background: '#fff', opacity: out ? .45 : 1, padding: 0, fontFamily: 'inherit' }}>
                  <div style={{ width: '100%', aspectRatio: '1/1', background: 'var(--line-2)' }}>
                    {v.image ? <img src={cdn(v.image, 200)} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <div style={{ display: 'grid', placeItems: 'center', height: '100%', fontSize: 11, color: 'var(--ink-3)' }}>{v.name}</div>}
                  </div>
                  <div style={{ padding: '6px 4px' }}>
                    <div style={{ fontSize: 11, fontWeight: 600 }}>{v.name}</div>
                    <div style={{ fontSize: 10, color: out ? 'var(--bad)' : 'var(--ink-3)' }}>{out ? 'Out' : `${v.quantity} left`}</div>
                  </div>
                </button>
              )
            })}
          </div>
        </Modal>
      )}

      {lastSale && (
        <Modal title="Sale Complete" onClose={() => setLastSale(null)} size="sm"
          footer={<>
            <Button variant="line" icon="print" disabled={printState?.printing} onClick={() => reprint(lastSale)}>
              {printState?.printing ? 'Printing…' : printState?.ok ? 'Reprint' : printState && !printState.ok && !printState.browser ? 'Retry Print' : 'Print Receipt'}
            </Button>
            <Button onClick={() => setLastSale(null)}>New Sale</Button>
          </>}>
          <div className="receipt">
            <div className="receipt__brand">Esterea Home</div>
            <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--ink-3)', marginBottom: 2 }}>Accra, Ghana · 0547927722</div>
            <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--ink-3)', marginBottom: 10 }}>{fmtDateTime(lastSale.date)}</div>
            <div className="receipt__rule" />
            <div className="receipt__row"><span className="cell-dim">Receipt</span><span className="cell-mono">{lastSale.receipt_no}</span></div>
            <div className="receipt__row"><span className="cell-dim">Customer</span><span>{lastSale.customer_name || 'Walk-in'}</span></div>
            {lastSale.staff_name && <div className="receipt__row"><span className="cell-dim">Served by</span><span>{lastSale.staff_name}</span></div>}
            <div className="receipt__rule" />
            {lastSale.items.map((it, i) => (
              <div key={i} className="receipt__row"><span>{it.qty}× {it.name}</span><span>{ghs(it.price * it.qty)}</span></div>
            ))}
            <div className="receipt__rule" />
            <div className="receipt__row"><span className="cell-dim">Subtotal</span><span>{ghs(lastSale.subtotal)}</span></div>
            {lastSale.discount > 0 && <div className="receipt__row"><span className="cell-dim">Discount</span><span>−{ghs(lastSale.discount)}</span></div>}
            <div className="receipt__row" style={{ fontSize: 15, fontWeight: 700 }}><span>Total</span><span>{ghs(lastSale.total)}</span></div>
            <div className="receipt__row"><span className="cell-dim">Payment</span><Badge>{lastSale.payment}</Badge></div>
            <div className="receipt__rule" />
            <div style={{ textAlign: 'center', fontSize: 11, color: 'var(--ink-3)', marginTop: 6 }}>Thank you for shopping with us!</div>
            <div style={{ textAlign: 'center', fontSize: 10, color: 'var(--ink-3)', marginTop: 2 }}>estereahome.com</div>
          </div>
        </Modal>
      )}
    </div>
  )
}

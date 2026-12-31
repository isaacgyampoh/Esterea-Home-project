import { useState, useEffect, useCallback, lazy, Suspense } from 'react'
import { supabase } from './lib/supabase'

// Customers never download the admin: it is its own chunk, fetched on /#/admin.
const Admin = lazy(() => import('./admin/Admin.jsx'))
const InstallPage = lazy(() => import('./install/InstallPage.jsx'))

const PAYSTACK_KEY  = 'pk_live_e77125e62b94f8222c402f584769d28fe505c92b'
const WA            = '233547927722'
const PHONE         = '0547927722'

const ghs   = n => `GH₵\u00a0${Number(n||0).toLocaleString('en-GH',{ minimumFractionDigits:2, maximumFractionDigits:2 })}`
const img   = (url, w=600) => url ? url.replace('/upload/', `/upload/w_${w},q_auto,f_auto/`) : ''
// Ghana numbers → 233XXXXXXXXX whatever the customer typed (0…, +233…, spaces).
const fmtPh = p => {
  let d = String(p || '').replace(/\D/g, '')
  if (d.startsWith('233')) return d
  if (d.startsWith('0')) d = d.slice(1)
  return d ? '233' + d : ''
}
const validPh = p => /^233\d{9}$/.test(fmtPh(p))

// Routes: #/, #/shop, #/p/<product id>, … ('/detail' kept for old links)
function readRoute() {
  const h = window.location.hash.replace('#','') || '/'
  if (h.startsWith('/p/')) return { pg: 'detail', id: decodeURIComponent(h.slice(3)) }
  const map = {'/':'home','/shop':'shop','/services':'services','/detail':'detail','/cart':'cart','/checkout':'checkout','/track':'track','/admin':'admin','/success':'success'}
  return { pg: map[h] || 'home', id: null }
}
const page = () => readRoute().pg

// Cheapest live promo wins — the same rule the database uses to price orders.
const activePromo = (promos, id) => promos
  .filter(pr => pr.product_id === id && new Date(pr.end_date) > new Date())
  .reduce((best, pr) => (!best || Number(pr.price) < Number(best.price) ? pr : best), null)
const variantsOf  = p => (Array.isArray(p?.variants) ? p.variants : [])
const stockOf     = (p, variant) => variant
  ? Number(variantsOf(p).find(v => v.name === variant)?.quantity || 0)
  : Number(p?.quantity || 0)
const newOrderRef = orderNo => `PAY-${orderNo}-${Date.now()}`
// Never cost prices: the public key is only allowed these columns.
const PUBLIC_PRODUCT_COLS = 'id,name,category,description,image,price,quantity,variant_label,variants,visible,wholesale_price,wholesale_min_qty,created_at'
const isMissingFn = e => e?.code === 'PGRST202' || /not find the function|does not exist/i.test(e?.message || '')
const fallbackOrderNo = () => `EST-${Date.now().toString(36).toUpperCase()}`

// Cart survives refreshes and closed tabs; prices are re-checked on load.
const CART_KEY = 'esterea_cart'
const loadCart = () => { try { const c = JSON.parse(localStorage.getItem(CART_KEY) || '[]'); return Array.isArray(c) ? c.filter(x => x && x.pid && x.qty > 0) : [] } catch { return [] } }

let paystackLoad = null
function loadPaystack() {
  if (window.PaystackPop) return Promise.resolve()
  if (paystackLoad) return paystackLoad
  paystackLoad = new Promise((res, rej) => {
    const s = document.createElement('script')
    s.src = 'https://js.paystack.co/v2/inline.js'
    s.async = true
    s.onload = () => window.PaystackPop
      ? res()
      : rej(new Error('Paystack loaded but PaystackPop is missing.'))
    s.onerror = () => { paystackLoad = null; rej(new Error('Could not reach Paystack — check your connection or ad-blocker.')) }
    document.head.appendChild(s)
  })
  return paystackLoad
}

/* ─── ICONS (minimal, hand-drawn feel) ─── */
const Ico = {
  bag:    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6 2L3 6v14a2 2 0 002 2h14a2 2 0 002-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 01-8 0"/></svg>,
  search: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="11" cy="11" r="7"/><path d="m21 21-4-4"/></svg>,
  x:      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M18 6L6 18M6 6l12 12"/></svg>,
  back:   <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>,
  plus:   <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 5v14M5 12h14"/></svg>,
  minus:  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M5 12h14"/></svg>,
  home:   <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>,
  grid:   <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>,
  cart:   <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39A2 2 0 0 0 9.68 16h9.72a2 2 0 0 0 1.96-1.61L23 6H6"/></svg>,
  pin:    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z"/><circle cx="12" cy="10" r="3"/></svg>,
  wa:     <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/></svg>,
}

/* ─── PRODUCT CARD ─── */
function Card({ p, promo, onOpen, onAdd }) {
  const [done, setDone] = useState(false)
  const isVariable = Array.isArray(p.variants) && p.variants.length > 0
  const soldOut = isVariable ? p.variants.every(v=>(v.quantity||0)<=0) : (p.quantity||0)<=0
  const add = e => {
    e.stopPropagation()
    if (soldOut) return
    if (isVariable) { onOpen(); return }   // must pick an option on the detail page
    if (onAdd()) { setDone(true); setTimeout(()=>setDone(false),1400) }
  }
  const price = promo ? promo.price : p.price
  const hasWholesale = p.wholesale_price > 0 && p.wholesale_min_qty > 0

  return (
    <div className="card anim-up" onClick={onOpen} style={{ cursor:'pointer' }}>
      <div className="card-img" style={{ position:'relative', aspectRatio:'1/1', borderRadius:'var(--r-md)', overflow:'hidden', background:'var(--cream)' }}>
        {p.image
          ? <img src={img(p.image,400)} alt={p.name} loading="lazy" decoding="async" style={{ width:'100%', height:'100%', objectFit:'cover', transition:'transform .5s ease' }} className="card-zoom" />
          : <div style={{ width:'100%', height:'100%', display:'flex', alignItems:'center', justifyContent:'center', color:'#ddd', fontSize:34, fontWeight:700 }}>E</div>
        }
        {promo && <span style={{ position:'absolute', top:10, left:10, background:'var(--green)', color:'#fff', fontSize:9, letterSpacing:'.06em', fontWeight:700, padding:'3px 9px', borderRadius:20, textTransform:'uppercase' }}>Sale</span>}
        {Array.isArray(p.variants) && p.variants.length>0 && <span style={{ position:'absolute', top:10, right:10, background:'rgba(17,17,17,.8)', color:'#fff', fontSize:9, fontWeight:700, padding:'3px 9px', borderRadius:20 }}>{p.variants.length} options</span>}
      </div>
      <div style={{ marginTop:12 }}>
        {p.category && <div style={{ fontSize:10, letterSpacing:'.1em', textTransform:'uppercase', color:'var(--ink-3)', marginBottom:5 }}>{p.category}</div>}
        <div className="clip2" style={{ fontSize:13.5, fontWeight:500, color:'var(--ink)', lineHeight:1.4, marginBottom:8, minHeight:38 }}>{p.name}</div>
        <div className="card-row">
          <div style={{ display:'flex', alignItems:'baseline', gap:6, minWidth:0, flexWrap:'wrap' }}>
            <span style={{ fontSize:15, fontWeight:700, whiteSpace:'nowrap' }}>{ghs(price)}</span>
            {promo && <span style={{ fontSize:11, color:'var(--ink-3)', textDecoration:'line-through' }}>{ghs(p.price)}</span>}
          </div>
          <button onClick={add} disabled={soldOut} className="btn card-add" style={{ padding:'7px 16px', borderRadius:8, fontSize:12, background: soldOut ? 'var(--line)' : done ? 'var(--ink)' : 'var(--green)', color: soldOut ? 'var(--ink-3)' : '#fff', flexShrink:0, cursor: soldOut ? 'default' : 'pointer' }}>
            {soldOut ? 'Sold out' : done ? '✓ Added' : isVariable ? 'Options' : 'Add'}
          </button>
        </div>
        {hasWholesale && <div style={{ fontSize:11, color:'var(--green)', marginTop:7, fontWeight:500 }}>Buy {p.wholesale_min_qty}+ for {ghs(p.wholesale_price)} each</div>}
      </div>
    </div>
  )
}

/* ─── SKELETON ─── */
const CardSkel = () => (
  <div>
    <div className="skel" style={{ aspectRatio:'3/4', borderRadius:2 }} />
    <div className="skel" style={{ height:10, width:'60%', marginTop:12, marginBottom:6 }} />
    <div className="skel" style={{ height:13, width:'90%', marginBottom:4 }} />
    <div className="skel" style={{ height:13, width:'70%', marginBottom:10 }} />
    <div className="skel" style={{ height:14, width:'40%' }} />
  </div>
)

/* ─── ROOT ─── */
export default function App() {
  if (window.location.pathname.replace(/\/+$/, '') === '/install') return (
    <Suspense fallback={null}><InstallPage /></Suspense>
  )
  if (page() === 'admin') return (
    <Suspense fallback={<div style={{ minHeight:'100vh', display:'grid', placeItems:'center', color:'#9ca3af', fontSize:13 }}>Loading…</div>}>
      <Admin />
    </Suspense>
  )
  return <Store />
}

/* ─── STORE ─── */
const SVC_STEPS = [
  ['Enquire', 'Choose a service, or send a general enquiry if you are still deciding.'],
  ['We plan', 'We talk through your space, timeline and budget, then send a plan and a quote.'],
  ['We style', 'Our team sources, arranges and sets everything up — and packs down after events.'],
]

const Arr = <svg className="arrow" width="14" height="10" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M1 5h11M8.5 1.5 12 5l-3.5 3.5"/></svg>

const SVC_ICONS = [
  <svg key="a" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/></svg>,
  <svg key="b" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3"/><path d="M2 12a2 2 0 0 1 4 0v3h12v-3a2 2 0 0 1 4 0v6H2z"/></svg>,
  <svg key="c" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>,
  <svg key="d" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>,
  <svg key="e" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2 7 9h10zM12 8l-6 8h12zM12 14l-7 7h14z"/></svg>,
]

function ServicesPage({ services, products = [] }) {
  const [booking, setBooking]       = useState(null) // selected service title, or null for general
  const [form, setForm]             = useState({ name:'', phone:'', message:'' })
  const [sending, setSending]       = useState(false)
  const [done, setDone]             = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const [waUrl, setWaUrl]           = useState('')
  const [expanded, setExpanded]     = useState(() => new Set())

  const prices   = services.map(s=>Number(s.price_from)||0).filter(n=>n>0)
  const minPrice = prices.length ? Math.min(...prices) : 0
  // Services have no photos yet, so borrow décor shots from the catalogue.
  // Rugs are photographed on warehouse racks, so rank styled room shots first
  // and leave rack shots as the last resort.
  // Ranked by how the shots actually read at hero crop: styled room scenes
  // first, then anything else, with warehouse-rack and watermarked supplier
  // catalogue shots last.
  const PREF     = ['duvet','lighting','pillow','blanket']
  const RACK     = /rug|bed sheet/i
  const rank     = p => {
    const c = (p.category || '').toLowerCase()
    if (RACK.test(c)) return 99
    const i = PREF.findIndex(k => c.includes(k))
    return i === -1 ? 50 : i
  }
  const pool     = products.filter(p=>p.image)
  const shots    = pool.slice().sort((a,b)=>rank(a)-rank(b)).map(p=>p.image)
  const heroShot = services.find(s=>s.image)?.image || shots[0] || ''
  const tileShot = shots[1] || shots[0] || ''

  const toggle = id => setExpanded(prev=>{ const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const pick   = title => { setBooking(title); setDone(false); document.getElementById('book')?.scrollIntoView({ behavior:'smooth' }) }

  async function submit(e) {
    e.preventDefault()
    if (!form.name.trim() || !form.phone.trim()) return
    setSending(true)
    const record = { service_title: booking || 'General enquiry', name: form.name.trim(), phone: form.phone.trim(), message: form.message.trim(), status:'New' }
    let failed = false
    try {
      const { error } = await supabase.from('service_bookings').insert(record)
      if (error) { failed = true; console.error('[services] booking not saved', error) }
    } catch (err) { failed = true; console.error('[services] booking not saved', err) }
    const url = `https://wa.me/${WA}?text=${encodeURIComponent(`Hi Esterea Home! I'd like to book: ${record.service_title}\nName: ${record.name}\nPhone: ${record.phone}${record.message ? '\n'+record.message : ''}`)}`
    setWaUrl(url); setSaveFailed(failed); setSending(false); setDone(true)
    // Popup blockers reject window.open once an await has spent the click
    // gesture, so the success state renders this link as a button too.
    window.open(url, '_blank')
  }

  return (
    <div style={{ background:'var(--sand)', paddingBottom:4 }}>
      {/* ── hero ── */}
      <div className="svc-wrap" style={{ paddingTop:16 }}>
        <div className="svc-hero2">
          <div className="svc-hero2__copy">
            <div className="svc-badge"><span className="svc-dot"/>Interior &amp; Décor Services</div>
            <h1 className="svc-h" style={{ fontSize:'clamp(32px,4.6vw,54px)', margin:'22px 0 18px' }}>
              We style spaces,<br/>not just sell <span style={{ color:'var(--lime)' }}>décor</span>.
            </h1>
            <p style={{ fontSize:15, color:'rgba(255,255,255,.7)', lineHeight:1.75, maxWidth:'44ch', marginBottom:30 }}>
              From a single styling consultation to a full room makeover, our team designs and sets up beautiful spaces across Ghana.
            </p>
            <div style={{ display:'flex', flexWrap:'wrap', gap:11 }}>
              <a href="#book" className="svc-pill svc-pill--lime">Make an enquiry<span className="svc-pill__ic">{Arr}</span></a>
              <a href={`https://wa.me/${WA}`} target="_blank" rel="noreferrer" className="svc-pill svc-pill--ghost">WhatsApp<span className="svc-pill__ic">{Ico.wa}</span></a>
            </div>
          </div>
          <div className="svc-hero2__art">
            {heroShot && <img src={img(heroShot,1000)} alt="" />}
          </div>
        </div>
      </div>

      {/* ── section header ── */}
      <div className="svc-wrap" style={{ padding:'clamp(48px,7vw,84px) 16px clamp(22px,3vw,32px)' }}>
        <div style={{ display:'grid', gridTemplateColumns:'1fr', gap:18, alignItems:'end' }}>
          <div>
            <div className="svc-eye" style={{ color:'var(--green)', marginBottom:14 }}><span className="svc-dot"/>What we offer</div>
            <h2 className="svc-h" style={{ fontSize:'clamp(26px,3.6vw,40px)', maxWidth:'18ch' }}>Considered work, room by room.</h2>
          </div>
          <p style={{ fontSize:14, color:'var(--ink-2)', lineHeight:1.78, maxWidth:'52ch' }}>
            Every service starts with a conversation — no fixed packages unless you want one. Tell us the space, the timeline and the budget, and we build around it.
          </p>
        </div>
      </div>

      {/* ── service cards ── */}
      <div className="svc-wrap" style={{ paddingBottom:'clamp(42px,6vw,64px)' }}>
        {services.length === 0 ? (
          <div className="svc-card2 is-white" style={{ textAlign:'center', padding:'52px 24px', color:'var(--ink-3)' }}>
            Services coming soon. <a href={`https://wa.me/${WA}`} style={{ color:'var(--green)', fontWeight:700 }}>Message us</a> in the meantime.
          </div>
        ) : (
          <div className="svc-grid2">
            {services.map((s,i)=>{
              const fill = ['is-white','is-lime','is-dark'][i % 3]
              const long = (s.description||'').length > 150
              const open = expanded.has(s.id)
              return (
                <div key={s.id} className={`svc-card2 ${fill}`}>
                  {s.image && <div className="svc-card2__img"><img src={img(s.image,700)} alt={s.title}/></div>}
                  <div className="svc-ico">{SVC_ICONS[i % SVC_ICONS.length]}</div>
                  <div className="svc-card2__t">{s.title}</div>
                  <p className={`svc-card2__d${open || !long ? '' : ' svc-clamp'}`}>{s.description}</p>
                  {long && <button className="svc-more2" onClick={()=>toggle(s.id)}>{open ? 'Show less' : 'Read more'}</button>}
                  <div style={{ flex:1, minHeight:6 }} />
                  <div className="svc-card2__f">
                    <span className="svc-price2">{s.price_from > 0 ? `From ${ghs(s.price_from)}` : 'On request'}</span>
                    <button className="svc-go" onClick={()=>pick(s.title)}>Enquire {Arr}</button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── bento: facts + process ── */}
      <div className="svc-wrap" style={{ paddingBottom:'clamp(52px,7vw,84px)' }}>
        <div className="svc-bento">
          <div className="svc-tile svc-tile--lime">
            <div className="svc-tile__n">{String(services.length).padStart(2,'0')}</div>
            <div className="svc-tile__l">{services.length === 1 ? 'Service offered' : 'Services offered'}</div>
          </div>
          {tileShot && <div className="svc-tile svc-tile--img"><img src={img(tileShot,600)} alt=""/></div>}
          {minPrice > 0 && (
            <div className="svc-tile svc-tile--dark">
              <div className="svc-tile__n">{ghs(minPrice)}</div>
              <div className="svc-tile__l">Starting from</div>
            </div>
          )}
          <div className="svc-tile svc-tile--line" style={{ minWidth:0, justifyContent:'flex-start' }}>
            <div className="svc-eye" style={{ color:'var(--green)', marginBottom:12 }}><span className="svc-dot"/>How it runs</div>
            <div style={{ display:'flex', flexDirection:'column', gap:9 }}>
              {SVC_STEPS.map(([t],i)=>(
                <div key={t} style={{ display:'flex', alignItems:'center', gap:10, fontSize:13, fontWeight:600 }}>
                  <span style={{ fontSize:11, fontWeight:800, color:'var(--ink-3)', width:16 }}>{String(i+1).padStart(2,'0')}</span>{t}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── enquiry ── */}
      <div id="book" className="svc-wrap" style={{ paddingBottom:'clamp(56px,8vw,96px)' }}>
        <div style={{ maxWidth:560, margin:'0 auto' }}>
          <div style={{ textAlign:'center', marginBottom:26 }}>
            <div className="svc-eye" style={{ color:'var(--green)', marginBottom:13, justifyContent:'center' }}><span className="svc-dot"/>Enquire</div>
            <h2 className="svc-h" style={{ fontSize:'clamp(25px,3.4vw,36px)', marginBottom:11 }}>Tell us about your space.</h2>
            <p style={{ fontSize:14, color:'var(--ink-2)', lineHeight:1.75 }}>We save your enquiry and continue on WhatsApp.</p>
          </div>

          {done ? (
            <div className="svc-form" style={{ textAlign:'center' }}>
              <h3 className="svc-h" style={{ fontSize:24, marginBottom:11 }}>Thank you.</h3>
              <p style={{ fontSize:14, color:'var(--ink-2)', lineHeight:1.75, marginBottom:24 }}>
                {saveFailed
                  ? <>We couldn&apos;t save your enquiry automatically — please send the WhatsApp message below and we&apos;ll pick it up from there.</>
                  : <>Your enquiry is with us. We&apos;ve opened WhatsApp so you can add anything else right away.</>}
              </p>
              <a href={waUrl} target="_blank" rel="noreferrer" className="svc-pill svc-pill--dark svc-submit">Continue on WhatsApp<span className="svc-pill__ic">{Ico.wa}</span></a>
              <div style={{ fontSize:13, color:'var(--ink-2)', marginTop:18 }}>
                Or call <a href={`tel:${PHONE}`} style={{ color:'var(--ink)', fontWeight:700, textDecoration:'none' }}>{PHONE}</a>
              </div>
              <button onClick={()=>{ setDone(false); setSaveFailed(false); setForm({name:'',phone:'',message:''}); setBooking(null) }} className="svc-more2" style={{ marginTop:16 }}>New enquiry</button>
            </div>
          ) : (
            <form onSubmit={submit} className="svc-form">
              <div style={{ marginBottom:16 }}>
                <label className="svc-lbl2" htmlFor="svc-select">Service</label>
                <div style={{ position:'relative' }}>
                  <select id="svc-select" className="svc-in2" value={booking || ''} onChange={e=>setBooking(e.target.value || null)}>
                    <option value="">General enquiry</option>
                    {services.map(s=><option key={s.id} value={s.title}>{s.title}</option>)}
                  </select>
                  <span style={{ position:'absolute', right:16, top:'50%', transform:'translateY(-50%)', pointerEvents:'none', color:'var(--ink-3)', display:'flex' }}>
                    <svg width="11" height="7" viewBox="0 0 11 7" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m1 1 4.5 4.5L10 1"/></svg>
                  </span>
                </div>
              </div>
              <div style={{ display:'grid', gridTemplateColumns:'1fr', gap:16, marginBottom:16 }}>
                <div>
                  <label className="svc-lbl2" htmlFor="svc-name">Name</label>
                  <input id="svc-name" required placeholder="Ama Mensah" value={form.name} onChange={e=>setForm({...form,name:e.target.value})} className="svc-in2"/>
                </div>
                <div>
                  <label className="svc-lbl2" htmlFor="svc-phone">Phone</label>
                  <input id="svc-phone" required type="tel" placeholder="054 792 7722" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} className="svc-in2"/>
                </div>
              </div>
              <div style={{ marginBottom:22 }}>
                <label className="svc-lbl2" htmlFor="svc-msg">Your space <span style={{ fontWeight:500, color:'var(--ink-3)' }}>(optional)</span></label>
                <textarea id="svc-msg" placeholder="Room size, the look you want, timeline, budget…" value={form.message} onChange={e=>setForm({...form,message:e.target.value})} rows={3} className="svc-in2"/>
              </div>
              <button type="submit" disabled={sending} className="svc-pill svc-pill--dark svc-submit" style={{ opacity:sending?.55:1 }}>
                {sending ? 'Sending' : 'Send enquiry'}<span className="svc-pill__ic">{Arr}</span>
              </button>
              <p style={{ fontSize:11.5, color:'var(--ink-3)', textAlign:'center', marginTop:14, lineHeight:1.6 }}>We&apos;ll only use your number to reply about this enquiry.</p>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}

function DetailPage({ detail, go, S, promo, addCart }) {
  const variants = Array.isArray(detail.variants) ? detail.variants : []
  const hasVariants = variants.length > 0
  const [sel, setSel] = useState(null) // selected variant object (reset per product via key)

  const heroImg = sel?.image || detail.image
  const pr = promo(detail.id)
  const price = pr ? pr.price : detail.price
  const soldOut = hasVariants ? variants.every(v=>(v.quantity||0)<=0) : (detail.quantity||0)<=0
  const variantOut = sel ? (sel.quantity||0)<=0 : false
  const canAdd = hasVariants ? (sel && !variantOut) : !soldOut

  return (
    <div style={{ ...S.page, padding:'32px 20px 60px' }}>
      <button onClick={()=>window.history.length>1 ? window.history.back() : go('shop','/shop')} style={{ background:'none', border:'none', cursor:'pointer', display:'flex', alignItems:'center', gap:6, color:'#888', fontSize:12, marginBottom:28 }}>
        {Ico.back} Back
      </button>
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(280px,1fr))', gap:48, alignItems:'start' }}>
        <div style={{ aspectRatio:'1/1', background:'var(--cream)', borderRadius:'var(--r-lg)', overflow:'hidden' }}>
          {heroImg ? <img src={img(heroImg,900)} alt={detail.name} style={{ width:'100%', height:'100%', objectFit:'cover', transition:'opacity .2s' }} /> : null}
        </div>
        <div className="anim-up">
          {detail.category && <div style={{ fontSize:10, letterSpacing:'.12em', textTransform:'uppercase', color:'var(--ink-3)', marginBottom:10 }}>{detail.category}</div>}
          <h1 style={{ fontSize:28, fontWeight:800, lineHeight:1.15, marginBottom:16, letterSpacing:'-.02em' }}>{detail.name}</h1>
          {detail.description && <p style={{ fontSize:14, color:'var(--ink-2)', lineHeight:1.7, marginBottom:20 }}>{detail.description}</p>}
          <div style={{ display:'flex', alignItems:'baseline', gap:10, marginBottom:8 }}>
            <span style={{ fontSize:26, fontWeight:700 }}>{ghs(price)}</span>
            {pr && <span style={{ fontSize:15, color:'var(--ink-3)', textDecoration:'line-through' }}>{ghs(detail.price)}</span>}
          </div>
          {detail.wholesale_price>0 && detail.wholesale_min_qty>0 && <div style={{ fontSize:13, color:'var(--green)', fontWeight:600, marginBottom:20, background:'var(--green-bg)', padding:'8px 12px', borderRadius:8, display:'inline-block' }}>Buy {detail.wholesale_min_qty}+ for {ghs(detail.wholesale_price)} each</div>}

          {/* Variant picker */}
          {hasVariants && (
            <div style={{ margin:'18px 0 26px' }}>
              <div style={{ fontSize:13, fontWeight:600, marginBottom:10 }}>{detail.variant_label || 'Options'}{sel && <span style={{ color:'var(--ink-3)', fontWeight:400 }}> — {sel.name}</span>}</div>
              <div style={{ display:'flex', flexWrap:'wrap', gap:10 }}>
                {variants.map((v,i)=>{
                  const out=(v.quantity||0)<=0
                  const active=sel?.name===v.name
                  return (
                    <button key={i} onClick={()=>!out&&setSel(v)} disabled={out} title={v.name}
                      style={{ position:'relative', width:64, padding:0, border:`2px solid ${active?'var(--green)':'var(--line)'}`, borderRadius:10, overflow:'hidden', cursor:out?'not-allowed':'pointer', background:'#fff', opacity:out?.45:1 }}>
                      <div style={{ width:'100%', aspectRatio:'1/1', background:'var(--cream)' }}>
                        {v.image ? <img src={img(v.image,160)} alt={v.name} style={{ width:'100%', height:'100%', objectFit:'cover' }}/> : <div style={{ display:'grid', placeItems:'center', height:'100%', fontSize:10, color:'var(--ink-3)', padding:4, textAlign:'center' }}>{v.name}</div>}
                      </div>
                      {out && <div style={{ position:'absolute', inset:0, display:'grid', placeItems:'center', fontSize:9, fontWeight:700, color:'var(--ink-2)', background:'rgba(255,255,255,.4)' }}>OUT</div>}
                    </button>
                  )
                })}
              </div>
              <div style={{ fontSize:11, color:'var(--ink-3)', marginTop:8 }}>{variants.map(v=>v.name).filter(Boolean).join(' · ')}</div>
            </div>
          )}

          <button onClick={()=>canAdd&&addCart(detail, sel)} disabled={!canAdd} className="btn btn-green" style={{ width:'100%', justifyContent:'center', padding:'15px 0', borderRadius:10, fontSize:13.5, marginBottom:12, opacity:canAdd?1:.5, cursor:canAdd?'pointer':'not-allowed' }}>
            {soldOut ? 'Sold Out' : hasVariants && !sel ? `Select ${detail.variant_label||'an option'}` : variantOut ? 'Out of Stock' : 'Add to Cart'}
          </button>
          <a href={`https://wa.me/${WA}?text=${encodeURIComponent(`Hi, I'm interested in: ${detail.name}${sel?' ('+sel.name+')':''}\n${window.location.href}`)}`} target="_blank" rel="noreferrer" className="btn" style={{ width:'100%', justifyContent:'center', padding:'15px 0', borderRadius:10, fontSize:13.5, textDecoration:'none', background:'#fff', border:'1.5px solid var(--line)', color:'var(--ink)' }}>
            {Ico.wa} Enquire on WhatsApp
          </a>
        </div>
      </div>
    </div>
  )
}

function Store() {
  const [route, setRoute]   = useState(readRoute)
  const pg = route.pg
  const [products, setProducts] = useState([])
  const [promos, setPromos] = useState([])
  const [services, setServices] = useState([])
  const [cats, setCats]     = useState([])
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState(false)
  const [cart, setCart]     = useState(loadCart)
  const [toast, setToast]   = useState('')
  const [q, setQ]           = useState('')
  const [showQ, setShowQ]   = useState(false)
  const [cat, setCat]       = useState('All')
  const [heroI, setHeroI]   = useState(0)
  const [recent, setRecent] = useState(() => { try { return JSON.parse(localStorage.getItem('esterea_recent')||'[]') } catch { return [] } })

  // Checkout
  const [fulfill, setFulfill]     = useState('delivery')
  const [name, setName]           = useState('')
  const [phone, setPhone]         = useState('')
  const [addr, setAddr]           = useState('')
  const [notes, setNotes]         = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [orderResult, setOrderResult] = useState(null)

  // Track
  const [tPhone, setTPhone] = useState('')
  const [tOrders, setTOrders] = useState([])
  const [tracked, setTracked] = useState(false)
  const [tracking, setTracking] = useState(false)

  const heroes = products.filter(p=>p.image).slice(0,5)
  const detail = pg==='detail' ? products.find(p=>p.id===route.id) || null : null

  useEffect(() => { load() }, [])
  useEffect(() => {
    // Cycle over the slides actually rendered (max 5), not every product
    // with an image — otherwise most ticks land on a slide that isn't there.
    if (heroes.length < 2) return
    const t = setInterval(()=>setHeroI(i=>(i+1)%heroes.length), 5000)
    return ()=>clearInterval(t)
  }, [heroes.length])
  useEffect(() => {
    const h = () => { const r=readRoute(); if(r.pg==='admin'){window.location.reload();return}; setRoute(r); window.scrollTo(0,0) }
    window.addEventListener('hashchange', h)
    return ()=>window.removeEventListener('hashchange', h)
  }, [])
  useEffect(() => { try { localStorage.setItem(CART_KEY, JSON.stringify(cart)) } catch { /* private mode */ } }, [cart])
  useEffect(() => {
    const t = detail ? detail.name : { shop:'Shop', services:'Interior & Décor Services', cart:'Cart', checkout:'Checkout', track:'Track Order' }[pg]
    document.title = t ? `${t} · Esterea Home` : 'Esterea Home'
  }, [pg, detail])

  async function load() {
    try {
      const [{ data: p, error: pe },{ data: pr },{ data: sv }] = await Promise.all([
        supabase.from('products').select(PUBLIC_PRODUCT_COLS).eq('visible',true).order('name'),
        supabase.from('promos').select('*').gte('end_date', new Date().toISOString()),
        supabase.from('services').select('*').eq('visible',true).order('sort').then(r=>r, ()=>({data:[]})),
      ])
      if (pe) throw pe
      // In-stock products first, so the shop never opens on a wall of "Sold out".
      const out = x => Array.isArray(x.variants) && x.variants.length ? x.variants.every(v=>(v.quantity||0)<=0) : (x.quantity||0)<=0
      const list = (p || []).slice().sort((a,b)=>out(a)-out(b)), promoList = pr || []
      setProducts(list)
      setPromos(promoList)
      setServices(sv || [])
      setCats(['All', ...new Set(list.map(x=>x.category).filter(Boolean))])
      // Re-check the saved cart against today's catalogue: drop what is gone
      // or sold out, refresh prices, and cap quantities at what is in stock.
      setCart(c => c.flatMap(line => {
        const prod = list.find(x=>x.id===line.pid)
        if (!prod) return []
        if (line.variant && !variantsOf(prod).some(v=>v.name===line.variant)) return []
        const max = stockOf(prod, line.variant)
        if (max <= 0) return []
        const pro = activePromo(promoList, prod.id)
        return [{ ...line, base: pro ? Number(pro.price) : Number(prod.price||0), wp: Number(prod.wholesale_price||0), wmin: Number(prod.wholesale_min_qty||0), max, qty: Math.min(line.qty, max) }]
      }))
      setLoadErr(false)
    } catch (e) {
      console.error('[store] load failed', e)
      setLoadErr(true)
    }
    setLoading(false)
  }

  const go = useCallback((_p,h)=>{ window.location.hash=h; setRoute(readRoute()); window.scrollTo(0,0) },[])
  const openDetail = useCallback(p=>{
    setRecent(prev=>{
      const next=[p.id,...prev.filter(id=>id!==p.id)].slice(0,8)
      try { localStorage.setItem('esterea_recent', JSON.stringify(next)) } catch { /* private mode */ }
      return next
    })
    go('detail',`/p/${encodeURIComponent(p.id)}`)
  },[go])
  const toast_ = m=>{ setToast(m); setTimeout(()=>setToast(''),2200) }
  const promo  = id => activePromo(promos, id)
  const recentProducts = recent.map(id=>products.find(p=>p.id===id)).filter(Boolean).slice(0,6)
  const filtered = products.filter(p=>{
    if (q && !p.name.toLowerCase().includes(q.toLowerCase()) && !p.category?.toLowerCase().includes(q.toLowerCase())) return false
    if (cat!=='All' && p.category!==cat) return false
    return true
  })

  // Returns true if the item went in, false if it is out of stock.
  const addCart = (p, variant)=>{
    const lineId = variant ? `${p.id}::${variant.name}` : p.id
    const label  = variant ? `${p.name} — ${variant.name}` : p.name
    const max    = stockOf(p, variant?.name)
    const inCart = cart.find(x=>x.id===lineId)?.qty || 0
    if (inCart >= max) { toast_(max > 0 ? `Only ${max} in stock` : 'Sold out'); return false }
    const pr = promo(p.id)
    setCart(c=>{
      if (c.some(x=>x.id===lineId)) return c.map(x=>x.id===lineId?{...x,qty:Math.min(x.qty+1,max),max}:x)
      return [...c,{ id:lineId, pid:p.id, variant:variant?.name||null, name:label, img:variant?.image||p.image,
        base: pr ? Number(pr.price) : Number(p.price||0), wp:Number(p.wholesale_price||0), wmin:Number(p.wholesale_min_qty||0), max, qty:1 }]
    })
    toast_(label.slice(0,34)+' added')
    return true
  }
  const updQty = (id,d)=>{
    const line = cart.find(x=>x.id===id)
    if (d>0 && line && line.qty>=line.max) { toast_(`Only ${line.max} in stock`); return }
    setCart(c=>c.map(x=>x.id===id?{...x,qty:Math.max(1,Math.min(x.qty+d,x.max||Infinity))}:x))
  }
  const remCart = id=>setCart(c=>c.filter(x=>x.id!==id))

  // Wholesale applies once the cart holds the product's minimum, across all
  // its variants — the same rule the database uses when it prices the order.
  const qtyByProduct = cart.reduce((m,c)=>(m[c.pid]=(m[c.pid]||0)+c.qty, m), {})
  const unitPrice = c => (c.wp>0 && c.wmin>0 && qtyByProduct[c.pid]>=c.wmin) ? Math.min(c.base, c.wp) : c.base
  const cc = cart.reduce((a,c)=>a+c.qty,0)
  const ct = cart.reduce((a,c)=>a+unitPrice(c)*c.qty,0)
  const nextWholesale = cart.find(c=>c.wp>0 && c.wmin>0 && c.wp<c.base && qtyByProduct[c.pid]<c.wmin)

  const checkoutReady = name.trim() && validPh(phone) && (fulfill==='pickup' || addr.trim()) && cart.length>0

  async function checkout() {
    if (!checkoutReady) return
    setSubmitting(true)
    try {
      await loadPaystack()
      // supabase builders are thenables with no .catch — calling it throws
      // TypeError before the insert and kills checkout. Guard with try/catch.
      let no = null
      try { ({ data: no } = await supabase.rpc('generate_wa_order_no')) } catch { no = null }
      const orderNo = no || fallbackOrderNo()
      const ref   = newOrderRef(orderNo)
      const ph    = fmtPh(phone)
      const items = cart.map(c=>({ id:c.pid, variant:c.variant||null, name:c.name, qty:c.qty, price:unitPrice(c) }))
      const now   = new Date().toISOString()
      // The database reprices the order from the catalogue (ORDERS_PATCH.sql),
      // so charge what it saved, never what this browser computed.
      // Insert without reading back: shoppers may place orders but not read
      // them. order_quote() returns what the database priced it at.
      const { error: insErr } = await supabase.from('whatsapp_orders')
        .insert({ order_no:orderNo, date:now, customer_name:name.trim(), customer_phone:ph, items, subtotal:ct, delivery_fee:0, total:ct, address:fulfill==='pickup'?'PICKUP':addr.trim(), notes:notes.trim(), status:'Pending', paystack_ref:ref, created_at:now })
      // Never open Paystack on a failed insert — charging with no saved order is worse than not charging.
      if (insErr) throw new Error(insErr.message.startsWith('Only ') || insErr.message.includes('no longer') || insErr.message.includes('refresh') ? insErr.message : `Could not save your order: ${insErr.message}`)
      let quoted = null
      const { data: q, error: qErr } = await supabase.rpc('order_quote', { p_order_no: orderNo, p_ref: ref })
      if (!qErr) quoted = q
      else if (isMissingFn(qErr)) {                       // before PRODUCTION_SECURITY.sql
        const { data: row } = await supabase.from('whatsapp_orders').select('total').eq('order_no', orderNo).maybeSingle()
        quoted = row?.total
      }
      if (quoted == null) throw new Error('Could not confirm your order total. Please try again.')
      const total = Number(quoted)
      if (Math.abs(total - ct) > 0.005) {
        load()   // pull fresh prices so the cart shows what will be charged
        throw new Error(`Prices have changed — your total is now ${ghs(total)}. Please review your cart.`)
      }
      new window.PaystackPop().newTransaction({
        key:PAYSTACK_KEY, email:ph+'@estereahome.com', amount:Math.round(total*100),
        currency:'GHS', reference:ref, channels:['mobile_money'], metadata:{order_no:orderNo},
        onSuccess: async ()=>{
          // Optimistic: the Paystack webhook is what marks it verified and takes stock.
          let {error:updErr} = await supabase.rpc('client_mark_paid', { p_order_no: orderNo, p_ref: ref })
          if (isMissingFn(updErr)) ({error:updErr} = await supabase.from('whatsapp_orders').update({status:'Paid',paid_at:new Date().toISOString()}).eq('order_no',orderNo).eq('status','Pending'))
          if (updErr) console.error('[checkout] paid but order not updated', orderNo, updErr)
          setOrderResult({orderNo,total,fulfill}); setCart([]); setName(''); setPhone(''); setAddr(''); setNotes('')
          go('success','/success'); setSubmitting(false)
        },
        onCancel:()=>setSubmitting(false),
        onError: err=>{ console.error('[checkout] paystack', err); setSubmitting(false); toast_(String(err?.message||'Payment could not start. Try again.').slice(0,90)) },
      })
    } catch(e){ console.error('[checkout]', e); setSubmitting(false); toast_(String(e?.message||'Something went wrong. Try again.').slice(0,120)) }
  }

  async function track() {
    const ph = fmtPh(tPhone)
    if(!ph) return; setTracking(true)
    // '+233…' covers orders saved before phone numbers were normalised.
    let {data, error} = await supabase.rpc('track_orders', { p_phone: ph })
    if (isMissingFn(error)) ({data} = await supabase.from('whatsapp_orders').select('id,order_no,total,status,items,date,created_at').in('customer_phone',[ph,'+'+ph]).order('date',{ascending:false}).limit(10))
    setTOrders(data||[]); setTracked(true); setTracking(false)
  }
  const itemsOf = o => { try { return typeof o.items==='string' ? JSON.parse(o.items) : (o.items||[]) } catch { return [] } }

  const statusBadge = s => {
    if (s==='Paid'||s==='Completed') return 'tag tag-green'
    if (s==='Pending') return 'tag tag-amber'
    if (s==='Cancelled') return 'tag tag-red'
    return 'tag tag-gray'
  }

  const S = { // shared inline styles
    page: { maxWidth:1240, margin:'0 auto', padding:'0 24px' },
    narrow: { maxWidth:520, margin:'0 auto', padding:'0 20px' },
    rule: { borderBottom:'1px solid #e2e2e2' },
  }

  return (
    <div className="store-root" style={{ minHeight:'100vh', background:'#fff', fontFamily:'var(--sans)' }}>

      {/* Toast */}
      {toast && (
        <div className="anim-fade" style={{ position:'fixed', top:16, left:'50%', transform:'translateX(-50%)', background:'#111', color:'#fff', padding:'8px 18px', fontSize:12, fontWeight:500, zIndex:200, whiteSpace:'nowrap', pointerEvents:'none' }}>
          {toast}
        </div>
      )}

      {/* ── NAV ── */}
      <nav style={{ position:'sticky', top:0, zIndex:50, background:'rgba(255,255,255,.96)', backdropFilter:'blur(12px)', borderBottom:'1px solid #e2e2e2' }}>
        <div style={{ ...S.page, display:'flex', alignItems:'center', justifyContent:'space-between', height:56 }}>
          <button onClick={()=>go('home','/')} style={{ background:'none', border:'none', cursor:'pointer', fontSize:20, fontWeight:800, color:'#111', letterSpacing:'-.02em' }}>
            Esterea Home
          </button>
          <div style={{ display:'flex', alignItems:'center', gap:30 }}>
            {[['Home','home','/'],['Shop','shop','/shop'],['Services','services','/services'],['Track','track','/track']].map(([l,p,h])=>(
              <button key={p} onClick={()=>go(p,h)} style={{ background:'none', border:'none', cursor:'pointer', fontSize:13, fontWeight:600, color:pg===p?'var(--green)':'var(--ink-2)', transition:'color .15s' }}
                className="desktop-nav-link">{l}</button>
            ))}
          </div>
          <div style={{ display:'flex', alignItems:'center', gap:4 }}>
            <button aria-label={showQ ? 'Close search' : 'Search'} onClick={()=>{setShowQ(s=>!s);if(pg!=='shop')go('shop','/shop')}} style={{ background:'none', border:'none', cursor:'pointer', width:40, height:40, display:'flex', alignItems:'center', justifyContent:'center', color:'#888' }}>
              {showQ ? Ico.x : Ico.search}
            </button>
            <button aria-label={`Cart, ${cc} item${cc===1?'':'s'}`} onClick={()=>go('cart','/cart')} style={{ background:'none', border:'none', cursor:'pointer', width:40, height:40, display:'flex', alignItems:'center', justifyContent:'center', color:'#888', position:'relative' }}>
              {Ico.cart}
              {cc>0 && <span style={{ position:'absolute', top:6, right:6, width:16, height:16, background:'#111', color:'#fff', borderRadius:'50%', fontSize:9, fontWeight:700, display:'flex', alignItems:'center', justifyContent:'center' }}>{cc}</span>}
            </button>
          </div>
        </div>
        {showQ && (
          <div className="anim-fade" style={{ ...S.page, paddingBottom:12 }}>
            <input autoFocus type="search" aria-label="Search products" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search products…" style={{ width:'100%', height:40, padding:'0 12px', borderRadius:2, fontSize:13 }} />
          </div>
        )}
      </nav>

      <style>{`.desktop-nav-link { display: none !important } @media(min-width:760px){ .desktop-nav-link { display: block !important } } .card:hover .card-zoom { transform: scale(1.05) }`}</style>

      {/* ══════ HOME ══════ */}
      {pg==='home' && <>
        {/* Hero */}
        <div style={{ position:'relative', height:'min(72vh,560px)', background:'#111', overflow:'hidden' }}>
          {heroes.map((p,i)=>(
            <div key={p.id} style={{ position:'absolute', inset:0, opacity:i===heroI?1:0, transition:'opacity 1s ease' }}>
              <img src={img(p.image,1600)} srcSet={`${img(p.image,800)} 800w, ${img(p.image,1200)} 1200w, ${img(p.image,1600)} 1600w`} sizes="100vw"
                loading={i===0?'eager':'lazy'} fetchPriority={i===0?'high':'auto'} decoding="async" alt="" style={{ width:'100%', height:'100%', objectFit:'cover', filter:'brightness(.5)' }} />
            </div>
          ))}
          {!heroes.length && <div style={{ position:'absolute', inset:0, background:'linear-gradient(135deg, #1a2e22 0%, #0f1a14 50%, #1a1a1a 100%)' }} />}
          <div style={{ position:'absolute', inset:0, background:'linear-gradient(to right, rgba(0,0,0,.65) 0%, rgba(0,0,0,.25) 60%, transparent 100%)' }} />
          <div style={{ position:'relative', zIndex:1, height:'100%', display:'flex', flexDirection:'column', justifyContent:'center', ...S.page }}>
            <div style={{ maxWidth:560 }}>
              <div style={{ display:'inline-flex', alignItems:'center', gap:6, color:'#5fd397', fontSize:11, letterSpacing:'.14em', textTransform:'uppercase', fontWeight:600, marginBottom:18 }}>
                {Ico.pin} Accra, Ghana
              </div>
              <h1 className="anim-up" style={{ fontSize:'clamp(34px,5.5vw,58px)', fontWeight:800, color:'#fff', lineHeight:1.08, marginBottom:18, letterSpacing:'-.03em' }}>
                Beautiful décor<br/>for every space.
              </h1>
              <p style={{ fontSize:15, color:'rgba(255,255,255,.78)', lineHeight:1.6, marginBottom:28, maxWidth:440 }}>
                Curated home décor that turns your house into a statement. Delivered anywhere in Ghana.
              </p>
              <div style={{ display:'flex', gap:12, flexWrap:'wrap' }}>
                <button onClick={()=>go('shop','/shop')} className="btn" style={{ padding:'13px 28px', borderRadius:30, fontSize:13, background:'#fff', color:'#111' }}>
                  Shop Collection &nbsp;→
                </button>
                <a href={`tel:${PHONE}`} className="btn" style={{ padding:'13px 26px', borderRadius:30, fontSize:13, background:'transparent', border:'1.5px solid rgba(255,255,255,.35)', color:'#fff', textDecoration:'none' }}>
                  <span style={{ color:'#5fd397' }}>{Ico.wa}</span> Call Us
                </a>
              </div>
            </div>
            {heroes.length>1 && (
              <div style={{ display:'flex', gap:7, marginTop:34, position:'absolute', bottom:28, left:20 }}>
                {heroes.map((_,i)=>(
                  <button key={i} aria-label={`Slide ${i+1}`} onClick={()=>setHeroI(i)} style={{ border:'none', cursor:'pointer', background: i===heroI?'#fff':'rgba(255,255,255,.4)', width: i===heroI?24:8, height:8, borderRadius:4, padding:0, transition:'all .4s ease' }} />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Category pills */}
        {cats.length>1 && (
          <div style={{ ...S.page, paddingTop:24, paddingBottom:4 }}>
            <div className="scrollbar-hide" style={{ display:'flex', gap:10, overflowX:'auto', paddingBottom:4 }}>
              {cats.map(c=>(
                <button key={c} onClick={()=>{setCat(c);go('shop','/shop')}}
                  style={{ background: c===cat?'var(--ink)':'#fff', color: c===cat?'#fff':'var(--ink-2)', border:'1px solid', borderColor: c===cat?'var(--ink)':'var(--line)', cursor:'pointer', padding:'8px 18px', fontSize:12.5, fontWeight:600, borderRadius:30, whiteSpace:'nowrap', transition:'all .15s', flexShrink:0 }}>
                  {c}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Recently Viewed */}
        {recentProducts.length>0 && (
          <div style={{ ...S.page, paddingTop:24 }}>
            <h2 style={{ fontSize:16, fontWeight:700, marginBottom:14 }}>Recently Viewed</h2>
            <div className="scrollbar-hide" style={{ display:'flex', gap:16, overflowX:'auto', paddingBottom:6 }}>
              {recentProducts.map(p=>(
                <div key={p.id} onClick={()=>openDetail(p)} style={{ flexShrink:0, width:130, cursor:'pointer' }}>
                  <div style={{ width:130, height:130, borderRadius:'var(--r-md)', overflow:'hidden', background:'var(--cream)' }}>
                    {p.image && <img src={img(p.image,260)} alt={p.name} style={{ width:'100%', height:'100%', objectFit:'cover' }} />}
                  </div>
                  <div className="clip1" style={{ fontSize:11.5, marginTop:8, color:'var(--ink-2)' }}>{p.name}</div>
                  <div style={{ fontSize:12.5, fontWeight:700, marginTop:2 }}>{ghs(promo(p.id)?promo(p.id).price:p.price)}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Products */}
        <div style={{ ...S.page, padding:'32px 20px 60px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:20 }}>
            <h2 style={{ fontSize:18, fontWeight:700 }}>All Products</h2>
            {products.length>10 && <button onClick={()=>go('shop','/shop')} style={{ background:'none', border:'none', cursor:'pointer', fontSize:12.5, color:'var(--green)', fontWeight:600 }}>View all →</button>}
          </div>
          {loading
            ? <div className="pgrid">{[...Array(10)].map((_,i)=><CardSkel key={i}/>)}</div>
            : loadErr
              ? <div style={{ textAlign:'center', padding:'60px 20px', color:'var(--ink-2)', fontSize:14 }}>
                  We couldn&apos;t load the shop. <button onClick={()=>{ setLoading(true); load() }} style={{ background:'none', border:'none', color:'var(--green)', fontWeight:700, cursor:'pointer', fontSize:14 }}>Try again</button>
                </div>
            : products.length===0
              ? <div style={{ textAlign:'center', padding:'60px 20px', color:'var(--ink-3)' }}>
                  <div style={{ fontSize:40, marginBottom:12 }}>🛍️</div>
                  <div style={{ fontSize:15, fontWeight:600, color:'var(--ink-2)', marginBottom:6 }}>No products yet</div>
                  <div style={{ fontSize:13 }}>Check back soon — we're stocking up.</div>
                </div>
              : <div className="pgrid">
                {products.slice(0,10).map((p,i)=><div key={p.id} className={`d${Math.min(i+1,4)}`}><Card p={p} promo={promo(p.id)} onOpen={()=>openDetail(p)} onAdd={()=>addCart(p)}/></div>)}
              </div>
          }
        </div>

        {/* Services teaser */}
        {services.length > 0 && (
          <div style={{ background:'var(--green-bg)', padding:'48px 0' }}>
            <div style={{ ...S.page }}>
              <div style={{ display:'flex', alignItems:'flex-end', justifyContent:'space-between', marginBottom:8, flexWrap:'wrap', gap:8 }}>
                <div>
                  <div style={{ fontSize:11, letterSpacing:'.14em', textTransform:'uppercase', color:'var(--green)', fontWeight:700, marginBottom:8 }}>Beyond the shop</div>
                  <h2 style={{ fontSize:26, fontWeight:800, letterSpacing:'-.02em' }}>Interior &amp; Décor Services</h2>
                </div>
                <button onClick={()=>go('services','/services')} style={{ background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--green)', fontWeight:600 }}>See all services →</button>
              </div>
              <p style={{ fontSize:14, color:'var(--ink-2)', maxWidth:520, marginBottom:28, lineHeight:1.6 }}>We don't just sell décor — we style your space. From consultations to full room makeovers, our team brings your vision to life.</p>
              <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(240px,1fr))', gap:18 }}>
                {services.slice(0,3).map(s=>(
                  <div key={s.id} onClick={()=>go('services','/services')} style={{ background:'#fff', borderRadius:'var(--r-md)', padding:'22px', cursor:'pointer', border:'1px solid rgba(30,122,77,.12)', transition:'transform .15s' }}
                    onMouseEnter={e=>e.currentTarget.style.transform='translateY(-3px)'} onMouseLeave={e=>e.currentTarget.style.transform='none'}>
                    <div style={{ fontSize:16, fontWeight:700, marginBottom:8 }}>{s.title}</div>
                    <div className="clip2" style={{ fontSize:13, color:'var(--ink-2)', lineHeight:1.6, marginBottom:12 }}>{s.description}</div>
                    {s.price_from > 0 && <div style={{ fontSize:13, fontWeight:700, color:'var(--green)' }}>From {ghs(s.price_from)}</div>}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Strip */}
        <div style={{ background:'#111', padding:'48px 20px' }}>
          <div style={{ ...S.page, display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(200px,1fr))', gap:32 }}>
            {[['Handpicked Décor','Every piece chosen to elevate your space.'],['Nationwide Delivery','We deliver across Ghana — fast and reliable.'],['WhatsApp Support','Questions? Message us anytime.']].map(([t,d])=>(
              <div key={t}>
                <div style={{ fontSize:15, fontWeight:700, color:'#fff', marginBottom:6, letterSpacing:'-.01em' }}>{t}</div>
                <div style={{ fontSize:12, color:'rgba(255,255,255,.45)', lineHeight:1.6 }}>{d}</div>
              </div>
            ))}
          </div>
        </div>
      </>}

      {/* ══════ SHOP ══════ */}
      {pg==='shop' && (
        <div style={{ ...S.page, padding:'32px 20px 60px' }}>
          {cats.length>1 && (
            <div className="scrollbar-hide" style={{ display:'flex', gap:10, overflowX:'auto', marginBottom:28, paddingBottom:4 }}>
              {cats.map(c=>(
                <button key={c} onClick={()=>setCat(c)} style={{ background: c===cat?'var(--ink)':'#fff', color: c===cat?'#fff':'var(--ink-2)', border:'1px solid', borderColor: c===cat?'var(--ink)':'var(--line)', cursor:'pointer', padding:'8px 18px', fontSize:12.5, fontWeight:600, borderRadius:30, whiteSpace:'nowrap', transition:'all .15s', flexShrink:0 }}>
                  {c}
                </button>
              ))}
            </div>
          )}
          {loading
            ? <div className="pgrid">{[...Array(8)].map((_,i)=><CardSkel key={i}/>)}</div>
            : loadErr
              ? <div style={{ padding:'80px 0', textAlign:'center', color:'var(--ink-2)', fontSize:14 }}>
                  We couldn&apos;t load the shop. <button onClick={()=>{ setLoading(true); load() }} style={{ background:'none', border:'none', color:'var(--green)', fontWeight:700, cursor:'pointer', fontSize:14 }}>Try again</button>
                </div>
            : filtered.length===0
              ? <div style={{ padding:'80px 0', textAlign:'center', color:'#bbb', fontSize:14 }}>No products found{q ? ` for “${q}”` : ''}.</div>
              : <div className="pgrid">
                  {filtered.map((p,i)=><div key={p.id} className={`d${Math.min(i%4+1,4)}`}><Card p={p} promo={promo(p.id)} onOpen={()=>openDetail(p)} onAdd={()=>addCart(p)}/></div>)}
                </div>
          }
        </div>
      )}

      {/* ══════ SERVICES ══════ */}
      {pg==='services' && (
        <ServicesPage services={services} products={products} />
      )}

      {/* ══════ DETAIL ══════ */}
      {pg==='detail' && (
        detail
          ? <DetailPage key={detail.id} detail={detail} go={go} S={S} promo={promo} addCart={addCart} />
          : <div style={{ ...S.narrow, padding:'80px 20px', textAlign:'center' }}>
              {loading
                ? <div className="skel" style={{ height:320, borderRadius:'var(--r-lg)' }} />
                : <>
                    <p style={{ color:'var(--ink-2)', fontSize:14, marginBottom:20 }}>This product is no longer available.</p>
                    <button onClick={()=>go('shop','/shop')} className="btn btn-dark" style={{ padding:'11px 24px', borderRadius:10 }}>Browse the shop</button>
                  </>}
            </div>
      )}

      {/* ══════ CART ══════ */}
      {pg==='cart' && (
        <div style={{ ...S.narrow, padding:'32px 20px 60px' }}>
          <div style={{ display:'flex', justifyContent:'space-between', alignItems:'baseline', marginBottom:28 }}>
            <h1 style={{ fontSize:24, fontWeight:800, letterSpacing:'-.02em' }}>Cart {cc>0 && <span style={{ fontSize:14, color:'#aaa', fontFamily:'var(--sans)', fontWeight:400 }}>({cc})</span>}</h1>
            {cc>0 && <button onClick={()=>setCart([])} style={{ background:'none', border:'none', cursor:'pointer', fontSize:11, color:'#bbb', textDecoration:'underline' }}>Clear</button>}
          </div>
          {cart.length===0
            ? <div style={{ padding:'60px 0', textAlign:'center' }}>
                <p style={{ color:'#bbb', fontSize:13, marginBottom:20 }}>Your cart is empty.</p>
                <button onClick={()=>go('shop','/shop')} className="btn btn-dark" style={{ padding:'11px 24px', borderRadius:2 }}>Browse</button>
              </div>
            : <>
                <div style={{ marginBottom:20 }}>
                  {cart.map(c=>(
                    <div key={c.id} style={{ display:'flex', gap:14, alignItems:'center', padding:'14px 0', borderBottom:'1px solid #e2e2e2' }}>
                      <div style={{ width:56, height:56, background:'#f5f5f3', flexShrink:0, overflow:'hidden', borderRadius:2 }}>
                        {c.img && <img src={img(c.img,150)} style={{ width:'100%', height:'100%', objectFit:'cover' }} alt={c.name} />}
                      </div>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:13, fontWeight:500, marginBottom:2 }} className="clip1">{c.name}</div>
                        <div style={{ fontSize:12, color:'#888' }}>
                          {ghs(unitPrice(c))}
                          {unitPrice(c) < c.base && <span style={{ color:'var(--green)', fontWeight:600 }}> · wholesale</span>}
                        </div>
                      </div>
                      <div style={{ display:'flex', alignItems:'center', gap:8 }}>
                        <button onClick={()=>updQty(c.id,-1)} aria-label="Decrease quantity" style={{ width:36, height:36, background:'#f5f5f3', border:'none', cursor:'pointer', display:'flex', alignItems:'center', justifyContent:'center', borderRadius:2 }}>{Ico.minus}</button>
                        <span style={{ fontSize:13, fontWeight:500, width:20, textAlign:'center' }}>{c.qty}</span>
                        <button onClick={()=>updQty(c.id,1)} disabled={c.qty>=c.max} aria-label="Increase quantity" style={{ width:36, height:36, background:'#f5f5f3', border:'none', cursor:c.qty>=c.max?'default':'pointer', opacity:c.qty>=c.max?.4:1, display:'flex', alignItems:'center', justifyContent:'center', borderRadius:2 }}>{Ico.plus}</button>
                        <button onClick={()=>remCart(c.id)} aria-label={`Remove ${c.name}`} style={{ width:36, height:36, background:'none', border:'none', cursor:'pointer', color:'#ccc', marginLeft:4 }}>{Ico.x}</button>
                      </div>
                    </div>
                  ))}
                </div>
                {nextWholesale && (
                  <div style={{ fontSize:12, color:'var(--green)', background:'var(--green-bg)', padding:'9px 12px', borderRadius:8, marginBottom:14 }}>
                    Add {nextWholesale.wmin - qtyByProduct[nextWholesale.pid]} more {nextWholesale.name.split(' — ')[0]} to pay {ghs(nextWholesale.wp)} each.
                  </div>
                )}
                <div style={{ display:'flex', justifyContent:'space-between', fontSize:16, fontWeight:500, marginBottom:24, paddingTop:4 }}>
                  <span>Total</span><span>{ghs(ct)}</span>
                </div>
                <button onClick={()=>go('checkout','/checkout')} className="btn btn-dark" style={{ width:'100%', justifyContent:'center', padding:'14px 0', borderRadius:10, fontSize:13, letterSpacing:'.04em' }}>
                  Checkout
                </button>
              </>
          }
        </div>
      )}

      {/* ══════ CHECKOUT ══════ */}
      {pg==='checkout' && (
        <div style={{ ...S.narrow, padding:'32px 20px 60px' }}>
          <button onClick={()=>go('cart','/cart')} style={{ background:'none', border:'none', cursor:'pointer', display:'flex', alignItems:'center', gap:6, color:'#888', fontSize:12, marginBottom:24 }}>{Ico.back} Cart</button>
          <h1 style={{ fontSize:24, fontWeight:800, letterSpacing:'-.02em', marginBottom:28 }}>Checkout</h1>

          <div style={{ display:'flex', gap:8, marginBottom:24, background:'#f5f5f3', padding:4, borderRadius:2 }}>
            {[['delivery','Delivery'],['pickup','Pickup']].map(([v,l])=>(
              <button key={v} onClick={()=>setFulfill(v)} style={{ flex:1, padding:'9px 0', background:fulfill===v?'#fff':'transparent', border:'none', cursor:'pointer', fontSize:12, fontWeight:500, color:fulfill===v?'#111':'#888', borderRadius:1, transition:'background .2s' }}>{l}</button>
            ))}
          </div>

          <div style={{ display:'flex', flexDirection:'column', gap:14, marginBottom:20 }}>
            <label className="ck-label">Full name<input className="ck-input" type="text" autoComplete="name" value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Ama Mensah" /></label>
            <label className="ck-label">Mobile Money number<input className="ck-input" type="tel" autoComplete="tel" inputMode="tel" value={phone} onChange={e=>setPhone(e.target.value)} placeholder="024 000 0000" /></label>
            {phone.trim() && !validPh(phone) && <div style={{ fontSize:11.5, color:'#b45309', marginTop:-4 }}>Enter a 10-digit Ghana number, e.g. 024 000 0000.</div>}
            {fulfill==='delivery'
              ? <label className="ck-label">Delivery address<textarea className="ck-input" autoComplete="street-address" value={addr} onChange={e=>setAddr(e.target.value)} placeholder="Area, street, landmark" style={{ height:80, padding:'12px 14px', resize:'none' }} /></label>
              : <div style={{ background:'#f5f5f3', padding:12, fontSize:12, color:'#666', borderRadius:2 }}>📍 Pickup at Accra, Ghana</div>
            }
            <label className="ck-label"><span>Notes <span style={{ fontWeight:400, color:'var(--ink-3)' }}>(optional)</span></span><input className="ck-input" value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Delivery time, gate colour…" /></label>
          </div>

          <div style={{ borderTop:'1px solid #e2e2e2', paddingTop:16, marginBottom:20 }}>
            {cart.map(c=>(
              <div key={c.id} style={{ display:'flex', justifyContent:'space-between', fontSize:12, padding:'4px 0', color:'#666' }}>
                <span>{c.qty}× {c.name}</span><span style={{ fontWeight:500 }}>{ghs(unitPrice(c)*c.qty)}</span>
              </div>
            ))}
            <div style={{ display:'flex', justifyContent:'space-between', fontWeight:500, fontSize:14, borderTop:'1px solid #e2e2e2', marginTop:10, paddingTop:10 }}>
              <span>Total</span><span>{ghs(ct)}</span>
            </div>
          </div>

          <button onClick={checkout} disabled={!checkoutReady||submitting} className="btn btn-dark" style={{ width:'100%', justifyContent:'center', padding:'14px 0', borderRadius:10, fontSize:13, letterSpacing:'.04em', opacity:(!checkoutReady||submitting)?0.4:1 }}>
            {submitting ? 'Processing…' : `Pay ${ghs(ct)} · MoMo`}
          </button>
          {!checkoutReady && cart.length>0 && !submitting && (
            <p style={{ textAlign:'center', fontSize:12, color:'var(--ink-2)', marginTop:10 }}>
              {!name.trim() ? 'Add your name to continue' : !validPh(phone) ? 'Add a valid MoMo number to continue' : 'Add a delivery address to continue'}
            </p>
          )}
          <p style={{ textAlign:'center', fontSize:11, color:'#aaa', marginTop:8 }}>Secured by Paystack · Mobile Money</p>
        </div>
      )}

      {/* ══════ SUCCESS ══════ */}
      {pg==='success' && orderResult && (
        <div className="anim-up" style={{ ...S.narrow, padding:'64px 20px', textAlign:'center' }}>
          <div style={{ width:56, height:56, background:'#111', borderRadius:'50%', display:'flex', alignItems:'center', justifyContent:'center', margin:'0 auto 24px', color:'#fff', fontSize:22 }}>✓</div>
          <h1 style={{ fontSize:24, fontWeight:800, letterSpacing:'-.02em', marginBottom:8 }}>Order Confirmed</h1>
          <p style={{ color:'#888', fontSize:13, marginBottom:32 }}>Payment received. We'll be in touch shortly.</p>
          <div style={{ textAlign:'left', borderTop:'1px solid #e2e2e2', borderBottom:'1px solid #e2e2e2', padding:'16px 0', marginBottom:28 }}>
            {[['Order',<code style={{ fontFamily:'var(--sans)', fontWeight:600 }}>{orderResult.orderNo}</code>],['Total',ghs(orderResult.total)],[orderResult.fulfill==='pickup'?'Pickup':'Delivery',orderResult.fulfill==='pickup'?'Accra, Ghana':"We'll contact you"]].map(([k,v])=>(
              <div key={k} style={{ display:'flex', justifyContent:'space-between', padding:'6px 0', fontSize:13 }}>
                <span style={{ color:'#888' }}>{k}</span><span style={{ fontWeight:500 }}>{v}</span>
              </div>
            ))}
          </div>
          <a href={`https://wa.me/${WA}?text=Hi! Order ${orderResult.orderNo} — confirming delivery.`} target="_blank" rel="noreferrer" className="btn" style={{ background:'#25d366', color:'#fff', padding:'12px 24px', borderRadius:2, fontSize:12, letterSpacing:'.03em', textDecoration:'none', justifyContent:'center', marginBottom:14, display:'flex', gap:8 }}>
            {Ico.wa} Confirm on WhatsApp
          </a>
          <button onClick={()=>go('home','/')} style={{ background:'none', border:'none', cursor:'pointer', fontSize:12, color:'#aaa', textDecoration:'underline' }}>Continue Shopping</button>
        </div>
      )}

      {/* ══════ TRACK ══════ */}
      {pg==='track' && (
        <div style={{ ...S.narrow, padding:'32px 20px 60px' }}>
          <h1 style={{ fontSize:24, fontWeight:800, letterSpacing:'-.02em', marginBottom:8 }}>Track Order</h1>
          <p style={{ fontSize:13, color:'#888', marginBottom:28 }}>Enter your phone number to view your orders.</p>
          <div style={{ display:'flex', gap:8, marginBottom:32 }}>
            <input type="tel" inputMode="tel" aria-label="Phone number" value={tPhone} onChange={e=>setTPhone(e.target.value)} onKeyDown={e=>e.key==='Enter'&&track()} placeholder="024 000 0000" style={{ flex:1, height:44, padding:'0 14px', borderRadius:2 }} />
            <button onClick={track} disabled={tracking} className="btn btn-dark" style={{ padding:'0 20px', borderRadius:2, flexShrink:0 }}>
              {tracking ? '…' : 'Search'}
            </button>
          </div>
          {tracked && tOrders.length===0 && <p style={{ textAlign:'center', color:'#bbb', fontSize:13, padding:'40px 0' }}>No orders found.</p>}
          <div style={{ display:'flex', flexDirection:'column', gap:1 }}>
            {tOrders.map(o=>(
              <div key={o.order_no || o.id} className="anim-up" style={{ padding:'16px 0', borderBottom:'1px solid #e2e2e2' }}>
                <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:6 }}>
                  <div>
                    <div style={{ fontSize:10, letterSpacing:'.06em', color:'#aaa', marginBottom:2 }}>{o.order_no}</div>
                    <div style={{ fontSize:15, fontWeight:500 }}>{ghs(o.total)}</div>
                  </div>
                  <span className={statusBadge(o.status)}>{o.status}</span>
                </div>
                {itemsOf(o).length>0 && <p style={{ fontSize:11, color:'#888' }}>{itemsOf(o).map(i=>`${i.qty}× ${i.name}`).join(' · ')}</p>}
                <div style={{ fontSize:11, color:'#bbb', marginTop:4 }}>{new Date(o.date||o.created_at).toLocaleString('en-GH')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ══════ FOOTER ══════ */}
      <footer className="store-foot" style={{ background:'#111', color:'rgba(255,255,255,.5)', marginTop:40 }}>
        <div style={{ ...S.page, display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(180px,1fr))', gap:32, padding:'40px 20px 28px' }}>
          <div>
            <div style={{ fontSize:17, fontWeight:800, color:'#fff', marginBottom:10, letterSpacing:'-.01em' }}>Esterea Home</div>
            <p style={{ fontSize:11, lineHeight:1.7 }}>Curated home décor that makes every space beautiful.</p>
          </div>
          <div>
            <div style={{ fontSize:10, letterSpacing:'.1em', textTransform:'uppercase', marginBottom:12, color:'rgba(255,255,255,.25)' }}>Links</div>
            {[['Shop','shop','/shop'],['Track Order','track','/track']].map(([l,p,h])=>(
              <button key={p} onClick={()=>go(p,h)} style={{ display:'block', background:'none', border:'none', cursor:'pointer', fontSize:12, color:'rgba(255,255,255,.5)', marginBottom:8, textAlign:'left', padding:0 }}>{l}</button>
            ))}
          </div>
          <div>
            <div style={{ fontSize:10, letterSpacing:'.1em', textTransform:'uppercase', marginBottom:12, color:'rgba(255,255,255,.25)' }}>Contact</div>
            <a href={`tel:${PHONE}`} style={{ display:'block', fontSize:12, color:'rgba(255,255,255,.5)', marginBottom:8, textDecoration:'none' }}>{PHONE}</a>
            <a href={`https://wa.me/${WA}`} target="_blank" rel="noreferrer" style={{ display:'flex', alignItems:'center', gap:6, fontSize:12, color:'#4cde80', textDecoration:'none' }}>{Ico.wa} WhatsApp</a>
          </div>
        </div>
        <div style={{ borderTop:'1px solid rgba(255,255,255,.08)', padding:'16px 20px', ...S.page }}>
          <p style={{ fontSize:11 }}>© {new Date().getFullYear()} Esterea Home · Accra, Ghana</p>
        </div>
      </footer>

      {/* ══════ BOTTOM NAV (mobile) ══════ */}
      <nav className="mob-nav" style={{ position:'fixed', bottom:0, left:0, right:0, background:'rgba(255,255,255,.97)', borderTop:'1px solid #e2e2e2', zIndex:50, display:'flex', justifyContent:'space-around', padding:'0 0 env(safe-area-inset-bottom)', height:58 }}>
        {[['Home','home','/',Ico.home],['Shop','shop','/shop',Ico.grid],['Cart','cart','/cart',Ico.cart],['Track','track','/track',Ico.pin]].map(([l,p,h,ic])=>(
          <button key={p} onClick={()=>go(p,h)} style={{ flex:1, background:'none', border:'none', cursor:'pointer', display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:3, color:pg===p?'var(--green)':'#bbb', transition:'color .15s', position:'relative' }}>
            <span style={{ position:'relative' }}>
              {ic}
              {p==='cart' && cc>0 && <span style={{ position:'absolute', top:-4, right:-6, width:14, height:14, background:'#111', color:'#fff', borderRadius:'50%', fontSize:8, fontWeight:700, display:'flex', alignItems:'center', justifyContent:'center' }}>{cc}</span>}
            </span>
            <span style={{ fontSize:9, fontWeight:pg===p?600:400, letterSpacing:'.03em' }}>{l}</span>
            {pg===p && <span style={{ position:'absolute', top:0, left:'50%', transform:'translateX(-50%)', width:20, height:2, background:'var(--green)' }} />}
          </button>
        ))}
      </nav>
    </div>
  )
}

import { useState, useEffect } from 'react'
import './admin.css'
import { NAV } from './nav'
import Icon from './ui/Icon'
import { useToastHost } from './lib/hooks'
import { supabase } from './lib/supabase'
import { login, loadSession, saveSession, signOut, restoreSession, canAccess, landingPage, LoginError } from './lib/auth'
import { registerServiceWorker } from './lib/install'
import { InstallBanner, InstallButton } from './ui/Install'

import Dashboard from './pages/Dashboard'
import POS from './pages/POS'
import Invoices from './pages/Invoices'
import Receipts from './pages/Receipts'
import Refunds from './pages/Refunds'
import Products from './pages/Products'
import Promos from './pages/Promos'
import Restock from './pages/Restock'
import StockAdjust from './pages/StockAdjust'
import Customers from './pages/Customers'
import Expenses from './pages/Expenses'
import Reports from './pages/Reports'
import Staff from './pages/Staff'
import Services from './pages/Services'
import Bookings from './pages/Bookings'
import Hardware from './pages/Hardware'
import Apps from './pages/Apps'

const PAGES = {
  dashboard: Dashboard, pos: POS, invoices: Invoices, receipts: Receipts, refunds: Refunds,
  products: Products, promos: Promos, restock: Restock, stock: StockAdjust,
  services: Services, bookings: Bookings,
  customers: Customers, expenses: Expenses, reports: Reports, staff: Staff,
  hardware: Hardware, install: Apps,
}

/* ─── Live counts for nav badges: what is waiting on someone ─── */
async function loadBadges() {
  const count = q => q.then(r => r.count || 0, () => 0)
  const [invoices, bookings] = await Promise.all([
    count(supabase.from('whatsapp_orders').select('id', { count: 'exact', head: true }).eq('status', 'Paid')),
    count(supabase.from('service_bookings').select('id', { count: 'exact', head: true }).eq('status', 'New')),
  ])
  return { invoices, bookings }
}

/* ─── Toasts ─── */
function Toasts() {
  const items = useToastHost()
  return (
    <div className="toasts">
      {items.map(t => <div key={t.id} className={`toast${t.kind !== 'default' ? ' toast--' + t.kind : ''}`}>{t.message}</div>)}
    </div>
  )
}

/* ─── Auth gate (admin password OR staff PIN) ─── */
function Auth({ onOk }) {
  const [cred, setCred] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async e => {
    e.preventDefault()
    setBusy(true); setErr('')
    try {
      const session = await login(cred)
      if (session) onOk(session)
      else setErr('Incorrect password or PIN')
    } catch (e2) {
      setErr(e2 instanceof LoginError ? e2.message : 'Sign-in failed. Try again.')
    } finally { setBusy(false) }
  }
  return (
    <div className="admin" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: 'var(--page)' }}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: 340, margin: '0 16px', background: '#fff', border: '1px solid var(--line)', borderRadius: 18, padding: '36px 30px', boxShadow: '0 10px 40px rgba(15,23,41,.08)' }}>
        <div style={{ width: 52, height: 52, borderRadius: 14, background: 'var(--dark)', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 24, margin: '0 auto 18px' }}>E</div>
        <h1 style={{ textAlign: 'center', fontSize: 18, fontWeight: 800, marginBottom: 4 }}>Esterea Admin</h1>
        <p style={{ textAlign: 'center', fontSize: 12.5, color: 'var(--ink-3)', marginBottom: 22 }}>Enter admin password or your staff PIN</p>
        <input className="input" type="password" autoFocus value={cred} onChange={e => { setCred(e.target.value); setErr('') }} placeholder="Password or PIN" style={{ marginBottom: 12 }} />
        {err && <p style={{ fontSize: 12, color: 'var(--bad)', marginBottom: 12 }}>{err}</p>}
        <button className="btn btn--dark" style={{ width: '100%' }} type="submit" disabled={busy}>{busy ? 'Checking…' : 'Sign In'}</button>
        <InstallButton className="btn btn--line auth__install" />
      </form>
    </div>
  )
}

export default function Admin() {
  const [session, setSession] = useState(() => loadSession())
  const [tab, setTab] = useState(() => landingPage(loadSession()))
  const [drawer, setDrawer] = useState(false)
  const [badges, setBadges] = useState({})

  useEffect(() => { registerServiceWorker() }, [])

  // Desktop app / installed PWA: a stored Supabase session survives restarts.
  const [restoring, setRestoring] = useState(() => !loadSession())
  useEffect(() => {
    if (!restoring) return
    let live = true
    restoreSession().then(s => {
      if (!live) return
      if (s) { saveSession(s); setSession(s); setTab(landingPage(s)) }
      setRestoring(false)
    }, () => live && setRestoring(false))
    return () => { live = false }
  }, [restoring])

  // Refresh on sign-in and on every page change, so a fulfilled order or a
  // handled booking clears its badge as soon as you move on.
  useEffect(() => {
    if (!session) return
    let live = true
    loadBadges().then(b => { if (live) setBadges(b) })
    return () => { live = false }
  }, [session, tab])

  const onOk = s => { saveSession(s); setSession(s); setTab(landingPage(s)) }
  const logout = () => { signOut(); setSession(null) }
  const nav = id => { setTab(id); setDrawer(false) }

  if (!session && restoring) return <div className="admin" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', color: 'var(--ink-3)', fontSize: 13 }}>Loading…</div>
  if (!session) return <Auth onOk={onOk} />

  // nav filtered by what this session can access
  const navSections = NAV
    .map(sec => ({ ...sec, items: sec.items.filter(it => canAccess(session, it.id)) }))
    .filter(sec => sec.items.length)
  const navFlat = navSections.flatMap(s => s.items)

  // guard: if current tab isn't allowed, bounce to landing
  const allowedTab = canAccess(session, tab) ? tab : landingPage(session)
  const Page = PAGES[allowedTab] || POS
  const current = navFlat.find(it => it.id === allowedTab)
  const pending = Object.values(badges).some(n => n > 0)

  return (
    <div className="admin">
      <Toasts />
      <div className="shell">
        {/* Rail */}
        <nav className="rail">
          <div className="rail__logo" onClick={() => setDrawer(true)}>E</div>
          <div className="rail__icons">
            {navFlat.map(it => (
              <button key={it.id} className={`rail__btn${allowedTab === it.id ? ' rail__btn--on' : ''}`} onClick={() => nav(it.id)} title={badges[it.id] > 0 ? `${it.label} (${badges[it.id]})` : it.label} aria-label={it.label}>
                <Icon name={it.icon} size={20} />
                {badges[it.id] > 0 && <span className="rail__dot" />}
              </button>
            ))}
          </div>
          <div className="rail__foot">
            <button className="rail__btn" onClick={() => setDrawer(true)} title="Menu"><Icon name="menu" size={20} /></button>
            <div className="rail__avatar" title={session.name}>{(session.name || 'A')[0].toUpperCase()}</div>
            <button className="rail__btn" onClick={logout} title="Sign out"><Icon name="out" size={20} /></button>
          </div>
        </nav>

        {/* Top bar (phones only — replaces the rail) */}
        <header className="topbar">
          <button className="topbar__btn" onClick={() => setDrawer(true)} aria-label="Open menu">
            <Icon name="menu" size={22} />
            {pending && <span className="rail__dot" />}
          </button>
          <div className="topbar__logo">E</div>
          <div className="topbar__title">Esterea <span style={{ color: 'var(--ink-3)', fontWeight: 500 }}>· {current?.label || 'Admin'}</span></div>
          <div className="rail__avatar" title={session.name}>{(session.name || 'A')[0].toUpperCase()}</div>
        </header>

        {/* Drawer */}
        {drawer && (
          <>
            <div className="scrim" onClick={() => setDrawer(false)} />
            <aside className="drawer">
              <div className="drawer__head">
                <div className="drawer__logo">E</div>
                <div>
                  <div className="drawer__brand">Esterea Home</div>
                  <div style={{ fontSize: 11, color: 'var(--ink-3)', marginTop: 1 }}>{session.name} · {session.role}</div>
                </div>
              </div>
              <div className="drawer__nav">
                {navSections.map(sec => (
                  <div key={sec.section}>
                    <div className="drawer__sec">{sec.section}</div>
                    {sec.items.map(it => (
                      <button key={it.id} className={`drawer__item${allowedTab === it.id ? ' drawer__item--on' : ''}`} onClick={() => nav(it.id)}>
                        <Icon name={it.icon} size={18} />{it.label}
                        {badges[it.id] > 0 && <span className="drawer__badge">{badges[it.id]}</span>}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
              <div className="drawer__foot">
                <InstallButton />
                <a className="drawer__footbtn" href="/" target="_blank" rel="noreferrer"><Icon name="store" size={17} /> View Store</a>
                <button className="drawer__footbtn" onClick={logout}><Icon name="out" size={17} /> Sign out</button>
              </div>
            </aside>
          </>
        )}

        {/* Content */}
        <main className="main">
          <div className="content" key={allowedTab}>
            <InstallBanner />
            <Page onNav={nav} session={session} />
          </div>
        </main>
      </div>
    </div>
  )
}

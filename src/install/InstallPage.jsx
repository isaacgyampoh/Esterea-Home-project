import InstallOptions from './InstallOptions'

/* estereahome.com/install — every way to install Esterea, for the team. */
export default function InstallPage() {
  return (
    <div style={{ minHeight: '100vh', background: '#f6f5ef', fontFamily: '"Inter", system-ui, sans-serif', color: '#111827' }}>
      <header style={{ background: '#fff', borderBottom: '1px solid #e5e7eb' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto', padding: '0 20px', height: 60, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <a href="/" style={{ display: 'flex', alignItems: 'center', gap: 10, textDecoration: 'none', color: 'inherit' }}>
            <img src="/icons/icon-192.png" alt="" width="34" height="34" style={{ borderRadius: 9 }} />
            <span style={{ fontWeight: 800, fontSize: 17, letterSpacing: '-.01em' }}>Esterea Home</span>
          </a>
          <a href="/#/admin" style={{ fontSize: 13, fontWeight: 600, color: '#11311f', textDecoration: 'none' }}>Open admin →</a>
        </div>
      </header>
      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '36px 20px 60px' }}>
        <p style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.12em', textTransform: 'uppercase', color: '#1e7a46', marginBottom: 8 }}>For the Esterea team</p>
        <h1 style={{ fontSize: 'clamp(26px, 5vw, 38px)', fontWeight: 800, letterSpacing: '-.025em', margin: '0 0 8px' }}>Install Esterea</h1>
        <p style={{ fontSize: 14.5, color: '#6b7280', maxWidth: 620, lineHeight: 1.6, margin: '0 0 28px' }}>
          The POS app for the shop tills prints receipts and opens the cash drawer. The admin app puts sales, orders and stock on any phone or tablet. All of them use the same live data.
        </p>
        <InstallOptions />
        <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 22 }}>Looking to shop? <a href="/" style={{ color: '#1e7a46', fontWeight: 600 }}>Visit the store</a>.</p>
      </main>
    </div>
  )
}

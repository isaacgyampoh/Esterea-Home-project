import { useEffect, useState } from 'react'
import { useInstall, isIOS } from '../admin/lib/install'
import './install.css'

const Ico = {
  win: <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M3 5.5l7.5-1v7H3zM11.5 4.4L21 3v8.5h-9.5zM3 12.5h7.5v7L3 18.5zM11.5 12.5H21V21l-9.5-1.4z"/></svg>,
  mac: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>,
  android: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>,
  ios: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 5h4"/></svg>,
  dl: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>,
}

function useDesktopRelease() {
  const [rel, setRel] = useState(null)
  useEffect(() => {
    let live = true
    fetch('/desktop-version.json', { cache: 'no-store' }).then(r => r.json()).then(j => live && setRel(j)).catch(() => {})
    return () => { live = false }
  }, [])
  return rel
}

/* Install cards: Windows POS, macOS (testing), Android and iPhone admin app. */
export default function InstallOptions({ adminUrl = '/#/admin' }) {
  const rel = useDesktopRelease()
  const { mode, install, installed } = useInstall()
  const [msg, setMsg] = useState('')
  const ios = isIOS()
  const desktopApp = typeof window !== 'undefined' && !!window.esterea?.isDesktop

  const androidInstall = async () => {
    if (mode === 'prompt') { const ok = await install(); setMsg(ok ? 'Installed — open Esterea from your home screen.' : '') }
    else window.location.href = adminUrl
  }

  return (
    <div className="inst">
      <div className="inst__grid">
        <section className="inst__card inst__card--main">
          <div className="inst__head">
            <div className="inst__ico">{Ico.win}</div>
            <div><div className="inst__t">Esterea POS for Windows</div><div className="inst__s">For the shop tills · receipt printer & cash drawer</div></div>
          </div>
          <div className="inst__meta">
            <span className="inst__chip">Version {rel?.version || '—'}</span>
            <span className="inst__chip">{rel?.windows?.requirements || 'Windows 10 or 11, 64-bit'}</span>
            <span className="inst__chip">Updates automatically</span>
          </div>
          {desktopApp
            ? <div className="inst__ok" style={{ color: '#c3ec5c' }}>✓ You are using the desktop app</div>
            : <a className="inst__btn inst__btn--lime" href={rel?.windows?.url || '#'} download>{Ico.dl} Download for Windows</a>}
          <ol className="inst__steps">
            <li>Run <b>Esterea-POS-Setup.exe</b>. If Windows shows “Windows protected your PC”, choose <b>More info → Run anyway</b>.</li>
            <li>Esterea POS opens full-screen. Sign in with the admin password or your staff PIN.</li>
            <li>Open <b>POS Hardware</b> to choose the receipt printer, paper size and cash drawer, then press <b>Test print</b>.</li>
          </ol>
        </section>

        <section className="inst__card">
          <div className="inst__head">
            <div className="inst__ico">{Ico.mac}</div>
            <div><div className="inst__t">Esterea POS for Mac</div><div className="inst__s">Testing build · same app as Windows</div></div>
          </div>
          <div className="inst__meta"><span className="inst__chip">Version {rel?.version || '—'}</span><span className="inst__chip">{rel?.mac?.requirements || 'macOS 11 or later'}</span></div>
          <div className="inst__btns">
            <a className="inst__btn" href={rel?.mac?.arm64 || '#'} download>{Ico.dl} Apple silicon</a>
            <a className="inst__btn inst__btn--line" href={rel?.mac?.x64 || '#'} download>{Ico.dl} Intel</a>
          </div>
          <ol className="inst__steps">
            <li>Open the .dmg and drag <b>Esterea POS</b> into Applications.</li>
            <li>The first time, <b>right-click the app → Open → Open</b> (it is not from the App Store).</li>
          </ol>
          <p className="inst__p">The Mac build does not update itself; download the new version from this page.</p>
        </section>

        <section className="inst__card">
          <div className="inst__head">
            <div className="inst__ico">{Ico.android}</div>
            <div><div className="inst__t">Android phone or tablet</div><div className="inst__s">Admin app · installs from Chrome</div></div>
          </div>
          {installed ? <div className="inst__ok">✓ Installed on this device</div> : (
            <button className="inst__btn" onClick={androidInstall}>{Ico.dl} {mode === 'prompt' ? 'Install App' : 'Open the admin to install'}</button>
          )}
          {msg && <div className="inst__ok">{msg}</div>}
          <ol className="inst__steps">
            <li>Open <b>estereahome.com/install</b> in <b>Chrome</b> and tap <b>Install App</b>.</li>
            <li>No button? Tap Chrome’s <b>⋮</b> menu → <b>Install app</b> (or <b>Add to Home screen</b>).</li>
            <li>Open <b>Esterea</b> from the home screen. It runs full-screen.</li>
          </ol>
        </section>

        <section className="inst__card">
          <div className="inst__head">
            <div className="inst__ico">{Ico.ios}</div>
            <div><div className="inst__t">iPhone or iPad</div><div className="inst__s">Admin app · Add to Home Screen in Safari</div></div>
          </div>
          {ios && !installed && <a className="inst__btn" href={adminUrl}>Open the admin in Safari</a>}
          <ol className="inst__steps">
            <li>Open <b>estereahome.com/#/admin</b> in <b>Safari</b>.</li>
            <li>Tap the <b>Share</b> button, then <b>Add to Home Screen</b>.</li>
            <li>Keep <b>Open as Web App</b> on and tap <b>Add</b>. Open <b>Esterea</b> from the Home Screen.</li>
          </ol>
          <div className="inst__note">Receipt printers and cash drawers need the Windows app. Phones and tablets run the full admin and POS, printing through the browser.</div>
        </section>
      </div>
    </div>
  )
}

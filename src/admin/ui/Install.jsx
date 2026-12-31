import { useState } from 'react'
import Icon from './Icon'
import Modal from './Modal'
import { Button } from './index'
import { useInstall, isIOSSafari } from '../lib/install'
import { toast } from '../lib/hooks'

const DISMISS_KEY = 'esterea_install_dismissed'

/* iPhone/iPad: there is no install API, so walk them through it. */
function IOSSteps({ onClose }) {
  const safari = isIOSSafari()
  return (
    <Modal title="Install Esterea Admin" onClose={onClose} size="sm" footer={<Button onClick={onClose}>Got it</Button>}>
      {!safari && (
        <div className="install__note">
          Open <b>estereahome.com/#/admin</b> in <b>Safari</b> to install. Other browsers on iPhone may not offer Add to Home Screen.
        </div>
      )}
      <ol className="install__steps">
        <li><span className="install__n">1</span><div>Tap the <b>Share</b> button <ShareGlyph /> in Safari’s toolbar (bottom of the screen on iPhone, top on iPad).</div></li>
        <li><span className="install__n">2</span><div>Scroll down and tap <b>Add to Home Screen</b> <span className="install__plus">+</span>.</div></li>
        <li><span className="install__n">3</span><div>Make sure <b>Open as Web App</b> is on, then tap <b>Add</b>.</div></li>
        <li><span className="install__n">4</span><div>Open <b>Esterea</b> from your Home Screen. It runs full-screen, without the browser bar.</div></li>
      </ol>
    </Modal>
  )
}

const ShareGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'inline', verticalAlign: '-2px', margin: '0 2px' }} aria-label="Share icon">
    <path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7" />
  </svg>
)

function useInstallAction() {
  const { mode, install } = useInstall()
  const [steps, setSteps] = useState(false)
  const run = async () => {
    if (mode === 'ios') return setSteps(true)
    const ok = await install()
    if (ok) toast('Esterea Admin installed', 'good')
  }
  return { mode, run, steps: steps && <IOSSteps onClose={() => setSteps(false)} /> }
}

/* Prominent card at the top of the admin until installed or dismissed. */
export function InstallBanner() {
  const { mode, run, steps } = useInstallAction()
  const [hidden, setHidden] = useState(() => localStorage.getItem(DISMISS_KEY) === '1')
  if (!mode || hidden) return steps || null
  return (
    <>
      <div className="install">
        <div className="install__icon"><img src="/icons/icon-192.png" alt="" width="44" height="44" /></div>
        <div className="install__text">
          <div className="install__title">Install the Esterea Admin app</div>
          <div className="install__sub">Opens full-screen from your {mode === 'ios' ? 'Home Screen' : 'home screen or desktop'}. Faster for the till.</div>
        </div>
        <button className="btn btn--dark install__cta" onClick={run}><Icon name="download" size={15} /> Install App</button>
        <button className="install__x" aria-label="Dismiss" onClick={() => { localStorage.setItem(DISMISS_KEY, '1'); setHidden(true) }}><Icon name="x" size={14} /></button>
      </div>
      {steps}
    </>
  )
}

/* Always-available entry point (drawer, sign-in screen). */
export function InstallButton({ className = 'drawer__footbtn', label = 'Install App' }) {
  const { mode, run, steps } = useInstallAction()
  if (!mode) return steps || null
  return (
    <>
      <button className={className} onClick={run}><Icon name="download" size={17} /> {label}</button>
      {steps}
    </>
  )
}

import { useEffect, useState } from 'react'

/* ─── Installable admin (PWA) ───
   index.html adds the manifest on admin URLs and captures the browser's
   install prompt into window.__installPrompt (it can fire before this
   bundle loads). Android/desktop Chrome and Edge get a real one-tap install;
   iPhone/iPad have no install API, so they get Add to Home Screen steps. */

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true

export const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)   // iPadOS reports as a Mac

// Safari proper: not Chrome/Firefox/Edge/in-app browsers on iOS.
export const isIOSSafari = () => isIOS() && !/crios|fxios|edgios|opios|fban|fbav|instagram|line\//i.test(navigator.userAgent)

let registered = false
export function registerServiceWorker() {
  if (registered || !('serviceWorker' in navigator) || !window.isSecureContext) return
  registered = true
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(e => console.warn('[pwa] service worker not registered', e))
}

export function useInstall() {
  const [prompt, setPrompt] = useState(() => window.__installPrompt || null)
  const [installed, setInstalled] = useState(isStandalone)

  useEffect(() => {
    const onReady = () => setPrompt(window.__installPrompt || null)
    // A prompt that fires after this bundle has loaded (e.g. on a later visit).
    const onPrompt = e => { e.preventDefault(); window.__installPrompt = e; setPrompt(e) }
    const onInstalled = () => { window.__installPrompt = null; setPrompt(null); setInstalled(true) }
    window.addEventListener('installable', onReady)
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('installable', onReady)
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  // 'prompt': one-tap install · 'ios': show Add to Home Screen steps · null: nothing to offer
  const mode = installed ? null : prompt ? 'prompt' : isIOS() ? 'ios' : null

  const install = async () => {
    if (!prompt) return false
    prompt.prompt()
    const { outcome } = await prompt.userChoice
    window.__installPrompt = null
    setPrompt(null)                 // a prompt can only be used once
    if (outcome === 'accepted') setInstalled(true)
    return outcome === 'accepted'
  }

  return { mode, install, installed }
}

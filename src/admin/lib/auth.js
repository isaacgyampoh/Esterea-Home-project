import { supabase } from './supabase'

/* ─── Roles & page permissions ───
   Admin/Owner/Manager see everything.
   Staff & Cashier only get the work pages. */
export const STAFF_PAGES = ['pos', 'receipts', 'invoices', 'refunds', 'install']
export const FULL_ACCESS_ROLES = ['Admin', 'Owner', 'Manager']

export function canAccess(session, pageId) {
  if (!session) return false
  if (FULL_ACCESS_ROLES.includes(session.role)) return true
  return STAFF_PAGES.includes(pageId)
}
export function landingPage(session) {
  return FULL_ACCESS_ROLES.includes(session?.role) ? 'dashboard' : 'pos'
}

/* ─── Sign-in ───
   Preferred path: the pos-auth Edge Function checks the password/PIN against
   bcrypt hashes server-side and returns a real Supabase session. The role
   rides in app_metadata (only the server can write it) and row level
   security (PRODUCTION_SECURITY.sql) enforces it on every request — so
   tampering with this page grants nothing.

   Until pos-auth is deployed the function 404s and the old browser-side
   check is used. Once PRODUCTION_SECURITY.sql has run, that old path can no
   longer read credentials and fails closed. */

// PostgREST reports an absent function as PGRST202 / 404.
const isMissingFn = e => e?.code === 'PGRST202' || /not find the function|does not exist/i.test(e?.message || '')

export async function setAdminPassword(newPw) {
  const { error } = await supabase.rpc('set_admin_password', { new_pw: newPw })
  if (!error) return null
  if (!isMissingFn(error)) return error
  // pre-migration fallback
  const { error: e2 } = await supabase.from('settings').upsert({ key: 'admin_password', value: newPw }, { onConflict: 'key' })
  return e2
}

export async function isPinTaken(pin, excludeId = null) {
  const { data, error } = await supabase.rpc('pin_taken', { p: pin, excl: excludeId })
  if (!error) return { taken: !!data, error: null }
  if (isMissingFn(error)) return { taken: null, error: null }   // caller falls back
  return { taken: null, error }
}

export class LoginError extends Error {}

/* Returns a session { role, name, id } or null for a wrong credential.
   Throws LoginError for anything the person should be told (rate limit,
   service down). */
export async function login(credential) {
  const cred = String(credential).trim()
  if (!cred) return null

  const { data, error } = await supabase.functions.invoke('pos-auth', { body: { credential: cred } })
  if (!error && data?.access_token) {
    const { error: sErr } = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token })
    if (sErr) throw new LoginError('Could not start your session. Try again.')
    return { role: data.role, name: data.name || data.role, id: data.id || null, secure: true }
  }
  const status = error?.context?.status
  if (status === 401) return null
  if (status === 429) throw new LoginError('Too many attempts. Wait 15 minutes and try again.')
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new LoginError('No internet connection. Connect and try again.')
  // pos-auth missing (404, or blocked by CORS because it does not exist yet)
  // or failing: use the old check. That is safe either way — once
  // PRODUCTION_SECURITY.sql has run, the old check cannot read any
  // credential and simply fails closed.
  if (status !== 404) console.warn('[auth] pos-auth unavailable, using the pre-migration check', error?.message)
  return legacyLogin(cred)
}

/* Pre-migration only (pos-auth not deployed). No built-in default password:
   with no stored password, nobody signs in this way. */
async function legacyLogin(cred) {
  const { data: pw, error } = await supabase.from('settings').select('value').eq('key', 'admin_password').maybeSingle()
  if (!error && pw?.value && cred === pw.value) return { role: 'Admin', name: 'Admin', id: null }
  if (/^\d{3,6}$/.test(cred)) {
    const { data: st } = await supabase.from('staff').select('id,name,role').eq('pin', cred).eq('active', true).maybeSingle()
    if (st) return { role: st.role || 'Staff', name: st.name, id: st.id }
  }
  return null
}

/* After an app restart (desktop app, installed PWA) the Supabase session is
   still stored; rebuild who is signed in from it rather than asking again. */
export async function restoreSession() {
  const { data } = await supabase.auth.getSession()
  const meta = data?.session?.user?.app_metadata || {}
  if (meta.pos_role === 'Admin') return { role: 'Admin', name: 'Admin', id: null, secure: true }
  if (meta.pos_staff_id) {
    const { data: st } = await supabase.from('staff').select('id,name,role,active').eq('id', meta.pos_staff_id).maybeSingle()
    if (st?.active !== false && st) return { role: st.role || 'Staff', name: st.name, id: st.id, secure: true }
    await supabase.auth.signOut()           // deactivated since last time
  }
  return null
}

export async function signOut() {
  clearSession()
  try { await supabase.auth.signOut() } catch { /* offline: local session is cleared regardless */ }
}

/* ─── Session persistence (sessionStorage) ─── */
const KEY = 'esterea_session'
export function saveSession(s) { sessionStorage.setItem(KEY, JSON.stringify(s)) }
export function loadSession() {
  try { return JSON.parse(sessionStorage.getItem(KEY) || 'null') } catch { return null }
}
export function clearSession() { sessionStorage.removeItem(KEY) }

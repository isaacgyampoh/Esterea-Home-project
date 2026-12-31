// pos-auth — staff sign-in for the admin, POS app and PWA.
//
// The browser sends the admin password or a staff PIN. This function checks
// it against the bcrypt hashes in the database (check_credential), rate-limits
// by address, and returns a real Supabase session for that identity. The role
// travels in app_metadata, which only the service role can write, and row
// level security (PRODUCTION_SECURITY.sql) reads it. The public key on its own
// can no longer read or change anything an admin can.
//
// Each identity (the admin, or one staff member) has its own Supabase Auth
// user, created on first sign-in with a random password that never leaves
// the server (table pos_identities).
//
// Deploy: supabase functions deploy pos-auth --no-verify-jwt
// (no JWT exists yet at sign-in; the credential is what is checked)

import { createClient } from 'jsr:@supabase/supabase-js@2'

const URL     = Deno.env.get('SUPABASE_URL') ?? ''
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const ANON    = Deno.env.get('SUPABASE_ANON_KEY') ?? ''

const ALLOWED = new Set([
  'https://www.estereahome.com', 'https://estereahome.com',
  'http://localhost:5173', 'http://localhost:5198', 'http://localhost:5199',
])

function cors(origin: string | null) {
  const o = origin && ALLOWED.has(origin) ? origin : 'https://www.estereahome.com'
  return {
    'Access-Control-Allow-Origin': o,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  }
}

const json = (body: unknown, status: number, headers: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } })

const randomSecret = () => {
  const b = new Uint8Array(32)
  crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c] as string))
}

Deno.serve(async req => {
  const h = cors(req.headers.get('origin'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405, h)

  let credential = ''
  try { credential = String((await req.json())?.credential ?? '').trim() } catch { /* empty body */ }
  if (!credential || credential.length > 128) return json({ error: 'Enter your password or PIN' }, 400, h)

  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown'
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } })

  const { data: allowed, error: limErr } = await admin.rpc('pos_login_allowed', { p_ip: ip })
  if (limErr) { console.error('[pos-auth] limiter', limErr); return json({ error: 'Sign-in unavailable' }, 500, h) }
  if (!allowed) return json({ error: 'Too many attempts. Wait 15 minutes and try again.' }, 429, h)

  const { data: rows, error: chkErr } = await admin.rpc('check_credential', { cred: credential })
  if (chkErr) { console.error('[pos-auth] check', chkErr); return json({ error: 'Sign-in unavailable' }, 500, h) }
  const who = Array.isArray(rows) ? rows[0] : rows
  await admin.rpc('pos_login_record', { p_ip: ip, p_ok: !!who })
  if (!who) return json({ error: 'Incorrect password or PIN' }, 401, h)

  const key   = who.kind === 'admin' ? 'admin' : `staff:${who.staff_id}`
  const email = who.kind === 'admin' ? 'admin@pos.estereahome.com' : `staff-${who.staff_id}@pos.estereahome.com`
  const appMeta = who.kind === 'admin'
    ? { pos_role: 'Admin', pos_staff_id: null }
    : { pos_role: null, pos_staff_id: who.staff_id }

  // find or create this identity's auth user
  let { data: ident } = await admin.from('pos_identities').select('user_id,email,secret').eq('key', key).maybeSingle()
  if (!ident) {
    const secret = randomSecret()
    const { data: created, error: cErr } = await admin.auth.admin.createUser({
      email, password: secret, email_confirm: true, app_metadata: appMeta, user_metadata: { name: who.name },
    })
    if (cErr || !created?.user) { console.error('[pos-auth] create user', cErr); return json({ error: 'Sign-in unavailable' }, 500, h) }
    ident = { user_id: created.user.id, email, secret }
    const { error: iErr } = await admin.from('pos_identities').insert({ key, ...ident })
    if (iErr) { console.error('[pos-auth] save identity', iErr); return json({ error: 'Sign-in unavailable' }, 500, h) }
  } else {
    // keep the role claim in step with the staff table
    await admin.auth.admin.updateUserById(ident.user_id, { app_metadata: appMeta, user_metadata: { name: who.name } })
  }

  const pub = createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: signed, error: sErr } = await pub.auth.signInWithPassword({ email: ident.email, password: ident.secret })
  if (sErr || !signed?.session) { console.error('[pos-auth] sign in', sErr); return json({ error: 'Sign-in unavailable' }, 500, h) }

  return json({
    access_token: signed.session.access_token,
    refresh_token: signed.session.refresh_token,
    role: who.role, name: who.name, id: who.staff_id ?? null,
  }, 200, h)
})

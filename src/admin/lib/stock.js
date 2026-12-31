import { supabase } from './supabase'

// PostgREST reports an absent function as PGRST202 / 404.
export const isMissingFn = e => e?.code === 'PGRST202' || /not find the function|does not exist/i.test(e?.message || '')

const variantsOf = p => (Array.isArray(p?.variants) ? p.variants : [])

/**
 * Change a product's stock by `delta` (negative to remove).
 * `variant` is the variant name for products with variants, else null.
 *
 * Prefers the atomic adjust_stock() RPC from ORDERS_PATCH.sql, so two tills
 * or a till and a restock can't overwrite each other. Until that SQL is run
 * it falls back to reading the row *fresh* and writing it back — still racy,
 * but never based on numbers loaded minutes ago when the page opened.
 * Returns an error or null.
 */
export async function adjustStock(productId, variant, delta) {
  const d = Math.trunc(Number(delta) || 0)
  if (!productId || !d) return null

  const { error } = await supabase.rpc('adjust_stock', { p_id: productId, p_variant: variant || null, p_delta: d })
  if (!error) return null
  if (!isMissingFn(error)) return error

  // ── pre-migration fallback ──
  const { data: p, error: e1 } = await supabase.from('products').select('quantity,variants').eq('id', productId).maybeSingle()
  if (e1) return e1
  if (!p) return null
  const vs = variantsOf(p)
  if (variant && vs.length) {
    const updated = vs.map(v => v.name === variant ? { ...v, quantity: Math.max(0, Number(v.quantity || 0) + d) } : v)
    const quantity = updated.reduce((a, v) => a + Number(v.quantity || 0), 0)
    const { error: e2 } = await supabase.from('products').update({ variants: updated, quantity }).eq('id', productId)
    return e2
  }
  const { error: e3 } = await supabase.from('products').update({ quantity: Math.max(0, Number(p.quantity || 0) + d) }).eq('id', productId)
  return e3
}

/** Apply many line changes ({ id, variant, qty }) with sign. Returns the first error. */
export async function adjustStockLines(lines, sign) {
  let first = null
  for (const l of lines || []) {
    if (!l?.id) continue
    const err = await adjustStock(l.id, l.variant || null, sign * Number(l.qty || 0))
    first = first || err
  }
  return first
}

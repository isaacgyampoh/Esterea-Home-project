import { supabase } from './supabase'
import { adjustStockLines, isMissingFn } from './stock'

/* Save a POS sale exactly once.

   `pending` is created when the cashier first taps Complete Sale and is
   reused on every retry of that same cart: it fixes the sale's id, so the
   database can recognise a repeat. With PRODUCTION_SECURITY.sql,
   record_sale() inserts the sale and takes its stock in one transaction and
   answers 'duplicate' for a repeat. Before that, the fallback relies on the
   primary key (23505 = already saved) and remembers whether this till has
   already taken the stock.

   Returns { ok, duplicate, error, stockErr }. */
export async function saveSale(sale, pending) {
  const { data, error } = await supabase.rpc('record_sale', { p_sale: sale })
  if (!error) return { ok: true, duplicate: data === 'duplicate' }
  if (!isMissingFn(error)) return { ok: false, error }

  const { error: insErr } = await supabase.from('sales').insert(sale)
  const duplicate = insErr?.code === '23505'
  if (insErr && !duplicate) return { ok: false, error: insErr }
  if (!pending.stockDone) {
    const stockErr = await adjustStockLines(sale.items, -1)
    if (stockErr) return { ok: true, duplicate, stockErr }
    pending.stockDone = true
  }
  return { ok: true, duplicate }
}

/* Void once: only the call that flips voided false→true returns stock. */
export async function voidSale(sale) {
  const { data, error } = await supabase.rpc('void_sale', { p_id: sale.id })
  if (!error) return { ok: true, already: data === 'already' }
  if (!isMissingFn(error)) return { ok: false, error }
  const { data: flipped, error: e2 } = await supabase.from('sales').update({ voided: true }).eq('id', sale.id).eq('voided', false).select('id')
  if (e2) return { ok: false, error: e2 }
  if (!flipped?.length) return { ok: true, already: true }
  const stockErr = await adjustStockLines(sale.items, +1)
  return { ok: true, stockErr }
}

export const newSaleId = () =>
  (crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = (crypto.getRandomValues(new Uint8Array(1))[0] & 15)
        return (c === 'x' ? r : (r & 3) | 8).toString(16)
      }))

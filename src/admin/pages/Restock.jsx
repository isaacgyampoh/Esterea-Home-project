import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { isoNow } from '../lib/format'
import { adjustStock } from '../lib/stock'
import { useAsync, toast } from '../lib/hooks'
import { Button, Select, NumberInput, Spinner, Empty } from '../ui'
import { PageHeader, Panel, Table } from '../ui/Layout'
import Modal from '../ui/Modal'

const BLANK = { product_id: '', variant: '', qty: 0, cost: 0 }
const variantsOf = p => (Array.isArray(p?.variants) ? p.variants : [])

export default function Restock() {
  const { data, loading, reload } = useAsync(async () => {
    const { data: products } = await supabase.from('products').select('id,name,quantity,variants,variant_label').order('name')
    return { products: products || [] }
  })
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState(BLANK)
  const [saving, setSaving] = useState(false)
  if (loading || !data) return <Spinner />

  const product = data.products.find(x => x.id === form.product_id)
  const variants = variantsOf(product)
  const needsVariant = variants.length > 0

  async function save() {
    setSaving(true)
    const qty = Math.trunc(form.qty)
    const err = await adjustStock(form.product_id, needsVariant ? form.variant : null, qty)
    if (err) { setSaving(false); return toast(err.message, 'bad') }
    // A new unit cost becomes the product's cost price, so margins stay honest.
    if (form.cost > 0) await supabase.from('products').update({ cost_price: form.cost }).eq('id', form.product_id)
    // Keep a trail alongside manual adjustments. Best-effort: the stock is already in.
    const reason = ['Restock', needsVariant && `[${form.variant}]`, form.cost > 0 && `@ GH₵${form.cost}/unit`].filter(Boolean).join(' ')
    await supabase.from('stock_adjustments').insert({ product_id: form.product_id, delta: qty, reason, created_at: isoNow() })
    setSaving(false)
    toast(`Restocked +${qty}`, 'good'); setModal(false); setForm(BLANK); reload()
  }

  return (
    <div>
      <PageHeader title="Restock" subtitle="Add incoming stock to products" action={<Button icon="plus" onClick={() => { setForm(BLANK); setModal(true) }}>Record Restock</Button>} />
      <Panel title="Current Stock">
        <Table columns={[{ label: 'Product' }, { label: 'In Stock' }, { label: '', align: 'right' }]} rows={data.products} empty={<Empty icon="truck" title="No products" />}
          renderRow={p => (
            <tr key={p.id}>
              <td>
                <div style={{ fontWeight: 600 }}>{p.name}</div>
                {variantsOf(p).length > 0 && <div className="cell-dim">{variantsOf(p).map(v => `${v.name}: ${v.quantity || 0}`).join(' · ')}</div>}
              </td>
              <td className="cell-num">{p.quantity || 0}</td>
              <td><div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="line" size="sm" icon="plus" onClick={() => { setForm({ ...BLANK, product_id: p.id }); setModal(true) }}>Restock</Button></div></td>
            </tr>
          )} />
      </Panel>

      {modal && (
        <Modal title="Record Restock" onClose={() => setModal(false)}
          footer={<><Button variant="line" onClick={() => setModal(false)}>Cancel</Button><Button onClick={save} disabled={saving || !form.product_id || form.qty < 1 || (needsVariant && !form.variant)}>{saving ? 'Saving…' : 'Record Restock'}</Button></>}>
          <Select label="Product" required placeholder="Select…" options={data.products.map(p => ({ value: p.id, label: `${p.name} (${p.quantity || 0} in stock)` }))} value={form.product_id} onChange={v => setForm({ ...form, product_id: v, variant: '' })} />
          {needsVariant && (
            <Select label={product.variant_label || 'Variant'} required placeholder="Select…" options={variants.map(v => ({ value: v.name, label: `${v.name} (${v.quantity || 0} in stock)` }))} value={form.variant} onChange={v => setForm({ ...form, variant: v })} />
          )}
          <NumberInput label="Quantity Added" required step="1" value={form.qty} onChange={v => setForm({ ...form, qty: v })} />
          <NumberInput label="Unit Cost (GH₵)" hint="(optional, updates the product's cost price)" value={form.cost} onChange={v => setForm({ ...form, cost: v })} />
        </Modal>
      )}
    </div>
  )
}

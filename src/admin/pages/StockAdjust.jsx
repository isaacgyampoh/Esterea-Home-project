import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { fmtDateTime, isoNow } from '../lib/format'
import { useAsync, toast } from '../lib/hooks'
import { adjustStock } from '../lib/stock'
import { Button, Select, Field, TextArea, Spinner, Empty, Badge } from '../ui'
import { PageHeader, Panel, Table } from '../ui/Layout'
import Modal from '../ui/Modal'

const BLANK = { product_id: '', variant: '', delta: 0, reason: '' }

export default function StockAdjust() {
  const { data, loading, reload } = useAsync(async () => {
    const [{ data: products }, { data: history }] = await Promise.all([
      supabase.from('products').select('id,name,quantity,variants,variant_label').order('name'),
      supabase.from('stock_adjustments').select('*, products(name)').order('created_at', { ascending: false }).limit(50),
    ])
    return { products: products || [], history: history || [] }
  })
  const [modal, setModal] = useState(false)
  const [form, setForm] = useState(BLANK)
  const [saving, setSaving] = useState(false)
  if (loading || !data) return <Spinner />

  const product = data.products.find(x => x.id === form.product_id)
  const variants = Array.isArray(product?.variants) ? product.variants : []
  const needsVariant = variants.length > 0

  async function save() {
    setSaving(true)
    const delta = Math.trunc(form.delta)
    // Stock first: a logged adjustment that never happened is worse than none.
    const err = await adjustStock(form.product_id, needsVariant ? form.variant : null, delta)
    if (err) { setSaving(false); return toast(err.message, 'bad') }
    const reason = [needsVariant && `[${form.variant}]`, form.reason.trim()].filter(Boolean).join(' ')
    const { error } = await supabase.from('stock_adjustments').insert({ product_id: form.product_id, delta, reason, created_at: isoNow() })
    setSaving(false)
    if (error) toast(`Stock changed, but the history entry failed: ${error.message}`, 'bad')
    else toast('Stock adjusted', 'good')
    setModal(false); setForm(BLANK); reload()
  }

  return (
    <div>
      <PageHeader title="Stock & Adjust" subtitle="Manual stock corrections (damage, count, loss)" action={<Button icon="plus" onClick={() => { setForm(BLANK); setModal(true) }}>New Adjustment</Button>} />
      <Panel title="Recent Adjustments">
        <Table columns={[{ label: 'When' }, { label: 'Product' }, { label: 'Change' }, { label: 'Reason' }]} rows={data.history}
          empty={<Empty icon="adjust" title="No adjustments yet" sub="Run DATABASE_SETUP.sql if this section is unexpectedly empty." />}
          renderRow={h => (
            <tr key={h.id}>
              <td className="cell-dim">{fmtDateTime(h.created_at)}</td>
              <td style={{ fontWeight: 600 }}>{h.products?.name || '—'}</td>
              <td><Badge tone={h.delta >= 0 ? 'good' : 'bad'}>{h.delta >= 0 ? '+' : ''}{h.delta}</Badge></td>
              <td className="cell-dim">{h.reason || '—'}</td>
            </tr>
          )} />
      </Panel>

      {modal && (
        <Modal title="Stock Adjustment" onClose={() => setModal(false)}
          footer={<><Button variant="line" onClick={() => setModal(false)}>Cancel</Button><Button onClick={save} disabled={saving || !form.product_id || !Math.trunc(form.delta) || (needsVariant && !form.variant)}>{saving ? 'Saving…' : 'Apply'}</Button></>}>
          <Select label="Product" required placeholder="Select…" options={data.products.map(p => ({ value: p.id, label: `${p.name} (${p.quantity || 0})` }))} value={form.product_id} onChange={v => setForm({ ...form, product_id: v, variant: '' })} />
          {needsVariant && (
            <Select label={product.variant_label || 'Variant'} required placeholder="Select…" options={variants.map(v => ({ value: v.name, label: `${v.name} (${v.quantity || 0})` }))} value={form.variant} onChange={v => setForm({ ...form, variant: v })} />
          )}
          <Field label="Change" required hint="(use a negative number to reduce)">
            <input className="input input--num" type="number" step="1" value={form.delta === 0 ? '' : form.delta} placeholder="e.g. -2"
              onChange={e => setForm({ ...form, delta: e.target.value === '' ? 0 : Number(e.target.value) })} />
          </Field>
          <TextArea label="Reason" rows={2} value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="e.g. Damaged in storage, stock count correction" />
        </Modal>
      )}
    </div>
  )
}

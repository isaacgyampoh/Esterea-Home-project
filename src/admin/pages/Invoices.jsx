import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { ghs, fmtDateTime, fmtPhone } from '../lib/format'
import { useAsync, toast } from '../lib/hooks'
import { adjustStockLines } from '../lib/stock'
import { Button, SearchBar, Tabs, Spinner, Empty, Badge } from '../ui'
import { PageHeader, Panel, Table } from '../ui/Layout'
import Modal from '../ui/Modal'

const tone = s => ({ Paid: 'good', Completed: 'good', Pending: 'warn', Cancelled: 'bad' }[s] || 'dim')

const waLink = phone => {
  const d = fmtPhone(phone)
  return d ? `https://wa.me/233${d.replace(/^0/, '')}` : null
}

export default function Invoices() {
  const { data, loading, reload } = useAsync(async () => {
    const { data } = await supabase.from('whatsapp_orders').select('*').order('created_at', { ascending: false })
    return data || []
  })
  const [detail, setDetail] = useState(null)
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('all')
  const [busy, setBusy] = useState(false)

  async function changeStatus(o, next) {
    if (next === 'Cancelled' && !confirm(`Cancel order ${o.order_no}?${o.stock_taken ? ' Its items go back into stock.' : ''}${o.status === 'Paid' ? ' Refund the customer separately.' : ''}`)) return
    setBusy(true)
    // Guarded on the current status so two people can't apply the same change twice.
    const { data: rows, error } = await supabase.from('whatsapp_orders').update({ status: next }).eq('id', o.id).eq('status', o.status).select('id')
    let stockErr = null
    // Stock leaves only when the webhook verifies payment (stock_taken), so only then is there any to return.
    if (!error && rows?.length && next === 'Cancelled' && o.stock_taken) stockErr = await adjustStockLines(o.items, +1)
    setBusy(false)
    if (error) return toast(error.message, 'bad')
    if (!rows?.length) toast('This order changed in the meantime — reloaded.', 'bad')
    else if (stockErr) toast(`Order cancelled, but stock was not returned: ${stockErr.message}`, 'bad')
    else toast(`Order ${next.toLowerCase()}`, 'good')
    setDetail(null); reload()
  }

  const list = (data || []).filter(o => {
    if (status !== 'all' && o.status !== status) return false
    if (search && !o.order_no?.toLowerCase().includes(search.toLowerCase()) && !(o.customer_name || '').toLowerCase().includes(search.toLowerCase())) return false
    return true
  })

  return (
    <div>
      <PageHeader title="Online Orders" subtitle={`${(data || []).length} total · ${(data || []).filter(o => o.status === 'Paid').length} paid and waiting to be fulfilled`} />
      <div className="mb18" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <SearchBar value={search} onChange={setSearch} placeholder="Search order or customer…" />
        <Tabs tabs={[{ value: 'all', label: 'All' }, { value: 'Paid', label: 'To fulfil' }, { value: 'Pending', label: 'Unpaid' }, { value: 'Completed', label: 'Completed' }, { value: 'Cancelled', label: 'Cancelled' }]} value={status} onChange={setStatus} />
      </div>
      <Panel>
        {loading ? <Spinner /> : (
          <Table columns={[{ label: 'Order' }, { label: 'Customer' }, { label: 'Date' }, { label: 'Total' }, { label: 'Status' }, { label: '', align: 'right' }]} rows={list}
            empty={<Empty icon="invoice" title="No orders yet" />}
            renderRow={o => (
              <tr key={o.order_no}>
                <td className="cell-mono">{o.order_no}</td>
                <td style={{ fontWeight: 600 }}>{o.customer_name || 'Customer'}</td>
                <td className="cell-dim">{fmtDateTime(o.created_at)}</td>
                <td className="cell-num">{ghs(o.total)}</td>
                <td>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <Badge tone={tone(o.status)}>{o.status}</Badge>
                    {/* Paid without a Paystack webhook confirmation — worth checking before fulfilling. */}
                    {o.status === 'Paid' && !o.payment_verified && <Badge tone="warn">Unverified</Badge>}
                  </div>
                </td>
                <td><div style={{ display: 'flex', justifyContent: 'flex-end' }}><Button variant="line" size="sm" onClick={() => setDetail(o)}>View</Button></div></td>
              </tr>
            )} />
        )}
      </Panel>

      {detail && (
        <Modal title={`Order ${detail.order_no}`} onClose={() => setDetail(null)}
          footer={<>
            {['Pending', 'Paid'].includes(detail.status) && <Button variant="bad" disabled={busy} onClick={() => changeStatus(detail, 'Cancelled')}>Cancel Order</Button>}
            {waLink(detail.customer_phone) && <a className="btn btn--line" href={waLink(detail.customer_phone)} target="_blank" rel="noreferrer">WhatsApp</a>}
            {detail.status === 'Paid'
              ? <Button disabled={busy} icon="check" onClick={() => changeStatus(detail, 'Completed')}>Mark Fulfilled</Button>
              : <Button variant="line" onClick={() => setDetail(null)}>Close</Button>}
          </>}>
          <div className="receipt">
            <div className="receipt__row"><span className="cell-dim">Customer</span><b>{detail.customer_name || '—'}</b></div>
            <div className="receipt__row"><span className="cell-dim">Phone</span><span>{fmtPhone(detail.customer_phone) || '—'}</span></div>
            <div className="receipt__row"><span className="cell-dim">Address</span><span>{detail.address || '—'}</span></div>
            <div className="receipt__row"><span className="cell-dim">Placed</span><span>{fmtDateTime(detail.created_at || detail.date)}</span></div>
            <div className="receipt__row"><span className="cell-dim">Status</span><span style={{ display: 'flex', gap: 6 }}><Badge tone={tone(detail.status)}>{detail.status}</Badge>{detail.status !== 'Pending' && (detail.payment_verified ? <Badge tone="good">Paystack verified</Badge> : <Badge tone="warn">Unverified</Badge>)}</span></div>
            {detail.status === 'Paid' && !detail.payment_verified && <div style={{ fontSize: 11.5, color: 'var(--ink-3)', lineHeight: 1.5, margin: '4px 0' }}>The customer's browser reported this payment but Paystack has not confirmed it. Check the Paystack dashboard for {detail.paystack_ref || 'the reference'} before sending goods.</div>}
            <div className="receipt__rule" />
            {(detail.items || []).map((it, i) => (
              <div key={i} className="receipt__row"><span>{it.qty}× {it.name}</span><span>{ghs(it.price * it.qty)}</span></div>
            ))}
            <div className="receipt__rule" />
            <div className="receipt__row" style={{ fontSize: 15, fontWeight: 700 }}><span>Total</span><span>{ghs(detail.total)}</span></div>
            {detail.notes && <><div className="receipt__rule" /><div className="cell-dim" style={{ fontSize: 12 }}>{detail.notes}</div></>}
          </div>
        </Modal>
      )}
    </div>
  )
}

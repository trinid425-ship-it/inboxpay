#!/usr/bin/env node
// PayPal deposit for a priced InboxPay quote. Node 18+, no dependencies.
//
//   node paypal-deposit.mjs create quote.priced.json catalog.json
//   node paypal-deposit.mjs status <invoiceId|orderId>
//   node paypal-deposit.mjs capture <orderId>
//
// Env: PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, PAYPAL_ENV=live (default sandbox),
//      PAYPAL_RETURN_URL (where the customer lands after paying a Checkout link).
// Tries Invoicing v2 (deposit = minimum partial payment). If the account can't
// use Invoicing (403, common in the Caribbean), falls back to a Checkout
// (Orders v2) link for the deposit. Secrets are never printed.
import { readFileSync } from 'node:fs'

const BASE = process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'
const die = (m) => { console.error(m); process.exit(1) }
if (!process.env.PAYPAL_CLIENT_ID || !process.env.PAYPAL_CLIENT_SECRET) die('Set PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET first.')

let tok = null
async function token() {
  if (tok) return tok
  const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64')
  const r = await fetch(`${BASE}/v1/oauth2/token`, { method: 'POST', headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) die(`PayPal sign-in failed: ${j.error_description || r.status}`)
  return (tok = j.access_token)
}
async function pp(path, method = 'GET', body) {
  const r = await fetch(`${BASE}${path}`, { method, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: body ? JSON.stringify(body) : undefined })
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null } catch { j = { raw: t } }
  if (!r.ok) { const e = new Error(`PayPal ${method} ${path} failed (${r.status}): ${j?.message || ''}`); e.status = r.status; throw e }
  return j
}
const money = (c, n) => ({ currency_code: c, value: (Math.round(Number(n) * 100) / 100).toFixed(2) })

async function create(qf, cf) {
  const q = JSON.parse(readFileSync(qf, 'utf8')); const b = JSON.parse(readFileSync(cf, 'utf8'))
  if (!q.items?.length) die('No priced items. Run price.mjs first.')
  const cur = q.currency || b.currency || 'USD'
  const [given, ...rest] = String(q.customer?.name || 'Guest').trim().split(/\s+/)
  try {
    const num = (await pp('/v2/invoicing/generate-next-invoice-number', 'POST')).invoice_number
    const inv = await pp('/v2/invoicing/invoices', 'POST', {
      detail: { invoice_number: num, currency_code: cur, note: `Thank you for booking with ${b.name}!`, terms_and_conditions: b.policies || undefined, payment_term: { term_type: 'DUE_ON_RECEIPT' } },
      invoicer: { business_name: b.name, website: b.website || undefined },
      primary_recipients: q.customer?.email ? [{ billing_info: { name: { given_name: given, surname: rest.join(' ') || undefined }, email_address: q.customer.email } }] : [],
      items: q.items.map((i) => ({ name: String(i.name).slice(0, 200), description: [i.note, q.date && `Date: ${q.date}`].filter(Boolean).join(' · ').slice(0, 1000) || undefined, quantity: String(i.quantity), unit_amount: money(cur, i.unit_price), unit_of_measure: 'QUANTITY' })),
      configuration: q.deposit > 0 && q.deposit < q.total ? { partial_payment: { allow_partial_payment: true, minimum_amount_due: money(cur, q.deposit) } } : {},
    })
    const id = inv.id || String(inv.href || '').split('/').pop()
    const sent = await pp(`/v2/invoicing/invoices/${id}/send`, 'POST', { send_to_recipient: !!q.customer?.email })
    const link = sent?.href || (await pp(`/v2/invoicing/invoices/${id}`)).detail?.metadata?.recipient_view_url
    console.log(JSON.stringify({ kind: 'invoice', id, total: q.total, deposit: q.deposit, currency: cur, pay_link: link }, null, 2))
  } catch (e) {
    if (e.status !== 403 && e.status !== 401) throw e
    // Invoicing not available on this account: Checkout link for the deposit.
    const amount = q.deposit > 0 ? q.deposit : q.total
    const ret = process.env.PAYPAL_RETURN_URL || b.website || 'https://www.paypal.com'
    const o = await pp('/v2/checkout/orders', 'POST', {
      intent: 'CAPTURE',
      purchase_units: [{ description: `${q.deposit < q.total ? 'Deposit' : 'Payment'}: ${q.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}${q.date ? ` on ${q.date}` : ''}`.slice(0, 127), amount: money(cur, amount) }],
      payment_source: { paypal: { experience_context: { brand_name: String(b.name).slice(0, 127), user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING', return_url: ret, cancel_url: ret } } },
    })
    const link = o.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href
    console.log(JSON.stringify({ kind: 'checkout', id: o.id, total: q.total, deposit: amount, currency: cur, pay_link: link, next: `After the customer pays, run: capture ${o.id}` }, null, 2))
  }
}

async function status(id) {
  try {
    const inv = await pp(`/v2/invoicing/invoices/${id}`)
    console.log(JSON.stringify({ kind: 'invoice', id, status: inv.status, total: inv.amount?.value, paid: inv.payments?.paid_amount?.value ?? '0.00', due: inv.due_amount?.value }, null, 2))
  } catch {
    const o = await pp(`/v2/checkout/orders/${id}`)
    console.log(JSON.stringify({ kind: 'checkout', id, status: o.status, amount: o.purchase_units?.[0]?.amount?.value }, null, 2))
  }
}

async function capture(id) {
  const o = await pp(`/v2/checkout/orders/${id}/capture`, 'POST')
  console.log(JSON.stringify({ kind: 'checkout', id, status: o.status, captured: o.purchase_units?.[0]?.payments?.captures?.[0]?.amount }, null, 2))
}

const [cmd, a, b] = process.argv.slice(2)
const run = cmd === 'create' ? create(a, b) : cmd === 'status' ? status(a) : cmd === 'capture' ? capture(a) : die('Commands: create <quote.priced.json> <catalog.json> | status <id> | capture <orderId>')
run.catch((e) => die(e.message))

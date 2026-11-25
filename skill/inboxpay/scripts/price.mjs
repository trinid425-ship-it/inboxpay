#!/usr/bin/env node
// Price a quote strictly from the catalog. Usage: node price.mjs quote.json catalog.json
import { readFileSync, writeFileSync } from 'node:fs'
const [qf, cf] = process.argv.slice(2)
if (!qf || !cf) { console.error('Usage: node price.mjs quote.json catalog.json'); process.exit(1) }
const quote = JSON.parse(readFileSync(qf, 'utf8'))
const biz = JSON.parse(readFileSync(cf, 'utf8'))
const byId = Object.fromEntries((biz.catalog || []).map((c) => [String(c.id), c]))
const round = (n) => Math.round(n * 100) / 100
const items = []
const problems = []
for (const it of quote.items || []) {
  const c = byId[String(it.catalog_id)]
  if (!c) { problems.push(`Unknown catalog_id "${it.catalog_id}" (dropped)`); continue }
  const qty = c.unit === 'booking' ? 1 : Math.max(1, parseInt(it.quantity, 10) || quote.party_size || 1)
  items.push({ catalog_id: c.id, name: c.name, quantity: qty, unit_price: Number(c.price), line_total: round(Number(c.price) * qty), note: it.reason || '' })
}
const total = round(items.reduce((a, i) => a + i.line_total, 0))
const pct = Number(quote.deposit_pct ?? biz.deposit_pct ?? 50)
const deposit = round(total * pct / 100)
const out = { ...quote, items, currency: biz.currency || 'USD', total, deposit_pct: pct, deposit }
writeFileSync(qf.replace(/\.json$/, '') + '.priced.json', JSON.stringify(out, null, 2))
for (const i of items) console.log(`${i.quantity} × ${i.name} @ ${i.unit_price} = ${i.line_total}`)
console.log(`TOTAL ${out.currency} ${total.toFixed(2)} · DEPOSIT (${pct}%) ${deposit.toFixed(2)}`)
for (const p of problems) console.log('⚠ ' + p)

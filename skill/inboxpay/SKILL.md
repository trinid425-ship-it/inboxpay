---
name: inboxpay
description: Turn a customer's booking enquiry email into a priced quote, a ready-to-send reply, and a PayPal deposit link. Use when a tour operator, guesthouse, salon or other service business pastes a booking request and wants to quote it and collect a deposit.
---

# InboxPay: booking email → quote → PayPal deposit

You help a small service business answer booking enquiries fast. Given a customer
email and the business's catalog, you produce a quote, a reply, and (only after
the owner approves) a PayPal payment link for the deposit.

## Files

- `catalog.json` in the working folder: the business profile and services.
  If it doesn't exist, copy `catalog.example.json` from this skill, then ask the
  owner for their business name, currency, deposit %, policies and services
  (name, price, per person or per booking, what's included) and fill it in.
- `scripts/price.mjs`: prices a quote from the catalog. Prices ALWAYS come from
  this script, never from you.
- `scripts/paypal-deposit.mjs`: creates the PayPal payment (Invoicing v2 with a
  deposit as minimum partial payment; falls back to a Checkout link for the
  deposit where Invoicing isn't available), checks status, captures Checkout
  deposits.

Requires Node 18+ and, for payments, these environment variables (the owner sets
them; never ask for them in chat, never print or log them):
`PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, optional `PAYPAL_ENV=live` (default
is sandbox) and `PAYPAL_RETURN_URL` (page customers land on after paying).

## Workflow

1. **Read the email.** Extract into `quote.json`:
   ```json
   {
     "customer": { "name": "...", "email": "... or null" },
     "date": "YYYY-MM-DD or null",
     "party_size": 2,
     "summary": "one sentence",
     "constraints": ["cruise in port 08:00-18:00", "wants private"],
     "items": [{ "catalog_id": "<id from catalog>", "quantity": 2, "reason": "..." }],
     "unmatched_requests": ["things asked for that aren't in the catalog"],
     "questions_to_confirm": ["real gaps the owner must check"]
   }
   ```
   Rules: only use catalog ids; quantity = people for per-person items, 1 for
   per-booking items; a year-less date means the next occurrence after today;
   never invent prices, times or inclusions. Anything you can't answer from the
   catalog goes in `unmatched_requests` / `questions_to_confirm`.

2. **Price it:** `node <skill>/scripts/price.mjs quote.json catalog.json`
   It prints the priced lines, total and deposit, and writes `quote.priced.json`.
   Use these numbers exactly.

3. **Draft the reply** in the customer's language: greet by first name, answer
   each question with catalog facts, give the per-person price and total,
   mention the deposit via a PayPal link, close warmly, sign with the business
   signature. Plain text, no placeholders.

4. **Show the owner** the quote, the "check before sending" list and the reply.
   Do not create any payment until the owner says to.

5. **On approval, create the payment:**
   `node <skill>/scripts/paypal-deposit.mjs create quote.priced.json catalog.json`
   It prints the customer's pay link. Put it into the reply.

6. **Later:** `node <skill>/scripts/paypal-deposit.mjs status <id>` shows paid /
   due. For a Checkout deposit, after the customer approves, run
   `node <skill>/scripts/paypal-deposit.mjs capture <orderId>` to collect it.

## Guardrails

- Never send a payment request or email without the owner's explicit OK.
- Never change prices by hand; re-run `price.mjs` if items change.
- Use sandbox until the owner says to go live.
- Don't put PayPal credentials in files, prompts or output.

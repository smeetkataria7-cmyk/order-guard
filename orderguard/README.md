# OrderGuard (placeholder name)

A Shopify-connected WhatsApp automation app focused on reducing RTO (return-to-origin /
COD cancellations), modeled on BotSpace's feature set but built fresh for internal use.

Runs entirely in **mock/demo mode** — no Shopify, Interakt, or database credentials needed.
Pre-seeded with realistic sample orders so it looks and feels like a live account.

## Run it

```
cd orderguard/server
npm install
npm start
```

Then open http://localhost:3000

## Demo walkthrough (for showing Dhruv)

1. **Home** — revenue, COD-at-risk count, and RTO rate at a glance.
2. **Orders** — 6 seeded orders with COD risk scores (0-100). Note the 100-score order:
   that's a first-time COD customer above Rs. 2000, our highest-risk pattern.
3. **Workflows** — the 6 automations that fire on Shopify events (order placed, cancelled,
   fulfilled, cart abandoned) plus the COD-risk-specific follow-up. Toggle any on/off live.
4. **Inbox** — open a conversation to see the auto-sent WhatsApp messages and a customer
   reply, threaded like a real chat.
5. **AI Agent** — ask it "status of #1042" or "what's my RTO rate" — it answers from the
   real seeded data, no external AI call needed for the demo.
6. **Reports** — message volume, workflow enrollment counts, orders by status.
7. **Connect Accounts** — shows what's live vs. mock (Shopify: simulated; WhatsApp: mock
   until an Interakt API key is added).
8. **Dev Tools** — fire a new simulated Shopify order live, on stage, and watch it
   instantly trigger the right WhatsApp workflow and show up in Orders/Inbox/Reports.

## What's real vs. simulated

| Piece | Status |
|---|---|
| COD risk scoring logic | Real, runs on every simulated order |
| Workflow engine (trigger → template → send) | Real |
| WhatsApp sending | Mocked (logged, not sent) — add `INTERAKT_API_KEY` to go live |
| Shopify orders | Simulated via Dev Tools / seed data — add real webhook once a dev store exists |
| AI Agent | Demo-only pattern matching over real order data, not a live LLM |

## Next steps after approval

- Interakt account + API key + approved message template
- A Shopify Partner dev store, connected via the `/api/webhooks/shopify` endpoint
- Deploy somewhere (Render/Railway) so Interakt's webhook has a real URL to call

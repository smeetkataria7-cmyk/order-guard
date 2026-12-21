# Vaelo Messages: Handover Document

Written so a new Claude session (or a teammate) can pick up the project with no prior context. Read this file first, then `DEPLOY.md`, then `../VAELO_MESSAGING_PLATFORM_PLAN.md`.

---

## 1. One-paragraph summary

Vaelo Messages is a WhatsApp and Instagram inbox and automation product, modeled on the feature set of BotSpace, with Vaelo branding. It has a working Phase 1 prototype: an inbox, keyword auto-reply rules, contacts, team seats with plan limits, billing with a usage calculator, Stripe Checkout (test mode), password reset, email verification, a Meta webhook intake, and a landing page. Everything runs in "mock mode" until real Meta, Stripe, Postmark, and Postgres credentials are set. It has **not** been deployed and **not** been tested against live Meta or live Stripe.

---

## 2. Where things are

| Item | Location |
|---|---|
| Git repo | `C:\Users\smeet\OneDrive\Desktop\New folder (3)\Vaelo` |
| Branch | `vaelo-messages-prototype` (in sync with origin at `3fba26e`) |
| Remote | `https://github.com/smeetkataria7-cmyk/VAELO_main.git` |
| Open PR | https://github.com/smeetkataria7-cmyk/VAELO_main/pull/1 (base `main`, no CI checks configured, mergeable) |
| Product plan | `VAELO_MESSAGING_PLATFORM_PLAN.md` (repo root) |
| Frontend | `vaelo-messages/public/` (`index.html`, `app.js`, `styles.css`, `welcome.html`) |
| Backend | `vaelo-messages/server/src/` |
| Schema | `vaelo-messages/server/db/schema.sql` (idempotent, runs on boot) |
| Tests | `vaelo-messages/server/test/` (`api.test.js`, `ui.test.js`) |
| Deploy guide | `vaelo-messages/DEPLOY.md` |
| Render Blueprint | `vaelo-messages/render.yaml` |

**Do not commit:** `automation/` (contains credential files), `.claude/`, `scratchpad/`, and the personal xlsx, pdf, and handoff files in the repo root. These were left untracked on purpose.

---

## 3. Stack

- Node 20+ (tested on Node 24), Express 4, `pg` 8 (Postgres).
- Passwords: scrypt (Node built-in crypto), format `salt:hash`.
- Session: HMAC-SHA256 signed cookie `vm_session` (HttpOnly, SameSite=Lax, 7 days). Needs `SESSION_SECRET` (32+ chars in production).
- Email tokens (reset, verify): random token, only its SHA-256 hash stored in `auth_tokens`.
- Stripe: REST API via `fetch`, no SDK. Webhook signature checked manually (5-minute tolerance).
- Email: Postmark over `fetch`. Without `POSTMARK_TOKEN`, mail is logged and kept in memory (used by tests).
- WhatsApp and Instagram: Meta Graph API `v20.0` (`META_GRAPH_VERSION` overrides). Without `META_ACCESS_TOKEN`, sends are logged (mock mode).
- Frontend: vanilla JS and CSS, Montserrat font, no build step.
- Rate limits: in-memory, per IP (login 10 per 15 min; signup 10 per hour; reset request 5 per hour). Per instance only.

---

## 4. Data model (schema.sql)

- `orgs`: id, name, plan (`free`|`pro`|`premium`), wa_phone_number_id, ig_account_id, stripe_customer_id, stripe_subscription_id, plan_status, created_at.
- `users`: id, org_id, email (unique), name, role (`owner`|`admin`|`agent`), password_hash, email_verified_at.
- `contacts`: unique per (org, channel, external_id), stage.
- `conversations`: unique per (org, contact, channel), status (`open`|`pending`|`closed`), assignee_id, unread, updated_at.
- `messages`: direction (`in`|`out`), body, auto flag, external_id, created_at.
- `rules`: channel, keyword, reply, enabled. Free plan allows 5, Pro 10.
- `auth_tokens`: token_hash (PK), user_id, kind (`reset`|`verify`), expires_at, used_at.

---

## 5. Pricing logic (placeholder)

- `server/src/pricing.js`: `PLANS` holds seat and rule limits (free: 1 seat, 5 rules; pro: 5 seats, 10 rules; premium: unlimited). `proPrice(engaged)` is a placeholder piecewise-linear curve. It is marked as a placeholder and must be replaced with Vaelo's final price list.
- The calculator in `public/app.js` copies the same curve. **If you change one, change the other.**
- Current points on the curve, matching BotSpace's published Pro points: 2,500 contacts = $20; 10,000 = $65; 100,000 = $420; 1,000,000 = $3,500; 2,000,000 = $6,600.
- "Engaged contact" = a contact with at least one inbound and one outbound message in the month (SQL in `app.js` and the billing route).
- **Gap:** Stripe is a flat monthly Pro subscription. Per-contact metered billing is not wired.

---

## 6. Routes (server/src/app.js)

Auth: `POST /api/signup`, `/api/login`, `/api/logout`, `GET /api/me`, `POST /api/verify`, `POST /api/verify/resend`, `POST /api/password/request` (same reply for unknown emails), `POST /api/password/reset`.

Org: `PATCH /api/org` (WhatsApp and Instagram IDs only; plan cannot be changed by clients), `GET /api/org/connect` (shows callback URL; uses `APP_URL` or the request origin).

Inbox: `GET /api/conversations`, `GET /api/conversations/:id` (marks read), `PATCH /api/conversations/:id`, `POST /api/conversations/:id/messages`.

Rules: CRUD under `/api/rules` (402 when the free limit is hit).

Contacts: `GET /api/contacts`.

Team: `/api/team` (402 at seat limit).

Billing: `GET /api/billing` (usage and `estimatedProPrice`), `POST /api/billing/checkout` (503 if Stripe is not configured; blocks non-free orgs), `POST /api/webhooks/stripe` (handles `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`).

Meta: `GET /api/webhooks/meta` (verify handshake), `POST /api/webhooks/meta` (signature check, then inbound handling).

Dev: `POST /api/dev/inbound` (404 unless mock mode). Used to simulate an incoming message.

Inbound flow (`receiveInbound()`): upsert contact and conversation, insert message, run the first matching enabled keyword rule, send the auto-reply.

Unknown `/api/*` returns JSON 404. 500s return JSON.

---

## 7. Environment variables

| Variable | Needed for | Who supplies it |
|---|---|---|
| `DATABASE_URL` | Everything | Neon (recommended) or Render Postgres |
| `DATABASE_SSL` | Set `true` for hosted Postgres if not in production | You |
| `NODE_ENV` | `production` turns on SSL, HSTS, Secure cookies, strict secret check | Render sets it |
| `APP_URL` | Callback URL, email links, Stripe redirects | Your Render URL |
| `SESSION_SECRET` | Cookie signing (32+ chars) | Render generates it |
| `POSTMARK_TOKEN` | Real email (verify, reset) | Postmark account |
| `MAIL_FROM` | Sender address (default `hello@vaelocreative.com`) | You |
| `STRIPE_SECRET_KEY` | Checkout | Stripe test key first |
| `STRIPE_PRICE_PRO` | Pro price ID | Stripe dashboard |
| `STRIPE_WEBHOOK_SECRET` | Webhook signature | Stripe dashboard |
| `META_VERIFY_TOKEN` | Webhook handshake (any string you choose) | You |
| `META_APP_SECRET` | Webhook signature (HMAC) | Meta app settings |
| `META_ACCESS_TOKEN` | Sending messages (switches to live mode) | Meta system user token |
| `META_GRAPH_VERSION` | Optional, default `v20.0` | Optional |
| `PORT` | Optional, default 3000 | Render sets it |

Never commit values. Keep them in Render's environment settings.

---

## 8. Tests

- `server/package.json` script `test`: `node --test test/api.test.js test/ui.test.js`.
- `api.test.js`: 21 tests (auth, orgs, inbox, rules limits, contacts, team, billing, Meta webhook, Stripe webhook signature, reset and verify flows, rate limits, "clients cannot change their own plan").
- `ui.test.js`: 3 tests (every DOM id that `app.js` uses exists in `index.html`; each nav item has a section; `app.js` compiles and the `welcome.html` links resolve).
- Last full run: **24 of 24 passed** against an embedded Postgres.
- **Caveat for a new session:** the embedded Postgres harness lives in the scratchpad folder, outside the repo. To run tests, point `DATABASE_URL` at an empty Postgres database and run `npm install` then `npm test` in `vaelo-messages/server`. Confirm how `api.test.js` reads its database URL on the first run; the harness used a fresh port per run.

---

## 9. What is built vs not

**Built:** inbox with reply, mark-read, status and channel filters, search; keyword automations; contacts; team seats and roles; billing page with usage and calculator; Stripe Checkout and webhook (test mode); password reset; email verification with banner and resend; Connect Accounts screen; security headers; rate limits; landing page; deploy guide; tests.

**Not built:**
- Broadcasts (marked "Coming soon" on the landing page).
- AI agent and AI copilot (marked "Coming soon").
- Instagram comment auto-reply. Only messaging events are parsed.
- Per-contact metered billing in Stripe.
- Stripe billing portal (customers cannot change or cancel their card themselves).
- Integrations: Shopify, HubSpot, Zapier, Google Sheets, and similar.
- Customer-facing API and outbound webhooks.
- Catalogs and in-chat payments.
- Templates for WhatsApp outside the 24-hour window.
- Multi-instance rate limiting (needs Redis or similar).
- Admin and support tooling for Vaelo's own team.

---

## 10. Blockers and things only the owner can do

1. **Meta Business verification.** You have a Meta Business account. Verification needs legal business name, address, phone, email, and website. Meta reviews can take weeks; one forum thread reports 8 weeks.
2. **Meta App Review.** Needed to send messages to real customers. Meta wants a screen recording (not screenshots) of a message sent from the app and received in WhatsApp. Also needs an app icon, privacy policy URL, and app category.
3. **Instagram messaging permission.** The Instagram account must be a professional account linked to a Facebook Page. Messaging permissions go through App Review too.
4. **Stripe account.** Create a Pro price, copy the test keys, price ID, and webhook secret.
5. **Postmark account.** Verify a sender domain or address for `MAIL_FROM`.
6. **Terms and Privacy pages.** Currently `#` placeholders in `welcome.html`. Needs a lawyer.
7. **Final prices.** Replace the placeholder curve in `pricing.js` and in `app.js`.
8. **Accounts for the hello@vaelocreative.com identity:** GitHub, Neon, and Render (see section 11).

---

## 11. Accounts and access (as discussed)

- The GitHub repo is currently owned by `smeetkataria7-cmyk`, which is logged in on this machine.
- Plan discussed: create GitHub, Neon, and Render accounts under `hello@vaelocreative.com`. Dhruv is to supply the new GitHub username. Then add that user as a collaborator on `VAELO_main`, and transfer ownership if wanted. **Nothing has been done yet.** Transferring ownership is outward-facing and should be confirmed by the owner first.
- Render is account-scoped. If the Render account is closed, the Blueprint can be redeployed from the repo under a new account.
- Database choice: **Neon** (free, does not expire, sleeps after a few minutes idle and wakes in under a second). Alternatives: Supabase free (pauses after about a week idle), Railway or Supabase Pro (about $5 to $25 per month, always on), Render Postgres (free expires after 30 days; paid about $6 per month).
- Render web service: the free tier sleeps after 15 minutes idle, so a WhatsApp webhook can time out on wake. About $7 per month for always-on. Use the paid tier before real customers.

---

## 12. Research status

- **BotSpace research was stopped on request** to save usage, so it is incomplete.
- What was gathered: BotSpace is WhatsApp-first with Instagram added. Features include an AI agent (Rex), AI copilot, chatbot builder, catalogs, in-chat payments, and integrations (sources disagree on which). Pricing is per "engaged contact" (Pro from about $15 per month for 500 engaged contacts; Pro points match the table in section 5).
- **Unresolved:** whether BotSpace has a public API. Sources contradict each other. The BotSpace website did not load during this session, so check it directly.
- **WhatsApp route comparison (gathered, not decided):**
  - *Meta direct (Cloud API):* no middleman fee; you pay Meta per conversation. Needs business verification and App Review. The current `server/src/meta.js` already calls Graph API directly, so this is the less work path for the code.
  - *Interakt (a Meta-approved provider):* faster onboarding and simpler review, but a monthly subscription plus per-conversation charges on top of Meta's. It would need a **new sending adapter** in `meta.js` because the calls would go through Interakt's API instead of Graph API.
  - Recommendation for internal use: Meta direct. Revisit for SaaS.
- **Not checked:** Shopify store connections and Chrome profiles. These were not inspected in this session.

---

## 13. Next steps, in order

1. Decide the WhatsApp route (Meta direct recommended).
2. Create Neon, GitHub, and Render accounts under `hello@vaelocreative.com`. Share the GitHub username with the owner so the collaborator step can happen.
3. Add the collaborator to the repo (owner confirms first).
4. Deploy the Render Blueprint from `render.yaml`. Set `DATABASE_URL` to the Neon connection string with `DATABASE_SSL=true`. Set `APP_URL` after the first deploy.
5. Run the smoke checklist in `DEPLOY.md`: sign up, verify, log in, create a rule, simulate an inbound message in mock mode.
6. Set up Stripe test mode and run a test checkout with card `4242 4242 4242 4242`.
7. Start Meta business verification and the App Review submission (long lead time, so start early).
8. Set up Postmark and confirm verify and reset emails arrive.
9. Finish BotSpace research (official site, pricing, API status) and update the plan file.
10. Decide on the open product items: broadcasts, AI agent, Instagram comments.

---

## 14. How to continue in a new session

1. Open this folder and the repo on branch `vaelo-messages-prototype`.
2. Read this file, `DEPLOY.md`, and the plan.
3. Run `git status` and `git log --oneline -3`. Expect `3fba26e` at the top.
4. Ask the new session to run the tests (section 8) before changing anything.
5. Do not re-run the full BotSpace research unless needed. It uses a lot of usage. Use the notes in section 12 as the starting point.
6. Keep the rules in section 9's "not built" list in mind before promising features to anyone.
7. Never commit anything in `automation/`, `.claude/`, or `scratchpad/`.

---

## 15. Constraints to remember

- No em dashes in any content written for Smeet's messages, drafts, or posts (user preference).
- Use Montserrat in Vaelo designs.
- Confirm before anything outward-facing: sending messages, publishing, transferring repo ownership, creating accounts, or entering payment details.
- Do not share or paste secrets (API keys, tokens, passwords) into chat or into files that are committed.

# VAELO Messaging Platform: Product Plan

A Vaelo-branded WhatsApp and Instagram automation and inbox SaaS, with the same feature set as BotSpace. Vaelo's name, design, copy, and code are used throughout. Nothing is copied from BotSpace's product, UI, or text.

## 1. Scope and source

- **Confirmed BotSpace features** (from its public site navigation, June 2026):
  - Channels: WhatsApp, Instagram
  - AI: AI Agent, Copilot, AI Insights
  - Integrations: app integrations ("connect to your favourite tools")
  - Apps: mobile inbox (Android and iOS), Shopify app
  - Partners: partner directory, affiliate program
  - Audience pages: brands, creators, eCommerce, agencies
- **Not yet verified:** the full inbox, team, automation flow, broadcast, analytics, and pricing details. The features page was empty when fetched, and G2 blocked access. Section 4 lists these as assumed, to be checked against the live site and pricing page before build.

## 2. Feature map: BotSpace to Vaelo

| BotSpace feature | Vaelo equivalent | Status |
|---|---|---|
| WhatsApp channel | Vaelo WhatsApp Cloud API connector | Confirmed |
| Instagram channel | Vaelo Instagram DM and comment connector (Meta Graph API) | Confirmed |
| AI Agent | Vaelo AI Agent: answers from a business knowledge base, hands off to humans | Confirmed |
| Copilot | Vaelo Copilot: suggested replies inside the inbox for agents | Confirmed |
| AI Insights | Vaelo Insights: summaries of conversations, topics, and lead quality | Confirmed |
| App integrations | Vaelo integrations: Google Sheets, Calendar, Shopify, Zapier, webhooks | Confirmed |
| Mobile inbox apps | Vaelo Inbox, iOS and Android (later phase) | Confirmed |
| Shopify app | Vaelo for Shopify (order status, abandoned cart flows) | Confirmed |
| Partner directory and affiliate program | Vaelo Partners page and referral link tracking | Confirmed |
| Audience pages (brands, creators, eCommerce, agencies) | Vaelo pages for creative agencies, brands, creators, and eCommerce | Confirmed |

## 3. Core modules

1. **Unified inbox:** WhatsApp and Instagram threads in one view, assign to team members, tags, notes, search, and status (open, pending, closed).
2. **Automation builder:** visual flows with triggers (keyword, new message, comment on post, story reply), conditions, and actions (send message, tag, assign, call webhook, wait).
3. **AI Agent:** trained on uploaded documents and FAQs, with a confidence threshold and an automatic handoff to a human.
4. **Copilot:** draft replies and summaries for the agent, one click to send or edit.
5. **Broadcasts:** WhatsApp template campaigns and Instagram DM broadcasts to segments, with send scheduling.
6. **Lead capture:** forms and Instagram comment-to-DM funnels that save contacts to a CRM list.
7. **Contacts and CRM:** contact profile, custom fields, lifecycle stage, and export.
8. **Analytics and AI Insights:** response time, volume by channel, automation success rate, and AI-generated weekly summary.
9. **Integrations and webhooks:** outbound webhooks, Zapier, Google Sheets, and Shopify sync.
10. **Team and roles:** owner, admin, agent roles with seat limits by plan.
11. **Billing:** plans with monthly and annual options, usage limits on messages and AI replies.
12. **Partners:** referral links, affiliate dashboard, and payout tracking.

## 4. Verified BotSpace pricing (bot.space/pricing, June 2026)

| Tier | Price | Seats | Workflows | Key features |
|---|---|---|---|---|
| Free | $0 (no card) | 1 | 5 | Shared inbox, WhatsApp broadcasts, integrations, reporting |
| Pro | from $15/mo for 500 engaged contacts | 5 | 10 | Everything in Free, plus macros, AI agent (Rex), AI copilot, AI reporting, APIs and webhooks, priority support |
| Premium | Custom ("Let's talk") | Unlimited | Unlimited | Everything in Pro, plus teams, roles and permissions, dedicated manager, onboarding, volume discounts |

Pricing details:
- **Pro billing is per engaged contact.** A contact counts only after at least one incoming and one outgoing message or comment in a month. Examples: 2,500 contacts = $20/mo; 10,000 = $65; 100,000 = $420; 1,000,000 = $3,500.
- **Add-ons:** AI agent at $0.30 per resolution; AI copilot free for 10 conversations per seat per month, then $9/seat/mo; extra channels at $9/mo each; AI Insights listed at both $29/mo and $99/mo, which conflicts and needs checking.
- **Unclear on the page:** "engage unlimited contacts" conflicts with the per-contact billing. No annual pricing, message quotas, or AI reply quotas are listed.
- **Channels:** WhatsApp and Instagram automation on all tiers. Add-on text says one channel is included per account.
- **Apps:** a "BotSpace inbox" app on Google Play and the App Store, and a Shopify app. The features page is an unfilled template and lists no features.

Implications for Vaelo:
- A free tier and a seat-based Pro tier are needed to match.
- Per-contact billing is the hardest part to copy. It needs contact-activity tracking and usage metering from day one.
- The AI agent is priced per resolution, so Vaelo needs resolution tracking.
- Still unknown: whether BotSpace has public API docs. The pricing page lists "APIs & Webhooks" on Pro and Premium, which suggests yes.

## 4a. Still to verify
- Exact automation trigger and action list
- Whether Instagram broadcasts exist (the pricing page only lists WhatsApp)
- The AI Insights price conflict ($29 vs $99)

## 5. Technical plan

- **Frontend:** React and Next.js web app, responsive for mobile use.
- **Backend:** Node.js (or Python) API with a job queue for sending and flows.
- **Database:** PostgreSQL for accounts, contacts, and messages. Redis for queues and rate limits.
- **AI:** Claude API for AI Agent, Copilot, and Insights, using a knowledge base with retrieval.
- **Channels:** WhatsApp Cloud API and Instagram Messaging via Meta Graph API.
- **Hosting:** managed cloud with separate staging and production.
- **Auth and security:** email login, role-based access, encrypted tokens, audit log.

## 6. External requirements (must be done by the owner)

- Meta Business account, verified business, and an app with WhatsApp and Instagram permissions approved through App Review. This takes weeks and can't be done by Claude.
- A WhatsApp Business phone number and approved message templates.
- A payment provider account (for example Stripe).
- Legal pages: terms, privacy policy, and data processing terms.

## 7. Build phases

1. **Phase 1 (MVP):** WhatsApp and Instagram connectors, unified inbox, basic automation (keyword trigger), contacts, team seats, billing.
2. **Phase 2:** AI Agent with knowledge base, Copilot, broadcasts, lead capture forms.
3. **Phase 3:** AI Insights, integrations (Sheets, Zapier, Shopify), partner and affiliate program.
4. **Phase 4:** mobile inbox apps, advanced flows, audience pages and onboarding by segment.

## 8. Naming and brand

- Product name: Vaelo Messages (working name, to confirm).
- Typeface: Montserrat (confirmed by Smeet). The Vaelo website uses Bricolage Grotesque and Archivo, so the product intentionally differs from the site.
- Visual identity and copy are written for Vaelo's audience (creative agencies, brands, and creators), not copied from any competitor.

## 9. Open decisions for Smeet

1. Launch audience first: creative agencies, brands, or creators?
2. Pricing model: monthly subscription, per-seat, or usage-based?
3. Build in-house with a developer, or use a no-code builder for the MVP?
4. Budget and timeline for Phase 1.

## 10. Setup checklist (in order, with timing)

Timings are estimates. Meta's review times vary and can be longer, so start those steps first.

### Week 1: Start the slow approvals
- [ ] **1. Create a Meta Business account** at business.facebook.com. Use Vaelo's business details. (Day 1, about 1 hour)
- [ ] **2. Start business verification** in Meta Business Settings. Upload the business registration and proof of address. (Day 1–2 to start. Review takes 3 to 14 days.)
- [ ] **3. Create a Meta developer app** at developers.facebook.com. Choose the Business type and add the WhatsApp and Instagram products. (Day 1–2, about 2 hours)
- [ ] **4. Set up a Facebook Page** for Vaelo and link it to an Instagram professional account. (Day 2, about 1 hour)
- [ ] **5. Get a phone number for WhatsApp Business.** It must not be registered on WhatsApp already. Register it through the WhatsApp Cloud API. (Day 2–3, about 1 hour)
- [ ] **6. Buy a domain** for the product, such as vaelomessages.com. Point it at hosting later. (Day 2, under 1 hour)

### Week 2: Accounts and legal
- [ ] **7. Set up the payment provider** (Stripe). Complete business verification there. (Days 8–10, 1–3 days including verification)
- [ ] **8. Get a Claude API account** and an API key. Keep it secret and never put it in the code. (Day 8, under 1 hour)
- [ ] **9. Set up an email service** (Postmark or SendGrid) for login and notification emails. Verify the sending domain. (Day 9, about 2 hours)
- [ ] **10. Draft legal pages:** terms, privacy policy, and data processing agreement. Have a lawyer review them. (Days 8–14, 1–2 weeks including review)
- [ ] **11. Read Meta's WhatsApp Business policy and Instagram platform policy.** Note what you can't send, such as cold marketing messages. (Day 10, about 2 hours)

### Week 2–4: Build the product
- [ ] **12. Hire or appoint a developer**, or pick a build tool. (Week 2, 1–2 weeks to hire)
- [ ] **13. Build Phase 1 (MVP):** WhatsApp and Instagram connectors, unified inbox, keyword automation, contacts, team seats, and billing. Start with a test WhatsApp number. (Weeks 3–12, about 2–4 months)
- [ ] **14. Set up hosting, database, and staging** (PostgreSQL, Redis, and a separate staging environment). (Week 3, 1–2 days)
- [ ] **15. Set up auth and security:** login, roles, encrypted tokens, and an audit log. (Within step 13)

### Week 4–8: Meta App Review
- [ ] **16. Submit the app for App Review** with WhatsApp and Instagram permissions. Include a screen recording of the app, a clear description of the use, and a test account. (Week 4–6 to submit, 1–4 weeks for review)
- [ ] **17. Respond to any reviewer questions** quickly. Rejections are common on the first try. (Within the review window)
- [ ] **18. Request advanced access** once the app works end to end, so it can serve other businesses. (After step 17, 1–4 weeks)

### Week 8–10: Launch prep
- [ ] **19. Create the WhatsApp message templates** that will be sent outside the 24-hour window. Submit them for Meta's approval. (Week 8, 1–3 days per template)
- [ ] **20. Set up billing in Stripe.** Test subscriptions and per-contact usage counting. (Week 8–9, about 1 week)
- [ ] **21. Test everything end to end** with real accounts: connect, receive, reply, automate, bill, and cancel. (Week 9, about 1 week)
- [ ] **22. Set up monitoring and error alerts.** (Week 9, 1–2 days)

### Week 10+: Launch and grow
- [ ] **23. Beta launch** to a small group of agencies or brands. Collect feedback. (Weeks 10–12)
- [ ] **24. Public launch.** Publish the pricing page, sign-up flow, and Vaelo landing page. (Week 12+)
- [ ] **25. Later (Phase 3–4):** Shopify app listing, mobile inbox apps (Apple Developer and Google Play accounts), and partner program.

### Summary of timing

| Stage | Estimated time |
|---|---|
| Meta and approvals | 2–8 weeks, runs in parallel with the build |
| Build Phase 1 | 2–4 months |
| Legal and payments | 1–3 weeks |
| Launch prep and testing | 2–3 weeks |
| **Total to a beta launch** | **About 3 to 4 months** |

### Blockers to watch
- Meta business verification is the first blocker. Without it, App Review can't pass.
- If App Review is rejected, the build still goes on, but you can't connect real accounts.
- WhatsApp templates need approval before any outbound messages.

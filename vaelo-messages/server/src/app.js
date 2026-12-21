const path = require("path");
const express = require("express");
const auth = require("./auth");
const meta = require("./meta");
const { PLANS, proPrice } = require("./pricing");
const { sendMail } = require("./mail");
const { securityHeaders, rateLimit } = require("./security");
const stripe = require("./stripe");

const APP_URL = () => (process.env.APP_URL || "http://localhost:3000").replace(/\/$/, "");
const HOUR = 60 * 60 * 1000;

function createApp(pool) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // Render sits behind a proxy, so req.ip is the real client
  app.use(securityHeaders);
  app.use(express.json({ limit: "256kb", verify: (req, _res, buf) => { req.rawBody = buf; } }));
  const loginLimit = rateLimit({ name: "login", limit: 10, windowMs: 15 * 60 * 1000 });
  const resetLimit = rateLimit({ name: "reset", limit: 5, windowMs: HOUR });
  const signupLimit = rateLimit({ name: "signup", limit: 10, windowMs: HOUR });
  app.use(express.static(path.join(__dirname, "..", "..", "public")));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const q = (text, params) => pool.query(text, params);

  // ---- session helpers
  async function requireUser(req, res, next) {
    const s = auth.currentSession(req);
    if (!s) return res.status(401).json({ error: "Not signed in" });
    const { rows } = await q(
      "select id, org_id, email, name, role, email_verified_at from users where id = $1 and org_id = $2", [s.uid, s.org]);
    if (!rows[0]) return res.status(401).json({ error: "Not signed in" });
    req.user = rows[0];
    next();
  }
  const requireRole = (...roles) => (req, res, next) =>
    roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Not allowed for your role" });

  async function orgRow(orgId) {
    const { rows } = await q("select * from orgs where id = $1", [orgId]);
    return rows[0];
  }

  // ---- auth
  async function issueToken(userId, kind, hours) {
    const { token, hash } = auth.newToken();
    await q("insert into auth_tokens (token_hash, user_id, kind, expires_at) values ($1,$2,$3, now() + ($4 || ' hours')::interval)",
      [hash, userId, kind, String(hours)]);
    return token;
  }

  async function sendVerifyEmail(userId, email) {
    const token = await issueToken(userId, "verify", 72);
    await sendMail({ to: email, subject: "Confirm your Vaelo Messages email",
      text: `Confirm your email to finish setting up Vaelo Messages:\n\n${APP_URL()}/?verify=${token}\n\nThis link expires in 72 hours.` });
  }

  app.post("/api/signup", signupLimit, wrap(async (req, res) => {
    const { orgName, name, email, password } = req.body || {};
    if (!orgName || !name || !email || !password || password.length < 8) {
      return res.status(400).json({ error: "Fill in every field. Password needs 8+ characters." });
    }
    const exists = await q("select 1 from users where email = $1", [String(email).toLowerCase()]);
    if (exists.rows[0]) return res.status(409).json({ error: "That email is already registered" });
    const org = (await q("insert into orgs (name) values ($1) returning id", [orgName])).rows[0];
    const user = (await q(
      "insert into users (org_id, email, name, role, password_hash) values ($1,$2,$3,'owner',$4) returning id, org_id, email, name, role",
      [org.id, String(email).toLowerCase(), name, auth.hashPassword(password)])).rows[0];
    auth.setSession(res, user);
    await sendVerifyEmail(user.id, user.email).catch((err) => console.error("verify mail failed", err.message));
    res.status(201).json({ user });
  }));

  app.post("/api/login", loginLimit, wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const { rows } = await q("select * from users where email = $1", [String(email || "").toLowerCase()]);
    const user = rows[0];
    if (!user || !auth.verifyPassword(String(password || ""), user.password_hash)) {
      return res.status(401).json({ error: "Wrong email or password" });
    }
    auth.setSession(res, user);
    res.json({ user: { id: user.id, org_id: user.org_id, email: user.email, name: user.name, role: user.role } });
  }));

  app.post("/api/logout", (_req, res) => { auth.clearSession(res); res.json({ ok: true }); });

  app.get("/api/me", requireUser, wrap(async (req, res) => {
    const org = await orgRow(req.user.org_id);
    res.json({ user: req.user, org: { id: org.id, name: org.name, plan: org.plan,
      waPhoneNumberId: org.wa_phone_number_id, igAccountId: org.ig_account_id,
      devMode: meta.mockMode() } });
  }));

  // Plan changes only happen through Stripe (see /api/billing/checkout and the Stripe webhook).
  app.patch("/api/org", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const { waPhoneNumberId, igAccountId } = req.body || {};
    const clean = (v) => (v === undefined ? null : String(v).trim().slice(0, 64) || "");
    await q(
      `update orgs set wa_phone_number_id = coalesce(nullif($2,''), wa_phone_number_id),
         ig_account_id = coalesce(nullif($3,''), ig_account_id) where id = $1`,
      [req.user.org_id, clean(waPhoneNumberId), clean(igAccountId)]);
    res.json({ ok: true });
  }));

  app.get("/api/org/connect", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const org = await orgRow(req.user.org_id);
    const origin = process.env.APP_URL ? APP_URL() : `${req.protocol}://${req.get("host")}`;
    res.json({
      waPhoneNumberId: org.wa_phone_number_id, igAccountId: org.ig_account_id,
      callbackUrl: `${origin}/api/webhooks/meta`,
      verifyTokenConfigured: Boolean(process.env.META_VERIFY_TOKEN),
    });
  }));

  // ---- email verification and password reset
  app.post("/api/verify", wrap(async (req, res) => {
    const hash = auth.hashToken((req.body || {}).token || "");
    const { rows } = await q(
      `update auth_tokens set used_at = now() where token_hash = $1 and kind = 'verify'
         and used_at is null and expires_at > now() returning user_id`, [hash]);
    if (!rows[0]) return res.status(400).json({ error: "This link is invalid or has expired." });
    await q("update users set email_verified_at = now() where id = $1", [rows[0].user_id]);
    res.json({ ok: true });
  }));

  app.post("/api/verify/resend", requireUser, resetLimit, wrap(async (req, res) => {
    await sendVerifyEmail(req.user.id, req.user.email);
    res.json({ ok: true });
  }));

  // Always answers the same way, so the form can't be used to find out which emails have accounts.
  app.post("/api/password/request", resetLimit, wrap(async (req, res) => {
    const email = String((req.body || {}).email || "").toLowerCase();
    const { rows } = await q("select id, email from users where email = $1", [email]);
    if (rows[0]) {
      const token = await issueToken(rows[0].id, "reset", 1);
      await sendMail({ to: rows[0].email, subject: "Reset your Vaelo Messages password",
        text: `Use this link to choose a new password. It expires in 1 hour:\n\n${APP_URL()}/?reset=${token}\n\nIf you did not ask for this, ignore this email.` })
        .catch((err) => console.error("reset mail failed", err.message));
    }
    res.json({ ok: true, message: "If that email has an account, a reset link is on its way." });
  }));

  app.post("/api/password/reset", wrap(async (req, res) => {
    const { token, password } = req.body || {};
    if (!password || password.length < 8) return res.status(400).json({ error: "Password needs 8+ characters." });
    const { rows } = await q(
      `update auth_tokens set used_at = now() where token_hash = $1 and kind = 'reset'
         and used_at is null and expires_at > now() returning user_id`, [auth.hashToken(token || "")]);
    if (!rows[0]) return res.status(400).json({ error: "This link is invalid or has expired." });
    await q("update users set password_hash = $2 where id = $1", [rows[0].user_id, auth.hashPassword(password)]);
    res.json({ ok: true });
  }));

  // ---- billing (Stripe)
  app.post("/api/billing/checkout", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    if (!stripe.configured()) return res.status(503).json({ error: "Billing is not set up yet." });
    const org = await orgRow(req.user.org_id);
    if (org.plan !== "free") return res.status(400).json({ error: "Your account is already on a paid plan." });
    const session = await stripe.createCheckoutSession({ orgId: org.id, orgName: org.name, email: req.user.email, appUrl: APP_URL() });
    res.json({ url: session.url });
  }));

  app.post("/api/webhooks/stripe", wrap(async (req, res) => {
    const event = stripe.verifyWebhook(req.rawBody ? req.rawBody.toString("utf8") : "", req.headers["stripe-signature"]);
    if (!event) return res.sendStatus(400);
    const obj = event.data && event.data.object;
    if (event.type === "checkout.session.completed" && obj.client_reference_id) {
      await q(
        `update orgs set plan = 'pro', plan_status = 'active', stripe_customer_id = $2, stripe_subscription_id = $3
          where id = $1`, [obj.client_reference_id, obj.customer, obj.subscription]);
    } else if (event.type === "customer.subscription.updated" && obj.id) {
      const plan = ["active", "trialing"].includes(obj.status) ? "pro" : "free";
      await q("update orgs set plan = $2, plan_status = $3 where stripe_subscription_id = $1", [obj.id, plan, obj.status]);
    } else if (event.type === "customer.subscription.deleted" && obj.id) {
      await q("update orgs set plan = 'free', plan_status = 'canceled' where stripe_subscription_id = $1", [obj.id]);
    }
    res.sendStatus(200);
  }));

  // ---- inbox
  app.get("/api/conversations", requireUser, wrap(async (req, res) => {
    const { channel, status, q: search } = req.query;
    const { rows } = await q(
      `select c.id, c.channel, c.status, c.unread, c.assignee_id, c.updated_at,
              ct.name, ct.stage,
              (select body from messages m where m.conversation_id = c.id order by created_at desc limit 1) as last_text
         from conversations c join contacts ct on ct.id = c.contact_id
        where c.org_id = $1
          and ($2::text is null or c.channel = $2)
          and ($3::text is null or c.status = $3)
          and ($4::text is null or ct.name ilike '%' || $4 || '%')
        order by c.updated_at desc limit 200`,
      [req.user.org_id, channel || null, status || null, search || null]);
    res.json({ conversations: rows });
  }));

  app.get("/api/conversations/:id", requireUser, wrap(async (req, res) => {
    const conv = await convForOrg(req.user.org_id, req.params.id);
    if (!conv) return res.status(404).json({ error: "Not found" });
    const msgs = await q(
      "select id, direction, body, auto, created_at from messages where conversation_id = $1 order by created_at, id",
      [conv.id]);
    await q("update conversations set unread = false where id = $1", [conv.id]);
    res.json({ conversation: conv, messages: msgs.rows });
  }));

  async function convForOrg(orgId, id) {
    const { rows } = await q(
      `select c.*, ct.name, ct.external_id, ct.stage from conversations c
         join contacts ct on ct.id = c.contact_id where c.id = $1 and c.org_id = $2`, [id, orgId]);
    return rows[0];
  }

  app.patch("/api/conversations/:id", requireUser, wrap(async (req, res) => {
    const conv = await convForOrg(req.user.org_id, req.params.id);
    if (!conv) return res.status(404).json({ error: "Not found" });
    const { status, assigneeId } = req.body || {};
    if (status && !["open", "pending", "closed"].includes(status)) return res.status(400).json({ error: "Bad status" });
    if (assigneeId) {
      const ok = await q("select 1 from users where id = $1 and org_id = $2", [assigneeId, req.user.org_id]);
      if (!ok.rows[0]) return res.status(400).json({ error: "Unknown team member" });
    }
    await q(
      `update conversations set status = coalesce($2, status),
         assignee_id = case when $3::boolean then $4::int else assignee_id end, updated_at = now()
       where id = $1`,
      [conv.id, status || null, assigneeId !== undefined, assigneeId || null]);
    res.json({ ok: true });
  }));

  app.post("/api/conversations/:id/messages", requireUser, wrap(async (req, res) => {
    const conv = await convForOrg(req.user.org_id, req.params.id);
    if (!conv) return res.status(404).json({ error: "Not found" });
    const text = String((req.body && req.body.text) || "").trim();
    if (!text || text.length > 4000) return res.status(400).json({ error: "Message must be 1 to 4000 characters" });
    const org = await orgRow(req.user.org_id);
    const accountId = conv.channel === "whatsapp" ? org.wa_phone_number_id : org.ig_account_id;
    const sent = await meta.sendText({ channel: conv.channel, accountId, to: conv.external_id, text });
    const { rows } = await q(
      "insert into messages (org_id, conversation_id, contact_id, direction, body, external_id) values ($1,$2,$3,'out',$4,$5) returning id, direction, body, auto, created_at",
      [req.user.org_id, conv.id, conv.contact_id, text, sent.id]);
    await q("update conversations set status = 'open', updated_at = now() where id = $1", [conv.id]);
    res.status(201).json({ message: rows[0], mock: sent.mock });
  }));

  // ---- automations
  app.get("/api/rules", requireUser, wrap(async (req, res) => {
    const { rows } = await q("select id, channel, keyword, reply, enabled from rules where org_id = $1 order by id", [req.user.org_id]);
    res.json({ rules: rows });
  }));

  app.post("/api/rules", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const { channel, keyword, reply } = req.body || {};
    if (!["whatsapp", "instagram"].includes(channel) || !keyword || !reply) {
      return res.status(400).json({ error: "Channel, keyword and reply are required" });
    }
    const org = await orgRow(req.user.org_id);
    const limit = PLANS[org.plan].rules;
    if (limit !== null) {
      const n = (await q("select count(*)::int as n from rules where org_id = $1", [org.id])).rows[0].n;
      if (n >= limit) return res.status(402).json({ error: `Your ${org.plan} plan allows ${limit} automations. Upgrade to add more.` });
    }
    const { rows } = await q(
      "insert into rules (org_id, channel, keyword, reply) values ($1,$2,$3,$4) returning id, channel, keyword, reply, enabled",
      [org.id, channel, String(keyword).trim(), String(reply).trim()]);
    res.status(201).json({ rule: rows[0] });
  }));

  app.patch("/api/rules/:id", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const r = await q("update rules set enabled = coalesce($3, enabled) where id = $1 and org_id = $2 returning id",
      [req.params.id, req.user.org_id, typeof (req.body || {}).enabled === "boolean" ? req.body.enabled : null]);
    if (!r.rows[0]) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true });
  }));

  app.delete("/api/rules/:id", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    await q("delete from rules where id = $1 and org_id = $2", [req.params.id, req.user.org_id]);
    res.json({ ok: true });
  }));

  // ---- contacts, team, billing
  app.get("/api/contacts", requireUser, wrap(async (req, res) => {
    const { rows } = await q(
      `select ct.id, ct.name, ct.channel, ct.stage,
              exists (
                select 1 from messages m where m.contact_id = ct.id
                  and m.created_at >= date_trunc('month', now())
                group by m.contact_id
                having bool_or(m.direction = 'in') and bool_or(m.direction = 'out')
              ) as engaged
         from contacts ct where ct.org_id = $1 order by ct.name limit 500`, [req.user.org_id]);
    res.json({ contacts: rows });
  }));

  app.get("/api/team", requireUser, wrap(async (req, res) => {
    const { rows } = await q("select id, name, email, role from users where org_id = $1 order by id", [req.user.org_id]);
    res.json({ team: rows });
  }));

  app.post("/api/team", requireUser, requireRole("owner", "admin"), wrap(async (req, res) => {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password || password.length < 8 || !["admin", "agent"].includes(role)) {
      return res.status(400).json({ error: "Name, email, password (8+) and role (admin or agent) are required" });
    }
    const org = await orgRow(req.user.org_id);
    const seats = PLANS[org.plan].seats;
    if (seats !== null) {
      const n = (await q("select count(*)::int as n from users where org_id = $1", [org.id])).rows[0].n;
      if (n >= seats) return res.status(402).json({ error: `Your ${org.plan} plan includes ${seats} seat(s). Upgrade to add more.` });
    }
    try {
      const { rows } = await q(
        "insert into users (org_id, email, name, role, password_hash) values ($1,$2,$3,$4,$5) returning id, name, email, role",
        [org.id, String(email).toLowerCase(), name, role, auth.hashPassword(password)]);
      res.status(201).json({ member: rows[0] });
    } catch (err) {
      if (err.code === "23505") return res.status(409).json({ error: "That email is already registered" });
      throw err;
    }
  }));

  app.get("/api/billing", requireUser, wrap(async (req, res) => {
    const org = await orgRow(req.user.org_id);
    const engaged = (await q(
      `select count(*)::int as n from (
         select contact_id from messages where org_id = $1 and created_at >= date_trunc('month', now())
         group by contact_id having bool_or(direction = 'in') and bool_or(direction = 'out')) s`,
      [org.id])).rows[0].n;
    const seats = (await q("select count(*)::int as n from users where org_id = $1", [org.id])).rows[0].n;
    res.json({
      plan: org.plan, limits: PLANS[org.plan], seatsUsed: seats, engagedContacts: engaged,
      estimatedProPrice: Math.round(proPrice(engaged)),
      note: "Price curve is a placeholder until Vaelo's final price list is set.",
    });
  }));

  // ---- Meta webhooks
  app.get("/api/webhooks/meta", (req, res) => {
    const challenge = meta.verifyHandshake(req.query);
    if (challenge === null) return res.sendStatus(403);
    res.status(200).send(challenge);
  });

  app.post("/api/webhooks/meta", wrap(async (req, res) => {
    if (!meta.validSignature(req.rawBody || Buffer.alloc(0), req.headers["x-hub-signature-256"])) {
      return res.sendStatus(401);
    }
    // Acknowledge quickly; Meta retries if it doesn't get a 200.
    res.sendStatus(200);
    for (const ev of meta.parseInbound(req.body || {})) {
      const org = (await q("select id from orgs where wa_phone_number_id = $1 or ig_account_id = $1 limit 1",
        [ev.accountId])).rows[0];
      if (!org) { console.warn("No org for account", ev.accountId); continue; }
      await receiveInbound(org.id, ev).catch((err) => console.error("inbound failed", err));
    }
  }));

  // Dev-only: simulate an inbound message in mock mode. Disabled when a real Meta token is set.
  app.post("/api/dev/inbound", requireUser, wrap(async (req, res) => {
    if (!meta.mockMode()) return res.status(404).json({ error: "Not available" });
    const { channel, name, text } = req.body || {};
    if (!["whatsapp", "instagram"].includes(channel) || !text) return res.status(400).json({ error: "channel and text required" });
    const externalId = `mock-${String(name || "guest").toLowerCase().replace(/\W+/g, "-")}`;
    await receiveInbound(req.user.org_id, { channel, externalId, name: name || "Guest", text, messageId: null });
    res.status(201).json({ ok: true });
  }));

  // Stores an inbound message, then runs the first matching keyword rule.
  async function receiveInbound(orgId, ev) {
    const contact = (await q(
      `insert into contacts (org_id, channel, external_id, name) values ($1,$2,$3,$4)
       on conflict (org_id, channel, external_id) do update set name = excluded.name
       returning id`, [orgId, ev.channel, ev.externalId, ev.name])).rows[0];
    const conv = (await q(
      `insert into conversations (org_id, contact_id, channel, status, unread) values ($1,$2,$3,'open',true)
       on conflict (org_id, contact_id, channel) do update set status = 'open', unread = true, updated_at = now()
       returning id, assignee_id`, [orgId, contact.id, ev.channel])).rows[0];
    await q(
      "insert into messages (org_id, conversation_id, contact_id, direction, body, external_id) values ($1,$2,$3,'in',$4,$5)",
      [orgId, conv.id, contact.id, ev.text, ev.messageId]);

    const rule = (await q(
      `select keyword, reply from rules where org_id = $1 and channel = $2 and enabled
         and position(lower(keyword) in lower($3)) > 0 order by id limit 1`,
      [orgId, ev.channel, ev.text])).rows[0];
    if (!rule) return;
    const org = await orgRow(orgId);
    const accountId = ev.channel === "whatsapp" ? org.wa_phone_number_id : org.ig_account_id;
    const sent = await meta.sendText({ channel: ev.channel, accountId, to: ev.externalId, text: rule.reply });
    await q(
      "insert into messages (org_id, conversation_id, contact_id, direction, body, auto, external_id) values ($1,$2,$3,'out',$4,true,$5)",
      [orgId, conv.id, contact.id, rule.reply, sent.id]);
  }

  // Unknown API routes get JSON, everything else falls back to the app.
  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: "Something went wrong" });
  });

  return app;
}

module.exports = { createApp };

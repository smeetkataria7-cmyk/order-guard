// End-to-end API tests. Needs DATABASE_URL pointing at an empty Postgres (tests reset the tables).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { makePool, migrate } = require("../src/db");
const { createApp } = require("../src/app");

const skip = !process.env.DATABASE_URL && "set DATABASE_URL to run";
let server, base, pool, cookie = "";

async function call(method, path, body, withCookie = true) {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(withCookie && cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set && set.startsWith("vm_session=") && set.split(";")[0].length > "vm_session=".length) cookie = set.split(";")[0];
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (_) { json = text; }
  return { status: res.status, body: json };
}

before(async () => {
  if (skip) return;
  process.env.NODE_ENV = "test";
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret-123456";
  delete process.env.META_ACCESS_TOKEN; // mock mode
  process.env.META_VERIFY_TOKEN = "verify-me";
  pool = makePool();
  await pool.query("drop schema public cascade; create schema public;");
  await migrate(pool);
  const app = createApp(pool);
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) server.close();
  if (pool) await pool.end();
});

test("signup creates an owner session", { skip }, async () => {
  const r = await call("POST", "/api/signup", { orgName: "Vaelo", name: "Smeet", email: "owner@example.com", password: "password123" }, false);
  assert.equal(r.status, 201);
  assert.equal(r.body.user.role, "owner");
  assert.ok(cookie.startsWith("vm_session="));
  const me = await call("GET", "/api/me");
  assert.equal(me.status, 200);
  assert.equal(me.body.org.plan, "free");
});

test("signup rejects a duplicate email and a short password", { skip }, async () => {
  const dup = await call("POST", "/api/signup", { orgName: "X", name: "X", email: "owner@example.com", password: "password123" }, false);
  assert.equal(dup.status, 409);
  const short = await call("POST", "/api/signup", { orgName: "X", name: "X", email: "a@example.com", password: "short" }, false);
  assert.equal(short.status, 400);
});

test("requests without a session are rejected", { skip }, async () => {
  const r = await call("GET", "/api/conversations", undefined, false);
  assert.equal(r.status, 401);
});

test("login with wrong password fails, right password works", { skip }, async () => {
  const bad = await call("POST", "/api/login", { email: "owner@example.com", password: "nope-nope" }, false);
  assert.equal(bad.status, 401);
  const ok = await call("POST", "/api/login", { email: "owner@example.com", password: "password123" }, false);
  assert.equal(ok.status, 200);
});

test("keyword rule auto-replies to an inbound message and is stored", { skip }, async () => {
  const rule = await call("POST", "/api/rules", { channel: "whatsapp", keyword: "price", reply: "Send your brief and we will quote." });
  assert.equal(rule.status, 201);
  const inbound = await call("POST", "/api/dev/inbound", { channel: "whatsapp", name: "Aarav", text: "What is the PRICE for a shoot?" });
  assert.equal(inbound.status, 201);
  const list = await call("GET", "/api/conversations");
  assert.equal(list.body.conversations.length, 1);
  const conv = list.body.conversations[0];
  const detail = await call("GET", `/api/conversations/${conv.id}`);
  const dirs = detail.body.messages.map((m) => `${m.direction}:${m.auto ? "auto" : "manual"}`);
  assert.deepEqual(dirs, ["in:manual", "out:auto"]);
});

test("agent reply is sent (mock) and stored", { skip }, async () => {
  const conv = (await call("GET", "/api/conversations")).body.conversations[0];
  const r = await call("POST", `/api/conversations/${conv.id}/messages`, { text: "Thanks, sending details now." });
  assert.equal(r.status, 201);
  assert.equal(r.body.mock, true);
  const detail = await call("GET", `/api/conversations/${conv.id}`);
  assert.equal(detail.body.messages.at(-1).body, "Thanks, sending details now.");
});

test("status and assignee can be changed, bad values rejected", { skip }, async () => {
  const conv = (await call("GET", "/api/conversations")).body.conversations[0];
  const me = await call("GET", "/api/me");
  const ok = await call("PATCH", `/api/conversations/${conv.id}`, { status: "closed", assigneeId: me.body.user.id });
  assert.equal(ok.status, 200);
  const list = await call("GET", "/api/conversations?status=closed");
  assert.equal(list.body.conversations.length, 1);
  const bad = await call("PATCH", `/api/conversations/${conv.id}`, { status: "nonsense" });
  assert.equal(bad.status, 400);
});

test("free plan enforces the 5 automation limit", { skip }, async () => {
  for (let i = 0; i < 4; i++) {
    const r = await call("POST", "/api/rules", { channel: "instagram", keyword: `k${i}`, reply: "r" });
    assert.equal(r.status, 201);
  }
  const over = await call("POST", "/api/rules", { channel: "instagram", keyword: "k9", reply: "r" });
  assert.equal(over.status, 402);
});

test("free plan enforces the 1 seat limit", { skip }, async () => {
  const r = await call("POST", "/api/team", { name: "Agent", email: "agent@example.com", password: "password123", role: "agent" });
  assert.equal(r.status, 402);
});

test("clients cannot change their own plan", { skip }, async () => {
  const r = await call("PATCH", "/api/org", { plan: "premium" });
  assert.equal(r.status, 200);
  const me = await call("GET", "/api/me");
  assert.equal(me.body.org.plan, "free");
});

test("upgrading to pro (as Stripe would) lifts the seat limit, and billing reports engaged contacts", { skip }, async () => {
  await pool.query("update orgs set plan = 'pro'");
  const r = await call("POST", "/api/team", { name: "Agent", email: "agent@example.com", password: "password123", role: "agent" });
  assert.equal(r.status, 201);
  const billing = await call("GET", "/api/billing");
  assert.equal(billing.body.plan, "pro");
  assert.equal(billing.body.seatsUsed, 2);
  // Aarav has both an inbound and an outbound message this month, so he is engaged.
  assert.equal(billing.body.engagedContacts, 1);
  assert.equal(billing.body.estimatedProPrice, 15);
});

test("contacts endpoint marks the engaged contact", { skip }, async () => {
  const r = await call("GET", "/api/contacts");
  assert.equal(r.body.contacts.length, 1);
  assert.equal(r.body.contacts[0].engaged, true);
});

test("meta webhook handshake accepts the right token only", { skip }, async () => {
  const ok = await fetch(`${base}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345`);
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), "12345");
  const bad = await fetch(`${base}/api/webhooks/meta?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`);
  assert.equal(bad.status, 403);
});

test("dev inbound is unavailable when a live Meta token is set", { skip }, async () => {
  process.env.META_ACCESS_TOKEN = "live-token-for-test";
  try {
    const r = await call("POST", "/api/dev/inbound", { channel: "whatsapp", name: "X", text: "hi" });
    assert.equal(r.status, 404);
  } finally {
    delete process.env.META_ACCESS_TOKEN;
  }
});

const mail = require("../src/mail");
const stripeLib = require("../src/stripe");
const crypto = require("node:crypto");

test("security headers are sent on every response", { skip }, async () => {
  const r = await fetch(base + "/api/me");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("content-security-policy"), /default-src 'self'/);
});

test("password reset: unknown email gets the same answer, real email gets a working one-time link", { skip }, async () => {
  const unknown = await call("POST", "/api/password/request", { email: "nobody@example.com" }, false);
  assert.equal(unknown.status, 200);
  const before = mail.sentMail.length;
  const known = await call("POST", "/api/password/request", { email: "owner@example.com" }, false);
  assert.equal(known.body.message, unknown.body.message);
  assert.equal(mail.sentMail.length, before + 1);
  const link = mail.sentMail.at(-1).text.match(/\?reset=([\w-]+)/)[1];

  const bad = await call("POST", "/api/password/reset", { token: "wrong", password: "newpassword1" }, false);
  assert.equal(bad.status, 400);
  const ok = await call("POST", "/api/password/reset", { token: link, password: "newpassword1" }, false);
  assert.equal(ok.status, 200);
  const reused = await call("POST", "/api/password/reset", { token: link, password: "anotherpass1" }, false);
  assert.equal(reused.status, 400, "a reset link works only once");
  const login = await call("POST", "/api/login", { email: "owner@example.com", password: "newpassword1" }, false);
  assert.equal(login.status, 200);
});

test("email verification link confirms the address once", { skip }, async () => {
  const link = mail.sentMail.filter((m) => m.subject.includes("Confirm")).at(-1).text.match(/\?verify=([\w-]+)/)[1];
  const ok = await call("POST", "/api/verify", { token: link }, false);
  assert.equal(ok.status, 200);
  const again = await call("POST", "/api/verify", { token: link }, false);
  assert.equal(again.status, 400);
});

test("checkout says billing is not set up when Stripe is not configured", { skip }, async () => {
  delete process.env.STRIPE_SECRET_KEY;
  const r = await call("POST", "/api/billing/checkout", {});
  assert.equal(r.status, 503);
});

function signedStripe(event, secret) {
  const body = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return { body, header: `t=${t},v1=${v1}` };
}

test("stripe webhook rejects bad signatures and upgrades the org on a signed checkout", { skip }, async () => {
  const secret = "whsec_test_123";
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  await pool.query("update orgs set plan = 'free'");
  const event = { type: "checkout.session.completed", data: { object: { client_reference_id: "1", customer: "cus_1", subscription: "sub_1" } } };
  const { body, header } = signedStripe(event, secret);

  const forged = await fetch(base + "/api/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": header.replace(/v1=\w+/, "v1=deadbeef") }, body });
  assert.equal(forged.status, 400);

  const good = await fetch(base + "/api/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": header }, body });
  assert.equal(good.status, 200);
  const org = (await pool.query("select plan, stripe_subscription_id from orgs where id = 1")).rows[0];
  assert.equal(org.plan, "pro");
  assert.equal(org.stripe_subscription_id, "sub_1");

  const cancel = signedStripe({ type: "customer.subscription.deleted", data: { object: { id: "sub_1" } } }, secret);
  await fetch(base + "/api/webhooks/stripe", { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": cancel.header }, body: cancel.body });
  assert.equal((await pool.query("select plan from orgs where id = 1")).rows[0].plan, "free");
  delete process.env.STRIPE_WEBHOOK_SECRET;
});

test("the verify helper rejects a timestamp outside 5 minutes", { skip }, async () => {
  const old = Math.floor(Date.now() / 1000) - 3600;
  const body = "{}";
  const v1 = crypto.createHmac("sha256", "s").update(`${old}.${body}`).digest("hex");
  assert.equal(stripeLib.verifyWebhook(body, `t=${old},v1=${v1}`, "s"), null);
});

// Keep last: it uses up the login rate limit for this IP.
test("login is rate limited after repeated failures", { skip }, async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await call("POST", "/api/login", { email: "owner@example.com", password: "wrong-pass" }, false);
  assert.equal(last.status, 429);
});

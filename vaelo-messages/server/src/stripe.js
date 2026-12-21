// Stripe Checkout (subscriptions) and signed webhooks, using Stripe's REST API directly (no SDK).
// Pro is a flat monthly subscription. Per-contact usage billing is not wired yet: see DEPLOY.md.
const crypto = require("crypto");

const API = "https://api.stripe.com/v1";

function configured() {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_PRO);
}

function form(obj, prefix = "") {
  const parts = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") parts.push(form(v, key));
    else parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
  }
  return parts.filter(Boolean).join("&");
}

async function stripeCall(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body ? form(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${(json.error && json.error.message) || "request failed"}`);
  return json;
}

async function createCheckoutSession({ orgId, orgName, email, appUrl }) {
  return stripeCall("POST", "/checkout/sessions", {
    mode: "subscription",
    client_reference_id: String(orgId),
    customer_email: email,
    line_items: [{ price: process.env.STRIPE_PRICE_PRO, quantity: 1 }],
    success_url: `${appUrl}/?billing=success`,
    cancel_url: `${appUrl}/?billing=cancelled`,
    subscription_data: { metadata: { org_id: String(orgId), org_name: orgName } },
    metadata: { org_id: String(orgId) },
  });
}

// Stripe-Signature: t=timestamp,v1=hex. Signed payload is `${t}.${rawBody}`. Rejects payloads older than 5 minutes.
function verifyWebhook(rawBody, header, secret = process.env.STRIPE_WEBHOOK_SECRET) {
  if (!secret || !header) return null;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=")));
  if (!parts.t || !parts.v1) return null;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > 300) return null;
  const expected = crypto.createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex");
  const ok = expected.length === parts.v1.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
  return ok ? JSON.parse(rawBody) : null;
}

module.exports = { configured, createCheckoutSession, verifyWebhook, stripeCall };

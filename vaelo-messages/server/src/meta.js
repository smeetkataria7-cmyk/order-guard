// Meta (WhatsApp Cloud API + Instagram Messaging) adapter.
// Without META_ACCESS_TOKEN the adapter runs in mock mode: sends are logged, not delivered.
const crypto = require("crypto");

const GRAPH = `https://graph.facebook.com/${process.env.META_GRAPH_VERSION || "v20.0"}`;

function mockMode() {
  return !process.env.META_ACCESS_TOKEN;
}

// GET verification handshake: Meta sends hub.mode, hub.verify_token, hub.challenge.
function verifyHandshake(query) {
  if (query["hub.mode"] === "subscribe" && query["hub.verify_token"] === process.env.META_VERIFY_TOKEN) {
    return query["hub.challenge"];
  }
  return null;
}

// POST payloads are signed with the app secret: X-Hub-Signature-256 = sha256=HMAC(raw body).
function validSignature(rawBody, header) {
  if (!process.env.META_APP_SECRET) return mockMode(); // accept unsigned payloads only in mock mode
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", process.env.META_APP_SECRET).update(rawBody).digest("hex");
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

// Turns a webhook payload into normalised inbound events.
function parseInbound(body) {
  const events = [];
  for (const entry of body.entry || []) {
    // WhatsApp: entry.changes[].value.messages[]
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const phoneId = value.metadata && value.metadata.phone_number_id;
      const names = {};
      for (const c of value.contacts || []) names[c.wa_id] = c.profile && c.profile.name;
      for (const m of value.messages || []) {
        if (m.type !== "text") continue;
        events.push({ channel: "whatsapp", accountId: phoneId, externalId: m.from, name: names[m.from] || m.from,
          text: m.text.body, messageId: m.id });
      }
    }
    // Instagram: entry.messaging[]
    for (const ev of entry.messaging || []) {
      if (!ev.message || ev.message.is_echo || !ev.message.text) continue;
      events.push({ channel: "instagram", accountId: entry.id, externalId: ev.sender.id, name: ev.sender.id,
        text: ev.message.text, messageId: ev.message.mid });
    }
  }
  return events;
}

async function sendText({ channel, accountId, to, text }) {
  if (mockMode()) {
    console.log(`[meta mock] ${channel} -> ${to}: ${text}`);
    return { mock: true, id: `mock-${Date.now()}` };
  }
  const token = process.env.META_ACCESS_TOKEN;
  const url = channel === "whatsapp" ? `${GRAPH}/${accountId}/messages` : `${GRAPH}/me/messages`;
  const body = channel === "whatsapp"
    ? { messaging_product: "whatsapp", to, type: "text", text: { body: text } }
    : { recipient: { id: to }, message: { text } };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Meta send failed (${res.status}): ${JSON.stringify(json)}`);
  return { mock: false, id: (json.messages && json.messages[0] && json.messages[0].id) || null };
}

module.exports = { verifyHandshake, validSignature, parseInbound, sendText, mockMode };

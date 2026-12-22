import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, ensureDemoOrg } from './db.js';
import { seedDefaultWorkflows, logMessage, upsertContact, upsertConversation } from './workflows.js';
import { handleShopifyOrderEvent } from './shopify.js';
import { getMockSentLog, sendWhatsAppMessage } from './whatsapp.js';
import { seedDemoData } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf.toString('utf8'); } }));

// Shopify order/product/variant IDs are 18-19 digit numbers, which exceed
// JavaScript's safe integer range (2^53) and get silently corrupted by
// JSON.parse's default number handling. Quote any bare integer of 16+
// digits as a string before parsing, so IDs round-trip exactly.
function parseShopifyJsonSafe(rawBody) {
  const safe = rawBody.replace(/:\s*(-?\d{16,})(\s*[,}\]])/g, ': "$1"$2');
  return JSON.parse(safe);
}

const org = ensureDemoOrg();
seedDefaultWorkflows(org.id);
// Only seed demo data while still on the placeholder shop domain — once a
// real store is connected (shop_domain changed), never reseed, even across
// a Render free-tier restart where the orders table could otherwise be empty.
if (org.shop_domain === 'demo-store.myshopify.com') {
  await seedDemoData(org.id);
}

// org's shop_domain can change at runtime (connecting a real Shopify store),
// so always re-read it fresh rather than trusting the object captured above.
function getOrg() {
  return db.prepare('SELECT * FROM orgs WHERE id = ?').get(org.id);
}

app.use(express.static(path.join(__dirname, '..', '..', 'public')));

// ---- Home / overview ----
app.get('/api/overview', (req, res) => {
  const totalRevenue = db
    .prepare("SELECT COALESCE(SUM(total_price), 0) AS s FROM orders WHERE org_id = ? AND status != 'cancelled'")
    .get(org.id).s;
  const codAtRisk = db
    .prepare("SELECT COUNT(*) AS c FROM orders WHERE org_id = ? AND cod_risk_score >= 70 AND status NOT IN ('cancelled','fulfilled')")
    .get(org.id).c;
  const cancelledCount = db
    .prepare("SELECT COUNT(*) AS c FROM orders WHERE org_id = ? AND status = 'cancelled'")
    .get(org.id).c;
  const totalOrders = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE org_id = ?').get(org.id).c;
  const rtoRate = totalOrders > 0 ? Math.round((cancelledCount / totalOrders) * 100) : 0;

  const freshOrg = getOrg();
  res.json({
    org: { name: freshOrg.name, plan: freshOrg.plan, shop_domain: freshOrg.shop_domain },
    stats: { totalRevenue, codAtRisk, cancelledCount, totalOrders, rtoRate },
  });
});

// ---- Org settings (connect a real Shopify store) ----
app.patch('/api/org', (req, res) => {
  const { shop_domain } = req.body;
  if (typeof shop_domain === 'string' && shop_domain.trim()) {
    db.prepare('UPDATE orgs SET shop_domain = ? WHERE id = ?').run(shop_domain.trim(), org.id);
  }
  res.json({ org: getOrg() });
});

// One-time wipe of seeded demo orders/contacts/conversations etc, for
// switching from the sample demo data to a freshly connected real store.
app.post('/api/dev/clear-demo-data', (req, res) => {
  db.prepare(
    'DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE org_id = ?)'
  ).run(org.id);
  const tables = ['conversations', 'tickets', 'shipments', 'broadcasts', 'orders', 'contacts'];
  for (const t of tables) {
    db.prepare(`DELETE FROM ${t} WHERE org_id = ?`).run(org.id);
  }
  db.prepare('UPDATE workflows SET total_enrolled = 0 WHERE org_id = ?').run(org.id);
  res.json({ ok: true });
});

// ---- Contacts ----
app.get('/api/contacts', (req, res) => {
  const contacts = db.prepare('SELECT * FROM contacts WHERE org_id = ? ORDER BY created_at DESC').all(org.id);
  res.json({ contacts });
});

// ---- Orders ----
app.get('/api/orders', (req, res) => {
  const orders = db
    .prepare(
      `SELECT orders.*, contacts.name AS contact_name, contacts.phone AS contact_phone
       FROM orders JOIN contacts ON contacts.id = orders.contact_id
       WHERE orders.org_id = ? ORDER BY orders.created_at DESC`
    )
    .all(org.id);
  res.json({ orders });
});

// ---- Inbox / conversations ----
app.get('/api/conversations', (req, res) => {
  const conversations = db
    .prepare(
      `SELECT conversations.*, contacts.name AS contact_name, contacts.phone AS contact_phone
       FROM conversations JOIN contacts ON contacts.id = conversations.contact_id
       WHERE conversations.org_id = ? ORDER BY conversations.updated_at DESC`
    )
    .all(org.id);
  res.json({ conversations });
});

app.get('/api/conversations/:id/messages', (req, res) => {
  const convo = db.prepare('SELECT * FROM conversations WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!convo) return res.status(404).json({ error: 'not found' });
  db.prepare('UPDATE conversations SET unread = 0 WHERE id = ?').run(convo.id);
  const messages = db
    .prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC')
    .all(convo.id);
  res.json({ messages });
});

app.post('/api/conversations/:id/messages', async (req, res) => {
  const convo = db.prepare('SELECT * FROM conversations WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!convo) return res.status(404).json({ error: 'not found' });
  const body = String(req.body.body || '').trim();
  if (!body) return res.status(400).json({ error: 'body required' });
  const contact = db.prepare('SELECT * FROM contacts WHERE id = ?').get(convo.contact_id);
  if (contact) await sendWhatsAppMessage(contact.phone, body);
  logMessage(convo.id, 'out', body, false);
  db.prepare("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?").run(convo.id);
  res.json({ ok: true });
});

app.patch('/api/conversations/:id', (req, res) => {
  const convo = db.prepare('SELECT * FROM conversations WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!convo) return res.status(404).json({ error: 'not found' });
  const { status, assignee } = req.body;
  if (status && !['open', 'pending', 'closed'].includes(status)) {
    return res.status(400).json({ error: 'invalid status' });
  }
  db.prepare(
    "UPDATE conversations SET status = COALESCE(?, status), assignee = COALESCE(?, assignee), updated_at = datetime('now') WHERE id = ?"
  ).run(status || null, assignee || null, convo.id);
  res.json({ conversation: db.prepare('SELECT * FROM conversations WHERE id = ?').get(convo.id) });
});

// ---- Workflows ----
app.get('/api/workflows', (req, res) => {
  const workflows = db.prepare('SELECT * FROM workflows WHERE org_id = ? ORDER BY id ASC').all(org.id);
  res.json({ workflows });
});

app.patch('/api/workflows/:id', (req, res) => {
  const wf = db.prepare('SELECT * FROM workflows WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!wf) return res.status(404).json({ error: 'not found' });
  if (typeof req.body.enabled === 'boolean') {
    db.prepare('UPDATE workflows SET enabled = ? WHERE id = ?').run(req.body.enabled ? 1 : 0, wf.id);
  }
  if (typeof req.body.message_template === 'string') {
    db.prepare('UPDATE workflows SET message_template = ? WHERE id = ?').run(req.body.message_template, wf.id);
  }
  res.json({ workflow: db.prepare('SELECT * FROM workflows WHERE id = ?').get(wf.id) });
});

// ---- Real Shopify webhook intake ----
app.post('/api/webhooks/shopify', async (req, res) => {
  const topic = req.headers['x-shopify-topic'];
  try {
    const payload = req.rawBody ? parseShopifyJsonSafe(req.rawBody) : req.body;
    await handleShopifyOrderEvent(org.id, topic, payload);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Interakt inbound webhook (replies and new messages from customers) ----
// Set this URL in Interakt dashboard > Settings > Developer Settings once this app is hosted.
// Interakt's actual payload shape may need a small field-name adjustment once you have a real
// account to test against; this handles the commonly documented shape.
app.post('/api/webhooks/interakt', (req, res) => {
  try {
    const event = req.body;
    const phone = event.customer?.phone_number || event.data?.customer?.phone_number || event.phone;
    const text =
      event.message?.message || event.data?.message?.message || event.text || '(no text)';
    const name = event.customer?.full_name || event.data?.customer?.full_name || 'Customer';

    if (!phone) {
      db.prepare('INSERT INTO events_log (org_id, kind, payload) VALUES (?, ?, ?)').run(
        org.id,
        'interakt:unrecognized',
        JSON.stringify(event)
      );
      return res.json({ ok: true, note: 'no phone found, logged raw event' });
    }

    const contact = upsertContact(org.id, { name, phone });
    const convo = upsertConversation(org.id, contact.id);
    logMessage(convo.id, 'in', text, false);
    db.prepare('INSERT INTO events_log (org_id, kind, payload) VALUES (?, ?, ?)').run(
      org.id,
      'interakt:inbound',
      JSON.stringify(event)
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---- Dev helper: simulate an inbound Interakt/WhatsApp reply ----
app.post('/api/dev/inbound', (req, res) => {
  const { phone, name, text } = req.body;
  if (!phone || !text) return res.status(400).json({ error: 'phone and text required' });
  const contact = upsertContact(org.id, { name: name || 'Customer', phone });
  const convo = upsertConversation(org.id, contact.id);
  logMessage(convo.id, 'in', text, false);
  res.json({ ok: true, contact, conversation: convo });
});

// ---- Dev helper: simulate a Shopify order event without a live store ----
app.post('/api/dev/shopify', async (req, res) => {
  const topic = req.body.topic || 'orders/create';
  const payload = req.body.payload;
  if (!payload) return res.status(400).json({ error: 'payload required' });
  try {
    const result = await handleShopifyOrderEvent(org.id, topic, payload);
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/dev/whatsapp-log', (req, res) => {
  res.json({ log: getMockSentLog() });
});

// ---- Connect Accounts (status only — no real OAuth yet) ----
app.get('/api/connect-status', (req, res) => {
  const freshOrg = getOrg();
  const isDemoDomain = freshOrg.shop_domain === 'demo-store.myshopify.com';
  res.json({
    shopify: {
      connected: !!freshOrg.shop_domain,
      shop_domain: freshOrg.shop_domain,
      webhook_url: `${req.protocol}://${req.get('host')}/api/webhooks/shopify`,
      note: !freshOrg.shop_domain
        ? 'Not connected.'
        : isDemoDomain
        ? 'Demo store connected (simulated). Enter your real store domain above to connect it.'
        : 'Real store connected — set up its webhooks to the URL below to receive live orders.',
    },
    whatsapp: {
      provider: process.env.INTERAKT_API_KEY ? 'interakt' : process.env.META_ACCESS_TOKEN ? 'meta' : 'mock',
      connected: !!(process.env.INTERAKT_API_KEY || process.env.META_ACCESS_TOKEN),
      note: process.env.INTERAKT_API_KEY
        ? 'Sending live via Interakt.'
        : process.env.META_ACCESS_TOKEN
        ? 'Sending live via Meta Graph API.'
        : 'Mock mode: messages are logged, not sent. Add an Interakt API key to go live.',
    },
  });
});

// ---- Reports ----
app.get('/api/reports/overview', (req, res) => {
  const messagesByDay = db
    .prepare(
      `SELECT date(created_at) AS day, SUM(CASE WHEN direction='out' THEN 1 ELSE 0 END) AS out_count,
              SUM(CASE WHEN direction='in' THEN 1 ELSE 0 END) AS in_count
       FROM messages
       JOIN conversations ON conversations.id = messages.conversation_id
       WHERE conversations.org_id = ?
       GROUP BY date(created_at) ORDER BY day ASC`
    )
    .all(org.id);

  const workflowPerformance = db
    .prepare('SELECT name, trigger, total_enrolled FROM workflows WHERE org_id = ? ORDER BY total_enrolled DESC')
    .all(org.id);

  const ordersByStatus = db
    .prepare('SELECT status, COUNT(*) AS c FROM orders WHERE org_id = ? GROUP BY status')
    .all(org.id);

  res.json({ messagesByDay, workflowPerformance, ordersByStatus });
});

// ---- AI Agent (demo mode: answers from order/contact data, no external LLM call) ----
app.post('/api/ai-agent/ask', (req, res) => {
  const question = String(req.body.question || '').trim();
  if (!question) return res.status(400).json({ error: 'question required' });
  const q = question.toLowerCase();

  const orderMatch = q.match(/#?(\d{3,})/);
  if (orderMatch) {
    const order = db
      .prepare(
        `SELECT orders.*, contacts.name AS contact_name FROM orders
         JOIN contacts ON contacts.id = orders.contact_id
         WHERE orders.org_id = ? AND orders.order_number LIKE ?`
      )
      .get(org.id, `%${orderMatch[1]}%`);
    if (order) {
      return res.json({
        answer: `Order ${order.order_number} for ${order.contact_name} is currently "${order.status}". Total: Rs. ${order.total_price}. COD risk score: ${order.cod_risk_score}/100.`,
      });
    }
    return res.json({ answer: `I could not find an order matching ${orderMatch[0]}.` });
  }
  if (q.includes('rto') || q.includes('return') || q.includes('cancel')) {
    const cancelledCount = db
      .prepare("SELECT COUNT(*) AS c FROM orders WHERE org_id = ? AND status = 'cancelled'")
      .get(org.id).c;
    const total = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE org_id = ?').get(org.id).c;
    return res.json({
      answer: `You have ${cancelledCount} cancelled/RTO orders out of ${total} total (${total ? Math.round((cancelledCount / total) * 100) : 0}% RTO rate). High COD-risk orders are automatically followed up via WhatsApp before cancellation.`,
    });
  }
  if (q.includes('cod') || q.includes('risk')) {
    const codAtRisk = db
      .prepare("SELECT COUNT(*) AS c FROM orders WHERE org_id = ? AND cod_risk_score >= 70")
      .get(org.id).c;
    return res.json({
      answer: `${codAtRisk} orders currently score 70+ on COD risk. These automatically get a WhatsApp confirmation workflow to reduce the chance of a returned shipment.`,
    });
  }
  return res.json({
    answer:
      "I'm a demo AI agent for OrderGuard. Ask me about a specific order (e.g. \"status of #1042\"), COD risk, or RTO rate — I answer from your live order data.",
  });
});

// ---- Shipments / courier RTO tracking (mock courier data) ----
app.get('/api/shipments', (req, res) => {
  const shipments = db
    .prepare(
      `SELECT shipments.*, orders.order_number, contacts.name AS contact_name
       FROM shipments
       JOIN orders ON orders.id = shipments.order_id
       JOIN contacts ON contacts.id = orders.contact_id
       WHERE shipments.org_id = ? ORDER BY shipments.updated_at DESC`
    )
    .all(org.id);
  res.json({ shipments });
});

// ---- Tickets ----
app.get('/api/tickets', (req, res) => {
  const tickets = db
    .prepare(
      `SELECT tickets.*, contacts.name AS contact_name, orders.order_number
       FROM tickets
       LEFT JOIN contacts ON contacts.id = tickets.contact_id
       LEFT JOIN orders ON orders.id = tickets.order_id
       WHERE tickets.org_id = ? ORDER BY tickets.updated_at DESC`
    )
    .all(org.id);
  res.json({ tickets });
});

app.patch('/api/tickets/:id', (req, res) => {
  const ticket = db.prepare('SELECT * FROM tickets WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!ticket) return res.status(404).json({ error: 'not found' });
  if (typeof req.body.status === 'string') {
    db.prepare("UPDATE tickets SET status = ?, updated_at = datetime('now') WHERE id = ?").run(
      req.body.status,
      ticket.id
    );
  }
  res.json({ ticket: db.prepare('SELECT * FROM tickets WHERE id = ?').get(ticket.id) });
});

// ---- Team members ----
app.get('/api/team', (req, res) => {
  const members = db.prepare('SELECT * FROM team_members WHERE org_id = ? ORDER BY id ASC').all(org.id);
  res.json({ members });
});

app.post('/api/team', (req, res) => {
  const { name, email, role } = req.body;
  if (!name || !email) return res.status(400).json({ error: 'name and email required' });
  const info = db
    .prepare("INSERT INTO team_members (org_id, name, email, role, status) VALUES (?, ?, ?, ?, 'invited')")
    .run(org.id, name, email, role || 'agent');
  res.json({ member: db.prepare('SELECT * FROM team_members WHERE id = ?').get(info.lastInsertRowid) });
});

// ---- Broadcasts ----
app.get('/api/broadcasts', (req, res) => {
  const broadcasts = db.prepare('SELECT * FROM broadcasts WHERE org_id = ? ORDER BY id DESC').all(org.id);
  res.json({ broadcasts });
});

app.post('/api/broadcasts', (req, res) => {
  const { name, message_template, audience } = req.body;
  if (!name || !message_template) return res.status(400).json({ error: 'name and message_template required' });
  const info = db
    .prepare('INSERT INTO broadcasts (org_id, name, message_template, audience) VALUES (?, ?, ?, ?)')
    .run(org.id, name, message_template, audience || 'all');
  res.json({ broadcast: db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(info.lastInsertRowid) });
});

app.post('/api/broadcasts/:id/send', async (req, res) => {
  const broadcast = db.prepare('SELECT * FROM broadcasts WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!broadcast) return res.status(404).json({ error: 'not found' });
  if (broadcast.status === 'sent') return res.status(400).json({ error: 'already sent' });

  let recipients;
  if (broadcast.audience === 'cod_risk') {
    recipients = db
      .prepare(
        `SELECT DISTINCT contacts.* FROM contacts
         JOIN orders ON orders.contact_id = contacts.id
         WHERE contacts.org_id = ? AND orders.cod_risk_score >= 70`
      )
      .all(org.id);
  } else if (broadcast.audience === 'cancelled') {
    recipients = db
      .prepare(
        `SELECT DISTINCT contacts.* FROM contacts
         JOIN orders ON orders.contact_id = contacts.id
         WHERE contacts.org_id = ? AND orders.status = 'cancelled'`
      )
      .all(org.id);
  } else {
    recipients = db.prepare('SELECT * FROM contacts WHERE org_id = ?').all(org.id);
  }

  for (const contact of recipients) {
    const body = broadcast.message_template.replace(/\{\{name\}\}/g, contact.name || 'there');
    await sendWhatsAppMessage(contact.phone, body);
    const convo = upsertConversation(org.id, contact.id);
    logMessage(convo.id, 'out', body, true);
  }

  db.prepare(
    "UPDATE broadcasts SET status = 'sent', recipient_count = ?, sent_at = datetime('now') WHERE id = ?"
  ).run(recipients.length, broadcast.id);
  res.json({ ok: true, recipientCount: recipients.length });
});

app.use((req, res) => res.status(404).json({ error: 'not found' }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`OrderGuard server listening on :${port}`));

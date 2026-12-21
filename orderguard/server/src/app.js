import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, ensureDemoOrg } from './db.js';
import { seedDefaultWorkflows, logMessage, upsertContact, upsertConversation } from './workflows.js';
import { handleShopifyOrderEvent } from './shopify.js';
import { getMockSentLog } from './whatsapp.js';
import { seedDemoData } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json());

const org = ensureDemoOrg();
seedDefaultWorkflows(org.id);
await seedDemoData(org.id);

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

  res.json({
    org: { name: org.name, plan: org.plan, shop_domain: org.shop_domain },
    stats: { totalRevenue, codAtRisk, cancelledCount, totalOrders, rtoRate },
  });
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

app.post('/api/conversations/:id/messages', (req, res) => {
  const convo = db.prepare('SELECT * FROM conversations WHERE id = ? AND org_id = ?').get(req.params.id, org.id);
  if (!convo) return res.status(404).json({ error: 'not found' });
  const body = String(req.body.body || '').trim();
  if (!body) return res.status(400).json({ error: 'body required' });
  logMessage(convo.id, 'out', body, false);
  db.prepare("UPDATE conversations SET updated_at = datetime('now') WHERE id = ?").run(convo.id);
  res.json({ ok: true });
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
    await handleShopifyOrderEvent(org.id, topic, req.body);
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
  res.json({
    shopify: {
      connected: !!org.shop_domain,
      shop_domain: org.shop_domain,
      note: org.shop_domain
        ? 'Demo store connected (simulated). Connect a real store to replace this with live orders.'
        : 'Not connected.',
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

app.use((req, res) => res.status(404).json({ error: 'not found' }));

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`OrderGuard server listening on :${port}`));

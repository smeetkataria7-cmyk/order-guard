import { db } from './db.js';
import { sendWhatsAppMessage } from './whatsapp.js';

const DEFAULT_WORKFLOWS = [
  {
    name: 'Order Confirmation',
    trigger: 'order_placed',
    message_template:
      'Hi {{name}}, your order {{order_number}} ({{total_price}}) is confirmed. Reply YES to confirm delivery, or EDIT to change your address.',
  },
  {
    name: 'Address Confirmed',
    trigger: 'address_confirmed',
    message_template: 'Thanks {{name}}, your address is confirmed for order {{order_number}}. We will ship soon.',
  },
  {
    name: 'COD Risk Follow-up',
    trigger: 'cod_risk_high',
    message_template:
      'Hi {{name}}, we want to make sure order {{order_number}} reaches you. Reply CONFIRM to avoid cancellation, or let us know if you would like to switch to prepaid for a discount.',
  },
  {
    name: 'Fulfillment Notice',
    trigger: 'fulfillment_created',
    message_template: 'Good news {{name}}! Order {{order_number}} has shipped and is on its way.',
  },
  {
    name: 'Cart Abandonment Recovery',
    trigger: 'cart_abandoned',
    message_template: 'Hi {{name}}, you left items in your cart. Complete your order now before they sell out!',
  },
  {
    name: 'Order Cancelled',
    trigger: 'order_cancelled',
    message_template: 'Hi {{name}}, order {{order_number}} has been cancelled. Reply if this was a mistake.',
  },
];

export function seedDefaultWorkflows(orgId) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM workflows WHERE org_id = ?').get(orgId).c;
  if (count > 0) return;
  const insert = db.prepare(
    'INSERT INTO workflows (org_id, name, trigger, message_template) VALUES (?, ?, ?, ?)'
  );
  for (const wf of DEFAULT_WORKFLOWS) {
    insert.run(orgId, wf.name, wf.trigger, wf.message_template);
  }
}

function renderTemplate(template, vars) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => (vars[key] !== undefined ? String(vars[key]) : ''));
}

function upsertContact(orgId, { name, phone, email, shopifyCustomerId }) {
  const existing = db.prepare('SELECT * FROM contacts WHERE org_id = ? AND phone = ?').get(orgId, phone);
  if (existing) return existing;
  const info = db.prepare(
    'INSERT INTO contacts (org_id, name, phone, email, shopify_customer_id) VALUES (?, ?, ?, ?, ?)'
  ).run(orgId, name, phone, email || null, shopifyCustomerId || null);
  return db.prepare('SELECT * FROM contacts WHERE id = ?').get(info.lastInsertRowid);
}

function upsertConversation(orgId, contactId, channel = 'whatsapp') {
  const existing = db
    .prepare('SELECT * FROM conversations WHERE org_id = ? AND contact_id = ? AND channel = ?')
    .get(orgId, contactId, channel);
  if (existing) {
    db.prepare("UPDATE conversations SET updated_at = datetime('now'), unread = 1 WHERE id = ?").run(existing.id);
    return existing;
  }
  const info = db
    .prepare('INSERT INTO conversations (org_id, contact_id, channel) VALUES (?, ?, ?)')
    .run(orgId, contactId, channel);
  return db.prepare('SELECT * FROM conversations WHERE id = ?').get(info.lastInsertRowid);
}

function logMessage(conversationId, direction, body, auto = false) {
  db.prepare('INSERT INTO messages (conversation_id, direction, body, auto) VALUES (?, ?, ?, ?)').run(
    conversationId,
    direction,
    body,
    auto ? 1 : 0
  );
}

// Simple RTO risk heuristic: COD orders over a value threshold, or orders with
// no prior confirmed order from this contact, score higher.
export function computeCodRiskScore({ paymentMethod, totalPrice, priorConfirmedOrders }) {
  let score = 0;
  if (paymentMethod === 'cod') score += 50;
  if (totalPrice > 2000) score += 20;
  if (priorConfirmedOrders === 0) score += 30;
  return Math.min(score, 100);
}

export async function runWorkflowsForTrigger(orgId, trigger, order, contact) {
  const workflows = db
    .prepare('SELECT * FROM workflows WHERE org_id = ? AND trigger = ? AND enabled = 1')
    .all(orgId, trigger);

  for (const wf of workflows) {
    const conversation = upsertConversation(orgId, contact.id);
    const body = renderTemplate(wf.message_template, {
      name: contact.name || 'there',
      order_number: order.order_number,
      total_price: order.total_price != null ? `Rs. ${order.total_price}` : '',
    });
    await sendWhatsAppMessage(contact.phone, body);
    logMessage(conversation.id, 'out', body, true);
    db.prepare('UPDATE workflows SET total_enrolled = total_enrolled + 1 WHERE id = ?').run(wf.id);
  }
}

export { upsertContact, upsertConversation, logMessage };

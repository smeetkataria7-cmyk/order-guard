import { db } from './db.js';
import { handleShopifyOrderEvent } from './shopify.js';

// Seeds realistic demo data so the app looks populated for a walkthrough,
// without needing any live Shopify, Interakt, or courier credentials.
// Orders are backdated across the last 7 days so Reports shows a real trend.
const DEMO_ORDERS = [
  { id: 9001, name: '#1042', customer: 'Priya Sharma', phone: '+919812345001', total: 1899, payment: 'cod', topic: 'orders/create', daysAgo: 6 },
  { id: 9002, name: '#1043', customer: 'Arjun Mehta', phone: '+919812345002', total: 3499, payment: 'cod', topic: 'orders/create', daysAgo: 5 },
  { id: 9003, name: '#1044', customer: 'Sneha Rao', phone: '+919812345003', total: 899, payment: 'prepaid', topic: 'orders/create', daysAgo: 4 },
  { id: 9004, name: '#1045', customer: 'Karan Verma', phone: '+919812345004', total: 2650, payment: 'cod', topic: 'orders/create', daysAgo: 3 },
  { id: 9005, name: '#1038', customer: 'Anita Desai', phone: '+919812345005', total: 1200, payment: 'cod', topic: 'orders/cancelled', daysAgo: 2 },
  { id: 9006, name: '#1030', customer: 'Rahul Nair', phone: '+919812345006', total: 2100, payment: 'prepaid', topic: 'orders/fulfilled', daysAgo: 1 },
  { id: 9007, name: '#1050', customer: 'Meera Iyer', phone: '+919812345007', total: 4200, payment: 'cod', topic: 'orders/create', daysAgo: 0 },
  { id: 9008, name: '#1051', customer: 'Vikram Shah', phone: '+919812345008', total: 1599, payment: 'cod', topic: 'orders/create', daysAgo: 0 },
];

const COURIERS = ['Delhivery', 'Bluedart', 'Ecom Express', 'Shadowfax'];
const SHIPMENT_STATUSES = [
  'pending_pickup',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'delivered',
  'rto_initiated',
];

function backdate(table, idColumn, id, daysAgo, column = 'created_at') {
  if (!daysAgo) return;
  db.prepare(`UPDATE ${table} SET ${column} = datetime('now', ?) WHERE ${idColumn} = ?`).run(
    `-${daysAgo} days`,
    id
  );
}

export async function seedDemoData(orgId) {
  const already = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE org_id = ?').get(orgId).c;
  if (already > 0) return;

  const { upsertContact, upsertConversation, logMessage } = await import('./workflows.js');

  for (const o of DEMO_ORDERS) {
    const payload = {
      id: o.id,
      name: o.name,
      phone: o.phone,
      total_price: o.total,
      financial_status: o.payment === 'cod' ? 'pending' : 'paid',
      payment_gateway_names: [o.payment],
      customer: { first_name: o.customer.split(' ')[0], phone: o.phone },
    };
    await handleShopifyOrderEvent(orgId, o.topic, payload);

    const order = db.prepare('SELECT * FROM orders WHERE org_id = ? AND shopify_order_id = ?').get(orgId, String(o.id));
    backdate('orders', 'id', order.id, o.daysAgo);

    const convo = db
      .prepare('SELECT * FROM conversations WHERE org_id = ? AND contact_id = ?')
      .get(orgId, order.contact_id);
    if (convo) {
      backdate('conversations', 'id', convo.id, o.daysAgo, 'updated_at');
      backdate('messages', 'conversation_id', convo.id, o.daysAgo);
    }

    // Attach a mock courier shipment for non-cancelled orders.
    if (order.status !== 'cancelled') {
      const courier = COURIERS[order.id % COURIERS.length];
      const status =
        order.status === 'fulfilled'
          ? 'delivered'
          : SHIPMENT_STATUSES[order.id % SHIPMENT_STATUSES.length];
      db.prepare(
        `INSERT INTO shipments (org_id, order_id, courier, awb_number, status, last_update)
         VALUES (?, ?, ?, ?, ?, datetime('now', ?))`
      ).run(orgId, order.id, courier, `AWB${100000 + order.id}`, status, `-${o.daysAgo} days`);
    } else {
      db.prepare(
        `INSERT INTO shipments (org_id, order_id, courier, awb_number, status, last_update)
         VALUES (?, ?, ?, ?, 'rto_delivered', datetime('now', ?))`
      ).run(orgId, order.id, 'Delhivery', `AWB${100000 + order.id}`, `-${o.daysAgo} days`);
    }
  }

  // A couple of manual customer replies, so the inbox doesn't look one-sided.
  const replies = [
    { phone: '+919812345001', text: 'Yes please confirm, I will be home', daysAgo: 6 },
    { phone: '+919812345004', text: 'Can I change delivery address?', daysAgo: 3 },
    { phone: '+919812345007', text: 'When will this be delivered?', daysAgo: 0 },
  ];
  for (const r of replies) {
    const contact = upsertContact(orgId, { name: null, phone: r.phone });
    const convo = upsertConversation(orgId, contact.id);
    logMessage(convo.id, 'in', r.text, false);
  }

  // Team members
  const TEAM = [
    { name: 'Dhruv', email: 'dhruv@vaelocreative.com', role: 'owner' },
    { name: 'Smeet', email: 'hello@vaelocreative.com', role: 'admin' },
    { name: 'Support Agent', email: 'support@vaelocreative.com', role: 'agent' },
  ];
  for (const m of TEAM) {
    db.prepare('INSERT INTO team_members (org_id, name, email, role, status) VALUES (?, ?, ?, ?, ?)').run(
      orgId,
      m.name,
      m.email,
      m.role,
      'active'
    );
  }

  // Tickets (support cases tied to a couple of orders)
  const highRiskOrder = db
    .prepare("SELECT * FROM orders WHERE org_id = ? AND cod_risk_score >= 70 ORDER BY cod_risk_score DESC LIMIT 1")
    .get(orgId);
  const cancelledOrder = db.prepare("SELECT * FROM orders WHERE org_id = ? AND status = 'cancelled' LIMIT 1").get(orgId);
  if (highRiskOrder) {
    db.prepare(
      `INSERT INTO tickets (org_id, contact_id, order_id, subject, status, priority, assignee)
       VALUES (?, ?, ?, ?, 'open', 'high', 'Support Agent')`
    ).run(orgId, highRiskOrder.contact_id, highRiskOrder.id, `Confirm delivery address for ${highRiskOrder.order_number}`);
  }
  if (cancelledOrder) {
    db.prepare(
      `INSERT INTO tickets (org_id, contact_id, order_id, subject, status, priority, assignee)
       VALUES (?, ?, ?, ?, 'pending', 'normal', 'Smeet')`
    ).run(orgId, cancelledOrder.contact_id, cancelledOrder.id, `Cancellation follow-up for ${cancelledOrder.order_number}`);
  }

  // A draft broadcast, ready to send in the demo
  db.prepare(
    `INSERT INTO broadcasts (org_id, name, message_template, audience, status)
     VALUES (?, 'Year-end COD confirmation push', 'Hi {{name}}, please confirm your upcoming delivery so we can ship it without delay. Reply YES to confirm.', 'cod_risk', 'draft')`
  ).run(orgId);
}

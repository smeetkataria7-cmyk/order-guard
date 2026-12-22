import { db } from './db.js';
import { upsertContact, runWorkflowsForTrigger, computeCodRiskScore } from './workflows.js';

// Normalizes a Shopify order webhook payload (or our /api/dev/shopify simulated one)
// into { contact, order } and runs the matching workflow triggers.
export async function handleShopifyOrderEvent(orgId, topic, payload) {
  const phone = payload.phone || payload.customer?.phone || payload.shipping_address?.phone;
  if (!phone) throw new Error('order payload missing a phone number');

  const name =
    payload.customer?.first_name ||
    payload.shipping_address?.name ||
    'Customer';
  const contact = upsertContact(orgId, {
    name,
    phone,
    email: payload.email || payload.customer?.email,
    shopifyCustomerId: payload.customer?.id ? String(payload.customer.id) : null,
  });

  const paymentMethod = (payload.payment_gateway_names?.[0] || payload.gateway || '').toLowerCase().includes('cod')
    ? 'cod'
    : payload.financial_status === 'pending'
    ? 'cod'
    : 'prepaid';

  const priorConfirmedOrders = db
    .prepare("SELECT COUNT(*) AS c FROM orders WHERE org_id = ? AND contact_id = ? AND status = 'confirmed'")
    .get(orgId, contact.id).c;

  const totalPrice = Number(payload.total_price || payload.current_total_price || 0);
  const codRiskScore = computeCodRiskScore({ paymentMethod, totalPrice, priorConfirmedOrders });

  let order = db
    .prepare('SELECT * FROM orders WHERE org_id = ? AND shopify_order_id = ?')
    .get(orgId, String(payload.id || payload.order_id || ''));

  const statusForTopic = {
    'orders/create': 'placed',
    'orders/cancelled': 'cancelled',
    'orders/fulfilled': 'fulfilled',
    'fulfillments/create': 'fulfilled',
  }[topic] || 'placed';

  if (order) {
    db.prepare("UPDATE orders SET status = ?, cod_risk_score = ?, updated_at = datetime('now') WHERE id = ?").run(
      statusForTopic,
      codRiskScore,
      order.id
    );
    order = db.prepare('SELECT * FROM orders WHERE id = ?').get(order.id);
  } else {
    const info = db
      .prepare(
        `INSERT INTO orders (org_id, contact_id, shopify_order_id, order_number, status, cod_risk_score, total_price, address)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orgId,
        contact.id,
        String(payload.id || payload.order_id || ''),
        payload.name || payload.order_number || `#${payload.id || ''}`,
        statusForTopic,
        codRiskScore,
        totalPrice,
        JSON.stringify(payload.shipping_address || {})
      );
    order = db.prepare('SELECT * FROM orders WHERE id = ?').get(info.lastInsertRowid);
  }

  db.prepare('INSERT INTO events_log (org_id, kind, payload) VALUES (?, ?, ?)').run(
    orgId,
    `shopify:${topic}`,
    JSON.stringify(payload)
  );

  const triggerMap = {
    'orders/create': 'order_placed',
    'orders/cancelled': 'order_cancelled',
    'orders/fulfilled': 'fulfillment_created',
    'fulfillments/create': 'fulfillment_created',
    'checkouts/create': 'cart_abandoned',
  };
  const trigger = triggerMap[topic];
  if (trigger && claimWorkflowTrigger(orgId, order.id, trigger)) {
    await runWorkflowsForTrigger(orgId, trigger, order, contact);
  }
  if (trigger === 'order_placed' && codRiskScore >= 70 && claimWorkflowTrigger(orgId, order.id, 'cod_risk_high')) {
    await runWorkflowsForTrigger(orgId, 'cod_risk_high', order, contact);
  }

  return { contact, order, codRiskScore };
}

// Returns true the first time this (order, trigger) pair is seen, and false
// on any repeat — so a retried Shopify webhook delivery can't fire the same
// WhatsApp workflow message twice for the same order.
function claimWorkflowTrigger(orgId, orderId, trigger) {
  try {
    db.prepare('INSERT INTO workflow_runs (org_id, order_id, trigger) VALUES (?, ?, ?)').run(orgId, orderId, trigger);
    return true;
  } catch (err) {
    return false;
  }
}

import { db } from './db.js';
import { handleShopifyOrderEvent } from './shopify.js';

// Seeds realistic demo data so the app looks populated for a walkthrough,
// without needing any live Shopify or WhatsApp credentials.
const DEMO_ORDERS = [
  { id: 9001, name: '#1042', customer: 'Priya Sharma', phone: '+919812345001', total: 1899, payment: 'cod', topic: 'orders/create' },
  { id: 9002, name: '#1043', customer: 'Arjun Mehta', phone: '+919812345002', total: 3499, payment: 'cod', topic: 'orders/create' },
  { id: 9003, name: '#1044', customer: 'Sneha Rao', phone: '+919812345003', total: 899, payment: 'prepaid', topic: 'orders/create' },
  { id: 9004, name: '#1045', customer: 'Karan Verma', phone: '+919812345004', total: 2650, payment: 'cod', topic: 'orders/create' },
  { id: 9005, name: '#1038', customer: 'Anita Desai', phone: '+919812345005', total: 1200, payment: 'cod', topic: 'orders/cancelled' },
  { id: 9006, name: '#1030', customer: 'Rahul Nair', phone: '+919812345006', total: 2100, payment: 'prepaid', topic: 'orders/fulfilled' },
];

export async function seedDemoData(orgId) {
  const already = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE org_id = ?').get(orgId).c;
  if (already > 0) return;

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
  }

  // A couple of manual customer replies, so the inbox doesn't look one-sided.
  const replies = [
    { phone: '+919812345001', text: 'Yes please confirm, I will be home' },
    { phone: '+919812345004', text: 'Can I change delivery address?' },
  ];
  const { upsertContact, upsertConversation, logMessage } = await import('./workflows.js');
  for (const r of replies) {
    const contact = upsertContact(orgId, { name: null, phone: r.phone });
    const convo = upsertConversation(orgId, contact.id);
    logMessage(convo.id, 'in', r.text, false);
  }
}

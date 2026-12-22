-- OrderGuard schema (SQLite). Idempotent, runs on boot.

CREATE TABLE IF NOT EXISTS orgs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  shop_domain TEXT UNIQUE,
  wa_phone_number_id TEXT,
  plan TEXT NOT NULL DEFAULT 'pro',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT,
  phone TEXT,
  email TEXT,
  shopify_customer_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(org_id, phone)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  contact_id INTEGER REFERENCES contacts(id),
  shopify_order_id TEXT,
  order_number TEXT,
  status TEXT NOT NULL DEFAULT 'placed', -- placed | confirmed | address_edit_requested | fulfilled | cancelled | cod_risk
  cod_risk_score INTEGER DEFAULT 0, -- 0-100, higher = more likely RTO
  total_price REAL,
  address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  contact_id INTEGER NOT NULL REFERENCES contacts(id),
  channel TEXT NOT NULL DEFAULT 'whatsapp',
  status TEXT NOT NULL DEFAULT 'open', -- open | pending | closed
  assignee TEXT,
  unread INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(org_id, contact_id, channel)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  direction TEXT NOT NULL, -- in | out
  body TEXT NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  trigger TEXT NOT NULL, -- order_placed | order_cancelled | cart_abandoned | fulfillment_created | cod_risk_high
  enabled INTEGER NOT NULL DEFAULT 1,
  message_template TEXT NOT NULL,
  total_enrolled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS events_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  kind TEXT NOT NULL,
  payload TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS team_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  email TEXT,
  role TEXT NOT NULL DEFAULT 'agent', -- owner | admin | agent
  status TEXT NOT NULL DEFAULT 'active', -- active | invited
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  contact_id INTEGER REFERENCES contacts(id),
  order_id INTEGER REFERENCES orders(id),
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | pending | resolved
  priority TEXT NOT NULL DEFAULT 'normal', -- low | normal | high
  assignee TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  message_template TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all', -- all | cod_risk | cancelled
  status TEXT NOT NULL DEFAULT 'draft', -- draft | sent
  recipient_count INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  courier TEXT NOT NULL DEFAULT 'Delhivery',
  awb_number TEXT,
  status TEXT NOT NULL DEFAULT 'pending_pickup',
  -- pending_pickup | in_transit | out_for_delivery | delivered | rto_initiated | rto_delivered
  last_update TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Guards against a workflow firing twice for the same order (e.g. Shopify
-- retrying a webhook delivery that was slow to acknowledge).
CREATE TABLE IF NOT EXISTS workflow_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  trigger TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(org_id, order_id, trigger)
);

import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DATABASE_FILE || path.join(__dirname, '..', 'db', 'orderguard.sqlite');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
db.exec(schema);

export function ensureDemoOrg() {
  const existing = db.prepare('SELECT * FROM orgs WHERE shop_domain = ?').get('demo-store.myshopify.com');
  if (existing) return existing;
  const info = db.prepare(
    'INSERT INTO orgs (name, shop_domain, wa_phone_number_id, plan) VALUES (?, ?, ?, ?)'
  ).run('Demo Store', 'demo-store.myshopify.com', null, 'pro');
  return db.prepare('SELECT * FROM orgs WHERE id = ?').get(info.lastInsertRowid);
}

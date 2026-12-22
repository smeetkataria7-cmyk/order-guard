import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.DATABASE_FILE || path.join(__dirname, '..', 'db', 'orderguard.sqlite');

const raw = new DatabaseSync(dbPath);
raw.exec('PRAGMA journal_mode = WAL');
raw.exec('PRAGMA foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, '..', 'db', 'schema.sql'), 'utf8');
raw.exec(schema);

// Thin wrapper so the rest of the app can keep using the better-sqlite3-style
// db.prepare(sql).get/all/run(...) API without further changes.
export const db = {
  prepare(sql) {
    const stmt = raw.prepare(sql);
    return {
      get: (...params) => stmt.get(...params),
      all: (...params) => stmt.all(...params),
      run: (...params) => stmt.run(...params),
    };
  },
  exec(sql) {
    return raw.exec(sql);
  },
};

// Single-tenant app: there is always exactly one org. Use whichever one
// already exists (even after its shop_domain has been changed to a real
// store) rather than looking it up by the placeholder domain, which would
// otherwise create a duplicate org on every restart once that domain changes.
export function ensureDemoOrg() {
  const existing = db.prepare('SELECT * FROM orgs ORDER BY id ASC LIMIT 1').get();
  if (existing) return existing;
  const info = db.prepare(
    'INSERT INTO orgs (name, shop_domain, wa_phone_number_id, plan) VALUES (?, ?, ?, ?)'
  ).run('Demo Store', 'demo-store.myshopify.com', null, 'pro');
  return db.prepare('SELECT * FROM orgs WHERE id = ?').get(info.lastInsertRowid);
}

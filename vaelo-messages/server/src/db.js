const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");

function makePool(url = process.env.DATABASE_URL) {
  if (!url) throw new Error("DATABASE_URL is not set");
  const useSsl = process.env.DATABASE_SSL === "true" || process.env.NODE_ENV === "production";
  return new Pool({ connectionString: url, ssl: useSsl ? { rejectUnauthorized: false } : false });
}

async function migrate(pool) {
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");
  await pool.query(sql);
}

module.exports = { makePool, migrate };

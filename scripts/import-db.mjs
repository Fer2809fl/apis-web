// Sube tu web.db ANTIGUA (database/web.db del servidor viejo) a PostgreSQL.
// Uso:  DATABASE_URL="postgresql://..." node scripts/import-db.mjs ruta/a/web.db
import fs from "node:fs";
import pg from "pg";

const file = process.argv[2];
const url = process.env.DATABASE_URL;
if (!file || !fs.existsSync(file)) { console.error("Uso: node scripts/import-db.mjs ruta/a/web.db"); process.exit(1); }
if (!url) { console.error("Falta DATABASE_URL"); process.exit(1); }

const ssl = /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false };
const pool = new pg.Pool({ connectionString: url, ssl });
await pool.query("CREATE TABLE IF NOT EXISTS asta_snapshot (id TEXT PRIMARY KEY, data BYTEA NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())");
const buf = fs.readFileSync(file);
await pool.query(
  "INSERT INTO asta_snapshot (id, data, updated_at) VALUES ('web', $1, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
  [buf],
);
console.log(`✅ Importado ${(buf.length / 1024).toFixed(0)} KB a PostgreSQL. Ya puedes iniciar la web.`);
await pool.end();

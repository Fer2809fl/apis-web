// Sube tu web.db ANTIGUA a Supabase (o cualquier PostgreSQL) para no perder usuarios/apps.
// Uso (desde la carpeta de la web):
//   node scripts/import-db.mjs ruta/a/web.db            → lee DATABASE_URL de tu .env
//   node scripts/import-db.mjs ruta/a/web.db --force    → sobrescribe aunque ya haya datos en Supabase
// ¿Dónde está el web.db?  En el bot:  database/web-backup/web.db  (HidenCloud → Administrador de archivos)
import "dotenv/config";
import fs from "node:fs";
import pg from "pg";

const file = process.argv[2];
const force = process.argv.includes("--force");
if (!file || !fs.existsSync(file)) { console.error("Uso: node scripts/import-db.mjs ruta/a/web.db [--force]"); process.exit(1); }

function normalizePgUrl(raw) {
  const u = (raw || "").trim().replace(/^["']|["']$/g, "");
  const m = u.match(/^(postgres(?:ql)?):\/\/([^:/?#@]+):(.*)@([^@/?#]+)(\/[^?#]*)?(\?.*)?$/s);
  if (!m) return u;
  const [, proto, user, passRaw, host, dbPath = "", query = ""] = m;
  let pass = passRaw.replace(/^\[(.*)\]$/s, "$1");
  if (!/%[0-9A-Fa-f]{2}/.test(pass)) pass = encodeURIComponent(pass);
  const q = query.replace(/([?&])sslmode=[^&]*&?/i, "$1").replace(/[?&]$/, "");
  return `${proto}://${user}:${pass}@${host}${dbPath}${q}`;
}

const url = normalizePgUrl(process.env.DATABASE_URL);
if (!url || /usuario:|YOUR-?PASSWORD|PROJECT-?REF|\[REGION\]|TU_?CADENA|TU_(REF|PASSWORD|REGION)/i.test(url)) {
  console.error("Falta DATABASE_URL real (cadena «Session pooler» de Supabase) en tu .env"); process.exit(1);
}

const buf = fs.readFileSync(file);
if (buf.length < 100 || buf.subarray(0, 15).toString("latin1") !== "SQLite format 3") {
  console.error("Ese archivo no es una base SQLite válida (web.db)."); process.exit(1);
}

const ssl = process.env.DATABASE_SSL === "false" || /localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false };
const pool = new pg.Pool({ connectionString: url, ssl, max: 1, connectionTimeoutMillis: 15000 });
try {
  await pool.query("CREATE TABLE IF NOT EXISTS asta_snapshot (id TEXT PRIMARY KEY, data BYTEA NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())");
  await pool.query("CREATE TABLE IF NOT EXISTS asta_snapshot_history (id SERIAL PRIMARY KEY, data BYTEA NOT NULL, created_at TIMESTAMPTZ DEFAULT now())");
  await pool.query("CREATE TABLE IF NOT EXISTS asta_uploads (path TEXT PRIMARY KEY, mime TEXT, size INTEGER, data BYTEA NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())");
  for (const t of ["asta_snapshot", "asta_snapshot_history", "asta_uploads"]) await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`).catch(() => {});

  const cur = await pool.query("SELECT length(data) AS n, updated_at FROM asta_snapshot WHERE id = 'web'");
  if (cur.rows[0] && !force) {
    console.error(`⛔ Supabase YA tiene una base de la web (${(cur.rows[0].n / 1024).toFixed(0)} KB, guardada ${cur.rows[0].updated_at.toISOString()}).`);
    console.error("   No la piso para no perder datos. Si de verdad quieres reemplazarla, repite el comando con --force.");
    process.exit(2);
  }
  if (cur.rows[0]) await pool.query("INSERT INTO asta_snapshot_history (data) SELECT data FROM asta_snapshot WHERE id = 'web'"); // copia de la anterior
  await pool.query(
    "INSERT INTO asta_snapshot (id, data, updated_at) VALUES ('web', $1, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
    [buf],
  );
  console.log(`✅ Importado ${(buf.length / 1024).toFixed(0)} KB a Supabase. Ya puedes iniciar la web.`);
} catch (e) {
  console.error("❌", e?.message || e);
  process.exitCode = 1;
} finally { await pool.end(); }

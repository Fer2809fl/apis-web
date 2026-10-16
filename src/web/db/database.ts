import fs from "node:fs";
import path from "node:path";
import initSqlJs,{ Database as SqlJsDatabase } from "sql.js";

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(process.cwd(), "database");
const DB_PATH = path.join(DATA_DIR, "web.db");
const RAW_PG_URL = (process.env.DATABASE_URL || "").trim();

/** Arregla errores típicos al pegar la cadena de Supabase:
 *  · deja los corchetes de "[YOUR-PASSWORD]" → los quita
 *  · contraseña con caracteres raros (@ # / ? : espacio…) → la codifica sola */
export function normalizePgUrl(raw: string): string {
  const u = (raw || "").trim().replace(/^["']|["']$/g, "");
  const m = u.match(/^(postgres(?:ql)?):\/\/([^:/?#@]+):(.*)@([^@/?#]+)(\/[^?#]*)?(\?.*)?$/s);
  if (!m) return u;
  const [, proto, user, passRaw, host, dbPath = "", query = ""] = m;
  let pass = passRaw.replace(/^\[(.*)\]$/s, "$1");
  // Normaliza contraseñas con caracteres reservados sin duplicar escapes ya existentes.
  try {
    pass = encodeURIComponent(decodeURIComponent(pass));
  } catch {
    pass = encodeURIComponent(pass.replace(/%(?![0-9A-Fa-f]{2})/g, "%25"));
  }
  // El SSL lo configura el Pool (rejectUnauthorized:false); un ?sslmode=require en la URL lo pisaría y fallaría con el certificado de Supabase.
  const q = query.replace(/([?&])sslmode=[^&]*&?/i, "$1").replace(/[?&]$/, "");
  return `${proto}://${user}:${pass}@${host}${dbPath}${q}`;
}
const PG_NORMALIZED = normalizePgUrl(RAW_PG_URL);
const PG_URL = /(^|\/\/)(usuario:|[^/]+@host(?::|\/|$))|TU_?CADENA|tu_?contrase|YOUR-?PASSWORD|PROJECT-?REF|\[REGION\]|TU_(REF|PASSWORD|REGION)/i.test(PG_NORMALIZED) ? "" : PG_NORMALIZED;
/** Dice EXACTAMENTE qué parte de DATABASE_URL sigue siendo un texto de ejemplo. */
const PG_PLACEHOLDER_WHY = (() => {
  if (!RAW_PG_URL) return "DATABASE_URL no está definida o está vacía en las variables del hosting.";
  if (PG_URL) return "";
  if (/YOUR-?PASSWORD|tu_?contrase|TU_PASSWORD/i.test(PG_NORMALIZED)) return "La CONTRASEÑA de DATABASE_URL sigue siendo el texto de ejemplo [YOUR-PASSWORD]. Cámbiala por la contraseña real de tu base de datos (Supabase → Project Settings → Database → Reset database password).";
  if (/PROJECT-?REF|TU_REF/i.test(PG_NORMALIZED)) return "El usuario/proyecto de DATABASE_URL sigue siendo el texto de ejemplo (PROJECT-REF). Copia la cadena completa de Supabase → Connect → Session pooler.";
  if (/\[REGION\]|TU_REGION/i.test(PG_NORMALIZED)) return "La REGIÓN de DATABASE_URL sigue siendo el texto de ejemplo. Copia la cadena completa de Supabase → Connect → Session pooler.";
  return "DATABASE_URL contiene un valor de ejemplo. Copia la cadena real de Supabase → Connect → Session pooler.";
})();
const PG_HOST = (() => { try { return new URL(PG_URL).hostname; } catch { return ""; } })();
const IS_SUPABASE = /supabase\.(co|com)$/i.test(PG_HOST);
const IS_SUPABASE_DIRECT = /^db\.[a-z0-9]+\.supabase\.co$/i.test(PG_HOST);

/** Traduce los errores de conexión más comunes de Supabase a un consejo claro. */
function pgHint(e: any): string {
  const msg = String(e?.message || e || "");
  const code = String(e?.code || "");
  if (IS_SUPABASE_DIRECT && /ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|ETIMEDOUT|ENOTFOUND|ECONNREFUSED/i.test(code + msg))
    return " → Estás usando la conexión DIRECTA de Supabase (solo IPv6) y tu hosting no la alcanza. Usa la cadena «Session pooler» (host aws-…pooler.supabase.com, puerto 5432, usuario postgres.TU_REF).";
  if (/Tenant or user not found/i.test(msg))
    return " → Con el pooler de Supabase el usuario debe ser postgres.TU_REF (no solo «postgres») y el host/región deben ser los de tu panel (Connect → Session pooler).";
  if (/password authentication failed/i.test(msg))
    return " → Contraseña incorrecta. En Supabase: Project Settings → Database → Reset database password, y pégala en DATABASE_URL.";
  if (/no pg_hba|SSL|certificate/i.test(msg))
    return " → Problema de SSL. Supabase usa SSL (ya activado). Si usas otro Postgres sin SSL pon DATABASE_SSL=false.";
  return "";
}
const IS_PROD = process.env.NODE_ENV === "production" || !!process.env.RENDER;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SQLITE_MAGIC = "SQLite format 3\u0000";
const isSqliteFile = (b: Buffer | null | undefined): b is Buffer =>
  !!b && b.length > 100 && b.subarray(0, 16).toString("latin1") === SQLITE_MAGIC;

/* ── Persistencia PERMANENTE en PostgreSQL ────────────────────────────────────
   La web trabaja con SQLite en memoria (sql.js) y toda la base se guarda como
   copia completa en PostgreSQL (tabla asta_snapshot). Garantías:
     · Las escrituras se vuelcan a Postgres en ~1,5 s (antes: 10 s).
     · Las operaciones críticas (registro, sub-bots, API keys, contraseñas…)
       esperan a que Postgres confirme antes de responder.
     · Si Postgres no responde al arrancar, la web NO arranca con una base
       vacía (antes lo hacía y luego sobrescribía tus datos con esa base vacía).
     · Copias de seguridad automáticas (asta_snapshot_history, 1 por hora, 12 últimas).
     · Al apagar (SIGTERM/SIGINT) se guarda todo antes de salir.
   ──────────────────────────────────────────────────────────────────────────── */
const PG_LOOKS_PLACEHOLDER = false;

let pgPool: any = null;
let pgPoolPromise: Promise<any> | null = null;

/** Pool de Postgres (con tablas creadas). null si no hay DATABASE_URL. */
export async function getPgPool(): Promise<any> {
  if (!PG_URL) return null;
  if (pgPool) return pgPool;
  if (!pgPoolPromise) {
    pgPoolPromise = (async () => {
      const pgMod: any = await import("pg");
      const Pool = (pgMod.default || pgMod).Pool;
      const needsSsl = !/localhost|127\.0\.0\.1/.test(PG_URL) && process.env.DATABASE_SSL !== "false";
      const pool = new Pool({
        connectionString: PG_URL,
        ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
        max: 4,
        connectionTimeoutMillis: 15_000,
        idleTimeoutMillis: 30_000,
        keepAlive: true,
      });
      // Sin este handler, una conexión inactiva cortada por el proveedor tumbaba todo el proceso.
      pool.on("error", (e: any) => console.error("[Web DB] Error en conexión inactiva de Postgres:", e?.message || e));
      try {
        await pool.query("CREATE TABLE IF NOT EXISTS asta_snapshot (id TEXT PRIMARY KEY, data BYTEA NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())");
        await pool.query("CREATE TABLE IF NOT EXISTS asta_snapshot_history (id SERIAL PRIMARY KEY, data BYTEA NOT NULL, created_at TIMESTAMPTZ DEFAULT now())");
        await pool.query("CREATE TABLE IF NOT EXISTS asta_uploads (path TEXT PRIMARY KEY, mime TEXT, size INTEGER, data BYTEA NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())");
        // SEGURIDAD (Supabase): las tablas del esquema public se exponen por la API REST con la clave anon.
        // Estas tablas guardan TODA la web (correos, hashes de contraseñas, API keys), así que se cierran con RLS
        // (sin políticas = nadie por la API). Esta conexión (rol postgres) sigue funcionando porque ignora RLS.
        for (const t of ["asta_snapshot", "asta_snapshot_history", "asta_uploads"]) {
          try { await pool.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`); } catch {}
        }
        try {
          await pool.query(`DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
              REVOKE ALL ON TABLE asta_snapshot, asta_snapshot_history, asta_uploads FROM anon;
            END IF;
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
              REVOKE ALL ON TABLE asta_snapshot, asta_snapshot_history, asta_uploads FROM authenticated;
            END IF;
          END $$;`);
        } catch {}
        if (IS_SUPABASE) console.log(`🟢 [Web DB] Conectado a Supabase (${PG_HOST})${IS_SUPABASE_DIRECT ? " — conexión directa; si falla en tu hosting usa el Session pooler" : ""}`);
      } catch (e: any) { try { await pool.end(); } catch {} if (e && typeof e.message === "string") e.message += pgHint(e); throw e; }
      pgPool = pool;
      return pool;
    })().catch((e) => { pgPoolPromise = null; throw e; });
  }
  return pgPoolPromise;
}

async function loadPgSnapshot(): Promise<Buffer | null> {
  const pool = await getPg();
  if (!pool) return null;
  const r = await pool.query("SELECT data FROM asta_snapshot WHERE id = 'web'");
  const buf = r.rows[0]?.data ? Buffer.from(r.rows[0].data) : null;
  if (buf && !isSqliteFile(buf)) {
    console.error("[Web DB] ⚠️ El snapshot principal está dañado. Probando copias de seguridad…");
    const h = await pool.query("SELECT data FROM asta_snapshot_history ORDER BY id DESC LIMIT 12");
    for (const row of h.rows) { const b = Buffer.from(row.data); if (isSqliteFile(b)) { console.warn("[Web DB] Restaurada desde copia de seguridad."); return b; } }
    throw new Error("Snapshot dañado y sin copias válidas");
  }
  return buf;
}
const getPg = getPgPool;

async function loadPgSnapshotWithRetry(): Promise<Buffer | null> {
  if (PG_LOOKS_PLACEHOLDER) {
    throw new Error("DATABASE_URL todavía tiene el valor de ejemplo (usuario@host/db). Pon tu cadena real de Supabase (Session pooler).");
  }
  let last: any;
  for (let i = 1; i <= 6; i++) {
    try { return await loadPgSnapshot(); }
    catch (e: any) {
      last = e;
      console.error(`[Web DB] No se pudo leer PostgreSQL (intento ${i}/6): ${e?.message || e}`);
      if (i < 6) await sleep(i * 2000);
    }
  }
  throw new Error(`No se pudo conectar a PostgreSQL: ${last?.message || last}. Revisa DATABASE_URL (y DATABASE_SSL=false si tu Postgres no usa SSL).${String(last?.message || "").includes("→") ? "" : pgHint(last)}`);
}

async function pushPgSnapshot(buf: Buffer): Promise<void> {
  const pool = await getPg();
  if (!pool) return;
  await pool.query(
    "INSERT INTO asta_snapshot (id, data, updated_at) VALUES ('web', $1, now()) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
    [buf],
  );
}

let lastBackupAt = 0;
async function backupIfDue(buf: Buffer): Promise<void> {
  if (!PG_URL || Date.now() - lastBackupAt < 60 * 60 * 1000) return;
  try {
    const pool = await getPg();
    await pool.query("INSERT INTO asta_snapshot_history (data) VALUES ($1)", [buf]);
    await pool.query("DELETE FROM asta_snapshot_history WHERE id NOT IN (SELECT id FROM asta_snapshot_history ORDER BY id DESC LIMIT 12)");
    lastBackupAt = Date.now();
  } catch (e: any) { console.error("[Web DB] No se pudo crear la copia de seguridad:", e?.message || e); }
}

let db: SqlJsDatabase | null = null;
let dbInit: Promise<SqlJsDatabase> | null = null;
/** Estado de la persistencia (lo muestra /health). */
export const dbStatus = { mode: PG_URL ? "postgres" : "local-only", ready: false, lastSaveAt: 0, lastError: "" };

/** Una sola inicialización aunque lleguen 20 peticiones a la vez (antes cada una creaba su propia base y se perdían escrituras). */
function getDb(): Promise<SqlJsDatabase> {
  if (db) return Promise.resolve(db);
  if (!dbInit) {
    dbInit = openDb().catch((e) => { dbInit = null; dbStatus.lastError = String(e?.message || e); console.error("❌ [Web DB]", e?.message || e); throw e; });
  }
  return dbInit;
}
export const initDatabase = getDb;

async function openDb(): Promise<SqlJsDatabase> {
  // En producción nunca arrancar en modo local silencioso: Render elimina el disco
  // en los deploys y eso podría hacer parecer que se perdió toda la base.
  if (IS_PROD && !PG_URL) {
    const reason = PG_PLACEHOLDER_WHY || "DATABASE_URL no está configurada.";
    throw new Error(`[Web DB] ${reason} Configura la cadena PostgreSQL de Supabase (preferiblemente Connect → Session pooler) en las variables del hosting.`);
  }
  const SQL = await initSqlJs();
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

  let initial: Buffer | null = null;
  if (PG_URL) {
    initial = await loadPgSnapshotWithRetry(); // si falla lanza error: NUNCA seguimos con una base vacía
    console.log(initial ? `🗄️  [Web DB] Restaurada desde PostgreSQL (${(initial.length / 1024).toFixed(0)} KB)` : "🗄️  [Web DB] PostgreSQL sin datos todavía: se creará la base nueva");
    if (initial) { lastBackupAt = 0; await backupIfDue(initial); }
  } else {
    console.warn(`⚠️  [Web DB] DATABASE_URL ${RAW_PG_URL ? "tiene el valor de ejemplo" : "no está definida"}: los datos se guardan SOLO en disco local (${DB_PATH}) y ${IS_PROD ? "SE PERDERÁN en cada reinicio/deploy de Render" : "esto vale para desarrollo"}.`);
  }
  if (!initial && fs.existsSync(DB_PATH)) {
    const local = fs.readFileSync(DB_PATH);
    if (isSqliteFile(local)) { initial = local; console.log("🗄️  [Web DB] Cargada desde archivo local" + (PG_URL ? " (se migrará a PostgreSQL)" : "")); }
  }
  const d = new SQL.Database(initial || undefined);
  db = d;
  applyPragmas(d);
  initSchema(d);
  dbStatus.ready = true;
  if (PG_URL) { dbDirty = true; void flushNow(); } // deja la copia de Postgres al día (migración / esquema nuevo)
  return d;
}

function applyPragmas(d: SqlJsDatabase): void {
  d.run("PRAGMA journal_mode=WAL");
  d.run("PRAGMA synchronous=NORMAL");
  d.run("PRAGMA foreign_keys=ON");
  d.run("PRAGMA cache_size=-8000");
}

function rowToObj(cols: string[], vals: any[]): any {
  return cols.reduce((obj: any, col: string, i: number) => { obj[col] = vals[i]; return obj; }, {});
}

function initSchema(database: SqlJsDatabase): void {
  database.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE,
      email TEXT UNIQUE,
      phone TEXT,
      password TEXT,
      google_id TEXT UNIQUE,
      github_id TEXT UNIQUE,
      avatar_url TEXT,
      created_at DATETIME DEFAULT (datetime('now')),
      is_admin INTEGER DEFAULT 0,
      is_verified INTEGER DEFAULT 0,
      is_vip INTEGER DEFAULT 0,
      vip_until DATETIME
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      expires DATETIME,
      data TEXT
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS subbots (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      session_id TEXT,
      phone_number TEXT,
      name TEXT DEFAULT 'Mi Sub-Bot',
      prefix TEXT DEFAULT '.',
      logo_url TEXT,
      is_linked INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS command_catalog_cache (
      subbot_id TEXT PRIMARY KEY,
      commands_json TEXT NOT NULL DEFAULT '[]',
      updated_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS command_style_cache (
      subbot_id TEXT PRIMARY KEY,
      styles_json TEXT NOT NULL DEFAULT '{}',
      updated_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS custom_commands (
      id TEXT PRIMARY KEY,
      subbot_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      aliases TEXT DEFAULT '',
      description TEXT DEFAULT '',
      response_type TEXT DEFAULT 'text',
      response_content TEXT NOT NULL,
      is_published INTEGER DEFAULT 0,
      uses_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT (datetime('now')),
      updated_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (subbot_id) REFERENCES subbots(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS marketplace_commands (
      id TEXT PRIMARY KEY,
      original_command_id TEXT,
      author_id TEXT NOT NULL,
      author_name TEXT DEFAULT '',
      name TEXT NOT NULL,
      aliases TEXT DEFAULT '',
      description TEXT DEFAULT '',
      category TEXT DEFAULT 'general',
      response_type TEXT DEFAULT 'text',
      response_content TEXT NOT NULL,
      installs_count INTEGER DEFAULT 0,
      likes_count INTEGER DEFAULT 0,
      rating REAL DEFAULT 0,
      is_approved INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS command_installations (
      id TEXT PRIMARY KEY,
      market_command_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      subbot_id TEXT NOT NULL,
      installed_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (market_command_id) REFERENCES marketplace_commands(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (subbot_id) REFERENCES subbots(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS command_logs (
      id TEXT PRIMARY KEY,
      command_id TEXT,
      subbot_id TEXT,
      user_id TEXT,
      action TEXT,
      details TEXT,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      expires_at DATETIME NOT NULL,
      used INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT DEFAULT 'API Key',
      key_hash TEXT NOT NULL,
      key_value TEXT UNIQUE,
      tier TEXT DEFAULT 'free',
      is_beta INTEGER DEFAULT 0,
      daily_limit INTEGER DEFAULT 50,
      uses_today INTEGER DEFAULT 0,
      usage_date TEXT,
      is_active INTEGER DEFAULT 1,
      endpoint_limits TEXT,
      endpoint_usage TEXT,
      last_used DATETIME,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS story_likes (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (story_id) REFERENCES user_stories(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(story_id, user_id)
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS story_views (
      id TEXT PRIMARY KEY,
      story_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (story_id) REFERENCES user_stories(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(story_id, user_id)
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS news (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      image_url TEXT,
      button_text TEXT,
      button_url TEXT,
      is_pinned INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS news_comments (
      id TEXT PRIMARY KEY,
      news_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (news_id) REFERENCES news(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS subbot_stats (
      subbot_id TEXT PRIMARY KEY,
      messages_received INTEGER DEFAULT 0,
      messages_sent INTEGER DEFAULT 0,
      commands_executed INTEGER DEFAULT 0,
      last_active DATETIME,
      last_reset DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (subbot_id) REFERENCES subbots(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS user_activity_log (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS social_posts (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      content TEXT NOT NULL,
      image_url TEXT,
      is_pinned INTEGER DEFAULT 0,
      is_official INTEGER DEFAULT 0,
      likes_count INTEGER DEFAULT 0,
      comments_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS user_stories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      image_url TEXT,
      content TEXT,
      expires_at DATETIME DEFAULT (datetime('now', '+24 hours')),
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS post_likes (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (post_id) REFERENCES social_posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(post_id, user_id)
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS post_comments (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (post_id) REFERENCES social_posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS post_views (
      id TEXT PRIMARY KEY,
      post_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (post_id) REFERENCES social_posts(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(post_id, user_id)
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user1_id TEXT NOT NULL,
      user2_id TEXT NOT NULL,
      last_message TEXT,
      last_message_at DATETIME DEFAULT (datetime('now')),
      last_message_type TEXT DEFAULT 'text',
      unread_count_user1 INTEGER DEFAULT 0,
      unread_count_user2 INTEGER DEFAULT 0,
      FOREIGN KEY (user1_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (user2_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS api_endpoint_status (
      endpoint TEXT PRIMARY KEY,
      disabled_until DATETIME,
      disabled_by TEXT,
      reason TEXT,
      created_at DATETIME DEFAULT (datetime('now'))
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS direct_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      content TEXT NOT NULL,
      message_type TEXT DEFAULT 'text',
      attachment_url TEXT,
      attachment_name TEXT,
      is_read INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
      FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  database.run(`
    CREATE TABLE IF NOT EXISTS verification_codes (
      k TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      type TEXT,
      expires INTEGER NOT NULL
    )
  `);

  const migrations = [
    "ALTER TABLE users ADD COLUMN is_vip INTEGER DEFAULT 0",
    "ALTER TABLE users ADD COLUMN vip_until DATETIME",
    "ALTER TABLE api_keys ADD COLUMN key_value TEXT",
    "ALTER TABLE api_keys ADD COLUMN tier TEXT DEFAULT 'free'",
    "ALTER TABLE api_keys ADD COLUMN is_beta INTEGER DEFAULT 0",
    "ALTER TABLE api_keys ADD COLUMN daily_limit INTEGER DEFAULT 50",
    "ALTER TABLE api_keys ADD COLUMN uses_today INTEGER DEFAULT 0",
    "ALTER TABLE api_keys ADD COLUMN usage_date TEXT",
    "ALTER TABLE social_posts ADD COLUMN media_type TEXT DEFAULT 'image'",
    "ALTER TABLE social_posts ADD COLUMN is_hidden INTEGER DEFAULT 0",
    "ALTER TABLE social_posts ADD COLUMN hidden_reason TEXT",
    "ALTER TABLE user_stories ADD COLUMN media_type TEXT DEFAULT 'image'",
    "ALTER TABLE post_comments ADD COLUMN is_hidden INTEGER DEFAULT 0",
    "ALTER TABLE post_comments ADD COLUMN hidden_reason TEXT",
    "ALTER TABLE api_keys ADD COLUMN regenerated_at DATETIME",
    "ALTER TABLE api_keys ADD COLUMN endpoint_limits TEXT",
    "ALTER TABLE api_keys ADD COLUMN endpoint_usage TEXT",
  ];
  for (const sql of migrations) {
    try { database.run(sql); } catch {  }
  }

  save();
}

// ---------------------------------------------------------------------------
// Guardado: las escrituras marcan la base como "sucia" y se vuelcan a disco y a
// PostgreSQL en ~1,5 s (un solo vuelco a la vez, siempre con el estado más nuevo).
// Las rutas críticas usan `await saveNow()` y esperan a que Postgres confirme.
// ---------------------------------------------------------------------------
const DB_FLUSH_DELAY_MS = 1_500;
const DB_RETRY_DELAY_MS = 5_000;
let dbDirty = false;
let dbFlushTimer: ReturnType<typeof setTimeout> | null = null;
let flushPromise: Promise<boolean> | null = null;
let flushAgain = false;

/** sql.js cierra y reabre la base en export(): los PRAGMA vuelven a su valor por defecto
 *  (foreign_keys=OFF → se rompían los ON DELETE CASCADE tras el primer guardado). */
function exportBuffer(): Buffer {
  const d = db as SqlJsDatabase;
  const data = d.export();
  try { d.run("PRAGMA foreign_keys=ON"); } catch {}
  return Buffer.from(data);
}

function writeLocalCopy(buffer: Buffer): void {
  try {
    const tmp = `${DB_PATH}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, DB_PATH);
  } catch (err) {
    if (!PG_URL) console.error("[Web DB] Error guardando en disco:", err);
  }
}

function scheduleFlush(delay: number): void {
  if (dbFlushTimer) return;
  dbFlushTimer = setTimeout(() => { dbFlushTimer = null; void flushNow(); }, delay);
  dbFlushTimer.unref?.();
}

/** Vuelca la base a disco + PostgreSQL. Resuelve true si quedó guardado. */
function flushNow(): Promise<boolean> {
  if (flushPromise) { flushAgain = true; return flushPromise.then(() => flushNow()); }
  flushPromise = (async () => {
    let ok = true;
    do {
      flushAgain = false;
      if (!db || !dbDirty) break;
      dbDirty = false;
      let buffer: Buffer;
      try { buffer = exportBuffer(); } catch (err) { dbDirty = true; console.error("[Web DB] Error exportando la base:", err); ok = false; break; }
      writeLocalCopy(buffer);
      if (PG_URL) {
        try {
          await pushPgSnapshot(buffer);
          dbStatus.lastSaveAt = Date.now();
          dbStatus.lastError = "";
          void backupIfDue(buffer);
        } catch (e: any) {
          dbDirty = true; // se reintenta, no se descarta
          ok = false;
          dbStatus.lastError = String(e?.message || e);
          console.error("[Web DB] ❌ Error guardando en PostgreSQL (reintentando en 5 s):", e?.message || e);
          break;
        }
      } else {
        dbStatus.lastSaveAt = Date.now();
      }
    } while (flushAgain);
    if (dbDirty) scheduleFlush(DB_RETRY_DELAY_MS);
    return ok && !dbDirty;
  })().finally(() => { flushPromise = null; });
  return flushPromise;
}

/** Espera a que lo último esté en PostgreSQL (apagado limpio). */
export async function flushDatabaseAsync(): Promise<void> {
  if (!db) return;
  dbDirty = true;
  for (let i = 0; i < 3; i++) { if (await flushNow()) return; await sleep(500); }
}

export function markDatabaseDirty(): void {
  if (!db) return;
  dbDirty = true;
  scheduleFlush(DB_FLUSH_DELAY_MS);
}

/** Guarda YA y espera confirmación de PostgreSQL (registro, sub-bots, API keys, contraseñas…). */
export async function saveNow(): Promise<boolean> {
  if (!db) return false;
  dbDirty = true;
  if (dbFlushTimer) { clearTimeout(dbFlushTimer); dbFlushTimer = null; }
  return flushNow();
}

/** Alias compatible: marca sucio y programa el guardado. */
export function save(): void {
  markDatabaseDirty();
}

/** Tareas extra a ejecutar al apagar (p. ej. subir los archivos de uploads). */
export const shutdownHooks: Array<() => Promise<void>> = [];

let shuttingDown = false;
const onShutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const force = setTimeout(() => process.exit(0), 20_000); // Render da 30 s
  force.unref?.();
  try { for (const h of shutdownHooks) { try { await h(); } catch {} } } catch {}
  await flushDatabaseAsync();
  try { await pgPool?.end(); } catch {}
  process.exit(0);
};
process.on("SIGTERM", onShutdown);
process.on("SIGINT", onShutdown);

export async function createUser(data: {
  id: string;
  username: string;
  email?: string;
  phone?: string;
  password?: string;
  google_id?: string;
  github_id?: string;
  avatar_url?: string;
}): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      `INSERT INTO users (id, username, email, phone, password, google_id, github_id, avatar_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.id, data.username, data.email || null, data.phone || null, data.password || null,
       data.google_id || null, data.github_id || null, data.avatar_url || null]
    );
    await saveNow();
    return true;
  } catch (err) {
    console.error("[Web DB] Error creating user:", err);
    return false;
  }
}

export async function getUserByEmail(email: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM users WHERE lower(email) = lower(?) LIMIT 1", [String(email || "").trim()]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function getUserByGoogleId(googleId: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM users WHERE google_id = ?", [googleId]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function getUserByGithubId(githubId: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM users WHERE github_id = ?", [githubId]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function getUserById(id: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM users WHERE id = ?", [id]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function getUserByUsername(username: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM users WHERE username = ?", [username]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function updateUser(id: string, data: Record<string, any>): Promise<boolean> {
  const database = await getDb();
  try {
    const setClauses = Object.keys(data).map(k => `${k} = ?`).join(", ");
    const values = Object.values(data);
    database.run(`UPDATE users SET ${setClauses} WHERE id = ?`, [...values, id]);
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function createSubBot(data: {
  id: string;
  user_id: string;
  name?: string;
  prefix?: string;
}): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      `INSERT INTO subbots (id, user_id, name, prefix) VALUES (?, ?, ?, ?)`,
      [data.id, data.user_id, data.name || "Mi Sub-Bot", data.prefix || "."]
    );
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function getSubBotsByUser(userId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    "SELECT * FROM subbots WHERE user_id = ? ORDER BY created_at DESC", [userId]
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getSubBot(id: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM subbots WHERE id = ?", [id]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function updateSubBot(id: string, data: Record<string, any>): Promise<boolean> {
  const database = await getDb();
  try {
    const setClauses = Object.keys(data).map(k => `${k} = ?`).join(", ");
    const values = Object.values(data);
    database.run(`UPDATE subbots SET ${setClauses} WHERE id = ?`, [...values, id]);
    save();
    return true;
  } catch {
    return false;
  }
}

export async function deleteSubBot(id: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("DELETE FROM custom_commands WHERE subbot_id = ?", [id]);
    database.run("DELETE FROM command_installations WHERE subbot_id = ?", [id]);
    database.run("DELETE FROM subbots WHERE id = ?", [id]);
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function getAllSubBots(): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    "SELECT s.*, u.username as owner_name FROM subbots s LEFT JOIN users u ON s.user_id = u.id ORDER BY s.created_at DESC"
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function createCommand(data: {
  id: string;
  subbot_id: string;
  user_id: string;
  name: string;
  aliases?: string;
  description?: string;
  response_type?: string;
  response_content: string;
}): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      `INSERT INTO custom_commands (id, subbot_id, user_id, name, aliases, description, response_type, response_content)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.id, data.subbot_id, data.user_id, data.name.toLowerCase(),
       data.aliases || "", data.description || "",
       data.response_type || "text", data.response_content]
    );
    await saveNow();
    return true;
  } catch (err) {
    console.error("[Web DB] Error creating command:", err);
    return false;
  }
}

export async function getCommandsBySubBot(subbotId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    "SELECT * FROM custom_commands WHERE subbot_id = ? ORDER BY created_at DESC", [subbotId]
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getCommand(id: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM custom_commands WHERE id = ?", [id]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function updateCommand(id: string, data: Record<string, any>): Promise<boolean> {
  const database = await getDb();
  try {
    data.updated_at = new Date().toISOString();
    const setClauses = Object.keys(data).map(k => `${k} = ?`).join(", ");
    const values = Object.values(data);
    database.run(`UPDATE custom_commands SET ${setClauses} WHERE id = ?`, [...values, id]);
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function deleteCommand(id: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("DELETE FROM custom_commands WHERE id = ?", [id]);
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function getCommandByName(subbotId: string, name: string): Promise<any> {
  const database = await getDb();
  const result = database.exec(
    "SELECT * FROM custom_commands WHERE subbot_id = ? AND (name = ? OR aliases LIKE ?)",
    [subbotId, name.toLowerCase(), `%${name.toLowerCase()}%`]
  );
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function publishToMarketplace(data: {
  id: string;
  original_command_id: string;
  author_id: string;
  author_name: string;
  name: string;
  aliases?: string;
  description?: string;
  category?: string;
  response_type?: string;
  response_content: string;
}): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      `INSERT INTO marketplace_commands (id, original_command_id, author_id, author_name, name, aliases, description, category, response_type, response_content)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [data.id, data.original_command_id, data.author_id, data.author_name,
       data.name, data.aliases || "", data.description || "",
       data.category || "general", data.response_type || "text", data.response_content]
    );
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function getMarketplaceCommands(category?: string, search?: string): Promise<any[]> {
  const database = await getDb();
  let query = "SELECT * FROM marketplace_commands WHERE is_approved = 1";
  const params: any[] = [];

  if (category && category !== "all") {
    query += " AND category = ?";
    params.push(category);
  }

  if (search) {
    query += " AND (name LIKE ? OR description LIKE ?)";
    params.push(`%${search}%`, `%${search}%`);
  }

  query += " ORDER BY installs_count DESC, rating DESC";

  const result = database.exec(query, params);
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getMarketplaceCommand(id: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM marketplace_commands WHERE id = ?", [id]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function installMarketplaceCommand(
  marketId: string, userId: string, subbotId: string
): Promise<boolean> {
  const database = await getDb();
  try {
    const installId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    database.run(
      `INSERT INTO command_installations (id, market_command_id, user_id, subbot_id) VALUES (?, ?, ?, ?)`,
      [installId, marketId, userId, subbotId]
    );
    database.run(
      "UPDATE marketplace_commands SET installs_count = installs_count + 1 WHERE id = ?", [marketId]
    );
    const marketCmd = await getMarketplaceCommand(marketId);
    if (marketCmd) {
      const cmdId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await createCommand({
        id: cmdId,
        subbot_id: subbotId,
        user_id: userId,
        name: marketCmd.name,
        aliases: marketCmd.aliases || "",
        description: marketCmd.description || "",
        response_type: marketCmd.response_type || "text",
        response_content: marketCmd.response_content,
      });
    }
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function isCommandInstalled(marketId: string, userId: string, subbotId: string): Promise<boolean> {
  const database = await getDb();
  const result = database.exec(
    "SELECT id FROM command_installations WHERE market_command_id = ? AND user_id = ? AND subbot_id = ?",
    [marketId, userId, subbotId]
  );
  return result.length > 0 && result[0].values.length > 0;
}

export async function getFlowsByUser(userId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    `SELECT cc.*, s.name as subbot_name FROM custom_commands cc
     LEFT JOIN subbots s ON cc.subbot_id = s.id
     WHERE cc.user_id = ? AND cc.response_type = 'flow'
     ORDER BY cc.created_at DESC`, [userId]
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getCommandsByUserId(userId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    "SELECT * FROM custom_commands WHERE user_id = ? ORDER BY created_at DESC", [userId]
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getInstalledCommands(subbotId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    `SELECT mc.*, ci.installed_at FROM command_installations ci
     JOIN marketplace_commands mc ON ci.market_command_id = mc.id
     WHERE ci.subbot_id = ? ORDER BY ci.installed_at DESC`, [subbotId]
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getAllUsers(): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(
    "SELECT u.*, (SELECT COUNT(*) FROM subbots WHERE user_id = u.id) as total_subbots, (SELECT COUNT(*) FROM custom_commands WHERE user_id = u.id) as total_commands FROM users u ORDER BY u.created_at DESC"
  );
  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function unpublishMarketplaceCommand(marketId: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("DELETE FROM marketplace_commands WHERE id = ?", [marketId]);
    database.run("DELETE FROM command_installations WHERE market_command_id = ?", [marketId]);
    save();
    return true;
  } catch { return false; }
}

export async function likeMarketplaceCommand(id: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("UPDATE marketplace_commands SET likes_count = likes_count + 1 WHERE id = ?", [id]);
    save();
    return true;
  } catch {
    return false;
  }
}

export async function getUserStats(userId: string): Promise<any> {
  const database = await getDb();
  const result = database.exec(`
    SELECT
      (SELECT COUNT(*) FROM subbots WHERE user_id = ?) as total_subbots,
      (SELECT COUNT(*) FROM subbots WHERE user_id = ? AND is_linked = 1) as linked_subbots,
      (SELECT COUNT(*) FROM custom_commands WHERE user_id = ?) as total_commands,
      (SELECT COUNT(*) FROM custom_commands WHERE user_id = ? AND is_published = 1) as published_commands,
      (SELECT COUNT(*) FROM command_installations ci
        JOIN subbots s ON ci.subbot_id = s.id WHERE s.user_id = ?) as installed_commands
  `, [userId, userId, userId, userId, userId]);

  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return { total_subbots: 0, linked_subbots: 0, total_commands: 0, published_commands: 0, installed_commands: 0 };
}

export async function getGlobalStats(): Promise<any> {
  const database = await getDb();
  const result = database.exec(`
    SELECT
      (SELECT COUNT(*) FROM users) as total_users,
      (SELECT COUNT(*) FROM subbots) as total_subbots,
      (SELECT COUNT(*) FROM subbots WHERE is_linked = 1) as linked_subbots,
      (SELECT COUNT(*) FROM custom_commands) as total_commands,
      (SELECT COUNT(*) FROM marketplace_commands) as market_commands,
      (SELECT SUM(installs_count) FROM marketplace_commands) as total_installs
  `);

  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return { total_users: 0, total_subbots: 0, linked_subbots: 0, total_commands: 0, market_commands: 0, total_installs: 0 };
}

export async function getTopUsers(limit = 10): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT u.id, u.username, u.avatar_url,
      (SELECT COUNT(*) FROM subbots WHERE user_id = u.id) as subbot_count,
      (SELECT COUNT(*) FROM custom_commands WHERE user_id = u.id) as command_count,
      (SELECT COUNT(*) FROM marketplace_commands WHERE author_id = u.id) as published_count
    FROM users u
    ORDER BY published_count DESC, command_count DESC
    LIMIT ?
  `, [limit]);

  if (result.length === 0) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getSubBotStats(subbotId: string): Promise<any> {
  const database = await getDb();
  try {
    database.run(`CREATE TABLE IF NOT EXISTS subbot_stats (
      subbot_id TEXT PRIMARY KEY,
      messages_received INTEGER DEFAULT 0,
      messages_sent INTEGER DEFAULT 0,
      commands_executed INTEGER DEFAULT 0,
      last_active DATETIME,
      last_reset DATETIME DEFAULT (datetime('now')),
      FOREIGN KEY (subbot_id) REFERENCES subbots(id) ON DELETE CASCADE
    )`);
    save();
  } catch {}
  database.run(
    `INSERT OR IGNORE INTO subbot_stats (subbot_id) VALUES (?)`,
    [subbotId]
  );
  save();
  const result = database.exec("SELECT * FROM subbot_stats WHERE subbot_id = ?", [subbotId]);
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return { subbot_id: subbotId, messages_received: 0, messages_sent: 0, commands_executed: 0, last_active: null };
}

export async function resetSubBotStats(subbotId: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      `UPDATE subbot_stats SET messages_received = 0, messages_sent = 0, commands_executed = 0, last_reset = datetime('now') WHERE subbot_id = ?`,
      [subbotId]
    );
    save();
    return true;
  } catch {
    return false;
  }
}

export async function incrementSubBotStat(
  subbotId: string,
  field: "messages_received" | "messages_sent" | "commands_executed"
): Promise<void> {
  const database = await getDb();
  try {
    database.run(
      `INSERT OR IGNORE INTO subbot_stats (subbot_id) VALUES (?)`,
      [subbotId]
    );
    database.run(
      `UPDATE subbot_stats SET ${field} = ${field} + 1, last_active = datetime('now') WHERE subbot_id = ?`,
      [subbotId]
    );
    save();
  } catch {}
}

export async function logCommandAction(data: {
  id: string;
  command_id?: string;
  subbot_id?: string;
  user_id?: string;
  action: string;
  details?: string;
}): Promise<void> {
  const database = await getDb();
  try {
    database.run(
      `INSERT INTO command_logs (id, command_id, subbot_id, user_id, action, details) VALUES (?, ?, ?, ?, ?, ?)`,
      [data.id, data.command_id || null, data.subbot_id || null, data.user_id || null, data.action, data.details || null]
    );
    save();
  } catch {}
}

export async function createPasswordResetToken(userId: string, token: string): Promise<boolean> {
  const database = await getDb();
  try {
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    database.run(
      `INSERT INTO password_reset_tokens (id, user_id, token, expires_at) VALUES (?, ?, ?, ?)`,
      [crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`, userId, token, expiresAt]
    );
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function getPasswordResetToken(token: string): Promise<any> {
  const database = await getDb();
  const result = database.exec(
    "SELECT * FROM password_reset_tokens WHERE token = ? AND used = 0 AND expires_at > datetime('now')", [token]
  );
  if (result.length > 0 && result[0].values.length > 0) {
    return rowToObj(result[0].columns, result[0].values[0]);
  }
  return null;
}

export async function markResetTokenUsed(token: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("UPDATE password_reset_tokens SET used = 1 WHERE token = ?", [token]);
    await saveNow();
    return true;
  } catch {
    return false;
  }
}

export async function createSocialPost(data: {
  id: string;
  author_id: string;
  content: string;
  image_url?: string;
  is_pinned?: number;
  is_official?: number;
}): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      `INSERT INTO social_posts (id, author_id, content, image_url, is_pinned, is_official) VALUES (?, ?, ?, ?, ?, ?)`,
      [data.id, data.author_id, data.content, data.image_url || null, data.is_pinned || 0, data.is_official || 0]
    );
    await saveNow();
    return true;
  } catch { return false; }
}

export async function getSocialFeed(userId: string, limit = 20): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT p.*, u.username as author_name, u.avatar_url as author_avatar, u.is_admin as author_is_admin
    FROM social_posts p
    LEFT JOIN users u ON p.author_id = u.id
    WHERE COALESCE(p.is_hidden, 0) = 0
    ORDER BY p.is_pinned DESC, p.created_at DESC
    LIMIT ?
  `, [limit]);
  if (!result.length) return [];
  const cols = result[0].columns;
  const posts = result[0].values.map((row: any[]) =>
    cols.reduce((obj: any, col: string, i: number) => { obj[col] = row[i]; return obj; }, {})
  );
  for (const post of posts) {
    const liked = database.exec("SELECT id FROM post_likes WHERE post_id = ? AND user_id = ?", [post.id, userId]);
    post.liked_by_me = liked.length > 0 && liked[0].values.length > 0;
    const viewed = database.exec("SELECT id FROM post_views WHERE post_id = ? AND user_id = ?", [post.id, userId]);
    post.viewed_by_me = viewed.length > 0 && viewed[0].values.length > 0;
  }
  return posts;
}

export async function getSocialPost(postId: string): Promise<any> {
  const database = await getDb();
  const result = database.exec(`
    SELECT p.*, u.username as author_name, u.avatar_url as author_avatar, u.is_admin as author_is_admin
    FROM social_posts p LEFT JOIN users u ON p.author_id = u.id WHERE p.id = ?
  `, [postId]);
  if (result.length > 0 && result[0].values.length > 0) {
    const cols = result[0].columns;
    return cols.reduce((obj: any, col: string, i: number) => { obj[col] = result[0].values[0][i]; return obj; }, {});
  }
  return null;
}

export async function deleteSocialPost(postId: string, userId: string, isAdmin: boolean): Promise<boolean> {
  const database = await getDb();
  try {
    const post = await getSocialPost(postId);
    if (!post) return false;
    if (post.author_id !== userId && !isAdmin) return false;
    database.run("DELETE FROM post_likes WHERE post_id = ?", [postId]);
    database.run("DELETE FROM post_comments WHERE post_id = ?", [postId]);
    database.run("DELETE FROM post_views WHERE post_id = ?", [postId]);
    database.run("DELETE FROM social_posts WHERE id = ?", [postId]);
    await saveNow();
    return true;
  } catch { return false; }
}

export async function toggleLikePost(postId: string, userId: string): Promise<{ liked: boolean; count: number }> {
  const database = await getDb();
  try {
    const existing = database.exec("SELECT id FROM post_likes WHERE post_id = ? AND user_id = ?", [postId, userId]);
    if (existing.length > 0 && existing[0].values.length > 0) {
      database.run("DELETE FROM post_likes WHERE post_id = ? AND user_id = ?", [postId, userId]);
      database.run("UPDATE social_posts SET likes_count = MAX(0, likes_count - 1) WHERE id = ?", [postId]);
      save();
      const countResult = database.exec("SELECT likes_count FROM social_posts WHERE id = ?", [postId]);
      const count = countResult.length && countResult[0].values.length ? countResult[0].values[0][0] : 0;
      return { liked: false, count };
    } else {
      const likeId = `like-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      database.run("INSERT INTO post_likes (id, post_id, user_id) VALUES (?, ?, ?)", [likeId, postId, userId]);
      database.run("UPDATE social_posts SET likes_count = likes_count + 1 WHERE id = ?", [postId]);
      save();
      const countResult = database.exec("SELECT likes_count FROM social_posts WHERE id = ?", [postId]);
      const count = countResult.length && countResult[0].values.length ? countResult[0].values[0][0] : 0;
      return { liked: true, count };
    }
  } catch { return { liked: false, count: 0 }; }
}

export async function addPostComment(postId: string, userId: string, content: string): Promise<any> {
  const database = await getDb();
  try {
    const id = `comment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    database.run("INSERT INTO post_comments (id, post_id, user_id, content) VALUES (?, ?, ?, ?)", [id, postId, userId, content]);
    database.run("UPDATE social_posts SET comments_count = comments_count + 1 WHERE id = ?", [postId]);
    save();
    const userResult = database.exec("SELECT username, avatar_url FROM users WHERE id = ?", [userId]);
    if (userResult.length && userResult[0].values.length) {
      const ucols = userResult[0].columns;
      const userData = ucols.reduce((obj: any, col: string, i: number) => { obj[col] = userResult[0].values[0][i]; return obj; }, {});
      return { id, content, username: userData.username, avatar_url: userData.avatar_url, created_at: new Date().toISOString() };
    }
    return { id, content, username: "Usuario", avatar_url: null, created_at: new Date().toISOString() };
  } catch { return null; }
}

export async function getPostComments(postId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT c.*, u.username, u.avatar_url FROM post_comments c
    LEFT JOIN users u ON c.user_id = u.id WHERE c.post_id = ? ORDER BY c.created_at ASC
  `, [postId]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function deletePostComment(commentId: string, userId: string, isAdmin: boolean): Promise<boolean> {
  const database = await getDb();
  try {
    const result = database.exec("SELECT * FROM post_comments WHERE id = ?", [commentId]);
    if (!result.length || !result[0].values.length) return false;
    const cols = result[0].columns;
    const comment = cols.reduce((obj: any, col: string, i: number) => { obj[col] = result[0].values[0][i]; return obj; }, {});
    if (comment.user_id !== userId && !isAdmin) return false;
    database.run("DELETE FROM post_comments WHERE id = ?", [commentId]);
    database.run("UPDATE social_posts SET comments_count = MAX(0, comments_count - 1) WHERE id = ?", [comment.post_id]);
    save();
    return true;
  } catch { return false; }
}

export async function markPostViewed(postId: string, userId: string): Promise<void> {
  const database = await getDb();
  try {
    database.run("INSERT OR IGNORE INTO post_views (id, post_id, user_id) VALUES (?, ?, ?)",
      [`view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, postId, userId]);
    save();
  } catch {}
}

export async function getOrCreateConversation(user1Id: string, user2Id: string): Promise<string> {
  const database = await getDb();
  const [a, b] = [user1Id, user2Id].sort();
  const existing = database.exec(
    "SELECT id FROM conversations WHERE user1_id = ? AND user2_id = ?", [a, b]
  );
  if (existing.length > 0 && existing[0].values.length > 0) {
    return existing[0].values[0][0] as string;
  }
  const id = `conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  database.run(
    "INSERT INTO conversations (id, user1_id, user2_id) VALUES (?, ?, ?)",
    [id, a, b]
  );
  save();
  return id;
}

export async function sendDirectMessage(data: {
  conversationId: string;
  senderId: string;
  content: string;
  messageType?: string;
  attachmentUrl?: string;
  attachmentName?: string;
}): Promise<any> {
  const database = await getDb();
  const id = `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    database.run(
      `INSERT INTO direct_messages (id, conversation_id, sender_id, content, message_type, attachment_url, attachment_name)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, data.conversationId, data.senderId, data.content,
       data.messageType || "text", data.attachmentUrl || null, data.attachmentName || null]
    );
    const convResult = database.exec("SELECT user1_id, user2_id FROM conversations WHERE id = ?", [data.conversationId]);
    if (convResult.length > 0 && convResult[0].values.length > 0) {
      const cols = convResult[0].columns;
      const conv = rowToObj(cols, convResult[0].values[0]);
      const receiverId = conv.user1_id === data.senderId ? conv.user2_id : conv.user1_id;
      database.run(
        `UPDATE conversations SET last_message = ?, last_message_at = datetime('now'),
         last_message_type = ?,
         unread_count_user1 = CASE WHEN ? = user1_id THEN unread_count_user1 + 1 ELSE unread_count_user1 END,
         unread_count_user2 = CASE WHEN ? = user2_id THEN unread_count_user2 + 1 ELSE unread_count_user2 END
         WHERE id = ?`,
        [data.content, data.messageType || "text", receiverId, receiverId, data.conversationId]
      );
    }
    await saveNow();
    return { id, ...data, created_at: new Date().toISOString() };
  } catch {
    return null;
  }
}

export async function getConversations(userId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT c.*,
      CASE WHEN c.user1_id = ? THEN c.unread_count_user1 ELSE c.unread_count_user2 END as unread_count,
      CASE WHEN c.user1_id = ? THEN u2.username ELSE u1.username END as other_username,
      CASE WHEN c.user1_id = ? THEN u2.avatar_url ELSE u1.avatar_url END as other_avatar,
      CASE WHEN c.user1_id = ? THEN u2.id ELSE u1.id END as other_id,
      CASE WHEN c.user1_id = ? THEN u2.is_admin ELSE u1.is_admin END as other_is_admin
    FROM conversations c
    LEFT JOIN users u1 ON c.user1_id = u1.id
    LEFT JOIN users u2 ON c.user2_id = u2.id
    WHERE c.user1_id = ? OR c.user2_id = ?
    ORDER BY c.last_message_at DESC
  `, [userId, userId, userId, userId, userId, userId, userId]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getConversationMessages(conversationId: string, limit = 50): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT dm.*, u.username as sender_name, u.avatar_url as sender_avatar
    FROM direct_messages dm
    LEFT JOIN users u ON dm.sender_id = u.id
    WHERE dm.conversation_id = ?
    ORDER BY dm.created_at ASC
    LIMIT ?
  `, [conversationId, limit]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function markConversationRead(conversationId: string, userId: string): Promise<void> {
  const database = await getDb();
  try {
    database.run(
      `UPDATE conversations SET
       unread_count_user1 = CASE WHEN user1_id = ? THEN 0 ELSE unread_count_user1 END,
       unread_count_user2 = CASE WHEN user2_id = ? THEN 0 ELSE unread_count_user2 END
       WHERE id = ?`,
      [userId, userId, conversationId]
    );
    save();
  } catch {}
}

export async function createStory(data: {
  id: string;
  user_id: string;
  image_url?: string;
  content?: string;
}): Promise<boolean> {
  const database = await getDb();
  try {
    database.run(
      "INSERT INTO user_stories (id, user_id, image_url, content) VALUES (?, ?, ?, ?)",
      [data.id, data.user_id, data.image_url || null, data.content || null]
    );
    await saveNow();
    return true;
  } catch { return false; }
}

export async function getActiveStories(viewerId = ""): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT s.*, u.username, u.avatar_url,
      (SELECT COUNT(*) FROM story_likes WHERE story_id = s.id) as likes_count,
      (SELECT COUNT(*) FROM story_views WHERE story_id = s.id) as views_count,
      (SELECT COUNT(*) FROM story_likes WHERE story_id = s.id AND user_id = ?) as liked_by_me
    FROM user_stories s
    LEFT JOIN users u ON s.user_id = u.id
    WHERE s.expires_at > datetime('now')
    ORDER BY s.created_at DESC
  `, [viewerId]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function deleteStory(storyId: string, userId: string, isAdmin: boolean): Promise<boolean> {
  const database = await getDb();
  try {
    const result = database.exec("SELECT * FROM user_stories WHERE id = ?", [storyId]);
    if (!result.length || !result[0].values.length) return false;
    const cols = result[0].columns;
    const story = cols.reduce((obj: any, col: string, i: number) => { obj[col] = result[0].values[0][i]; return obj; }, {});
    if (story.user_id !== userId && !isAdmin) return false;
    database.run("DELETE FROM user_stories WHERE id = ?", [storyId]);
    save();
    return true;
  } catch { return false; }
}

export const API_TIER_LIMITS: Record<string, number> = {
  free: 35,
  vip: 150,
  admin: -1,
};

export const API_ENDPOINTS: { id: string; label: string; short: string }[] = [
  { id: "instagram", label: "Instagram", short: "IG" },
  { id: "facebook", label: "Facebook", short: "FB" },
  { id: "youtube", label: "YouTube", short: "YT" },
  { id: "tiktok", label: "TikTok", short: "TT" },
  { id: "spotify", label: "Spotify", short: "SP" },
  { id: "pinterest", label: "Pinterest", short: "PIN" },
  { id: "pelis182", label: "Pelis182", short: "PEL" },
  { id: "rule34", label: "Rule34", short: "R34" },
  { id: "perchance", label: "Perchance · AI Image", short: "AI" },
];

export const API_ENDPOINT_IDS = API_ENDPOINTS.map((e) => e.id);

export const TIER_ENDPOINT_CAPS: Record<string, number> = {
  free: 35,
  vip: 150,
  admin: -1,
};

export const MAX_KEYS_PER_TIER: Record<string, number> = {
  free: 1,
  vip: 3,
  admin: -1,
};

function generateApiKeyValue(): string {
  const random = Array.from({ length: 20 }, () => "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"[Math.floor(Math.random() * 36)]).join("");
  return `ASTA-${random}`;
}

const TIER_RANK: Record<string, number> = { free: 0, vip: 1, admin: 2 };
const REGEN_COOLDOWN_MS = 60 * 60 * 1000;

function parseJsonField<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try { return { ...fallback, ...JSON.parse(raw) }; } catch { return fallback; }
}

export function getEndpointLimitsMap(key: any): Record<string, number> {
  return parseJsonField<Record<string, number>>(key?.endpoint_limits, {});
}

export function getEndpointUsageMap(key: any, today: string): { date: string; uses: Record<string, number> } {
  const raw = parseJsonField<{ date?: string; uses?: Record<string, number> }>(key?.endpoint_usage, {});
  if (raw?.date !== today) return { date: today, uses: {} };
  return { date: today, uses: raw.uses || {} };
}

export function resolveEndpointLimit(key: any, endpoint: string, effectiveTier: string): number {
  const limits = getEndpointLimitsMap(key);
  if (endpoint in limits) {
    const v = Number(limits[endpoint]);
    if (!Number.isFinite(v)) return effectiveTier === "admin" ? -1 : (TIER_ENDPOINT_CAPS[effectiveTier] ?? 35);
    return v < 0 ? (effectiveTier === "admin" ? -1 : 0) : Math.floor(v);
  }
  return effectiveTier === "admin" ? -1 : (TIER_ENDPOINT_CAPS[effectiveTier] ?? 35);
}

function buildDefaultLimits(tier: string): Record<string, number> {
  const cap = TIER_ENDPOINT_CAPS[tier] ?? 35;
  return Object.fromEntries(API_ENDPOINT_IDS.map((id) => [id, cap]));
}

function normalizeUserLimits(input: Record<string, number | string>, plan: { caps: Record<string, number> }): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of API_ENDPOINT_IDS) {
    const cap = plan.caps[id] ?? 35;
    const raw = input?.[id];
    let v: number;
    if (raw === undefined || raw === null || raw === "") {
      v = cap;
    } else {
      v = Number(raw);
      if (!Number.isFinite(v)) v = cap;
      if (cap === -1) {
        v = v < 0 ? -1 : Math.max(0, Math.floor(v));
      } else {
        v = Math.max(0, Math.min(cap, Math.floor(v)));
      }
    }
    out[id] = v;
  }
  return out;
}

function sanitizeAdminLimits(input: Record<string, number | string>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of API_ENDPOINT_IDS) {
    const raw = input?.[id];
    let v: number;
    if (raw === undefined || raw === null || raw === "") {
      v = -1;
    } else {
      v = Number(raw);
      if (!Number.isFinite(v)) v = -1;
      v = v < 0 ? -1 : Math.max(0, Math.floor(v));
    }
    out[id] = v;
  }
  return out;
}

function sanitizeLimitsToNumbers(input: Record<string, number | string>, tier: string): Record<string, number> {
  const def = tier === "admin" ? -1 : (TIER_ENDPOINT_CAPS[tier] ?? 35);
  const out: Record<string, number> = {};
  for (const id of API_ENDPOINT_IDS) {
    const raw = input?.[id];
    if (raw === undefined || raw === null || raw === "") {
      out[id] = def;
      continue;
    }
    const v = Number(raw);
    out[id] = Number.isFinite(v) ? (v < 0 ? -1 : Math.floor(v)) : def;
  }
  return out;
}

export async function getUserPlan(userId: string): Promise<{
  tier: "free" | "vip" | "admin";
  maxKeys: number;
  caps: Record<string, number>;
  endpoints: typeof API_ENDPOINTS;
}> {
  const user = await getUserById(userId);
  const tier = computeEffectiveTier("free", user);
  return {
    tier,
    maxKeys: MAX_KEYS_PER_TIER[tier] ?? 1,
    caps: Object.fromEntries(API_ENDPOINT_IDS.map((id) => [id, TIER_ENDPOINT_CAPS[tier] ?? 35])),
    endpoints: API_ENDPOINTS,
  };
}

export async function listUserApiKeysWithUsage(userId: string): Promise<any[]> {
  const keys = await listApiKeysByUser(userId);
  const user = await getUserById(userId);
  const today = new Date().toISOString().slice(0, 10);
  for (const key of keys) {
    const tier = computeEffectiveTier(key.tier, user);
    if (tier !== key.tier) {
      const fallback = API_TIER_LIMITS[tier] ?? 35;
      try {
        (await getDb()).run("UPDATE api_keys SET tier = ?, daily_limit = ? WHERE id = ?", [tier, fallback, key.id]);
        save();
      } catch {  }
    }
    const limits = getEndpointLimitsMap(key);
    const usage = getEndpointUsageMap(key, today);
    key.tier = tier;
    key.endpointLimits = limits;
    key.usageToday = usage.uses;
    key.usageDate = usage.date;
  }
  return keys;
}

function computeEffectiveTier(keyTier: string, user: any): "free" | "vip" | "admin" {
  let best = keyTier === "admin" || keyTier === "vip" ? keyTier : "free";
  if (user?.is_admin) best = "admin";
  else if (user?.is_vip && TIER_RANK[best] < TIER_RANK.vip) best = "vip";
  return best as "free" | "vip" | "admin";
}

export async function createApiKey(
  userId: string,
  name = "API Key",
  tier: "free" | "vip" | "admin" = "free",
  endpointLimits?: Record<string, number | string>
): Promise<any> {
  const database = await getDb();
  const id = `key-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const keyValue = generateApiKeyValue();
  const dailyLimit = API_TIER_LIMITS[tier] ?? 35;
  const hasExplicit = endpointLimits && Object.keys(endpointLimits).length > 0;
  const limits = hasExplicit
    ? sanitizeLimitsToNumbers(endpointLimits!, tier)
    : buildDefaultLimits(tier);
  try {
    database.run(
      `INSERT INTO api_keys (id, user_id, name, key_hash, key_value, tier, daily_limit, endpoint_limits, uses_today, usage_date, regenerated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, date('now'), NULL)`,
      [id, userId, name, keyValue, keyValue, tier, dailyLimit, JSON.stringify(limits)]
    );
    await saveNow();
    return { id, key: keyValue, tier, dailyLimit, endpointLimits: limits };
  } catch (err) {
    console.error("[DB] createApiKey error:", err);
    return null;
  }
}

export async function getOrCreateApiKey(userId: string): Promise<any> {
  const database = await getDb();
  const existing = database.exec("SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at ASC LIMIT 1", [userId]);
  if (existing.length && existing[0].values.length) {
    const row = rowToObj(existing[0].columns, existing[0].values[0]);
    const user = await getUserById(userId);
    const effectiveTier = computeEffectiveTier(row.tier, user);
    if (effectiveTier !== row.tier) {
      const limit = API_TIER_LIMITS[effectiveTier] ?? 35;
      try {
        database.run("UPDATE api_keys SET tier = ?, daily_limit = ? WHERE id = ?", [effectiveTier, limit, row.id]);
        await saveNow();
        row.tier = effectiveTier;
        row.daily_limit = limit;
      } catch {  }
    }
    return row;
  }

  const user = await getUserById(userId);
  const tier = computeEffectiveTier("free", user);
  return await createApiKey(userId, "Mi API Key", tier);
}

export async function regenerateApiKey(
  userId: string,
  keyId?: string
): Promise<{ ok: boolean; error?: string; retryAfterSeconds?: number; key?: any }> {
  const database = await getDb();
  const current = keyId ? await getApiKeyById(keyId) : await getOrCreateApiKey(userId);
  if (!current) return { ok: false, error: "No se pudo obtener tu key actual." };
  if (current.user_id !== userId) return { ok: false, error: "No tienes permiso sobre esta key." };

  const lastRegen = current.regenerated_at ? new Date(current.regenerated_at.replace(" ", "T") + "Z").getTime() : 0;
  const elapsed = Date.now() - lastRegen;
  if (lastRegen && elapsed < REGEN_COOLDOWN_MS) {
    return {
      ok: false,
      error: "Solo puedes regenerar esta key una vez por hora.",
      retryAfterSeconds: Math.ceil((REGEN_COOLDOWN_MS - elapsed) / 1000),
    };
  }

  const newKeyValue = generateApiKeyValue();
  try {
    database.run(
      "UPDATE api_keys SET key_value = ?, key_hash = ?, regenerated_at = datetime('now') WHERE id = ?",
      [newKeyValue, newKeyValue, current.id]
    );
    await saveNow();
    return { ok: true, key: { ...current, key_value: newKeyValue, regenerated_at: new Date().toISOString() } };
  } catch (err) {
    console.error("[DB] regenerateApiKey error:", err);
    return { ok: false, error: "Error al regenerar la key." };
  }
}

export async function listApiKeysByUser(userId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at DESC", [userId]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getAllApiKeys(): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT k.*, u.username FROM api_keys k
    LEFT JOIN users u ON k.user_id = u.id
    ORDER BY k.created_at DESC
  `);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getApiKeyByValue(keyValue: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM api_keys WHERE key_value = ?", [keyValue]);
  if (!result.length || !result[0].values.length) return null;
  return rowToObj(result[0].columns, result[0].values[0]);
}

export async function validateAndConsumeApiKey(
  keyValue: string,
  opts: { requireBeta?: boolean; endpoint?: string } = {}
): Promise<{ ok: boolean; error?: string; key?: any; remaining?: number; limit?: number; usedToday?: number }> {
  const database = await getDb();
  const key = await getApiKeyByValue(keyValue);
  if (!key || !key.is_active) return { ok: false, error: "API key inválida o desactivada" };

  const user = await getUserById(key.user_id);
  const effectiveTier = computeEffectiveTier(key.tier, user);
  if (effectiveTier !== key.tier) {
    const newLimit = API_TIER_LIMITS[effectiveTier] ?? 35;
    try {
      database.run("UPDATE api_keys SET tier = ?, daily_limit = ? WHERE id = ?", [effectiveTier, newLimit, key.id]);
      save();
    } catch {  }
    key.tier = effectiveTier;
    key.daily_limit = newLimit;
  }

  if (opts.requireBeta && key.tier === "free") {
    return { ok: false, error: "Esta API es beta: requiere una key VIP o Admin" };
  }

  const today = new Date().toISOString().slice(0, 10);
  const endpoint = opts.endpoint;
  if (endpoint) {
    const limit = resolveEndpointLimit(key, endpoint, effectiveTier);
    if (limit !== -1) {
      const usage = getEndpointUsageMap(key, today);
      const usedToday = usage.uses[endpoint] || 0;
      if (usedToday >= limit) {
        return {
          ok: false,
          error: `Límite diario alcanzado (${limit}/día) para la API "${endpoint}" con tu key ${key.tier}`,
          remaining: 0, limit, usedToday,
        };
      }
      usage.uses[endpoint] = usedToday + 1;
      try {
        database.run(
          "UPDATE api_keys SET endpoint_usage = ?, last_used = datetime('now') WHERE id = ?",
          [JSON.stringify(usage), key.id]
        );
        save();
      } catch {}
      return { ok: true, key, remaining: limit - (usedToday + 1), limit, usedToday: usedToday + 1 };
    }
    return { ok: true, key, remaining: -1, limit: -1, usedToday: 0 };
  }

  let usesToday = key.usage_date === today ? (key.uses_today || 0) : 0;
  const limit = key.tier === "admin" ? -1 : (key.daily_limit ?? API_TIER_LIMITS[key.tier] ?? 35);

  if (limit !== -1 && usesToday >= limit) {
    return { ok: false, error: `Límite diario alcanzado (${limit}/día para tu key ${key.tier})`, remaining: 0, limit, usedToday: usesToday };
  }

  usesToday += 1;
  try {
    database.run(
      "UPDATE api_keys SET uses_today = ?, usage_date = ?, last_used = datetime('now') WHERE id = ?",
      [usesToday, today, key.id]
    );
    save();
  } catch {}

  return { ok: true, key, remaining: limit === -1 ? -1 : limit - usesToday, limit, usedToday: usesToday };
}

export async function revokeApiKey(id: string, userId: string, isAdmin = false): Promise<boolean> {
  const database = await getDb();
  const row = database.exec("SELECT user_id FROM api_keys WHERE id = ?", [id]);
  if (!row.length || !row[0].values.length) return false;
  if (row[0].values[0][0] !== userId && !isAdmin) return false;
  try {
    database.run("DELETE FROM api_keys WHERE id = ?", [id]);
    await saveNow();
    return true;
  } catch { return false; }
}

export async function getApiKeyById(id: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM api_keys WHERE id = ?", [id]);
  if (!result.length || !result[0].values.length) return null;
  return rowToObj(result[0].columns, result[0].values[0]);
}

export async function adminSetKeyTier(id: string, tier: "free" | "vip" | "admin", dailyLimit?: number): Promise<boolean> {
  const database = await getDb();
  try {
    const limit = dailyLimit ?? API_TIER_LIMITS[tier] ?? 35;
    database.run(
      "UPDATE api_keys SET tier = ?, daily_limit = ?, is_beta = ? WHERE id = ?",
      [tier, limit, tier === "free" ? 0 : 1, id]
    );
    await saveNow();
    return true;
  } catch { return false; }
}

export async function createUserApiKey(
  userId: string,
  opts: { name?: string; endpointLimits?: Record<string, number | string> } = {}
): Promise<{ ok: boolean; error?: string; key?: any }> {
  const plan = await getUserPlan(userId);
  const current = await listApiKeysByUser(userId);
  if (plan.maxKeys !== -1 && current.length >= plan.maxKeys) {
    return {
      ok: false,
      error: `Alcanzaste el máximo de keys para tu nivel (${plan.maxKeys} key${plan.maxKeys === 1 ? "" : "s"}).`,
    };
  }
  const limits = normalizeUserLimits(opts?.endpointLimits || {}, plan);
  const created = await createApiKey(userId, opts?.name?.trim() || "Mi API Key", plan.tier, limits);
  if (!created) return { ok: false, error: "No se pudo crear la key." };
  return { ok: true, key: created };
}

export async function updateUserApiKey(
  keyId: string,
  userId: string,
  isAdmin: boolean,
  opts: { name?: string; tier?: string; endpointLimits?: Record<string, number | string> } = {}
): Promise<{ ok: boolean; error?: string; key?: any }> {
  const database = await getDb();
  const key = await getApiKeyById(keyId);
  if (!key) return { ok: false, error: "Key no encontrada." };
  if (key.user_id !== userId && !isAdmin) return { ok: false, error: "No tienes permiso sobre esta key." };

  const owner = await getUserById(key.user_id);
  let tier = computeEffectiveTier(key.tier, owner);
  if (isAdmin && opts.tier && ["free", "vip", "admin"].includes(opts.tier)) {
    tier = opts.tier as "free" | "vip" | "admin";
  }

  let limits: Record<string, number>;
  const base = getEndpointLimitsMap(key);
  const merged: Record<string, number | string> = { ...base };
  if (opts.endpointLimits && typeof opts.endpointLimits === "object") {
    for (const id of API_ENDPOINT_IDS) {
      if (id in opts.endpointLimits) merged[id] = opts.endpointLimits[id];
    }
  }
  if (isAdmin) {
    limits = sanitizeAdminLimits(merged);
  } else {
    const plan = await getUserPlan(key.user_id);
    limits = normalizeUserLimits(merged, plan);
  }

  const newName = typeof opts.name === "string" && opts.name.trim() ? opts.name.trim().slice(0, 60) : key.name;
  const dailyLimit = tier === "admin" ? -1 : (API_TIER_LIMITS[tier] ?? 35);
  try {
    database.run(
      "UPDATE api_keys SET name = ?, tier = ?, daily_limit = ?, endpoint_limits = ?, is_beta = ? WHERE id = ?",
      [newName, tier, dailyLimit, JSON.stringify(limits), tier === "free" ? 0 : 1, key.id]
    );
    await saveNow();
    return { ok: true, key: { ...key, name: newName, tier, daily_limit: dailyLimit, endpointLimits: limits } };
  } catch (err) {
    console.error("[DB] updateUserApiKey error:", err);
    return { ok: false, error: "No se pudo actualizar la key." };
  }
}

export async function deleteUserApiKey(
  keyId: string,
  userId: string,
  isAdmin: boolean
): Promise<{ ok: boolean; error?: string }> {
  const key = await getApiKeyById(keyId);
  if (!key) return { ok: false, error: "Key no encontrada." };
  if (key.user_id !== userId && !isAdmin) return { ok: false, error: "No tienes permiso sobre esta key." };

  if (!isAdmin) {
    const plan = await getUserPlan(key.user_id);
    const owned = await listApiKeysByUser(key.user_id);
    if (plan.tier === "free" && owned.length <= 1) {
      return { ok: false, error: "Tu nivel free solo permite una key: no puedes eliminarla, pero sí regenerarla." };
    }
  }

  const removed = await revokeApiKey(keyId, userId, isAdmin);
  return removed ? { ok: true } : { ok: false, error: "No se pudo eliminar la key." };
}

export async function adminCreateApiKey(
  userId: string,
  opts: { name?: string; tier?: string; endpointLimits?: Record<string, number | string> } = {}
): Promise<{ ok: boolean; error?: string; key?: any }> {
  const tier = (["free", "vip", "admin"].includes(opts?.tier || "") ? opts.tier : "free") as "free" | "vip" | "admin";
  const limits = sanitizeAdminLimits(opts?.endpointLimits || {});
  const created = await createApiKey(userId, opts?.name?.trim() || "API Key", tier, limits);
  if (!created) return { ok: false, error: "No se pudo crear la key." };
  return { ok: true, key: created };
}

export async function apiKeyStatusBreakdown(keyValue: string): Promise<any | null> {
  const key = await getApiKeyByValue(keyValue);
  if (!key) return null;
  const user = await getUserById(key.user_id);
  const tier = computeEffectiveTier(key.tier, user);
  const today = new Date().toISOString().slice(0, 10);
  const limits = getEndpointLimitsMap(key);
  const usage = getEndpointUsageMap(key, today);
  return {
    tier,
    isActive: !!key.is_active,
    endpoints: API_ENDPOINTS.map((e) => {
      const limit = e.id in limits ? (limits[e.id] < 0 ? -1 : limits[e.id]) : (tier === "admin" ? -1 : TIER_ENDPOINT_CAPS[tier] ?? 35);
      const used = usage.uses[e.id] || 0;
      return { id: e.id, label: e.label, limit, used, remaining: limit === -1 ? -1 : Math.max(0, limit - used) };
    }),
  };
}

export async function adminSetApiEndpointDisabled(
  endpoint: string,
  minutes: number | null,
  adminId: string,
  reason = ""
): Promise<boolean> {
  const database = await getDb();
  try {
    if (minutes === undefined) {
      database.run("DELETE FROM api_endpoint_status WHERE endpoint = ?", [endpoint]);
      save();
      return true;
    }
    const disabledUntil = minutes && minutes > 0
      ? new Date(Date.now() + minutes * 60 * 1000).toISOString().slice(0, 19).replace("T", " ")
      : null;
    database.run(
      `INSERT INTO api_endpoint_status (endpoint, disabled_until, disabled_by, reason, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))
       ON CONFLICT(endpoint) DO UPDATE SET disabled_until = excluded.disabled_until,
         disabled_by = excluded.disabled_by, reason = excluded.reason, created_at = datetime('now')`,
      [endpoint, disabledUntil, adminId, reason]
    );
    save();
    return true;
  } catch (err) {
    console.error("[DB] adminSetApiEndpointDisabled error:", err);
    return false;
  }
}

export async function adminEnableApiEndpoint(endpoint: string): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("DELETE FROM api_endpoint_status WHERE endpoint = ?", [endpoint]);
    save();
    return true;
  } catch { return false; }
}

export async function getAllApiEndpointStatuses(): Promise<any[]> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM api_endpoint_status ORDER BY created_at DESC");
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function isApiEndpointDisabled(endpoint: string): Promise<{ disabled: boolean; reason?: string }> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM api_endpoint_status WHERE endpoint = ?", [endpoint]);
  if (!result.length || !result[0].values.length) return { disabled: false };
  const row = rowToObj(result[0].columns, result[0].values[0]);
  if (row.disabled_until) {
    const until = new Date(row.disabled_until.replace(" ", "T") + "Z").getTime();
    if (Date.now() >= until) {
      try { database.run("DELETE FROM api_endpoint_status WHERE endpoint = ?", [endpoint]); save(); } catch {}
      return { disabled: false };
    }
  }
  return { disabled: true, reason: row.reason || "" };
}

export async function setUserVip(userId: string, isVip: boolean): Promise<boolean> {
  const database = await getDb();
  try {
    database.run("UPDATE users SET is_vip = ? WHERE id = ?", [isVip ? 1 : 0, userId]);
    await saveNow();
    return true;
  } catch { return false; }
}

export async function toggleStoryLike(storyId: string, userId: string): Promise<{ liked: boolean; count: number }> {
  const database = await getDb();
  const existing = database.exec("SELECT id FROM story_likes WHERE story_id = ? AND user_id = ?", [storyId, userId]);
  let liked: boolean;
  if (existing.length && existing[0].values.length) {
    database.run("DELETE FROM story_likes WHERE story_id = ? AND user_id = ?", [storyId, userId]);
    liked = false;
  } else {
    const id = `slike-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    database.run("INSERT INTO story_likes (id, story_id, user_id) VALUES (?, ?, ?)", [id, storyId, userId]);
    liked = true;
  }
  save();
  const count = database.exec("SELECT COUNT(*) FROM story_likes WHERE story_id = ?", [storyId]);
  return { liked, count: count.length ? Number(count[0].values[0][0]) : 0 };
}

export async function addStoryView(storyId: string, userId: string): Promise<void> {
  const database = await getDb();
  try {
    const id = `sview-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    database.run("INSERT OR IGNORE INTO story_views (id, story_id, user_id) VALUES (?, ?, ?)", [id, storyId, userId]);
    save();
  } catch {}
}

export async function getStoryViewers(storyId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT v.created_at, u.id as user_id, u.username, u.avatar_url FROM story_views v
    LEFT JOIN users u ON v.user_id = u.id
    WHERE v.story_id = ? ORDER BY v.created_at DESC
  `, [storyId]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getStoryHistory(userId: string): Promise<any[]> {
  const database = await getDb();
  const result = database.exec(`
    SELECT s.*,
      (SELECT COUNT(*) FROM story_likes WHERE story_id = s.id) as likes_count,
      (SELECT COUNT(*) FROM story_views WHERE story_id = s.id) as views_count,
      (s.expires_at > datetime('now')) as is_active
    FROM user_stories s
    WHERE s.user_id = ? AND s.created_at > datetime('now', '-7 days')
    ORDER BY s.created_at DESC
  `, [userId]);
  if (!result.length) return [];
  return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
}

export async function getStoryById(storyId: string): Promise<any> {
  const database = await getDb();
  const result = database.exec("SELECT * FROM user_stories WHERE id = ?", [storyId]);
  if (!result.length || !result[0].values.length) return null;
  return rowToObj(result[0].columns, result[0].values[0]);
}

export async function purgeOldStories(): Promise<void> {
  const database = await getDb();
  try {
    database.run("DELETE FROM user_stories WHERE created_at < datetime('now', '-7 days')");
    save();
  } catch {}
}

export async function logUserActivity(data: {
  userId: string;
  action: string;
  details?: string;
}): Promise<void> {
  const database = await getDb();
  try {
    const id = `act-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    database.run(
      "INSERT INTO user_activity_log (id, user_id, action, details) VALUES (?, ?, ?, ?)",
      [id, data.userId, data.action, data.details || null]
    );
    save();
  } catch (err) {
    console.error("[DB] Log activity error:", err);
  }
}

export async function getUserActivityLogs(userId: string, limit = 30): Promise<any[]> {
  const database = await getDb();
  try {
    const result = database.exec(
      "SELECT * FROM user_activity_log WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
      [userId, limit]
    );
    if (!result.length) return [];
    return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
  } catch {
    return [];
  }
}

export async function getAllRecentActivity(limit = 100): Promise<any[]> {
  const database = await getDb();
  try {
    const result = database.exec(`
      SELECT l.*, u.username, u.avatar_url FROM user_activity_log l
      LEFT JOIN users u ON l.user_id = u.id
      ORDER BY l.created_at DESC LIMIT ?
    `, [limit]);
    if (!result.length) return [];
    return result[0].values.map((row: any[]) => rowToObj(result[0].columns, row));
  } catch {
    return [];
  }
}

export { getDb };


// ── Códigos de verificación (teléfono / email): ahora en la base, sobreviven a reinicios ──
export async function setVerificationCode(key: string, code: string, expires: number, type: string): Promise<void> {
  const database = await getDb();
  database.run("DELETE FROM verification_codes WHERE expires < ?", [Date.now()]);
  database.run("INSERT OR REPLACE INTO verification_codes (k, code, type, expires) VALUES (?, ?, ?, ?)", [key, code, type, expires]);
  await saveNow();
}

export async function getVerificationCode(key: string): Promise<{ code: string; expires: number; type: string } | null> {
  const database = await getDb();
  const r = database.exec("SELECT code, expires, type FROM verification_codes WHERE k = ?", [key]);
  if (!r.length || !r[0].values.length) return null;
  const o = rowToObj(r[0].columns, r[0].values[0]);
  return { code: String(o.code), expires: Number(o.expires), type: o.type };
}

export async function deleteVerificationCode(key: string): Promise<void> {
  const database = await getDb();
  database.run("DELETE FROM verification_codes WHERE k = ?", [key]);
  save();
}

// Catálogo público más reciente del bot: la web puede mostrarlo también si el bot está desconectado.
export async function getCommandCatalogCache(subbotId: string): Promise<{ commands: any[]; updated_at?: string } | null> {
  const database = await getDb();
  try {
    const result = database.exec("SELECT commands_json, updated_at FROM command_catalog_cache WHERE subbot_id = ?", [subbotId]);
    if (!result.length || !result[0].values.length) return null;
    const row = rowToObj(result[0].columns, result[0].values[0]);
    const commands = JSON.parse(String(row.commands_json || "[]"));
    return { commands: Array.isArray(commands) ? commands : [], updated_at: row.updated_at ? String(row.updated_at) : undefined };
  } catch { return null; }
}

export async function saveCommandCatalogCache(subbotId: string, commands: any[]): Promise<void> {
  const database = await getDb();
  const safeCommands = Array.isArray(commands) ? commands.slice(0, 2000) : [];
  database.run(
    "INSERT INTO command_catalog_cache (subbot_id, commands_json, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(subbot_id) DO UPDATE SET commands_json = excluded.commands_json, updated_at = datetime('now')",
    [subbotId, JSON.stringify(safeCommands)]
  );
  await saveNow();
}


export async function getCommandStylesCache(subbotId: string): Promise<{ styles: Record<string, string>; updated_at?: string } | null> {
  const database = await getDb();
  try {
    const result = database.exec("SELECT styles_json, updated_at FROM command_style_cache WHERE subbot_id = ?", [subbotId]);
    if (!result.length || !result[0].values.length) return null;
    const row = rowToObj(result[0].columns, result[0].values[0]);
    const styles = JSON.parse(String(row.styles_json || "{}"));
    return { styles: styles && typeof styles === "object" && !Array.isArray(styles) ? styles : {}, updated_at: row.updated_at ? String(row.updated_at) : undefined };
  } catch { return null; }
}

export async function saveCommandStyleCache(subbotId: string, name: string, template: string): Promise<Record<string, string>> {
  const database = await getDb();
  const current = await getCommandStylesCache(subbotId);
  const styles: Record<string, string> = { ...(current?.styles || {}) };
  styles[String(name || "").toLowerCase()] = String(template || "");
  database.run(
    "INSERT INTO command_style_cache (subbot_id, styles_json, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(subbot_id) DO UPDATE SET styles_json = excluded.styles_json, updated_at = datetime('now')",
    [subbotId, JSON.stringify(styles)]
  );
  await saveNow();
  return styles;
}

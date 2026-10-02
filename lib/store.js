import fs from "node:fs";
import path from "node:path";

const DATA_PATH = path.join(process.cwd(), "data", "db.json");

function emptyDb() {
  return { users: [], keys: [], usage: [] };
}

function databaseUrl() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.NEON_DATABASE_URL ||
    ""
  ).trim();
}

function isProduction() {
  return process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
}

export function storageMode() {
  return databaseUrl() ? "postgres" : isProduction() ? "postgres-missing-config" : "file";
}

let neonSql = null;
let schemaReady = false;
let schemaPromise = null;

async function sql() {
  const url = databaseUrl();
  if (!url) {
    if (isProduction()) {
      throw new Error("DATABASE_URL no está configurada en Vercel. Conecta Neon/Postgres al proyecto y vuelve a desplegar.");
    }
    return null;
  }
  if (!neonSql) {
    const { neon } = await import("@neondatabase/serverless");
    neonSql = neon(url);
  }
  if (!schemaReady) {
    if (!schemaPromise) {
      schemaPromise = (async () => {
        await neonSql`CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE NOT NULL,
          email TEXT UNIQUE NOT NULL,
          password_hash TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'user',
          created_at TEXT NOT NULL
        )`;
        await neonSql`CREATE TABLE IF NOT EXISTS api_keys (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          name TEXT NOT NULL,
          key_value TEXT UNIQUE NOT NULL,
          created_at TEXT NOT NULL,
          last_used_at TEXT
        )`;
        await neonSql`CREATE TABLE IF NOT EXISTS api_usage (
          key_id TEXT NOT NULL,
          endpoint TEXT NOT NULL,
          day TEXT NOT NULL,
          count INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (key_id, endpoint, day)
        )`;
        schemaReady = true;
      })().catch((error) => {
        schemaPromise = null;
        throw error;
      });
    }
    await schemaPromise;
  }
  return neonSql;
}

function readFileDb() {
  try {
    if (!fs.existsSync(DATA_PATH)) return emptyDb();
    const parsed = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      keys: Array.isArray(parsed.keys) ? parsed.keys : [],
      usage: Array.isArray(parsed.usage) ? parsed.usage : [],
    };
  } catch {
    return emptyDb();
  }
}

function writeFileDb(db) {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  fs.writeFileSync(DATA_PATH, JSON.stringify(db, null, 2));
}

export async function countUsers() {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT COUNT(*)::int AS n FROM users`;
    return Number(rows[0]?.n || 0);
  }
  return readFileDb().users.length;
}

export async function findUserByEmail(email) {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT * FROM users WHERE email = ${email} LIMIT 1`;
    return rows[0] || null;
  }
  return readFileDb().users.find((u) => u.email === email) || null;
}

export async function findUserByUsername(username) {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT * FROM users WHERE username = ${username} LIMIT 1`;
    return rows[0] || null;
  }
  return readFileDb().users.find((u) => u.username === username) || null;
}

export async function findUserById(id) {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT * FROM users WHERE id = ${id} LIMIT 1`;
    return rows[0] || null;
  }
  return readFileDb().users.find((u) => u.id === id) || null;
}

export async function createUser(user) {
  const q = await sql();
  if (q) {
    await q`INSERT INTO users (id, username, email, password_hash, role, created_at)
      VALUES (${user.id}, ${user.username}, ${user.email}, ${user.password_hash}, ${user.role}, ${user.created_at})`;
    return user;
  }
  const db = readFileDb();
  db.users.push(user);
  writeFileDb(db);
  return user;
}

export async function updateUserPassword(id, passwordHash) {
  const q = await sql();
  if (q) {
    await q`UPDATE users SET password_hash = ${passwordHash} WHERE id = ${id}`;
    return;
  }
  const db = readFileDb();
  const user = db.users.find((u) => u.id === id);
  if (user) user.password_hash = passwordHash;
  writeFileDb(db);
}

export async function listKeys(userId) {
  const q = await sql();
  if (q) return q`SELECT * FROM api_keys WHERE user_id = ${userId} ORDER BY created_at DESC`;
  return readFileDb().keys.filter((k) => k.user_id === userId);
}

export async function countKeys(userId) {
  const keys = await listKeys(userId);
  return keys.length;
}

export async function createKey(row) {
  const q = await sql();
  if (q) {
    await q`INSERT INTO api_keys (id, user_id, name, key_value, created_at, last_used_at)
      VALUES (${row.id}, ${row.user_id}, ${row.name}, ${row.key_value}, ${row.created_at}, ${row.last_used_at})`;
    return row;
  }
  const db = readFileDb();
  db.keys.push(row);
  writeFileDb(db);
  return row;
}

export async function findKeyByValue(keyValue) {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT * FROM api_keys WHERE key_value = ${keyValue} LIMIT 1`;
    return rows[0] || null;
  }
  return readFileDb().keys.find((k) => k.key_value === keyValue) || null;
}

export async function findKeyById(id, userId) {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT * FROM api_keys WHERE id = ${id} AND user_id = ${userId} LIMIT 1`;
    return rows[0] || null;
  }
  return readFileDb().keys.find((k) => k.id === id && k.user_id === userId) || null;
}

export async function deleteKey(id, userId) {
  const q = await sql();
  if (q) {
    await q`DELETE FROM api_usage WHERE key_id = ${id}`;
    await q`DELETE FROM api_keys WHERE id = ${id} AND user_id = ${userId}`;
    return;
  }
  const db = readFileDb();
  db.keys = db.keys.filter((k) => !(k.id === id && k.user_id === userId));
  db.usage = db.usage.filter((u) => u.key_id !== id);
  writeFileDb(db);
}

export async function replaceKeyValue(id, userId, keyValue) {
  const q = await sql();
  if (q) {
    await q`UPDATE api_keys SET key_value = ${keyValue} WHERE id = ${id} AND user_id = ${userId}`;
    return;
  }
  const db = readFileDb();
  const key = db.keys.find((k) => k.id === id && k.user_id === userId);
  if (key) key.key_value = keyValue;
  writeFileDb(db);
}

export async function touchKey(id) {
  const now = new Date().toISOString();
  const q = await sql();
  if (q) {
    await q`UPDATE api_keys SET last_used_at = ${now} WHERE id = ${id}`;
    return;
  }
  const db = readFileDb();
  const key = db.keys.find((k) => k.id === id);
  if (key) key.last_used_at = now;
  writeFileDb(db);
}

export async function getUsage(keyId, endpoint, day) {
  const q = await sql();
  if (q) {
    const rows = await q`SELECT count FROM api_usage WHERE key_id = ${keyId} AND endpoint = ${endpoint} AND day = ${day} LIMIT 1`;
    return Number(rows[0]?.count || 0);
  }
  const row = readFileDb().usage.find((u) => u.key_id === keyId && u.endpoint === endpoint && u.day === day);
  return row ? row.count : 0;
}

export async function addUsage(keyId, endpoint, day) {
  const q = await sql();
  if (q) {
    await q`INSERT INTO api_usage (key_id, endpoint, day, count)
      VALUES (${keyId}, ${endpoint}, ${day}, 1)
      ON CONFLICT (key_id, endpoint, day)
      DO UPDATE SET count = api_usage.count + 1`;
    const rows = await q`SELECT count FROM api_usage WHERE key_id = ${keyId} AND endpoint = ${endpoint} AND day = ${day}`;
    return Number(rows[0]?.count || 1);
  }
  const db = readFileDb();
  let row = db.usage.find((u) => u.key_id === keyId && u.endpoint === endpoint && u.day === day);
  if (!row) {
    row = { key_id: keyId, endpoint, day, count: 0 };
    db.usage.push(row);
  }
  row.count += 1;
  writeFileDb(db);
  return row.count;
}

export async function usageForKeys(keyIds, day) {
  if (!keyIds.length) return [];
  const q = await sql();
  if (q) {
    const rows = await q`SELECT key_id, endpoint, count FROM api_usage WHERE day = ${day}`;
    return rows.filter((r) => keyIds.includes(r.key_id));
  }
  return readFileDb().usage.filter((u) => u.day === day && keyIds.includes(u.key_id));
}

export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    created_at: user.created_at,
  };
}
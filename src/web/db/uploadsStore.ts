import type { NextFunction,Request,Response } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPgPool,shutdownHooks } from "./database.js";

/**
 * Archivos subidos (avatares, fotos de sub-bots, noticias, minecraft, chat…).
 * En Render el disco se borra en cada deploy, así que cada archivo de
 * `public/uploads` se copia también a PostgreSQL (tabla asta_uploads):
 *   · al arrancar se restauran todos al disco,
 *   · cada 10 s se suben los archivos nuevos/modificados y se eliminan los borrados,
 *   · si un archivo se pide y no está en disco, se recupera de PostgreSQL al vuelo.
 * Las rutas que suben archivos no necesitan ningún cambio.
 */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const UPLOADS_DIR = path.join(__dirname, "..", "public", "uploads");
const MAX_FILE_BYTES = 40 * 1024 * 1024;
const SYNC_EVERY_MS = 10_000;

const known = new Map<string, string>(); // ruta relativa -> "tamaño:mtime"
let restored = false;
let syncing = false;
let started = false;

const sig = (st: fs.Stats) => `${st.size}:${Math.floor(st.mtimeMs)}`;
const toKey = (abs: string) => path.relative(UPLOADS_DIR, abs).split(path.sep).join("/");
const toAbs = (key: string) => path.join(UPLOADS_DIR, ...key.split("/"));
const isSafeKey = (key: string) => !!key && !key.split("/").some((p) => p === ".." || p === "" || p === ".");

function walk(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[] = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile() && !e.name.endsWith(".tmp")) out.push(p);
  }
  return out;
}

async function restoreAll(pool: any): Promise<void> {
  const list = await pool.query("SELECT path, size FROM asta_uploads");
  let n = 0;
  for (const row of list.rows) {
    const key: string = row.path;
    if (!isSafeKey(key)) continue;
    const abs = toAbs(key);
    try {
      const st = fs.existsSync(abs) ? fs.statSync(abs) : null;
      if (!st || st.size !== row.size) {
        const r = await pool.query("SELECT data FROM asta_uploads WHERE path = $1", [key]);
        if (!r.rows[0]) continue;
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, r.rows[0].data);
        n++;
      }
      known.set(key, sig(fs.statSync(abs)));
    } catch (e: any) { console.error(`[Uploads] No se pudo restaurar ${key}:`, e?.message || e); }
  }
  console.log(`🖼️  [Uploads] ${list.rows.length} archivo(s) en PostgreSQL, ${n} restaurado(s) al disco`);
}

export async function syncUploadsNow(): Promise<void> {
  if (syncing || !restored) return;
  syncing = true;
  try {
    const pool = await getPgPool();
    if (!pool) return;
    const seen = new Set<string>();
    for (const abs of walk(UPLOADS_DIR)) {
      const key = toKey(abs);
      seen.add(key);
      let st: fs.Stats;
      try { st = fs.statSync(abs); } catch { continue; }
      if (known.get(key) === sig(st)) continue;
      if (st.size > MAX_FILE_BYTES) { known.set(key, sig(st)); console.warn(`[Uploads] ${key} pesa más de 40 MB: no se copia a PostgreSQL`); continue; }
      try {
        const data = fs.readFileSync(abs);
        await pool.query(
          `INSERT INTO asta_uploads (path, mime, size, data, updated_at) VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (path) DO UPDATE SET mime = EXCLUDED.mime, size = EXCLUDED.size, data = EXCLUDED.data, updated_at = now()`,
          [key, path.extname(key).slice(1).toLowerCase(), data.length, data],
        );
        known.set(key, sig(st));
      } catch (e: any) { console.error(`[Uploads] Error subiendo ${key}:`, e?.message || e); }
    }
    for (const key of [...known.keys()]) {
      if (seen.has(key)) continue;
      try { await pool.query("DELETE FROM asta_uploads WHERE path = $1", [key]); known.delete(key); }
      catch (e: any) { console.error(`[Uploads] Error borrando ${key}:`, e?.message || e); }
    }
  } catch (e: any) {
    console.error("[Uploads] Error de sincronización:", e?.message || e);
  } finally { syncing = false; }
}

/** Arranca la restauración + sincronización periódica. Seguro llamarlo varias veces. */
export function initUploadsStore(): void {
  if (started) return;
  started = true;
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  void (async () => {
    let pool: any = null;
    try { pool = await getPgPool(); } catch (e: any) { console.error("[Uploads] PostgreSQL no disponible:", e?.message || e); }
    if (!pool) { console.warn("⚠️  [Uploads] Sin PostgreSQL: los archivos subidos se perderán en cada deploy de Render."); return; }
    try { await restoreAll(pool); } catch (e: any) { console.error("[Uploads] Error restaurando:", e?.message || e); }
    restored = true;
    await syncUploadsNow();
    setInterval(() => { void syncUploadsNow(); }, SYNC_EVERY_MS).unref();
  })();
  shutdownHooks.push(syncUploadsNow);
}

/** Si el archivo no está en disco (deploy reciente), lo sirve desde PostgreSQL. */
export async function uploadsFallback(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    let key = "";
    try { key = decodeURIComponent(req.path).replace(/^\/+/, ""); } catch { return next(); }
    if (!isSafeKey(key)) return next();
    const pool = await getPgPool();
    if (!pool) return next();
    const r = await pool.query("SELECT data FROM asta_uploads WHERE path = $1", [key]);
    if (!r.rows[0]) return next();
    const abs = toAbs(key);
    try { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, r.rows[0].data); known.set(key, sig(fs.statSync(abs))); } catch {}
    res.type(path.extname(key) || "application/octet-stream").set("Cache-Control", "public, max-age=3600").send(Buffer.from(r.rows[0].data));
  } catch { next(); }
}

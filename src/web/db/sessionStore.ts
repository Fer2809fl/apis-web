import session from "express-session";
import { getDb, save } from "./database.js";

/** Sesiones guardadas en la misma DB de la web (y por tanto también en Postgres si lo usas). */
export class SqlJsSessionStore extends session.Store {
  constructor(private ttlMs = 24 * 60 * 60 * 1000) { super(); }

  get(sid: string, cb: (err?: any, s?: any) => void): void {
    (async () => {
      const db: any = await getDb();
      const st = db.prepare("SELECT data, expires FROM sessions WHERE sid = ?");
      st.bind([sid]);
      const row: any = st.step() ? st.getAsObject() : null;
      st.free();
      if (!row) return cb(null, null);
      if (row.expires && new Date(row.expires).getTime() < Date.now()) { this.destroy(sid, () => {}); return cb(null, null); }
      cb(null, JSON.parse(row.data));
    })().catch((e) => cb(e));
  }

  set(sid: string, sess: any, cb?: (err?: any) => void): void {
    (async () => {
      const db: any = await getDb();
      const exp = sess?.cookie?.expires ? new Date(sess.cookie.expires).toISOString() : new Date(Date.now() + this.ttlMs).toISOString();
      db.run("INSERT OR REPLACE INTO sessions (sid, expires, data) VALUES (?, ?, ?)", [sid, exp, JSON.stringify(sess)]);
      save();
    })().then(() => cb?.(), (e) => cb?.(e));
  }

  destroy(sid: string, cb?: (err?: any) => void): void {
    (async () => {
      const db: any = await getDb();
      db.run("DELETE FROM sessions WHERE sid = ?", [sid]);
      save();
    })().then(() => cb?.(), (e) => cb?.(e));
  }
}

export async function purgeExpiredSessions(): Promise<void> {
  const db: any = await getDb();
  db.run("DELETE FROM sessions WHERE expires < ?", [new Date().toISOString()]);
  save();
}

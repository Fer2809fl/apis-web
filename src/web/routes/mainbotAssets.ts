import { Router } from "express";
import { getDb, save } from "../db/database.js";

/** Logo del bot principal guardado EN LA BASE DE DATOS (sobrevive a deploys de Render). */
const router: any = Router();

async function ensure(db: any) {
  db.run("CREATE TABLE IF NOT EXISTS kv_store (k TEXT PRIMARY KEY, v TEXT)");
}

export async function setMainLogo(buf: Buffer): Promise<boolean> {
  if (!buf?.length || buf.length > 3 * 1024 * 1024) return false;
  const db: any = await getDb();
  await ensure(db);
  db.run("INSERT OR REPLACE INTO kv_store (k, v) VALUES ('mainbot_logo', ?)", [buf.toString("base64")]);
  save();
  return true;
}

export async function clearMainLogo(): Promise<void> {
  const db: any = await getDb();
  await ensure(db);
  db.run("DELETE FROM kv_store WHERE k = 'mainbot_logo'");
  save();
}

export async function hasMainLogo(): Promise<boolean> {
  const db: any = await getDb();
  await ensure(db);
  const st = db.prepare("SELECT 1 FROM kv_store WHERE k = 'mainbot_logo'");
  const ok = st.step();
  st.free();
  return ok;
}

router.get("/mainbot/logo.png", async (_req: any, res: any) => {
  try {
    const db: any = await getDb();
    await ensure(db);
    const st = db.prepare("SELECT v FROM kv_store WHERE k = 'mainbot_logo'");
    const row: any = st.step() ? st.getAsObject() : null;
    st.free();
    if (!row) return res.redirect("/icons/asta1.jpg");
    res.set("Content-Type", "image/png").set("Cache-Control", "public, max-age=300").send(Buffer.from(row.v, "base64"));
  } catch {
    res.redirect("/icons/asta1.jpg");
  }
});

export default router;

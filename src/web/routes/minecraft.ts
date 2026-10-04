import { Router } from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db/database.js";
import { isAdmin,isAuthenticated } from "../middleware/auth.js";

const router: any = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = path.join(__dirname, "..", "public", "uploads", "minecraft");
try {
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
} catch (e) {
  console.error("[Minecraft] No se pudo crear el directorio de uploads:", e);
}

function rowToObj(cols: string[], vals: any[]): any {
  return cols.reduce((obj: any, col: string, i: number) => { obj[col] = vals[i]; return obj; }, {});
}

async function getServerInfo(): Promise<any> {
  const db = await getMcDb();
  const result = db.exec("SELECT * FROM minecraft_server WHERE id = 'main'");
  return result.length && result[0].values.length ? rowToObj(result[0].columns, result[0].values[0]) : null;
}

let mcTablesReady = false;
async function getMcDb(): Promise<any> {
  const db = await getDb();
  if (!mcTablesReady) {
    db.run(`
      CREATE TABLE IF NOT EXISTS minecraft_posts (
        id TEXT PRIMARY KEY,
        author_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT,
        image_url TEXT,
        file_name TEXT,
        file_original_name TEXT,
        file_size INTEGER,
        external_url TEXT,
        download_label TEXT DEFAULT 'Descargar APK',
        is_pinned INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT (datetime('now')),
        FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS minecraft_server (
        id TEXT PRIMARY KEY,
        address TEXT,
        port TEXT,
        server_id TEXT,
        updated_by TEXT,
        updated_at DATETIME DEFAULT (datetime('now'))
      )
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS minecraft_community (
        id TEXT PRIMARY KEY,
        author_id TEXT,
        title TEXT NOT NULL,
        description TEXT,
        image_url TEXT,
        button_label TEXT DEFAULT 'Abrir',
        button_url TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT (datetime('now')),
        FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL
      )
    `);
    try {
      db.run(`ALTER TABLE minecraft_posts ADD COLUMN post_type TEXT DEFAULT 'update'`);
    } catch {  }
    try {
      const { save } = await import("../db/database.js");
      save();
    } catch {  }
    mcTablesReady = true;
  }
  return db;
}

router.get("/", async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    const result = db.exec(
      `SELECT p.*, u.username as author_name, u.avatar_url as author_avatar
       FROM minecraft_posts p LEFT JOIN users u ON p.author_id = u.id
       ORDER BY p.is_pinned DESC, p.created_at DESC`
    );
    const posts = result.length > 0
      ? result[0].values.map((row: any[]) => rowToObj(result[0].columns, row))
      : [];
    const server = await getServerInfo();

    res.render("minecraft/list", {
      title: "Minecraft",
      posts,
      server,
      user: req.user || null,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Minecraft] List error:", err);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar la página de Minecraft.", user: req.user || null });
  }
});

router.get("/admin/create", isAuthenticated, isAdmin, (req: any, res: any) => {
  try {
    res.render("minecraft/create", {
      title: "Nueva Publicación de Minecraft",
      user: req.user,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Minecraft] Create form error:", err);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar el formulario.", user: req.user || null });
  }
});

const ALLOWED_MC_EXTENSIONS = /\.(apk|mcaddon|mcpack|mcworld|mcworldtemplate|zip)$/i;

router.post("/admin/create", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { title, content, image_url, external_url, download_label, is_pinned, post_type } = req.body;
    if (!title || !title.trim()) {
      req.session.error = "El título es obligatorio.";
      return res.redirect("/minecraft/admin/create");
    }

    let file_name: string | null = null;
    let file_original_name: string | null = null;
    let file_size: number | null = null;

    const file = req.files?.apk_file;
    if (file) {
      if (!ALLOWED_MC_EXTENSIONS.test(file.name)) {
        req.session.error = "El archivo debe ser .apk, .mcaddon, .mcpack, .mcworld o .zip";
        return res.redirect("/minecraft/admin/create");
      }
      const ext = file.name.match(ALLOWED_MC_EXTENSIONS)[0].toLowerCase();
      file_name = `mc-${Date.now()}-${uuidv4().slice(0, 6)}${ext}`;
      const uploadPath = path.join(UPLOADS_DIR, file_name);
      await file.mv(uploadPath);
      file_original_name = file.name;
      file_size = file.size;
    }

    const type = post_type === "addon" ? "addon" : "update";
    const db = await getMcDb();
    const id = `mc-${uuidv4().slice(0, 8)}`;
    db.run(
      `INSERT INTO minecraft_posts
       (id, author_id, title, content, image_url, file_name, file_original_name, file_size, external_url, download_label, is_pinned, post_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        (req.user as any).id,
        title.trim(),
        content?.trim() || null,
        image_url?.trim() || null,
        file_name,
        file_original_name,
        file_size,
        external_url?.trim() || null,
        download_label?.trim() || (type === "addon" ? "Descargar Addon" : "Descargar APK"),
        is_pinned ? 1 : 0,
        type,
      ]
    );
    const { save } = await import("../db/database.js");
    save();
    req.session.success = "Publicación creada.";
    res.redirect("/minecraft");
  } catch (err) {
    console.error("[Minecraft] Create error:", err);
    req.session.error = "Error al crear la publicación.";
    res.redirect("/minecraft/admin/create");
  }
});

router.post("/:id/pin", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    const result = db.exec("SELECT is_pinned FROM minecraft_posts WHERE id = ?", [req.params.id]);
    if (!result.length || !result[0].values.length) {
      req.session.error = "Publicación no encontrada.";
      return res.redirect("/minecraft");
    }
    const current = result[0].values[0][0];
    db.run("UPDATE minecraft_posts SET is_pinned = ? WHERE id = ?", [current ? 0 : 1, req.params.id]);
    const { save } = await import("../db/database.js");
    save();
    req.session.success = current ? "Publicación desfijada." : "Publicación fijada.";
    res.redirect("/minecraft");
  } catch (err) {
    console.error("[Minecraft] Pin toggle error:", err);
    req.session.error = "Error al fijar/desfijar la publicación.";
    res.redirect("/minecraft");
  }
});

router.get("/admin/server", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const server = await getServerInfo();
    res.render("minecraft/server-edit", {
      title: "Editar Servidor de Minecraft",
      server: server || {},
      user: req.user,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Minecraft] Server form error:", err);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar el formulario del servidor.", user: req.user || null });
  }
});

router.post("/admin/server", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { address, port, server_id } = req.body;
    const db = await getMcDb();
    const existing = db.exec("SELECT id FROM minecraft_server WHERE id = 'main'");
    if (existing.length && existing[0].values.length) {
      db.run(
        `UPDATE minecraft_server SET address = ?, port = ?, server_id = ?, updated_by = ?, updated_at = datetime('now') WHERE id = 'main'`,
        [address?.trim() || null, port?.trim() || null, server_id?.trim() || null, (req.user as any).id]
      );
    } else {
      db.run(
        `INSERT INTO minecraft_server (id, address, port, server_id, updated_by) VALUES ('main', ?, ?, ?, ?)`,
        [address?.trim() || null, port?.trim() || null, server_id?.trim() || null, (req.user as any).id]
      );
    }
    const { save } = await import("../db/database.js");
    save();
    req.session.success = "Información del servidor actualizada.";
    res.redirect("/minecraft");
  } catch (err) {
    console.error("[Minecraft] Server update error:", err);
    req.session.error = "Error al actualizar el servidor.";
    res.redirect("/minecraft/admin/server");
  }
});

router.get("/:id", async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    const result = db.exec("SELECT * FROM minecraft_posts WHERE id = ?", [req.params.id]);
    if (!result.length || !result[0].values.length) {
      return res.status(404).render("error", { title: "No Encontrado", error: "Publicación no encontrada.", user: req.user || null });
    }
    const post = rowToObj(result[0].columns, result[0].values[0]);

    const authorResult = db.exec("SELECT username, avatar_url FROM users WHERE id = ?", [post.author_id]);
    if (authorResult.length && authorResult[0].values.length) {
      const author = rowToObj(authorResult[0].columns, authorResult[0].values[0]);
      post.author_name = author.username;
      post.author_avatar = author.avatar_url;
    }

    res.render("minecraft/detail", {
      title: post.title,
      post,
      user: req.user || null,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Minecraft] Detail error:", err);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar la publicación.", user: req.user || null });
  }
});

router.get("/:id/download", async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    const result = db.exec("SELECT * FROM minecraft_posts WHERE id = ?", [req.params.id]);
    if (!result.length || !result[0].values.length) {
      return res.status(404).render("error", { title: "No Encontrado", error: "Publicación no encontrada.", user: req.user || null });
    }
    const post = rowToObj(result[0].columns, result[0].values[0]);

    if (post.file_name) {
      const filePath = path.join(UPLOADS_DIR, post.file_name);
      if (fs.existsSync(filePath)) {
        return res.download(filePath, post.file_original_name || post.file_name);
      }
    }
    if (post.external_url) {
      return res.redirect(post.external_url);
    }
    req.session.error = "El archivo no está disponible.";
    res.redirect(`/minecraft/${req.params.id}`);
  } catch (err) {
    console.error("[Minecraft] Download error:", err);
    req.session.error = "Error al descargar el archivo.";
    res.redirect(`/minecraft/${req.params.id}`);
  }
});

router.post("/:id/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    const result = db.exec("SELECT file_name FROM minecraft_posts WHERE id = ?", [req.params.id]);
    if (result.length && result[0].values.length) {
      const fileName = result[0].values[0][0];
      if (fileName) {
        const filePath = path.join(UPLOADS_DIR, fileName);
        fs.existsSync(filePath) && fs.unlink(filePath, () => {});
      }
    }
    db.run("DELETE FROM minecraft_posts WHERE id = ?", [req.params.id]);
    const { save } = await import("../db/database.js");
    save();
    req.session.success = "Publicación eliminada.";
    res.redirect("/minecraft");
  } catch (err) {
    console.error("[Minecraft] Delete error:", err);
    req.session.error = "Error al eliminar la publicación.";
    res.redirect("/minecraft");
  }
});

router.get("/comunidad/ver", async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    const result = db.exec(
      `SELECT c.*, u.username as author_name
       FROM minecraft_community c LEFT JOIN users u ON c.author_id = u.id
       ORDER BY c.sort_order ASC, c.created_at DESC`
    );
    const items = result.length > 0
      ? result[0].values.map((row: any[]) => rowToObj(result[0].columns, row))
      : [];

    res.render("minecraft/community", {
      title: "Comunidad Minecraft",
      items,
      user: req.user || null,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Minecraft] Comunidad list error:", err);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar la comunidad.", user: req.user || null });
  }
});

router.get("/admin/comunidad/create", isAuthenticated, isAdmin, (req: any, res: any) => {
  try {
    res.render("minecraft/community-create", {
      title: "Nueva Tarjeta de Comunidad",
      user: req.user,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Minecraft] Comunidad form error:", err);
    res.status(500).render("error", { title: "Error", error: "No se pudo cargar el formulario.", user: req.user || null });
  }
});

router.post("/admin/comunidad/create", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { title, description, image_url, button_label, button_url, sort_order } = req.body;
    if (!title || !title.trim()) {
      req.session.error = "El título es obligatorio.";
      return res.redirect("/minecraft/admin/comunidad/create");
    }
    if (!button_url || !button_url.trim()) {
      req.session.error = "La URL del botón es obligatoria.";
      return res.redirect("/minecraft/admin/comunidad/create");
    }

    let image: string | null = image_url?.trim() || null;

    const photo = req.files?.photo;
    if (photo) {
      if (!/\.(png|jpe?g|gif|webp)$/i.test(photo.name)) {
        req.session.error = "La foto debe ser png, jpg, jpeg, gif o webp.";
        return res.redirect("/minecraft/admin/comunidad/create");
      }
      const ext = photo.name.match(/\.(png|jpe?g|gif|webp)$/i)[0].toLowerCase();
      const fileName = `mc-comm-${Date.now()}-${uuidv4().slice(0, 6)}${ext}`;
      await photo.mv(path.join(UPLOADS_DIR, fileName));
      image = `/uploads/minecraft/${fileName}`;
    }

    const db = await getMcDb();
    const id = `mcc-${uuidv4().slice(0, 8)}`;
    db.run(
      `INSERT INTO minecraft_community
       (id, author_id, title, description, image_url, button_label, button_url, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        (req.user as any).id,
        title.trim(),
        description?.trim() || null,
        image,
        button_label?.trim() || "Abrir",
        button_url.trim(),
        Number(sort_order) || 0,
      ]
    );
    const { save } = await import("../db/database.js");
    save();
    req.session.success = "Tarjeta de comunidad publicada.";
    res.redirect("/minecraft/comunidad/ver");
  } catch (err) {
    console.error("[Minecraft] Comunidad create error:", err);
    req.session.error = "Error al crear la tarjeta de comunidad.";
    res.redirect("/minecraft/admin/comunidad/create");
  }
});

router.post("/comunidad/:id/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const db = await getMcDb();
    db.run("DELETE FROM minecraft_community WHERE id = ?", [req.params.id]);
    const { save } = await import("../db/database.js");
    save();
    req.session.success = "Tarjeta eliminada.";
    res.redirect("/minecraft/comunidad/ver");
  } catch (err) {
    console.error("[Minecraft] Comunidad delete error:", err);
    req.session.error = "Error al eliminar la tarjeta.";
    res.redirect("/minecraft/comunidad/ver");
  }
});

export default router;
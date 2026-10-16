import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { v4 as uuidv4 } from "uuid";
import { callBot, tryCallBot } from "../../bridge/botBridge.js";
const syncConfigFromDb = (phone: string, sb: any) => tryCallBot("syncConfigFromDb", [phone, sb]);
import {
createSubBot,
deleteSubBot,
getCommandsBySubBot,
getSubBot,
getSubBotStats,
getSubBotsByUser,
resetSubBotStats,
updateSubBot
} from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const UPLOAD_DIR = path.join(PUBLIC_DIR, "uploads", "subbots");
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || ".jpg";
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [".jpg", ".jpeg", ".png", ".gif", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Formato no permitido. Usa JPG, PNG, GIF o WebP."));
    }
  },
});

const router: any = Router();

router.get("/", isAuthenticated, async (req: any, res: any) => {
  const userId = (req.user as any).id;
  const subbots = await getSubBotsByUser(userId);
  res.render("subbots/list", { title: "Mis Sub-Bots", subbots });
});

router.get("/create", isAuthenticated, async (req: any, res: any) => {
  res.render("subbots/create", { title: "Crear Sub-Bot" });
});

router.post("/create", isAuthenticated, async (req: any, res: any) => {
  const userId = (req.user as any).id;
  const { name, prefix } = req.body;

  const id = `subbot-${uuidv4().slice(0, 8)}`;
  const ok = await createSubBot({
    id,
    user_id: userId,
    name: name || "Mi Sub-Bot",
    prefix: prefix || ".",
  });

  if (ok) {
    req.session.success = `Sub-Bot "${name || id}" creado exitosamente.`;
    res.redirect(`/subbots/${id}`);
  } else {
    req.session.error = "Error al crear el Sub-Bot.";
    res.redirect("/subbots/create");
  }
});

router.get("/:id", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para ver este Sub-Bot.", user: req.user });
  }
  const commands = await getCommandsBySubBot(subbot.id);
  let stats = null;
  try {
    stats = await getSubBotStats(subbot.id);
  } catch (err) {
    console.error("[SubBots] Error getting stats:", err);
  }
  res.render("subbots/detail", { title: `Sub-Bot: ${subbot.name}`, subbot, commands, stats });
});

router.get("/:id/edit", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para editar este Sub-Bot.", user: req.user });
  }
  res.render("subbots/edit", { title: `Editar: ${subbot.name}`, subbot });
});

router.post("/:id/edit", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    req.session.error = "No tienes permiso para editar este Sub-Bot.";
    return res.redirect("/subbots");
  }

  const { name, prefix } = req.body;
  const updates: Record<string, any> = {};
  if (name) updates.name = name;
  if (prefix) updates.prefix = prefix;

  await updateSubBot(req.params.id, updates);
  
  const updatedSubbot = await getSubBot(req.params.id);
  if (updatedSubbot?.phone_number) {
    await syncConfigFromDb(updatedSubbot.phone_number, updatedSubbot).catch(() => {});
  }
  
  req.session.success = "Sub-Bot actualizado exitosamente.";
  res.redirect(`/subbots/${req.params.id}`);
});

router.post("/:id/delete", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    req.session.error = "No tienes permiso para eliminar este Sub-Bot.";
    return res.redirect("/subbots");
  }

  await deleteSubBot(req.params.id);
  req.session.success = "Sub-Bot eliminado exitosamente.";
  res.redirect("/subbots");
});

router.post("/connect-active", isAuthenticated, async (req: any, res: any) => {
  const token = String(req.body?.token || "").trim();
  const name = String(req.body?.name || "Bot conectado").trim().slice(0, 80) || "Bot conectado";
  if (!token || token.length > 200) {
    req.session.error = "Pega el token que generaste con el comando .token.";
    return res.redirect("/subbots");
  }
  try {
    const linked = await callBot("web:pairing:consumeToken", [token], 12000) as any;
    if (!linked?.subbotPhone || linked.subbotPhone === "main") {
      req.session.error = "Token inválido, vencido o generado por el bot principal. Ejecuta .token desde el Sub-Bot activo y vuelve a intentarlo.";
      return res.redirect("/subbots");
    }
    const id = `subbot-${uuidv4().slice(0, 8)}`;
    const ok = await createSubBot({ id, user_id: (req.user as any).id, name, prefix: "." });
    if (!ok) {
      req.session.error = "No se pudo crear el registro del bot conectado.";
      return res.redirect("/subbots");
    }
    await updateSubBot(id, { phone_number: linked.subbotPhone, session_id: linked.subbotPhone, is_linked: 1, is_active: 1 });
    await syncConfigFromDb(linked.subbotPhone, { id, name, prefix: ".", phone_number: linked.subbotPhone, session_id: linked.subbotPhone, is_linked: 1 }).catch(() => {});
    req.session.success = "Bot activo vinculado. Ya puedes abrir sus comandos.";
    return res.redirect(`/commands/subbot/${id}`);
  } catch (e: any) {
    req.session.error = e?.message || "No se pudo validar el token. Comprueba que el bot esté conectado a la web.";
    return res.redirect("/subbots");
  }
});

router.post("/:id/pairing", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }

  res.render("subbots/pairing", {
    title: `Vincular: ${subbot.name}`,
    subbot,
    pairingCode: null,
  });
});

router.post("/:id/stats/reset", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    req.session.error = "No tienes permiso.";
    return res.redirect(`/subbots/${req.params.id}`);
  }

  const ok = await resetSubBotStats(req.params.id);
  if (ok) {
    req.session.success = "Estadísticas reiniciadas.";
  } else {
    req.session.error = "Error al reiniciar estadísticas.";
  }
  res.redirect(`/subbots/${req.params.id}`);
});

router.post("/:id/photo", isAuthenticated, upload.single("photo"), async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }

  if (!req.file) {
    req.session.error = "No se seleccionó ninguna imagen.";
    return res.redirect(`/subbots/${req.params.id}/edit`);
  }

  const photoUrl = `/uploads/subbots/${req.file.filename}`;

  if (subbot.logo_url) {
    const oldPath = path.join(PUBLIC_DIR, subbot.logo_url);
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  }

  await updateSubBot(req.params.id, { logo_url: photoUrl });
  
  const updatedSubbot = await getSubBot(req.params.id);
  if (updatedSubbot?.phone_number) {
    await syncConfigFromDb(updatedSubbot.phone_number, updatedSubbot).catch(() => {});
  }
  
  const { emitToUser } = await import("../socket.js");
  emitToUser((req.user as any).id, "subbot-status", {
    subbotId: req.params.id,
    status: "updated",
  });

  req.session.success = "Foto actualizada exitosamente.";
  res.redirect(`/subbots/${req.params.id}/edit`);
});

router.post("/:id/photo/delete", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }

  if (subbot.logo_url) {
    const oldPath = path.join(PUBLIC_DIR, subbot.logo_url);
    if (fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
    await updateSubBot(req.params.id, { logo_url: null });
    const updated = await getSubBot(req.params.id);
    if (updated?.phone_number) {
      await syncConfigFromDb(updated.phone_number, updated).catch(() => {});
    }
  }

  req.session.success = "Foto eliminada.";
  res.redirect(`/subbots/${req.params.id}/edit`);
});

export default router;

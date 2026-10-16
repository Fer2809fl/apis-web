import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { v4 as uuidv4 } from "uuid";
import { tryCallBot } from "../../bridge/botBridge.js";
const syncConfigFromDb = (phone: string, sb: any) => tryCallBot("syncConfigFromDb", [phone, sb]);
import {
createSubBot,
deleteSubBot,
getCommandsBySubBot,
getCommandCatalogCache,
saveCommandCatalogCache,
getSubBot,
getSubBotStats,
getSubBotsByUser,
resetSubBotStats,
updateSubBot
} from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";
import { issueActiveBotToken, getActiveBotTokenStatus } from "../services/pairingTokens.js";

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
  const customCommands = await getCommandsBySubBot(subbot.id);
  let publicCommands: any[] = [];
  try {
    const live = await tryCallBot("commands:list", []);
    if (Array.isArray(live) && live.length > 0) {
      publicCommands = live.filter((cmd: any) => {
        if (!cmd || typeof cmd !== "object" || !String(cmd.name || "").trim()) return false;
        const category = String(cmd.category || cmd.group || "").toLowerCase();
        const permissions = Array.isArray(cmd.permissions) ? cmd.permissions.map((x: any) => String(x).toLowerCase()) : [];
        if (cmd.ownerOnly || cmd.devOnly || cmd.developerOnly || cmd.adminOnly || cmd.isPrivate || cmd.private || cmd.isOwnerOnly) return false;
        if (/(^|[\s_-])(owner|dev|developer|desarrollador|admin|administrator|privado|private|interno|propietario)([\s_-]|$)/i.test(category)) return false;
        if (permissions.some((p: string) => /owner|dev|developer|admin|private|privado|desarrollador|propietario/.test(p))) return false;
        return true;
      });
      await saveCommandCatalogCache(subbot.id, publicCommands);
    }
  } catch {}
  if (!publicCommands.length) {
    const cached = await getCommandCatalogCache(subbot.id);
    publicCommands = (cached?.commands || []).filter((cmd: any) => {
      if (!cmd || !String(cmd.name || "").trim()) return false;
      const category = String(cmd.category || cmd.group || "").toLowerCase();
      const permissions = Array.isArray(cmd.permissions) ? cmd.permissions.map((x: any) => String(x).toLowerCase()) : [];
      if (cmd.ownerOnly || cmd.devOnly || cmd.developerOnly || cmd.adminOnly || cmd.isPrivate || cmd.private || cmd.isOwnerOnly) return false;
      if (/(^|[\s_-])(owner|dev|developer|desarrollador|admin|administrator|privado|private|interno|propietario)([\s_-]|$)/i.test(category)) return false;
      if (permissions.some((p: string) => /owner|dev|developer|admin|private|privado|desarrollador|propietario/.test(p))) return false;
      return true;
    });
  }
  const seenPublic = new Set(publicCommands.map((cmd: any) => String(cmd.name || "").toLowerCase()));
  const customOnly = customCommands.filter((cmd: any) => !seenPublic.has(String(cmd.name || "").toLowerCase())).map((cmd: any) => ({
    ...cmd, category: "personalizados", source: "web"
  }));
  const commands = [...publicCommands, ...customOnly];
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

router.post("/connect-active/token", isAuthenticated, async (req: any, res: any) => {
  const name = String(req.body?.name || "").trim().slice(0, 80) || "Bot conectado";
  try {
    const result = issueActiveBotToken(String((req.user as any).id), name);
    return res.json({ ok: true, ...result });
  } catch (e: any) {
    return res.status(500).json({ ok: false, error: e?.message || "No se pudo generar el token." });
  }
});

router.get("/connect-active/token/:token/status", isAuthenticated, (req: any, res: any) => {
  const status = getActiveBotTokenStatus(String(req.params.token || ""), String((req.user as any).id));
  if (status.status === "claimed" && status.subbotId) {
    return res.json({ status: "claimed", redirect: `/commands/subbot/${status.subbotId}` });
  }
  return res.json({ status: status.status });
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

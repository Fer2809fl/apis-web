import { Router } from "express";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { callBot, tryCallBot } from "../../bridge/botBridge.js";
import { config } from "../../config.js";
import { clearMainLogo, setMainLogo } from "./mainbotAssets.js";
import { getMainBotLogo,getMainBotName,getMainBotPrefix,setMainBotInfo } from "../../bridge/mainBot.js";
const syncConfigFromDb = (phone: string, sb: any) => tryCallBot("syncConfigFromDb", [phone, sb]);
const setMainBotConfig = (patch: any) => {
  const out: any = { ...patch };
  if ("logoPath" in patch && !patch.logoPath) { out.logoPath = ""; setMainBotInfo({ logo: config.globalLogo }); void clearMainLogo(); }
  void tryCallBot("setMainBotConfig", [out]);
  if (patch.name) setMainBotInfo({ name: patch.name });
  if (patch.prefix) setMainBotInfo({ prefix: patch.prefix });
};
const saveMainBotLogo = async (buf: Buffer) => {
  if (!(await setMainLogo(buf))) return false;
  const url = `${config.webUrl}/mainbot/logo.png?v=${Date.now()}`;
  setMainBotInfo({ logo: url });
  void tryCallBot("setMainBotConfig", [{ logoPath: url }]);
  return true;
};
import {
API_ENDPOINTS,
adminCreateApiKey,
adminEnableApiEndpoint,
adminSetApiEndpointDisabled,
deleteCommand,
deleteSubBot,
deleteUserApiKey,
getAllApiEndpointStatuses,
getAllRecentActivity,
getAllSubBots,
getAllUsers,
getConversationMessages,
getMarketplaceCommands,
getSubBot,
getUserActivityLogs,
getUserById,
listUserApiKeysWithUsage,
logUserActivity,
setUserVip,
unpublishMarketplaceCommand,
updateSubBot,
updateUser,
updateUserApiKey
} from "../db/database.js";
import { isAdmin,isAuthenticated } from "../middleware/auth.js";

const router: any = Router();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAINBOT_UPLOAD_DIR = path.join(__dirname, "..", "public", "uploads", "mainbot");
if (!fs.existsSync(MAINBOT_UPLOAD_DIR)) {
  fs.mkdirSync(MAINBOT_UPLOAD_DIR, { recursive: true });
}

const mainbotUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, MAINBOT_UPLOAD_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname) || ".jpg";
      cb(null, `mainbot-${Date.now()}${ext}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = [".jpg", ".jpeg", ".png", ".gif", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error("Formato no permitido. Usa JPG, PNG, GIF o WebP."));
  },
});

router.get("/", isAuthenticated, isAdmin, async (req: any, res: any) => {
  const users = await getAllUsers();
  const subbots = await getAllSubBots();
  const marketplace = await getMarketplaceCommands("all", undefined);
  const apiEndpointStatuses = await getAllApiEndpointStatuses();

  res.render("admin/index", {
    title: "Panel de Administración",
    users,
    subbots,
    marketplace: marketplace.slice(0, 50),
    apiEndpointStatuses,
    mainBotName: getMainBotName(),
    mainBotLogo: getMainBotLogo(),
    mainBotPrefix: getMainBotPrefix(),
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/mainbot/config", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const name = (req.body?.name || "").trim();
    const prefix = (req.body?.prefix || "").trim();
    if (!name) {
      req.session.error = "El nombre no puede quedar vacío.";
      return res.redirect("/admin");
    }
    if (prefix && prefix.length > 3) {
      req.session.error = "El prefijo no puede tener más de 3 caracteres.";
      return res.redirect("/admin");
    }
    setMainBotConfig({ name, prefix: prefix || undefined });
    req.session.success = `Bot principal actualizado: nombre "${name}"${prefix ? ` · prefijo "${prefix}"` : ""}.`;
  } catch {
    req.session.error = "No se pudo guardar la configuración del bot principal.";
  }
  res.redirect("/admin");
});

router.post("/mainbot/logo", isAuthenticated, isAdmin, mainbotUpload.single("logo"), async (req: any, res: any) => {
  try {
    if (!req.file) {
      req.session.error = "No se seleccionó ninguna imagen.";
      return res.redirect("/admin");
    }
    const buffer = fs.readFileSync(req.file.path);
    try { fs.unlinkSync(req.file.path); } catch {}
    const ok = await saveMainBotLogo(buffer);
    if (!ok) {
      req.session.error = "No se pudo procesar el logo (¿es una imagen válida?).";
      return res.redirect("/admin");
    }
    req.session.success = "Logo del bot principal actualizado (menú y web).";
  } catch {
    req.session.error = "No se pudo subir el logo.";
  }
  res.redirect("/admin");
});

router.post("/mainbot/logo/reset", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    setMainBotConfig({ logoPath: undefined });
    req.session.success = "Logo del bot principal restablecido al predeterminado.";
  } catch {
    req.session.error = "No se pudo restablecer el logo.";
  }
  res.redirect("/admin");
});

router.post("/subbots/:id/config", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const subbot = await getSubBot(req.params.id);
    if (!subbot) {
      req.session.error = "Sub-Bot no encontrado.";
      return res.redirect("/admin");
    }
    const name = (req.body?.name || "").trim();
    const prefix = (req.body?.prefix || "").trim();
    if (!name) {
      req.session.error = "El nombre no puede quedar vacío.";
      return res.redirect("/admin");
    }
    if (prefix && prefix.length > 3) {
      req.session.error = "El prefijo no puede tener más de 3 caracteres.";
      return res.redirect("/admin");
    }
    const updates: Record<string, any> = { name };
    if (prefix) updates.prefix = prefix;
    await updateSubBot(req.params.id, updates);
    const updated = await getSubBot(req.params.id);
    if (updated?.phone_number) {
      await syncConfigFromDb(updated.phone_number, updated).catch(() => {});
    }
    req.session.success = `Sub-Bot "${name}" actualizado.`;
  } catch {
    req.session.error = "No se pudo actualizar el Sub-Bot.";
  }
  res.redirect("/admin");
});

router.post("/subbots/:id/logo", isAuthenticated, isAdmin, mainbotUpload.single("logo"), async (req: any, res: any) => {
  try {
    const subbot = await getSubBot(req.params.id);
    if (!subbot) {
      req.session.error = "Sub-Bot no encontrado.";
      return res.redirect("/admin");
    }
    if (!req.file) {
      req.session.error = "No se seleccionó ninguna imagen.";
      return res.redirect("/admin");
    }
    const photoUrl = `/uploads/mainbot/${req.file.filename}`;
    await updateSubBot(req.params.id, { logo_url: photoUrl });
    const updated = await getSubBot(req.params.id);
    if (updated?.phone_number) {
      await syncConfigFromDb(updated.phone_number, updated).catch(() => {});
    }
    req.session.success = `Logo de "${subbot.name}" actualizado.`;
  } catch {
    req.session.error = "No se pudo subir el logo del Sub-Bot.";
  }
  res.redirect("/admin");
});

router.post("/subbots/:id/logo/reset", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const subbot = await getSubBot(req.params.id);
    if (!subbot) {
      req.session.error = "Sub-Bot no encontrado.";
      return res.redirect("/admin");
    }
    if (subbot.logo_url) {
      const oldPath = path.join(__dirname, "..", "public", subbot.logo_url);
      try { fs.unlinkSync(oldPath); } catch {}
    }
    await updateSubBot(req.params.id, { logo_url: null });
    const updated = await getSubBot(req.params.id);
    if (updated?.phone_number) {
      await syncConfigFromDb(updated.phone_number, updated).catch(() => {});
    }
    req.session.success = `Logo de "${subbot.name}" restablecido.`;
  } catch {
    req.session.error = "No se pudo restablecer el logo del Sub-Bot.";
  }
  res.redirect("/admin");
});

router.post("/apis/disable", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { endpoint, minutes, reason } = req.body;
    if (!endpoint) {
      req.session.error = "Falta indicar el endpoint a desactivar.";
      return res.redirect("/admin");
    }
    const mins = minutes ? parseInt(minutes, 10) : 0;
    await adminSetApiEndpointDisabled(endpoint, mins > 0 ? mins : null, (req.user as any).id, reason || "");
    req.session.success = `Endpoint "${endpoint}" desactivado${mins > 0 ? ` por ${mins} minuto(s)` : " indefinidamente"} — solo admins pueden seguir usándolo con su key.`;
  } catch {
    req.session.error = "No se pudo desactivar el endpoint.";
  }
  res.redirect("/admin");
});

router.post("/apis/enable", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { endpoint } = req.body;
    if (!endpoint) {
      req.session.error = "Falta indicar el endpoint a reactivar.";
      return res.redirect("/admin");
    }
    await adminEnableApiEndpoint(endpoint);
    req.session.success = `Endpoint "${endpoint}" reactivado.`;
  } catch {
    req.session.error = "No se pudo reactivar el endpoint.";
  }
  res.redirect("/admin");
});

router.get("/users/:id", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const allUsers = await getAllUsers();
    let user: any = allUsers.find((u: any) => u.id === req.params.id);
    if (!user) {
      user = await getUserById(req.params.id);
      if (!user) {
        req.session.error = "Usuario no encontrado.";
        return res.redirect("/admin");
      }
      user.total_subbots = 0;
      user.total_commands = 0;
      user.total_published = 0;
    }
    const subbots = await getAllSubBots();
    const userSubBots = subbots.filter((s: any) => s.user_id === user.id);
    const userApiKeys = await listUserApiKeysWithUsage(user.id);
    res.render("admin/user", {
      title: `Usuario: ${user.username}`,
      targetUser: user,
      subbots: userSubBots,
      userApiKeys,
      apiEndpoints: API_ENDPOINTS,
      error: req.session.error || null,
      success: req.session.success || null,
    });
    delete req.session.error;
    delete req.session.success;
  } catch (err) {
    console.error("[Admin] User detail error:", err);
    req.session.error = "Error al cargar usuario.";
    res.redirect("/admin");
  }
});

router.post("/users/:id/edit", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { username, email } = req.body;
    const updates: Record<string, any> = {};
    if (username && username.trim()) updates.username = username.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    if (email !== undefined) updates.email = email || null;
    
    if (Object.keys(updates).length > 0) {
      await updateUser(req.params.id, updates);
      req.session.success = "Usuario actualizado.";
    }
    res.redirect("/admin/users/" + req.params.id);
  } catch {
    req.session.error = "Error al actualizar usuario.";
    res.redirect("/admin/users/" + req.params.id);
  }
});

router.post("/users/:id/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const targetUser = await getUserById(req.params.id);
    if (!targetUser) {
      req.session.error = "Usuario no encontrado.";
      return res.redirect("/admin");
    }
    const subbots = await getAllSubBots();
    const userSubBots = subbots.filter((s: any) => s.user_id === req.params.id);
    for (const sb of userSubBots) {
      await deleteSubBot(sb.id);
    }
    const { getDb } = await import("../db/database.js");
    const db = await getDb();
    db.run("DELETE FROM custom_commands WHERE user_id = ?", [req.params.id]);
    db.run("DELETE FROM marketplace_commands WHERE author_id = ?", [req.params.id]);
    db.run("DELETE FROM social_posts WHERE author_id = ?", [req.params.id]);
    db.run("DELETE FROM users WHERE id = ?", [req.params.id]);
    const { save } = await import("../db/database.js");
    save();
    
    req.session.success = `Usuario "${targetUser.username}" eliminado.`;
    res.redirect("/admin");
  } catch {
    req.session.error = "Error al eliminar usuario.";
    res.redirect("/admin");
  }
});

router.post("/users/:id/toggle-admin", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const targetUser = await getUserById(req.params.id);
    if (!targetUser) {
      req.session.error = "Usuario no encontrado.";
      return res.redirect("/admin");
    }
    const newAdmin = targetUser.is_admin ? 0 : 1;
    await updateUser(req.params.id, { is_admin: newAdmin });
    req.session.success = `Admin ${newAdmin ? "concedido" : "revocado"} a ${targetUser.username}.`;
    res.redirect("/admin");
  } catch {
    req.session.error = "Error al cambiar permisos.";
    res.redirect("/admin");
  }
});

router.post("/users/:id/toggle-vip", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const targetUser = await getUserById(req.params.id);
    if (!targetUser) {
      req.session.error = "Usuario no encontrado.";
      return res.redirect("/admin");
    }
    const newVip = !targetUser.is_vip;
    await setUserVip(req.params.id, newVip);
    req.session.success = `VIP ${newVip ? "concedido" : "revocado"} a ${targetUser.username}.`;
    res.redirect("/admin/users/" + req.params.id);
  } catch {
    req.session.error = "Error al cambiar VIP.";
    res.redirect("/admin/users/" + req.params.id);
  }
});

router.post("/keys/create", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { userId, name, tier, endpointLimits } = req.body;
    if (!userId) {
      req.session.error = "Falta indicar el usuario.";
      return res.redirect("/admin");
    }
    const limits = endpointLimits && typeof endpointLimits === "object" ? endpointLimits : {};
    const result = await adminCreateApiKey(userId, {
      name: typeof name === "string" ? name : "",
      tier: typeof tier === "string" ? tier : "free",
      endpointLimits: limits,
    });
    if (result.ok) {
      req.session.success = `Key creada para el usuario${result.key?.key ? `: ${result.key.key}` : ""}.`;
    } else {
      req.session.error = result.error || "No se pudo crear la key.";
    }
  } catch {
    req.session.error = "Error al crear la key.";
  }
  res.redirect(req.body?.userId ? "/admin/users/" + req.body.userId : "/admin");
});

router.post("/keys/:keyId/settings", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { userId, name, tier, endpointLimits } = req.body;
    const result = await updateUserApiKey(req.params.keyId, (req.user as any).id, true, {
      name: typeof name === "string" ? name : "",
      tier: typeof tier === "string" ? tier : undefined,
      endpointLimits: endpointLimits && typeof endpointLimits === "object" ? endpointLimits : {},
    });
    if (result.ok) {
      req.session.success = "Key actualizada correctamente.";
    } else {
      req.session.error = result.error || "No se pudo actualizar la key.";
    }
    res.redirect("/admin/users/" + (userId || ""));
  } catch {
    req.session.error = "Error al actualizar la key.";
    res.redirect("/admin");
  }
});

router.post("/keys/:keyId/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { userId } = req.body;
    const result = await deleteUserApiKey(req.params.keyId, (req.user as any).id, true);
    if (result.ok) {
      req.session.success = "Key eliminada.";
    } else {
      req.session.error = result.error || "No se pudo eliminar la key.";
    }
    res.redirect("/admin/users/" + (userId || ""));
  } catch {
    req.session.error = "Error al eliminar la key.";
    res.redirect("/admin");
  }
});

router.post("/users/:id/force-verify", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const targetUser = await getUserById(req.params.id);
    if (!targetUser) {
      req.session.error = "Usuario no encontrado.";
      return res.redirect("/admin");
    }
    const newVerified = targetUser.is_verified ? 0 : 1;
    await updateUser(req.params.id, { is_verified: newVerified });
    req.session.success = `Verificación ${newVerified ? "concedida" : "revocada"} para ${targetUser.username}.`;
    await logUserActivity({
      userId: (req.user as any).id,
      action: newVerified ? "force_verify" : "force_unverify",
      details: `Admin cambió verificación de ${targetUser.username} a ${newVerified ? "verificado" : "no verificado"}`,
    });
    res.redirect("/admin/users/" + req.params.id);
  } catch {
    req.session.error = "Error al cambiar verificación.";
    res.redirect("/admin/users/" + req.params.id);
  }
});

router.post("/users/:id/change-password", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { newPassword, confirmPassword } = req.body;
    if (!newPassword || newPassword.length < 6) {
      req.session.error = "La contraseña debe tener al menos 6 caracteres.";
      return res.redirect("/admin/users/" + req.params.id);
    }
    if (newPassword !== confirmPassword) {
      req.session.error = "Las contraseñas no coinciden.";
      return res.redirect("/admin/users/" + req.params.id);
    }
    const targetUser = await getUserById(req.params.id);
    if (!targetUser) {
      req.session.error = "Usuario no encontrado.";
      return res.redirect("/admin");
    }
    const bcrypt = await import("bcryptjs");
    const hashedPassword = bcrypt.hashSync(newPassword, 10);
    await updateUser(req.params.id, { password: hashedPassword });
    await logUserActivity({
      userId: (req.user as any).id,
      action: "admin_change_password",
      details: `Admin cambió contraseña de ${targetUser.username}`,
    });
    req.session.success = `Contraseña de ${targetUser.username} actualizada.`;
    res.redirect("/admin/users/" + req.params.id);
  } catch (err) {
    console.error("[Admin] Change password error:", err);
    req.session.error = "Error al cambiar contraseña.";
    res.redirect("/admin/users/" + req.params.id);
  }
});

router.get("/marketplace", isAuthenticated, isAdmin, async (req: any, res: any) => {
  const commands = await getMarketplaceCommands("all", undefined);
  res.render("admin/marketplace", {
    title: "Marketplace - Admin",
    commands,
    error: req.session.error || null,
    success: req.session.success || null,
  });
  delete req.session.error;
  delete req.session.success;
});

router.post("/marketplace/:id/unpublish", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    await unpublishMarketplaceCommand(req.params.id);
    req.session.success = "Comando eliminado del Marketplace.";
    res.redirect("/admin");
  } catch {
    req.session.error = "Error al eliminar del Marketplace.";
    res.redirect("/admin");
  }
});

router.post("/commands/:id/delete", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    await deleteCommand(req.params.id);
    req.session.success = "Comando eliminado.";
  } catch {
    req.session.error = "Error al eliminar comando.";
  }
  res.redirect("/admin");
});

router.get("/main-bot/status", isAuthenticated, isAdmin, async (_req: any, res: any) => {
  const { config } = await import("../../config.js");
  const info: any = await tryCallBot("mainBot:status", [], null);
  res.json({
    success: true,
    botOnline: !!info,
    linked: !!info?.linked,
    phoneNumber: info?.phoneNumber || "",
    configPhone: info?.configPhone || config.phoneNumber || process.env.BOT_PHONE || "",
  });
});

router.get("/conversations", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { getDb } = await import("../db/database.js");
    const db = await getDb();
    const result = db.exec(`
      SELECT c.*,
        u1.username as user1_name, u2.username as user2_name
      FROM conversations c
      LEFT JOIN users u1 ON c.user1_id = u1.id
      LEFT JOIN users u2 ON c.user2_id = u2.id
      ORDER BY c.last_message_at DESC
    `);
    const conversations = result.length > 0 ? result[0].values.map((row: any[]) => {
      const cols = result[0].columns;
      return cols.reduce((obj: any, col: string, i: number) => { obj[col] = row[i]; return obj; }, {});
    }) : [];
    res.json({ success: true, conversations });
  } catch (err) {
    console.error("[Admin] Get conversations:", err);
    res.json({ success: false, conversations: [] });
  }
});

router.get("/conversations/:id/messages", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const messages = await getConversationMessages(req.params.id, 100);
    res.json({ success: true, messages });
  } catch (err) {                console.error("[Admin] Get conversation messages:", err);
    res.json({ success: false, messages: [] });
  }
});

router.get("/users/:id/activity", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const logs = await getUserActivityLogs(req.params.id, 50);
    res.json({ success: true, logs });
  } catch (err) {
    console.error("[Admin] Get activity logs:", err);
    res.json({ success: false, logs: [] });
  }
});

router.get("/activity/recent", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const logs = await getAllRecentActivity(100);
    res.json({ success: true, logs });
  } catch (err) {
    console.error("[Admin] Get recent activity:", err);
    res.json({ success: false, logs: [] });
  }
});

router.post("/main-bot/pairing", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const { phoneNumber } = req.body;
    if (!phoneNumber || !/^\d{8,15}$/.test(phoneNumber.replace(/[^\d]/g, ""))) {
      return res.json({ success: false, error: "Número inválido. Debe tener entre 8 y 15 dígitos con código de país." });
    }
    const out: any = await callBot("mainBot:pairing", [phoneNumber.replace(/[^\d]/g, "")], 60_000);
    res.json({ success: true, ...out });
  } catch (err: any) {
    res.json({ success: false, error: err.message || "Error al generar código" });
  }
});

export default router;

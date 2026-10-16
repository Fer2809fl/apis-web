import { Router } from "express";
import path from "node:path";
import { v4 as uuidv4 } from "uuid";
import { callBot, generateAndInstall } from "../../bridge/botBridge.js";
import {
getCommandCatalogCache,
saveCommandCatalogCache,
getCommandStylesCache,
saveCommandStyleCache,
createCommand,
deleteCommand,
getCommand,
getCommandsBySubBot,
getInstalledCommands,
getMarketplaceCommand,
getMarketplaceCommands,
getSubBot,
getSubBotsByUser,
installMarketplaceCommand,isCommandInstalled,
likeMarketplaceCommand,
publishToMarketplace,
unpublishMarketplaceCommand,
updateCommand
} from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";

const router: any = Router();

function isPublicCommand(cmd: any): boolean {
  if (!cmd || typeof cmd !== "object") return false;
  const category = String(cmd.category || cmd.group || "").toLowerCase();
  const permissions = Array.isArray(cmd.permissions) ? cmd.permissions.map((x: any) => String(x).toLowerCase()) : [];
  if (cmd.ownerOnly || cmd.devOnly || cmd.developerOnly || cmd.adminOnly || cmd.isPrivate || cmd.private || cmd.isOwnerOnly) return false;
  if (/(^|[\s_-])(owner|dev|developer|desarrollador|admin|administrator|privado|private|interno|propietario)([\s_-]|$)/i.test(category)) return false;
  if (permissions.some((p: string) => /owner|dev|developer|admin|private|privado|desarrollador|propietario/.test(p))) return false;
  return !!String(cmd.name || "").trim();
}

async function getCommandCatalog(subbotId: string): Promise<{ commands: any[]; botOnline: boolean; updatedAt?: string }> {
  let runtimeCommands: any[] = [];
  let botOnline = false;
  let updatedAt: string | undefined;
  try {
    const response = await callBot("commands:list", [], 12000);
    const received = Array.isArray(response) ? response.filter(isPublicCommand) : [];
    botOnline = true;
    if (received.length > 0) {
      runtimeCommands = received;
      await saveCommandCatalogCache(subbotId, runtimeCommands);
      updatedAt = new Date().toISOString();
    } else {
      const cached = await getCommandCatalogCache(subbotId);
      runtimeCommands = (cached?.commands || []).filter(isPublicCommand);
      updatedAt = cached?.updated_at;
    }
  } catch {
    const cached = await getCommandCatalogCache(subbotId);
    runtimeCommands = (cached?.commands || []).filter(isPublicCommand);
    return { commands: mergeCustomCommands(runtimeCommands, await getCommandsBySubBot(subbotId)), botOnline: false, updatedAt: cached?.updated_at };
  }
  const custom = await getCommandsBySubBot(subbotId);
  return { commands: mergeCustomCommands(runtimeCommands, custom), botOnline, updatedAt: updatedAt || new Date().toISOString() };
}

function mergeCustomCommands(runtimeCommands: any[], custom: any[]): any[] {
  const seen = new Set(runtimeCommands.map((c: any) => String(c.name || "").toLowerCase()));
  const customOnly = custom.filter((c: any) => !seen.has(String(c.name || "").toLowerCase())).map((c: any) => ({
    name: c.name, aliases: String(c.aliases || "").split(",").map((x: string) => x.trim()).filter(Boolean),
    description: c.description || "Comando personalizado", category: "personalizados", source: "web", id: c.id, response_type: c.response_type
  }));
  return [...runtimeCommands, ...customOnly];
}


router.get("/", isAuthenticated, async (req: any, res: any) => {
  const subbots = await getSubBotsByUser((req.user as any).id);
  res.render("commands/index", { title: "Comandos", subbots });
});

router.get("/style/:subbotId", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.subbotId);
  if (!subbot) return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
  const commands = await getCommandsBySubBot(req.params.subbotId);
  let liveCommands: any[] = [];
  let commandStyles: Record<string, string> = {};
  let botOnline = false;
  let updatedAt: string | undefined;
  const savedStyles = await getCommandStylesCache(req.params.subbotId);
  try {
    const response = await callBot("commands:list", [], 12000);
    const received = (Array.isArray(response) ? response : []).filter(isPublicCommand);
    if (received.length > 0) {
      liveCommands = received;
      await saveCommandCatalogCache(req.params.subbotId, liveCommands);
    } else {
      const cached = await getCommandCatalogCache(req.params.subbotId);
      liveCommands = (cached?.commands || []).filter(isPublicCommand);
    }
    try {
      const scope = subbot.phone_number || subbot.session_id || "main";
      const remoteStyles = await callBot("commands:styles:get", [scope], 12000) || {};
      commandStyles = { ...remoteStyles };
      for (const [styleName, template] of Object.entries(savedStyles?.styles || {})) {
        if (String(commandStyles[styleName] || "") !== String(template || "")) {
          await callBot("commands:styles:set", [styleName, template, scope], 12000);
        }
      }
      commandStyles = { ...commandStyles, ...(savedStyles?.styles || {}) };
    } catch {
      commandStyles = { ...(savedStyles?.styles || {}) };
    }
    botOnline = true;
    updatedAt = new Date().toISOString();
  } catch {
    const cached = await getCommandCatalogCache(req.params.subbotId);
    liveCommands = (cached?.commands || []).filter(isPublicCommand);
    commandStyles = { ...(savedStyles?.styles || {}) };
    updatedAt = cached?.updated_at || savedStyles?.updated_at;
  }
  const selectedCommand = String(req.query.command || "").trim().toLowerCase();
  res.render("commands/style", { title: `Estilos de comandos: ${subbot.name}`, subbot, commands, liveCommands, commandStyles, botOnline, updatedAt, selectedCommand });
});

router.post("/style/:subbotId", isAuthenticated, async (req: any, res: any) => {
  try {
    const subbot = await getSubBot(req.params.subbotId);
    if (!subbot) return res.status(404).json({ success: false, error: "Sub-Bot no encontrado." });
    if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) return res.status(403).json({ success: false, error: "No tienes permiso." });
    const name = String(req.body?.name || "").trim().toLowerCase();
    if (!name) return res.status(400).json({ success: false, error: "Selecciona un comando antes de guardar." });
    const template = String(req.body?.template || "").slice(0, 6000);
    const savedStyles = await saveCommandStyleCache(subbot.id, name, template);
    try {
      const styles = await callBot("commands:styles:set", [name, template, subbot.phone_number || subbot.session_id || "main"], 12000);
      return res.json({ success: true, pending: false, styles });
    } catch {
      return res.json({ success: true, pending: true, styles: savedStyles, message: "El estilo quedó guardado y se aplicará cuando el bot vuelva a conectarse." });
    }
  } catch (e: any) {
    res.status(503).json({ success: false, error: e?.message || "No se pudo guardar el estilo." });
  }
});

router.get("/subbot/:subbotId/live", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.subbotId);
  if (!subbot || (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin)) return res.status(403).json({ success: false, error: "No tienes permiso." });
  try {
    const catalog = await getCommandCatalog(req.params.subbotId);
    res.json({ success: true, commands: catalog.commands, botOnline: catalog.botOnline, updatedAt: catalog.updatedAt || new Date().toISOString() });
  } catch (e: any) { res.status(503).json({ success: false, error: e?.message || "No se pudo actualizar la lista." }); }
});
router.get("/subbot/:subbotId", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.subbotId);
  if (!subbot) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
  }
  const commands = await getCommandsBySubBot(req.params.subbotId);
  const installed = await getInstalledCommands(req.params.subbotId);
  const catalog = await getCommandCatalog(req.params.subbotId);
  res.render("commands/list", { title: `Comandos: ${subbot.name}`, subbot, commands, installed, liveCommands: catalog.commands, botOnline: catalog.botOnline, catalogUpdatedAt: catalog.updatedAt });
});

router.get("/subbot/:subbotId/create", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.subbotId);
  if (!subbot) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  }
  if (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
  }
  res.render("commands/create", { title: "Crear Comando", subbot });
});

router.post("/subbot/:subbotId/create", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.subbotId);
  if (!subbot) {
    req.session.error = "Sub-Bot no encontrado.";
    return res.redirect("/subbots");
  }

  const { name, aliases, description, response_type, response_content } = req.body;

  if (!name || !response_content) {
    req.session.error = "Nombre y contenido de respuesta son obligatorios.";
    return res.redirect(`/commands/subbot/${req.params.subbotId}/create`);
  }

  const id = `cmd-${uuidv4().slice(0, 8)}`;
  const ok = await createCommand({
    id,
    subbot_id: req.params.subbotId,
    user_id: (req.user as any).id,
    name: name.toLowerCase().replace(/[^a-z0-9_]/g, ""),
    aliases: aliases || "",
    description: description || "",
    response_type: response_type || "text",
    response_content,
  });

  if (ok) {
    req.session.success = `Comando "${name}" creado exitosamente.`;
  } else {
    req.session.error = "Error al crear el comando.";
  }
  res.redirect(`/commands/subbot/${req.params.subbotId}`);
});

router.get("/:id/edit", isAuthenticated, async (req: any, res: any) => {
  const command = await getCommand(req.params.id);
  if (!command) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Comando no encontrado.", user: req.user });
  }
  if (command.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
  }
  const subbot = await getSubBot(command.subbot_id);
  res.render("commands/edit", { title: "Editar Comando", command, subbot });
});

router.post("/:id/edit", isAuthenticated, async (req: any, res: any) => {
  const command = await getCommand(req.params.id);
  if (!command) {
    req.session.error = "Comando no encontrado.";
    return res.redirect("/commands");
  }

  const { name, aliases, description, response_type, response_content } = req.body;
  const updates: Record<string, any> = {};
  if (name) updates.name = name.toLowerCase().replace(/[^a-z0-9_]/g, "");
  if (aliases !== undefined) updates.aliases = aliases;
  if (description !== undefined) updates.description = description;
  if (response_type) updates.response_type = response_type;
  if (response_content) updates.response_content = response_content;

  await updateCommand(req.params.id, updates);
  req.session.success = "Comando actualizado.";
  res.redirect(`/commands/subbot/${command.subbot_id}`);
});

router.post("/:id/delete", isAuthenticated, async (req: any, res: any) => {
  const command = await getCommand(req.params.id);
  if (!command) {
    req.session.error = "Comando no encontrado.";
    return res.redirect("/commands");
  }
  await deleteCommand(req.params.id);
  req.session.success = "Comando eliminado.";
  res.redirect(`/commands/subbot/${command.subbot_id}`);
});

router.post("/:id/publish", isAuthenticated, async (req: any, res: any) => {
  const command = await getCommand(req.params.id);
  if (!command) {
    req.session.error = "Comando no encontrado.";
    return res.redirect("/commands");
  }

  const { category } = req.body;
  const marketId = `market-${uuidv4().slice(0, 8)}`;

  const ok = await publishToMarketplace({
    id: marketId,
    original_command_id: command.id,
    author_id: (req.user as any).id,
    author_name: (req.user as any).username,
    name: command.name,
    aliases: command.aliases,
    description: command.description || "Sin descripción",
    category: category || "general",
    response_type: command.response_type,
    response_content: command.response_content,
  });

  if (ok) {
    await updateCommand(command.id, { is_published: 1 });
    req.session.success = "Comando publicado en el Marketplace.";
  } else {
    req.session.error = "Error al publicar el comando.";
  }
  res.redirect(`/commands/subbot/${command.subbot_id}`);
});

router.get("/marketplace", async (req: any, res: any) => {
  const category = typeof req.query.category === "string" ? req.query.category : "all";
  const search = typeof req.query.search === "string" ? req.query.search : "";
  const commands = await getMarketplaceCommands(category, search);
  
  let subbots: any[] = [];
  if (req.isAuthenticated()) {
    subbots = await getSubBotsByUser((req.user as any).id);
  }

  res.render("marketplace/browse", {
    title: "Marketplace de Comandos",
    commands,
    subbots,
    currentCategory: category,
    search: search || "",
    categories: [
      { id: "all", name: "Todos" },
      { id: "general", name: "General" },
      { id: "diversion", name: "Diversión" },
      { id: "utilidad", name: "Utilidad" },
      { id: "moderacion", name: "Moderación" },
      { id: "economia", name: "Economía" },
      { id: "imagenes", name: "Imágenes" },
      { id: "anime", name: "Anime" },
    ],
  });
});

router.get("/marketplace/:id", async (req: any, res: any) => {
  const command = await getMarketplaceCommand(req.params.id);
  if (!command) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Comando no encontrado en el Marketplace.", user: req.user || null });
  }

  let isInstalled = false;
  let subbots: any[] = [];
  if (req.isAuthenticated()) {
    subbots = await getSubBotsByUser((req.user as any).id);
    for (const sb of subbots) {
      if (await isCommandInstalled(req.params.id, (req.user as any).id, sb.id)) {
        isInstalled = true;
        break;
      }
    }
  }

  res.render("marketplace/detail", {
    title: command.name,
    marketCommand: command,
    isInstalled,
    subbots,
  });
});

router.post("/marketplace/:id/install", isAuthenticated, async (req: any, res: any) => {
  const { subbot_id } = req.body;
  if (!subbot_id) {
    req.session.error = "Selecciona un Sub-Bot para instalar el comando.";
    return res.redirect(`/commands/marketplace/${req.params.id}`);
  }

  const alreadyInstalled = await isCommandInstalled(req.params.id, (req.user as any).id, subbot_id);
  if (alreadyInstalled) {
    req.session.error = "Este comando ya está instalado en ese Sub-Bot.";
    return res.redirect(`/commands/marketplace/${req.params.id}`);
  }

  const ok = await installMarketplaceCommand(req.params.id, (req.user as any).id, subbot_id);
  if (ok) {
    req.session.success = "Comando instalado exitosamente.";
  } else {
    req.session.error = "Error al instalar el comando.";
  }
  res.redirect(`/commands/subbot/${subbot_id}`);
});

router.post("/:id/unpublish", isAuthenticated, async (req: any, res: any) => {
  const command = await getCommand(req.params.id);
  if (!command) {
    req.session.error = "Comando no encontrado.";
    return res.redirect("/commands");
  }
  if (command.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
    req.session.error = "No tienes permiso.";
    return res.redirect(`/commands/subbot/${command.subbot_id}`);
  }

  const allMarket = await getMarketplaceCommands("all", undefined);
  const marketCmd = allMarket.find((m: any) => m.original_command_id === command.id);
  if (marketCmd) {
    await unpublishMarketplaceCommand(marketCmd.id);
  }
  await updateCommand(command.id, { is_published: 0 });
  req.session.success = "Comando retirado del Marketplace.";
  res.redirect(`/commands/subbot/${command.subbot_id}`);
});

router.post("/marketplace/:id/like", isAuthenticated, async (req: any, res: any) => {
  await likeMarketplaceCommand(req.params.id);
  res.redirect(`/commands/marketplace/${req.params.id}`);
});

router.post("/ai-generate", isAuthenticated, async (req: any, res: any) => {
  try {
    const { prompt } = req.body;
    
    if (!prompt || prompt.trim().length < 5) {
      return res.json({ success: false, error: "Describe qué debe hacer el comando (mín 5 caracteres)." });
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return res.json({ success: false, error: "API key de OpenRouter no configurada. Agrega OPENROUTER_API_KEY en tu .env" });
    }
    const gi = await generateAndInstall(prompt, apiKey);
    const result: any = gi?.result;
    let live = !!gi?.live;
    
    if (!result) {
      return res.json({ success: false, error: "La IA no pudo generar el comando. Intenta con una descripción más clara." });
    }

    res.json({
      success: true,
      command: {
        name: result.name,
        aliases: result.aliases,
        description: result.description,
        category: "plugins",
        filePath: result.filePath.replace(process.cwd(), ""),
      },
      message: live
        ? `Comando "${result.name}" generado y activado — ya puedes usarlo en WhatsApp.`
        : `Comando "${result.name}" generado. Se activará cuando el bot inicie/reinicie.`,
    });
  } catch (err) {
    console.error("[AI Command] Route error:", err);
    res.status(500).json({ success: false, error: "Error al generar el comando." });
  }
});

router.post("/:id/test", isAuthenticated, async (req: any, res: any) => {
  try {
    const command = await getCommand(req.params.id);
    if (!command) {
      return res.json({ success: false, error: "Comando no encontrado." });
    }
    if (command.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
      return res.json({ success: false, error: "No tienes permiso." });
    }

    const { testUser, testNumber, testBotName } = req.body;
    const userName = testUser || (req.user as any).username || "Usuario";
    const userNumber = testNumber || "5214181234567";
    const botName = testBotName || "TestBot";

    let processedContent = command.response_content
      .replace(/{user}/g, userName)
      .replace(/{number}/g, userNumber)
      .replace(/{name}/g, botName)
      .replace(/{time}/g, new Date().toLocaleTimeString())
      .replace(/{date}/g, new Date().toLocaleDateString());

    let imageUrl = "";
    let caption = "";

    if (command.response_type === "image") {
      const parts = command.response_content.split("|");
      imageUrl = parts[0]?.trim() || "";
      caption = parts.slice(1).join("|") || "";
      caption = caption
        .replace(/{user}/g, userName)
        .replace(/{number}/g, userNumber)
        .replace(/{name}/g, botName)
        .replace(/{time}/g, new Date().toLocaleTimeString())
        .replace(/{date}/g, new Date().toLocaleDateString());
    }

    const result: any = {
      success: true,
      type: command.response_type,
      name: command.name,
      processedContent,
    };

    if (imageUrl) {
      result.imageUrl = imageUrl;
      result.caption = caption;
    }

    try {
      if (req.body.sendToWhatsApp && req.body.whatsappNumber) {
        const { callBot } = await import("../../bridge/botBridge.js");
        const targetNumber = req.body.whatsappNumber.replace(/\D/g, "");
        const chatId = `${targetNumber}@s.whatsapp.net`;
        const payload = (command.response_type === "image" && imageUrl)
          ? { image: { url: imageUrl }, caption: caption || processedContent }
          : { text: processedContent };
        await callBot("wa:send", [chatId, payload]);
        result.whatsappSent = true;
        result.sentTo = targetNumber;
      }
    } catch (waErr) {
      console.log("[Test] WhatsApp send error:", waErr);
      result.whatsappError = "No se pudo enviar a WhatsApp";
    }

    res.json(result);
  } catch (err) {
    console.error("[Test] Error:", err);
    res.status(500).json({ success: false, error: "Error al procesar el comando." });
  }
});

export default router;

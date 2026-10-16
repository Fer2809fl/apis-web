import { Router } from "express";
import path from "node:path";
import { v4 as uuidv4 } from "uuid";
import { createCommand,deleteCommand,getCommand,getCommandsBySubBot,getMarketplaceCommands,getSubBot,getSubBotsByUser,publishToMarketplace,unpublishMarketplaceCommand,updateCommand } from "../db/database.js";
import { installPlugin, generateAndInstall } from "../../bridge/botBridge.js";
import { isAuthenticated } from "../middleware/auth.js";

const router: any = Router();

function canAccessResource(resource: any, user: any): boolean {
  return !!resource && (String(resource.user_id) === String(user?.id) || !!user?.is_admin);
}

async function installSavedFlow(flowId: string, targetSubbotId?: string): Promise<{ saved: boolean; live: boolean; online: boolean }> {
  const flow = await getCommand(flowId);
  if (!flow || flow.response_type !== "flow") throw new Error("Flujo guardado no encontrado.");
  const flowData = JSON.parse(flow.response_content);
  const subbot = await getSubBot(targetSubbotId || flow.subbot_id);
  const { generatePluginFromFlow } = await import("../../services/botServices.js");
  const plugin = generatePluginFromFlow(flowData, flow.name, subbot?.prefix || ".", subbot?.session_id || "", { level: flowData.permissions || "all", premium: false }, flow.description || "", flowData.variables || {});
  return installPlugin(plugin.fileName, plugin.code);
}

router.get("/workspace", isAuthenticated, async (req: any, res: any) => {
  const virtualSubbot = {
    id: "standalone",
    name: "Standalone",
    prefix: ".",
    user_id: (req.user as any).id,
    is_linked: 0,
  };
  res.render("flows/editor", {
    title: "Taller de Flujos",
    subbot: virtualSubbot,
    flow: null,
    editMode: false,
    standalone: true
  });
});

router.get("/", isAuthenticated, async (req: any, res: any) => {
  const userId = (req.user as any).id;
  const subbots = await getSubBotsByUser(userId);
  const allFlows: any[] = [];
  const allCommands: any[] = [];

  for (const sb of subbots) {
    const commands = await getCommandsBySubBot(sb.id);
    allFlows.push(...commands
      .filter((c: any) => c.response_type === "flow")
      .map((f: any) => ({ ...f, subbot_name: sb.name, subbot_prefix: sb.prefix })));
    allCommands.push(...commands
      .filter((c: any) => c.response_type !== "flow")
      .map((cmd: any) => ({ ...cmd, subbot_name: sb.name, subbot_prefix: sb.prefix })));
  }

  res.render("flows/list", { title: "Automatizaciones", flows: allFlows, commands: allCommands, subbots });
});

router.get("/create/:subbotId", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.subbotId);
  if (!subbot) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  }
  if (!canAccessResource(subbot, req.user)) return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para editar este Sub-Bot.", user: req.user });
  res.render("flows/editor", { title: "Creador de Flujos", subbot, flow: null, editMode: false, standalone: false });
});

router.get("/edit/:id", isAuthenticated, async (req: any, res: any) => {
  const flow = await getCommand(req.params.id);
  if (!flow || flow.response_type !== "flow") return res.status(404).render("error", { title: "No Encontrado", error: "Flujo no encontrado.", user: req.user });
  if (!canAccessResource(flow, req.user)) return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para editar este flujo.", user: req.user });
  const subbot = await getSubBot(flow.subbot_id);
  if (!subbot) {
    const virtualSubbot = {
      id: "standalone",
      name: "Standalone",
      prefix: ".",
      user_id: (req.user as any).id,
      is_linked: 0,
    };
    return res.render("flows/editor", { title: `Editar: ${flow.name}`, subbot: virtualSubbot, flow, editMode: true, standalone: true });
  }
  res.render("flows/editor", { title: `Editar: ${flow.name}`, subbot, flow, editMode: true, standalone: false });
});

router.post("/save", isAuthenticated, async (req: any, res: any) => {
  try {
    const { subbotId, flowId, name, description, response_content } = req.body;
    
    let parsedFlow: any;
    try {
      parsedFlow = typeof response_content === "string" ? JSON.parse(response_content) : response_content;
    } catch {
      return res.status(400).json({ success: false, error: "Formato de contenido inválido" });
    }
    
    const nodes = parsedFlow.nodes;
    const edges = parsedFlow.edges || [];
    const permissions = parsedFlow.permissions || "all";
    const scope = parsedFlow.scope || "both";
    
    if (!name || !nodes || nodes.length === 0) {
      return res.status(400).json({ success: false, error: "Nombre y nodos son obligatorios" });
    }

    if (flowId) {
      const existing = await getCommand(String(flowId));
      if (!existing || existing.response_type !== "flow") return res.status(404).json({ success: false, error: "Flujo no encontrado." });
      if (!canAccessResource(existing, req.user)) return res.status(403).json({ success: false, error: "No tienes permiso para modificar este flujo." });
    }

    const flowContent = JSON.stringify({ 
      nodes,
      edges,
      permissions,
      scope,
      variables: parsedFlow.variables || {},
      version: "2.0"
    });

    if (flowId) {
      await updateCommand(flowId, {
        name: name.toLowerCase().replace(/[^a-z0-9_]/g, ""),
        description: description || "",
        response_content: flowContent,
        response_type: "flow",
      });
      let runtime = { saved: false, live: false, online: false };
      try { runtime = await installSavedFlow(String(flowId)); }
      catch (e: any) { console.error("[Flows] Runtime sync after update failed:", e?.message || e); }
      return res.json({ success: true, id: flowId, flowId, runtime, message: runtime.live ? "Flujo guardado e instalado en el bot." : "Flujo guardado; el bot no confirmó la activación en caliente." });
    }

    let targetSubbotId = subbotId;
    if (!targetSubbotId || typeof targetSubbotId !== "string") return res.status(400).json({ success: false, error: "Sub-Bot no válido." });
    if (subbotId !== "standalone") {
      const targetSubbot = await getSubBot(String(subbotId));
      if (!targetSubbot || !canAccessResource(targetSubbot, req.user)) return res.status(403).json({ success: false, error: "No tienes permiso para crear flujos en este Sub-Bot." });
    }
    if (subbotId === "standalone") {
      const userSubBots = await getSubBotsByUser((req.user as any).id);
      if (userSubBots.length > 0) {
        targetSubbotId = userSubBots[0].id;
      } else {
        const { createSubBot } = await import("../db/database.js");
        const wsId = `ws-${uuidv4().slice(0, 8)}`;
        await createSubBot({
          id: wsId,
          user_id: (req.user as any).id,
          name: "Mi Taller",
          prefix: req.body.prefix || ".",
        });
        targetSubbotId = wsId;
      }
    }

    const newId = `flow-${uuidv4().slice(0, 8)}`;
    await createCommand({
      id: newId,
      subbot_id: targetSubbotId,
      user_id: (req.user as any).id,
      name: name.toLowerCase().replace(/[^a-z0-9_]/g, ""),
      description: description || "",
      response_type: "flow",
      response_content: flowContent,
    });
    let runtime = { saved: false, live: false, online: false };
    try { runtime = await installSavedFlow(newId); }
    catch (e: any) { console.error("[Flows] Runtime sync after create failed:", e?.message || e); }
    return res.json({ success: true, id: newId, flowId: newId, runtime, message: runtime.live ? "Flujo guardado e instalado en el bot." : "Flujo guardado; el bot no confirmó la activación en caliente." });
  } catch (err: any) {
    console.error("[Flows] Save error:", err);
    return res.status(500).json({ success: false, error: err.message || "Error al guardar" });
  }
});


/** Reinstala un flujo ya guardado en el runtime del bot sin crear un duplicado en la base de datos. */
router.post("/:id/sync", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(String(req.params.id));
    if (!flow || flow.response_type !== "flow") { req.session.error = "No se encontró el flujo."; return res.redirect("/flows"); }
    if (!canAccessResource(flow, req.user)) return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para sincronizar este flujo.", user: req.user });
    const targetSubbotId = String(req.body.subbotId || "");
    if (!targetSubbotId) { req.session.error = "Selecciona el bot donde quieres sincronizar este comando."; return res.redirect("/flows"); }
    const targetSubbot = await getSubBot(targetSubbotId);
    if (!targetSubbot || !canAccessResource(targetSubbot, req.user)) { req.session.error = "El bot seleccionado no existe o no pertenece a tu cuenta."; return res.redirect("/flows"); }
    const runtime = await installSavedFlow(String(flow.id), targetSubbotId);
    if (runtime.live) req.session.success = "El comando " + flow.name + " se sincronizó en " + targetSubbot.name + ".";
    else if (runtime.saved) req.session.error = "El comando se guardó, pero " + targetSubbot.name + " no confirmó la activación en caliente. Revisa los logs del bot.";
    else req.session.error = "No se pudo sincronizar en " + targetSubbot.name + ". Comprueba que el bot esté conectado a la web.";
    return res.redirect("/flows");
  } catch (err: any) { req.session.error = err && err.message ? err.message : "No se pudo sincronizar el flujo."; return res.redirect("/flows"); }
});

router.post("/:id/delete", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(String(req.params.id));
    if (!flow || flow.response_type !== "flow") { req.session.error = "Flujo no encontrado."; return res.redirect("/flows"); }
    if (!canAccessResource(flow, req.user)) return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para eliminar este flujo.", user: req.user });
    await deleteCommand(req.params.id);
    req.session.success = "Flujo eliminado.";
    return res.redirect("/flows");
  } catch (err: any) {
    console.error("[Flows] Delete error:", err);
    req.session.error = "No se pudo eliminar el flujo.";
    return res.redirect("/flows");
  }
});

router.get("/link/:id", isAuthenticated, async (req: any, res: any) => {
  const subbot = await getSubBot(req.params.id);
  if (!subbot) {
    return res.status(404).render("error", { title: "No Encontrado", error: "Sub-Bot no encontrado.", user: req.user });
  }
  if (!canAccessResource(subbot, req.user)) {
    return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso para vincular este Sub-Bot.", user: req.user });
  }
  res.render("subbots/link", { title: `Vincular: ${subbot.name}`, subbot, user: (req as any).user });
});

router.get("/:id/download/js", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") {
      return res.status(404).render("error", { title: "No Encontrado", error: "Flujo no encontrado.", user: req.user });
    }
    if (flow.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
      return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
    }

    const { generatePluginFromFlow } = await import("../../services/botServices.js");
    const flowData = JSON.parse(flow.response_content);
    const subbot = await getSubBot(flow.subbot_id);

    const plugin = generatePluginFromFlow(
      flowData,
      flow.name,
      subbot?.prefix || ".",
      subbot?.session_id || "",
      { level: flowData.permissions || "all", premium: false },
      flow.description || "",
      flowData.variables || {}
    );

    res.setHeader("Content-Type", "application/javascript");
    res.setHeader("Content-Disposition", `attachment; filename="${flow.name}.js"`);
    res.send(plugin.code);
  } catch (err: any) {
    console.error("[Flows] Download JS error:", err);
    res.status(500).render("error", { title: "Error", error: "Error al generar el plugin.", user: req.user });
  }
});

router.get("/:id/download/ts", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") {
      return res.status(404).render("error", { title: "No Encontrado", error: "Flujo no encontrado.", user: req.user });
    }
    if (flow.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
      return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
    }

    const { generatePluginFromFlow } = await import("../../services/botServices.js");
    const flowData = JSON.parse(flow.response_content);
    const subbot = await getSubBot(flow.subbot_id);

    const plugin = generatePluginFromFlow(
      flowData,
      flow.name,
      subbot?.prefix || ".",
      subbot?.session_id || "",
      { level: flowData.permissions || "all", premium: false },
      flow.description || "",
      flowData.variables || {}
    );

    const tsCode = plugin.code
      .replace(/execute: async \((\w+), (\w+), (\w+), (\w+)\) => {/, "execute: async (sock: any, m: any, args: string[], userDb: any): Promise<void> => {") +
      `

// ─── TypeScript type helpers ───
interface PluginCommand {
  name: string;
  aliases: string[];
  description: string;
  category: string;
  execute: (sock: any, m: any, args: string[], userDb: any) => Promise<void>;
}
`;

    res.setHeader("Content-Type", "application/typescript");
    res.setHeader("Content-Disposition", `attachment; filename="${flow.name}.ts"`);
    res.send(tsCode);
  } catch (err: any) {
    console.error("[Flows] Download TS error:", err);
    res.status(500).render("error", { title: "Error", error: "Error al generar el TypeScript.", user: req.user });
  }
});

router.get("/:id/download/json", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") {
      return res.status(404).render("error", { title: "No Encontrado", error: "Flujo no encontrado.", user: req.user });
    }
    if (flow.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
      return res.status(403).render("error", { title: "Acceso Denegado", error: "No tienes permiso.", user: req.user });
    }

    const { generateManifest } = await import("../../services/botServices.js");
    const flowData = JSON.parse(flow.response_content);

    const manifest = generateManifest(
      flow.name,
      ".",
      flow.description || "",
      flowData.nodes || [],
      flowData.variables || {}
    );

    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="${manifest.fileName}"`);
    res.send(manifest.json);
  } catch (err: any) {
    console.error("[Flows] Download JSON error:", err);
    res.status(500).render("error", { title: "Error", error: "Error al generar el manifiesto.", user: req.user });
  }
});

router.post("/:id/publish", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") {
      req.session.error = "Flujo no encontrado.";
      return res.redirect("/flows");
    }

    if (!canAccessResource(flow, req.user)) { req.session.error = "No tienes permiso para publicar este flujo."; return res.redirect("/flows"); }
    if (flow.is_published) {
      req.session.error = "Este flujo ya está publicado en el Marketplace.";
      return res.redirect("/flows");
    }

    const { category } = req.body;
    const marketId = `mflow-${uuidv4().slice(0, 8)}`;

    const ok = await publishToMarketplace({
      id: marketId,
      original_command_id: flow.id,
      author_id: (req.user as any).id,
      author_name: (req.user as any).username,
      name: flow.name,
      aliases: flow.aliases || "",
      description: flow.description || `Flujo visual: ${flow.name}`,
      category: category || "general",
      response_type: "flow",
      response_content: flow.response_content,
    });

    if (ok) {
      await updateCommand(flow.id, { is_published: 1 });
      req.session.success = `Flujo "${flow.name}" publicado en el Marketplace.`;
    } else {
      req.session.error = "Error al publicar el flujo.";
    }
    res.redirect("/flows");
  } catch (err: any) {
    console.error("[Flows] Publish error:", err);
    req.session.error = "Error al publicar.";
    res.redirect("/flows");
  }
});

router.post("/:id/unpublish", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") {
      req.session.error = "Flujo no encontrado.";
      return res.redirect("/flows");
    }
    if (flow.user_id !== (req.user as any).id && !(req.user as any).is_admin) {
      req.session.error = "No tienes permiso.";
      return res.redirect("/flows");
    }

    const allMarket = await getMarketplaceCommands("all", undefined);
    const marketCmd = allMarket.find((m: any) => m.original_command_id === flow.id);
    if (marketCmd) {
      await unpublishMarketplaceCommand(marketCmd.id);
    }
    await updateCommand(flow.id, { is_published: 0 });
    req.session.success = `Flujo retirado del Marketplace.`;
    res.redirect("/flows");
  } catch (err: any) {
    console.error("[Flows] Unpublish error:", err);
    req.session.error = "Error al retirar.";
    res.redirect("/flows");
  }
});

router.post("/quick-command/create", isAuthenticated, async (req: any, res: any) => {
  try {
    let { subbotId, name, aliases, description, response_content } = req.body;

    if (!subbotId || !name || !response_content) {
      req.session.error = "Sub-Bot, nombre y contenido son obligatorios.";
      return res.redirect("/flows");
    }

    const subbot = await getSubBot(subbotId);
    if (!subbot || (subbot.user_id !== (req.user as any).id && !(req.user as any).is_admin)) {
      req.session.error = "Sub-Bot no válido.";
      return res.redirect("/flows");
    }

    const cmdId = `cmd-${uuidv4().slice(0, 8)}`;
    const ok = await createCommand({
      id: cmdId,
      subbot_id: subbotId,
      user_id: (req.user as any).id,
      name: name.toLowerCase().replace(/[^a-z0-9_]/g, ""),
      aliases: aliases || "",
      description: description || "",
      response_type: "text",
      response_content,
    });

    if (ok) {
      req.session.success = `Comando "${name}" creado rápidamente en "${subbot.name}".`;
    } else {
      req.session.error = "Error al crear el comando.";
    }
    res.redirect("/flows");
  } catch (err: any) {
    console.error("[Flows] Quick command error:", err);
    req.session.error = "Error al crear comando.";
    res.redirect("/flows");
  }
});

router.post("/:id/generate-plugin", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") return res.status(404).json({ success: false, error: "Flujo no encontrado" });
    if (!canAccessResource(flow, req.user)) return res.status(403).json({ success: false, error: "No tienes permiso para instalar este flujo en el bot." });

    const { generatePluginFromFlow } = await import("../../services/botServices.js");
    const flowData = JSON.parse(flow.response_content);
    const subbot = await getSubBot(flow.subbot_id);

    const plugin = generatePluginFromFlow(
      flowData,
      flow.name,
      subbot?.prefix || ".",
      subbot?.session_id || "",
      { level: flowData.permissions || "all", premium: false },
      flow.description || "",
      flowData.variables || {}
    );

    const inst = await installPlugin(plugin.fileName, plugin.code);
    const saved = inst.saved;
    const live = inst.live;

    res.json({ success: saved, plugin, live });
  } catch (err: any) {
    console.error("[Flows] Plugin generation error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/ai-generate", isAuthenticated, async (req: any, res: any) => {
  try {
    const { prompt, flowData, subbotId } = req.body;
    
    if (!prompt && !flowData) {
      return res.json({ success: false, error: "Describe qué debe hacer el comando o proporciona datos del flujo." });
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return res.json({ success: false, error: "API key de OpenRouter no configurada." });
    }

    let aiPrompt = prompt || "";
    
    if (flowData && flowData.nodes) {
      const flowDesc = flowData.nodes.map((n: any) => `  - ${n.type}: ${JSON.stringify(n.config || {})}`).join("\n");
      aiPrompt += `\n\nBasado en este flujo visual:\n${flowDesc}\n\nGenera el código TypeScript completo del comando.`;
    }

    const gi = await generateAndInstall(aiPrompt, apiKey);
    const result: any = gi?.result;
    const live = !!gi?.live;
    
    if (!result) {
      return res.json({ success: false, error: "La IA no pudo generar el comando. Intenta con una descripción más clara." });
    }

    if (subbotId) {
      const subbot = await getSubBot(subbotId);
      if (subbot) {
        const cmdId = `cmd-${uuidv4().slice(0, 8)}`;
        await createCommand({
          id: cmdId,
          subbot_id: subbotId,
          user_id: (req.user as any).id,
          name: result.name,
          aliases: result.aliases.join(","),
          description: result.description,
          response_type: "text",
          response_content: `🤖 *${result.name}* - Comando generado por IA desde flujo visual\n\nArchivo: src/commands/plugins/${result.name}.ts`,
        });
      }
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
        : `Comando "${result.name}" generado desde el flujo visual. Se activará cuando el bot inicie/reinicie.`,
    });
  } catch (err: any) {
    console.error("[Flows] AI Generate error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/test", isAuthenticated, async (req: any, res: any) => {
  try {
    let { nodes, edges } = req.body;
    
    if (!nodes && req.body.response_content) {
      try {
        const parsed = typeof req.body.response_content === "string" ? JSON.parse(req.body.response_content) : req.body.response_content;
        nodes = parsed.nodes;
        edges = parsed.edges || [];
      } catch {}
    }
    
    if (!nodes || !Array.isArray(nodes)) {
      return res.status(400).json({ success: false, error: "Datos del flujo inválidos" });
    }

    const parsedEdges = edges || [];
    const targets = new Set(parsedEdges.map((e: any) => e.target || e.to));
    const roots = nodes.filter((n: any) => !targets.has(n.id));

    res.json({
      success: true,
      data: {
        totals: { nodes: nodes.length, connections: parsedEdges.length },
        firstNode: roots[0] || null,
        executionChain: nodes.map((n: any) => ({ id: n.id, type: n.type, label: n.type }))
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post("/:id/test", isAuthenticated, async (req: any, res: any) => {
  try {
    const flow = await getCommand(req.params.id);
    if (!flow || flow.response_type !== "flow") return res.status(404).json({ success: false, error: "Flujo no encontrado" });
    if (!canAccessResource(flow, req.user)) return res.status(403).json({ success: false, error: "No tienes permiso para probar este flujo." });

    const flowData = JSON.parse(flow.response_content);
    const nodes = flowData.nodes || [];
    const edges = flowData.edges || [];

    const targets = new Set(edges.map((e: any) => e.target));
    const roots = nodes.filter((n: any) => !targets.has(n.id));
    
    res.json({
      success: true,
      data: {
        totals: { nodes: nodes.length, connections: edges.length },
        firstNode: roots[0] || null,
        executionChain: nodes.map((n: any) => ({ id: n.id, type: n.type, label: n.type }))
      }
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

export default router;

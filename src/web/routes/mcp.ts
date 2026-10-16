import { Router } from "express";
import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getPgPool } from "../db/database.js";
import { createCommand, getCommand, getCommandsBySubBot, getSubBot, getSubBotsByUser, updateCommand, updateSubBot } from "../db/database.js";
import { isAuthenticated } from "../middleware/auth.js";

const router: any = Router();
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
let schemaReady: Promise<any> | null = null;

async function getTokenDb() {
  const pool = await getPgPool();
  if (!pool) throw new Error("MCP necesita la base PostgreSQL configurada para guardar las conexiones de forma segura.");
  if (!schemaReady) schemaReady = pool.query(`
    CREATE TABLE IF NOT EXISTS asta_mcp_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ
    )
  `).then(async () => {
    await pool.query("ALTER TABLE asta_mcp_tokens ENABLE ROW LEVEL SECURITY");
    try {
      await pool.query(`DO $ BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON TABLE asta_mcp_tokens FROM anon; END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON TABLE asta_mcp_tokens FROM authenticated; END IF;
      END $;`);
    } catch {}
  }).catch((e: any) => { schemaReady = null; throw e; });
  await schemaReady;
  return pool;
}

router.get("/", isAuthenticated, async (req: any, res: any) => {
  try {
    const pool = await getTokenDb();
    const result = await pool.query(
      "SELECT id, name, created_at, last_used_at, revoked_at FROM asta_mcp_tokens WHERE user_id = $1 ORDER BY created_at DESC",
      [String(req.user.id)]
    );
    res.render("mcp/index", { title: "Conexiones MCP", tokens: result.rows, freshToken: req.session.mcpFreshToken || null, mcpEndpoint: `${req.protocol}://${req.get("host")}/mcp/server` });
    delete req.session.mcpFreshToken;
  } catch (e: any) {
    res.status(503).render("error", { title: "MCP no disponible", error: e?.message || "No se pudo preparar el sistema MCP.", user: req.user });
  }
});

router.post("/tokens", isAuthenticated, async (req: any, res: any) => {
  try {
    const name = String(req.body.name || "Mi conexión MCP").trim().slice(0, 60) || "Mi conexión MCP";
    const pool = await getTokenDb();
    const token = "asta_mcp_" + crypto.randomBytes(32).toString("base64url");
    await pool.query(
      "INSERT INTO asta_mcp_tokens (id, user_id, name, token_hash) VALUES ($1, $2, $3, $4)",
      [`mcp-${uuidv4()}`, String(req.user.id), name, hashToken(token)]
    );
    req.session.mcpFreshToken = token;
    req.session.success = "Conexión MCP creada. Copia el token ahora; no se volverá a mostrar.";
    res.redirect("/mcp");
  } catch (e: any) {
    req.session.error = e?.message || "No se pudo crear la conexión MCP.";
    res.redirect("/mcp");
  }
});

router.post("/tokens/:id/revoke", isAuthenticated, async (req: any, res: any) => {
  try {
    const pool = await getTokenDb();
    await pool.query(
      "UPDATE asta_mcp_tokens SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL",
      [String(req.params.id), String(req.user.id)]
    );
    req.session.success = "Token revocado.";
  } catch (e: any) {
    req.session.error = e?.message || "No se pudo revocar el token.";
  }
  res.redirect("/mcp");
});

async function authenticate(req: any) {
  const match = String(req.headers.authorization || "").match(/^Bearer\s+(\S+)$/i);
  if (!match || !match[1].startsWith("asta_mcp_")) return null;
  const pool = await getTokenDb();
  const result = await pool.query(
    "SELECT id, user_id, name FROM asta_mcp_tokens WHERE token_hash = $1 AND revoked_at IS NULL LIMIT 1",
    [hashToken(match[1])]
  );
  const token = result.rows[0];
  if (!token) return null;
  await pool.query("UPDATE asta_mcp_tokens SET last_used_at = now() WHERE id = $1", [token.id]);
  return { id: String(token.id), userId: String(token.user_id), name: String(token.name) };
}

const tools = [
  { name: "list_subbots", description: "Lista los Sub-Bots propios y su estado de vinculación.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "get_subbot", description: "Obtiene los detalles básicos de un Sub-Bot propio por ID.", inputSchema: { type: "object", properties: { subbotId: { type: "string" } }, required: ["subbotId"], additionalProperties: false } },
  { name: "update_subbot", description: "Actualiza el nombre o prefijo de un Sub-Bot propio. No cambia credenciales ni vinculación.", inputSchema: { type: "object", properties: { subbotId: { type: "string" }, name: { type: "string", maxLength: 80 }, prefix: { type: "string", maxLength: 8 } }, required: ["subbotId"], additionalProperties: false } },
  { name: "list_flows", description: "Lista los flujos de los Sub-Bots propios.", inputSchema: { type: "object", properties: { subbotId: { type: "string" } }, additionalProperties: false } },
  { name: "get_flow", description: "Obtiene el contenido completo de un flujo propio (nodos, conexiones, variables y permisos) para revisarlo antes de editarlo.", inputSchema: { type: "object", properties: { flowId: { type: "string" } }, required: ["flowId"], additionalProperties: false } },
  { name: "create_flow", description: "Crea un flujo visual en un Sub-Bot propio. nodes y edges son arrays del editor de flujos.", inputSchema: { type: "object", properties: { subbotId: { type: "string" }, name: { type: "string", minLength: 1, maxLength: 50 }, description: { type: "string", maxLength: 500 }, nodes: { type: "array", maxItems: 100, items: { type: "object" } }, edges: { type: "array", maxItems: 200, items: { type: "object" } }, permissions: { type: "string" }, scope: { type: "string" }, variables: { type: "object" } }, required: ["subbotId", "name", "nodes"], additionalProperties: false } },
  { name: "update_flow", description: "Actualiza un flujo propio existente. Solo modifica los campos enviados.", inputSchema: { type: "object", properties: { flowId: { type: "string" }, name: { type: "string", maxLength: 50 }, description: { type: "string", maxLength: 500 }, nodes: { type: "array", maxItems: 100, items: { type: "object" } }, edges: { type: "array", maxItems: 200, items: { type: "object" } }, permissions: { type: "string" }, scope: { type: "string" }, variables: { type: "object" } }, required: ["flowId"], additionalProperties: false } }
];

function rpcResult(id: any, result: any) {
  return { jsonrpc: "2.0", id, result };
}
function rpcError(id: any, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

router.post("/server", async (req: any, res: any) => {
  let token: any;
  try { token = await authenticate(req); } catch (e: any) {
    return res.status(503).json(rpcError(req.body?.id, -32000, e?.message || "MCP no disponible"));
  }
  if (!token) return res.status(401).json(rpcError(req.body?.id, -32001, "Token MCP inválido o revocado"));
  const body = req.body || {};
  if (body.jsonrpc !== "2.0" || typeof body.method !== "string") {
    return res.status(400).json(rpcError(body.id, -32600, "Solicitud JSON-RPC inválida"));
  }
  if (body.id === undefined && body.method.startsWith("notifications/")) return res.status(202).end();
  try {
    if (body.method === "initialize") {
      return res.json(rpcResult(body.id, {
        protocolVersion: ["2025-03-26", "2024-11-05"].includes(body.params?.protocolVersion) ? body.params.protocolVersion : "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "asta-web-mcp", version: "1.0.0" },
        instructions: "Solo puedes acceder a los Sub-Bots y flujos del propietario del token. Las operaciones destructivas no están disponibles."
      }));
    }
    if (body.method === "ping") return res.json(rpcResult(body.id, {}));
    if (body.method === "tools/list") return res.json(rpcResult(body.id, { tools }));
    if (body.method !== "tools/call") return res.status(200).json(rpcError(body.id, -32601, "Método no soportado"));
    const name = String(body.params?.name || "");
    const args = body.params?.arguments || {};
    let output: any;
    const ownedSubbots = await getSubBotsByUser(token.userId);
    const ownedIds = new Set(ownedSubbots.map((s: any) => String(s.id)));

    if (name === "list_subbots") {
      output = ownedSubbots.map((s: any) => ({ id: s.id, name: s.name, prefix: s.prefix, is_linked: !!s.is_linked, phone_number: s.phone_number || null }));
    } else if (name === "get_subbot") {
      if (!ownedIds.has(String(args.subbotId))) throw new Error("Sub-Bot no encontrado o sin permiso.");
      const s = await getSubBot(String(args.subbotId));
      output = s ? { id: s.id, name: s.name, prefix: s.prefix, is_linked: !!s.is_linked, phone_number: s.phone_number || null } : null;
    } else if (name === "update_subbot") {
      if (!ownedIds.has(String(args.subbotId))) throw new Error("Sub-Bot no encontrado o sin permiso.");
      const changes: any = {};
      if (args.name !== undefined) changes.name = String(args.name).trim().slice(0, 80);
      if (args.prefix !== undefined) changes.prefix = String(args.prefix).trim().slice(0, 8);
      if (!Object.keys(changes).length || Object.values(changes).some((v: any) => !v)) throw new Error("Indica un nombre o prefijo válido.");
      await updateSubBot(String(args.subbotId), changes);
      const updated = await getSubBot(String(args.subbotId));
      output = { id: updated.id, name: updated.name, prefix: updated.prefix, updated: true };
    } else if (name === "list_flows") {
      const target = args.subbotId ? String(args.subbotId) : null;
      if (target && !ownedIds.has(target)) throw new Error("Sub-Bot no encontrado o sin permiso.");
      const subbots = target ? ownedSubbots.filter((s: any) => String(s.id) === target) : ownedSubbots;
      const flows: any[] = [];
      for (const s of subbots) {
        const commands = await getCommandsBySubBot(String(s.id));
        for (const c of commands.filter((c: any) => c.response_type === "flow" && String(c.user_id) === token.userId)) {
          let parsed: any = {};
          try { parsed = JSON.parse(c.response_content || "{}"); } catch {}
          flows.push({ id: c.id, subbotId: s.id, subbotName: s.name, name: c.name, description: c.description, nodesCount: Array.isArray(parsed.nodes) ? parsed.nodes.length : 0 });
        }
      }
      output = flows;
    } else if (name === "get_flow") {
      const flow = await getCommand(String(args.flowId || ""));
      if (!flow || flow.response_type !== "flow" || String(flow.user_id) !== token.userId || !ownedIds.has(String(flow.subbot_id))) throw new Error("Flujo no encontrado o sin permiso.");
      let flowData: any = {};
      try { flowData = JSON.parse(flow.response_content || "{}"); } catch { throw new Error("El contenido del flujo no es JSON válido."); }
      output = { id: flow.id, subbotId: flow.subbot_id, name: flow.name, description: flow.description, ...flowData };
    } else if (name === "create_flow") {
      const subbotId = String(args.subbotId || "");
      if (!ownedIds.has(subbotId)) throw new Error("Sub-Bot no encontrado o sin permiso.");
      if (!Array.isArray(args.nodes) || args.nodes.length < 1 || args.nodes.length > 100) throw new Error("El flujo debe tener entre 1 y 100 nodos.");
      const cleanName = String(args.name || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 50);
      if (!cleanName) throw new Error("El nombre debe contener letras, números o guion bajo.");
      const id = `flow-${uuidv4().slice(0, 8)}`;
      const flowData = { nodes: args.nodes, edges: Array.isArray(args.edges) ? args.edges.slice(0, 200) : [], permissions: args.permissions || "all", scope: args.scope || "both", variables: args.variables && typeof args.variables === "object" ? args.variables : {}, version: "2.0" };
      const ok = await createCommand({ id, subbot_id: subbotId, user_id: token.userId, name: cleanName, description: String(args.description || "").slice(0, 500), response_type: "flow", response_content: JSON.stringify(flowData) });
      if (!ok) throw new Error("No se pudo guardar el flujo.");
      output = { id, subbotId, name: cleanName, created: true };
    } else if (name === "update_flow") {
      const flow = await getCommand(String(args.flowId || ""));
      if (!flow || flow.response_type !== "flow" || String(flow.user_id) !== token.userId || !ownedIds.has(String(flow.subbot_id))) throw new Error("Flujo no encontrado o sin permiso.");
      let old: any = {};
      try { old = JSON.parse(flow.response_content || "{}"); } catch {}
      const next: any = { ...old };
      for (const k of ["nodes", "edges", "permissions", "scope", "variables"]) if (args[k] !== undefined) next[k] = args[k];
      if (args.nodes !== undefined && (!Array.isArray(args.nodes) || args.nodes.length < 1 || args.nodes.length > 100)) throw new Error("nodes debe tener entre 1 y 100 elementos.");
      if (args.edges !== undefined && (!Array.isArray(args.edges) || args.edges.length > 200)) throw new Error("edges debe tener máximo 200 elementos.");
      const changes: any = { response_content: JSON.stringify(next), response_type: "flow" };
      if (args.name !== undefined) changes.name = String(args.name).toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 50);
      if (args.description !== undefined) changes.description = String(args.description).slice(0, 500);
      const ok = await updateCommand(flow.id, changes);
      if (!ok) throw new Error("No se pudo actualizar el flujo.");
      output = { id: flow.id, updated: true, name: changes.name || flow.name };
    } else {
      return res.json(rpcError(body.id, -32602, "Herramienta desconocida"));
    }
    return res.json(rpcResult(body.id, { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output, isError: false }));
  } catch (e: any) {
    return res.json(rpcResult(body.id, { content: [{ type: "text", text: e?.message || "No se pudo ejecutar la herramienta." }], isError: true }));
  }
});

router.get("/server", (_req: any, res: any) => {
  res.status(405).json({ error: "Usa POST /mcp/server con JSON-RPC y Authorization: Bearer <token>." });
});

export default router;

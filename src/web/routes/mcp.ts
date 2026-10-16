import { Router } from "express";
import crypto from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getPgPool } from "../db/database.js";
import { createCommand, createSocialPost, getCommand, getCommandsBySubBot, getDb, getSubBot, getSubBotsByUser, updateCommand, updateSubBot } from "../db/database.js";
import { isAdmin, isAuthenticated } from "../middleware/auth.js";
import { callBot } from "../../bridge/botBridge.js";

const router: any = Router();
const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
let schemaReady: Promise<any> | null = null;

async function getTokenDb() {
  const pool = await getPgPool();
  if (!pool) throw new Error("MCP necesita la base PostgreSQL configurada.");
  if (!schemaReady) schemaReady = (async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS asta_mcp_oauth_clients (
        client_id TEXT PRIMARY KEY,
        client_name TEXT NOT NULL,
        redirect_uris JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS asta_mcp_oauth_codes (
        code_hash TEXT PRIMARY KEY,
        client_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        redirect_uri TEXT NOT NULL,
        code_challenge TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS asta_mcp_oauth_tokens (
        access_token_hash TEXT PRIMARY KEY,
        refresh_token_hash TEXT UNIQUE,
        client_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        revoked_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_used_at TIMESTAMPTZ
      );
    `);
    await pool.query("CREATE INDEX IF NOT EXISTS asta_mcp_oauth_codes_expiry_idx ON asta_mcp_oauth_codes (expires_at)");
    await pool.query("CREATE INDEX IF NOT EXISTS asta_mcp_oauth_tokens_user_idx ON asta_mcp_oauth_tokens (user_id)");
  })().catch((e: any) => { schemaReady = null; throw e; });
  await schemaReady;
  return pool;
}

const publicBase = (req: any) => {
  const configured = String(process.env.BASE_URL || "").trim().replace(/\/+$/, "");
  return configured || `${req.protocol}://${req.get("host")}`;
};

router.get("/", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const pool = await getTokenDb();
    const result = await pool.query(`
      SELECT c.client_id, c.client_name, MAX(t.created_at) AS connected_at, MAX(t.last_used_at) AS last_used_at
      FROM asta_mcp_oauth_tokens t
      JOIN asta_mcp_oauth_clients c ON c.client_id = t.client_id
      WHERE t.user_id = $1 AND t.revoked_at IS NULL
      GROUP BY c.client_id, c.client_name
      ORDER BY MAX(t.created_at) DESC
    `, [String(req.user.id)]);
    res.render("mcp/index", {
      title: "Conectar Claude y otras IA",
      mcpEndpoint: `${publicBase(req)}/mcp/server`,
      issuer: publicBase(req),
      connections: result.rows
    });
  } catch (e: any) {
    res.status(503).render("error", { title: "MCP no disponible", error: e?.message || "No se pudieron cargar las conexiones MCP.", user: req.user });
  }
});

router.post("/connections/:clientId/revoke", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const pool = await getTokenDb();
    await pool.query("UPDATE asta_mcp_oauth_tokens SET revoked_at = now() WHERE client_id = $1 AND user_id = $2 AND revoked_at IS NULL", [String(req.params.clientId), String(req.user.id)]);
    req.session.success = "Acceso de la aplicación revocado.";
  } catch (e: any) {
    req.session.error = e?.message || "No se pudo revocar la conexión.";
  }
  res.redirect("/mcp");
});

router.post("/register", async (req: any, res: any) => {
  try {
    const clientName = String(req.body?.client_name || req.body?.clientName || "Cliente MCP").trim().slice(0, 100);
    const redirectUris = req.body?.redirect_uris;
    if (!clientName || !Array.isArray(redirectUris) || redirectUris.length < 1 || redirectUris.length > 20 ||
        redirectUris.some((uri: any) => typeof uri !== "string" || uri.length > 2048 || !/^https:\/\//i.test(uri) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(uri))) {
      return res.status(400).json({ error: "invalid_client_metadata", error_description: "Se requiere client_name y redirect_uris HTTPS válidas (localhost se permite para desarrollo)." });
    }
    const pool = await getTokenDb();
    const clientId = crypto.randomBytes(24).toString("base64url");
    await pool.query("INSERT INTO asta_mcp_oauth_clients (client_id, client_name, redirect_uris) VALUES ($1, $2, $3::jsonb)", [clientId, clientName, JSON.stringify([...new Set(redirectUris)])]);
    return res.status(201).json({
      client_id: clientId,
      client_name: clientName,
      redirect_uris: [...new Set(redirectUris)],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"]
    });
  } catch (e: any) {
    return res.status(503).json({ error: "server_error", error_description: e?.message || "No se pudo registrar el cliente OAuth." });
  }
});

router.get("/authorize", async (req: any, res: any, next: any) => {
  try {
    const clientId = String(req.query.client_id || "");
    const redirectUri = String(req.query.redirect_uri || "");
    const responseType = String(req.query.response_type || "");
    const codeChallenge = String(req.query.code_challenge || "");
    const challengeMethod = String(req.query.code_challenge_method || "");
    const state = String(req.query.state || "");
    if (responseType !== "code" || !clientId || !redirectUri || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge) || challengeMethod !== "S256") {
      return res.status(400).send("Solicitud OAuth inválida. Se requiere Authorization Code con PKCE S256.");
    }
    const pool = await getTokenDb();
    const result = await pool.query("SELECT client_name, redirect_uris FROM asta_mcp_oauth_clients WHERE client_id = $1", [clientId]);
    const client = result.rows[0];
    const redirects = client?.redirect_uris;
    if (!client || !Array.isArray(redirects) || !redirects.includes(redirectUri)) return res.status(400).send("Cliente OAuth o dirección de retorno no registrados.");
    if (!req.isAuthenticated()) {
      req.session.returnTo = req.originalUrl;
      return res.redirect("/auth/login");
    }
    if (Number((req.user as any)?.is_admin) !== 1) {
      return res.status(403).send("Las integraciones MCP están habilitadas únicamente para owners/admins durante la fase privada.");
    }
    const csrf = crypto.randomBytes(24).toString("base64url");
    req.session.mcpOAuthPending = { clientId, redirectUri, codeChallenge, state, clientName: client.client_name, csrf };
    return res.send(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autorizar conexión MCP</title><body style="margin:0;background:#0b1020;color:#eef2ff;font:16px system-ui;display:grid;min-height:100vh;place-items:center;padding:20px;box-sizing:border-box"><main style="max-width:480px;width:100%;box-sizing:border-box;background:#141b2d;border:1px solid #303a52;border-radius:22px;padding:26px"><p style="color:#a78bfa;font-weight:800;letter-spacing:.08em">AUTORIZACIÓN MCP</p><h1 style="font-size:26px">Conectar ${String(client.client_name).replace(/[&<>"']/g,(x:string)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[x]!))}</h1><p>La aplicación solicita permiso para utilizar herramientas de tu cuenta de Asta Bot, incluidos tus Sub-Bots y flujos.</p><p>Cuenta: <strong>${String(req.user.username).replace(/[&<>"]/g,(x:string)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[x]!))}</strong></p><p>Solo podrá acceder a los datos permitidos por las herramientas MCP. Puedes revocar el acceso cerrando la conexión desde la aplicación cliente o desde la configuración de MCP.</p><form method="post" action="/mcp/authorize/decision"><input type="hidden" name="csrf" value="${csrf}"><button name="decision" value="approve" style="width:100%;padding:14px;border:0;border-radius:12px;background:#7c5cff;color:white;font-weight:800;font-size:16px">Autorizar conexión</button><button name="decision" value="deny" style="width:100%;padding:13px;margin-top:10px;border:1px solid #46516b;border-radius:12px;background:transparent;color:#eef2ff;font-weight:700">Cancelar</button></form></main></body></html>`);
  } catch (e) { next(e); }
});

router.post("/authorize/decision", isAuthenticated, isAdmin, async (req: any, res: any) => {
  try {
    const pending = req.session.mcpOAuthPending;
    const submittedCsrf = String(req.body?.csrf || "");
    if (!pending || !submittedCsrf || submittedCsrf.length !== String(pending.csrf || "").length || !crypto.timingSafeEqual(Buffer.from(submittedCsrf), Buffer.from(String(pending.csrf)))) return res.status(400).send("La autorización expiró. Vuelve a conectar desde Claude.");
    delete req.session.mcpOAuthPending;
    const pool = await getTokenDb();
    const result = await pool.query("SELECT redirect_uris FROM asta_mcp_oauth_clients WHERE client_id = $1", [pending.clientId]);
    if (!result.rows[0] || !result.rows[0].redirect_uris.includes(pending.redirectUri)) return res.status(400).send("Cliente OAuth inválido.");
    if (req.body.decision !== "approve") {
      const denied = new URL(pending.redirectUri);
      denied.searchParams.set("error", "access_denied");
      if (pending.state) denied.searchParams.set("state", pending.state);
      return res.redirect(denied.toString());
    }
    const code = crypto.randomBytes(32).toString("base64url");
    await pool.query("INSERT INTO asta_mcp_oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at) VALUES ($1,$2,$3,$4,$5,now()+interval '5 minutes')",
      [hashToken(code), pending.clientId, String(req.user.id), pending.redirectUri, pending.codeChallenge]);
    const target = new URL(pending.redirectUri);
    target.searchParams.set("code", code);
    if (pending.state) target.searchParams.set("state", pending.state);
    return res.redirect(target.toString());
  } catch (e: any) {
    return res.status(500).send("No se pudo completar la autorización OAuth.");
  }
});

router.post("/token", async (req: any, res: any) => {
  try {
    const pool = await getTokenDb();
    const grantType = String(req.body?.grant_type || "");
    const clientId = String(req.body?.client_id || "");
    if (grantType === "authorization_code") {
      const code = String(req.body?.code || "");
      const redirectUri = String(req.body?.redirect_uri || "");
      const verifier = String(req.body?.code_verifier || "");
      if (!clientId || !code || !redirectUri || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return res.status(400).json({ error: "invalid_request" });
      const result = await pool.query("DELETE FROM asta_mcp_oauth_codes WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3 AND expires_at > now() RETURNING *", [hashToken(code), clientId, redirectUri]);
      const grant = result.rows[0];
      const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
      if (!grant || grant.code_challenge !== challenge) return res.status(400).json({ error: "invalid_grant", error_description: "El código expiró o la verificación PKCE no coincide." });
      const accessToken = crypto.randomBytes(32).toString("base64url");
      const refreshToken = crypto.randomBytes(48).toString("base64url");
      await pool.query("INSERT INTO asta_mcp_oauth_tokens (access_token_hash,refresh_token_hash,client_id,user_id,expires_at) VALUES ($1,$2,$3,$4,now()+interval '1 hour')", [hashToken(accessToken),hashToken(refreshToken),clientId,grant.user_id]);
      return res.json({ access_token: accessToken, token_type: "Bearer", expires_in: 3600, refresh_token: refreshToken, scope: "mcp" });
    }
    if (grantType === "refresh_token") {
      const refreshToken = String(req.body?.refresh_token || "");
      const result = await pool.query("SELECT * FROM asta_mcp_oauth_tokens WHERE refresh_token_hash = $1 AND client_id = $2 AND revoked_at IS NULL LIMIT 1", [hashToken(refreshToken), clientId]);
      const grant = result.rows[0];
      if (!grant) return res.status(400).json({ error: "invalid_grant" });
      const accessToken = crypto.randomBytes(32).toString("base64url");
      await pool.query("UPDATE asta_mcp_oauth_tokens SET access_token_hash = $1, expires_at = now()+interval '1 hour' WHERE refresh_token_hash = $2", [hashToken(accessToken), hashToken(refreshToken)]);
      return res.json({ access_token: accessToken, token_type: "Bearer", expires_in: 3600, refresh_token: refreshToken, scope: "mcp" });
    }
    return res.status(400).json({ error: "unsupported_grant_type" });
  } catch (e: any) {
    return res.status(503).json({ error: "server_error", error_description: e?.message || "El servicio OAuth no está disponible." });
  }
});

async function authenticate(req: any) {
  const match = String(req.headers.authorization || "").match(/^Bearer\s+(\S+)$/i);
  if (!match) return null;
  const pool = await getTokenDb();
  const result = await pool.query("SELECT client_id, user_id FROM asta_mcp_oauth_tokens WHERE access_token_hash = $1 AND revoked_at IS NULL AND expires_at > now() LIMIT 1", [hashToken(match[1])]);
  const token = result.rows[0];
  if (!token) return null;
  // La integración sigue en fase privada: bloquea también los tokens antiguos de cuentas no owner/admin.
  const accountDb = await getDb();
  const accountResult = accountDb.exec("SELECT is_admin FROM users WHERE id = ?", [String(token.user_id)]);
  const isOwnerAccount = !!(accountResult.length && accountResult[0].values.length && Number(accountResult[0].values[0][0]) === 1);
  if (!isOwnerAccount) return null;
  await pool.query("UPDATE asta_mcp_oauth_tokens SET last_used_at = now() WHERE access_token_hash = $1", [hashToken(match[1])]);
  return { id: String(token.client_id), userId: String(token.user_id), name: String(token.client_id) };
}

const tools = [
  { name: "list_subbots", description: "Lista los Sub-Bots propios y su estado de vinculación.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "get_subbot", description: "Obtiene los detalles básicos de un Sub-Bot propio por ID.", inputSchema: { type: "object", properties: { subbotId: { type: "string" } }, required: ["subbotId"], additionalProperties: false } },
  { name: "update_subbot", description: "Actualiza el nombre o prefijo de un Sub-Bot propio. No cambia credenciales ni vinculación.", inputSchema: { type: "object", properties: { subbotId: { type: "string" }, name: { type: "string", maxLength: 80 }, prefix: { type: "string", maxLength: 8 } }, required: ["subbotId"], additionalProperties: false } },
  { name: "list_flows", description: "Lista los flujos de los Sub-Bots propios.", inputSchema: { type: "object", properties: { subbotId: { type: "string" } }, additionalProperties: false } },
  { name: "list_bot_commands", description: "Lista en tiempo real los comandos nativos y plugins cargados en un Sub-Bot propio, agrupados por categoría.", inputSchema: { type: "object", properties: { subbotId: { type: "string" } }, required: ["subbotId"], additionalProperties: false } },
  { name: "get_command_styles", description: "Obtiene los estilos de mensajes personalizados de los comandos del Sub-Bot propio.", inputSchema: { type: "object", properties: { subbotId: { type: "string" } }, required: ["subbotId"], additionalProperties: false } },
  { name: "set_command_style", description: "Cambia o restaura el estilo del mensaje de un comando de un Sub-Bot propio. template debe incluir {respuesta}; usa cadena vacía para restaurar el mensaje original.", inputSchema: { type: "object", properties: { subbotId: { type: "string" }, name: { type: "string", maxLength: 64 }, template: { type: "string", maxLength: 6000 } }, required: ["subbotId", "name", "template"], additionalProperties: false } },
  { name: "get_flow", description: "Obtiene el contenido completo de un flujo propio (nodos, conexiones, variables y permisos).", inputSchema: { type: "object", properties: { flowId: { type: "string" } }, required: ["flowId"], additionalProperties: false } },
  { name: "create_flow", description: "Crea un flujo en un Sub-Bot propio, en el bot principal de la cuenta o lo replica a todos los Sub-Bots propios. target: subbot (requiere subbotId), main o all. main y all requieren una cuenta owner/admin; all solo actúa sobre Sub-Bots de esa cuenta.", inputSchema: { type: "object", properties: { target: { type: "string", enum: ["subbot", "main", "all"] }, subbotId: { type: "string" }, name: { type: "string", minLength: 1, maxLength: 50 }, description: { type: "string", maxLength: 500 }, nodes: { type: "array", maxItems: 100, items: { type: "object" } }, edges: { type: "array", maxItems: 200, items: { type: "object" } }, permissions: { type: "string" }, scope: { type: "string" }, variables: { type: "object" } }, required: ["name", "nodes"], additionalProperties: false } },
  { name: "update_flow", description: "Actualiza un flujo propio existente. Solo modifica los campos enviados.", inputSchema: { type: "object", properties: { flowId: { type: "string" }, name: { type: "string", maxLength: 50 }, description: { type: "string", maxLength: 500 }, nodes: { type: "array", maxItems: 100, items: { type: "object" } }, edges: { type: "array", maxItems: 200, items: { type: "object" } }, permissions: { type: "string" }, scope: { type: "string" }, variables: { type: "object" } }, required: ["flowId"], additionalProperties: false } },
  { name: "get_my_account", description: "Consulta el perfil básico de la cuenta autorizada sin exponer contraseñas, hashes ni credenciales.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "list_social_posts", description: "Lista las publicaciones propias del usuario conectado, con estado de moderación y tipo de contenido.", inputSchema: { type: "object", properties: { limit: { type: "integer", minimum: 1, maximum: 50 } }, additionalProperties: false } },
  { name: "create_social_post", description: "Publica texto en Social con la cuenta conectada. No admite archivos subidos ni actúa en nombre de otros usuarios.", inputSchema: { type: "object", properties: { content: { type: "string", minLength: 1, maxLength: 3000 } }, required: ["content"], additionalProperties: false } },
  { name: "list_my_api_keys", description: "Lista metadatos y uso de las API keys propias. Nunca devuelve el valor de la key ni secretos.", inputSchema: { type: "object", properties: {}, additionalProperties: false } }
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
  if (!token) {
    const resourceMetadata = `${publicBase(req)}/.well-known/oauth-protected-resource/mcp/server`;
    res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadata}"`);
    return res.status(401).json(rpcError(req.body?.id, -32001, "Inicia sesión y autoriza esta conexión MCP con OAuth."));
  }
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
        instructions: "Acceso vinculado a la cuenta que autorizó OAuth. Puedes gestionar sus Sub-Bots y flujos, listar en vivo los comandos de un Sub-Bot y personalizar o restaurar sus estilos de mensaje, consultar su perfil básico, publicar en Social y consultar metadatos de sus propias API keys. Las cuentas owner/admin pueden crear flujos en el bot principal de su cuenta o replicarlos a todos sus Sub-Bots; las demás cuentas solo pueden crear flujos en sus Sub-Bots propios. Nunca expongas contraseñas, hashes, tokens, valores de API keys ni secretos. Las operaciones destructivas y la administración de otras cuentas no están disponibles."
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
      const target = String(args.target || (args.subbotId ? "subbot" : "main"));
      const ownedSubbots = await getSubBotsByUser(token.userId);
      const accountDb = await getDb();
      const accountResult = accountDb.exec("SELECT is_admin FROM users WHERE id = ?", [token.userId]);
      const isOwnerAccount = !!(accountResult.length && accountResult[0].values.length && Number(accountResult[0].values[0][0]) === 1);
      let targets: any[] = [];
      if (target === "all") {
        if (!isOwnerAccount) throw new Error("Solo una cuenta owner/admin puede instalar un flujo en todos sus Sub-Bots.");
        if (!ownedSubbots.length) throw new Error("La cuenta no tiene Sub-Bots propios para replicar el flujo.");
        targets = ownedSubbots;
      } else if (target === "main") {
        if (!isOwnerAccount) throw new Error("Solo una cuenta owner/admin puede instalar un flujo en el bot principal. Usa target=subbot para un Sub-Bot propio.");
        if (!ownedSubbots.length) throw new Error("Primero crea un Sub-Bot principal desde la web.");
        targets = [ownedSubbots[0]];
      } else if (target === "subbot") {
        const subbotId = String(args.subbotId || "");
        const selected = ownedSubbots.find((sb: any) => String(sb.id) === subbotId);
        if (!selected || !ownedIds.has(subbotId)) throw new Error("Sub-Bot no encontrado o sin permiso.");
        targets = [selected];
      } else {
        throw new Error("target debe ser subbot, main o all.");
      }
      if (!Array.isArray(args.nodes) || args.nodes.length < 1 || args.nodes.length > 100) throw new Error("El flujo debe tener entre 1 y 100 nodos.");
      const cleanName = String(args.name || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 50);
      if (!cleanName) throw new Error("El nombre debe contener letras, números o guion bajo.");
      const flowData = { nodes: args.nodes, edges: Array.isArray(args.edges) ? args.edges.slice(0, 200) : [], permissions: args.permissions || "all", scope: args.scope || "both", variables: args.variables && typeof args.variables === "object" ? args.variables : {}, version: "2.0" };
      const created: any[] = [];
      for (const sb of targets) {
        const id = `flow-${uuidv4().slice(0, 8)}`;
        const ok = await createCommand({ id, subbot_id: String(sb.id), user_id: token.userId, name: cleanName, description: String(args.description || "").slice(0, 500), response_type: "flow", response_content: JSON.stringify(flowData) });
        if (!ok) throw new Error(`No se pudo guardar el flujo en ${String(sb.name || sb.id)}.`);
        created.push({ id, subbotId: String(sb.id), subbotName: String(sb.name || ""), name: cleanName });
      }
      output = { created: true, target, count: created.length, flows: created };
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
    } else if (name === "get_my_account") {
      const db = await getDb();
      const r = db.exec("SELECT id, username, email, phone, avatar_url, created_at, is_admin, is_verified, is_vip, vip_until FROM users WHERE id = ?", [token.userId]);
      if (!r.length || !r[0].values.length) throw new Error("No se encontró la cuenta autorizada.");
      output = r[0].columns.reduce((o: any, k: string, i: number) => (o[k] = r[0].values[0][i], o), {});
    } else if (name === "list_social_posts") {
      const db = await getDb();
      const limit = Math.max(1, Math.min(50, Number(args.limit) || 20));
      const r = db.exec("SELECT id, content, image_url, media_type, is_hidden, hidden_reason, created_at FROM social_posts WHERE author_id = ? ORDER BY created_at DESC LIMIT " + limit, [token.userId]);
      output = !r.length ? [] : r[0].values.map((row: any[]) => r[0].columns.reduce((o: any, k: string, i: number) => (o[k] = row[i], o), {}));
    } else if (name === "create_social_post") {
      const content = String(args.content || "").trim().slice(0, 3000);
      if (!content) throw new Error("El contenido de la publicación no puede estar vacío.");
      const id = "post-" + uuidv4();
      const ok = await createSocialPost({ id, author_id: token.userId, content, image_url: null });
      if (!ok) throw new Error("No se pudo crear la publicación.");
      output = { id, content, created: true };
    } else if (name === "list_bot_commands") {
      if (!ownedIds.has(String(args.subbotId))) throw new Error("Sub-Bot no encontrado o sin permiso.");
      output = await callBot("commands:list", [], 12000);
    } else if (name === "get_command_styles") {
      if (!ownedIds.has(String(args.subbotId))) throw new Error("Sub-Bot no encontrado o sin permiso.");
      const sb = await getSubBot(String(args.subbotId));
      if (!sb) throw new Error("Sub-Bot no encontrado.");
      output = await callBot("commands:styles:get", [sb.phone_number || sb.session_id || "main"], 12000);
    } else if (name === "set_command_style") {
      if (!ownedIds.has(String(args.subbotId))) throw new Error("Sub-Bot no encontrado o sin permiso.");
      const sb = await getSubBot(String(args.subbotId));
      if (!sb) throw new Error("Sub-Bot no encontrado.");
      const commandName = String(args.name || "").trim().toLowerCase();
      const template = String(args.template || "").slice(0, 6000);
      if (!/^[a-z0-9_-]{1,64}$/i.test(commandName)) throw new Error("Nombre de comando inválido.");
      output = await callBot("commands:styles:set", [commandName, template, sb.phone_number || sb.session_id || "main"], 12000);
    } else if (name === "list_my_api_keys") {
      const db = await getDb();
      const r = db.exec("SELECT id, name, tier, is_beta, daily_limit, uses_today, usage_date, is_active, last_used, created_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC LIMIT 100", [token.userId]);
      output = !r.length ? [] : r[0].values.map((row: any[]) => r[0].columns.reduce((o: any, k: string, i: number) => (o[k] = row[i], o), {}));
    } else {
      return res.json(rpcError(body.id, -32602, "Herramienta desconocida"));
    }
    return res.json(rpcResult(body.id, { content: [{ type: "text", text: JSON.stringify(output) }], structuredContent: output, isError: false }));
  } catch (e: any) {
    return res.json(rpcResult(body.id, { content: [{ type: "text", text: e?.message || "No se pudo ejecutar la herramienta." }], isError: true }));
  }
});

router.get("/server", async (req: any, res: any) => {
  const resourceMetadata = `${publicBase(req)}/.well-known/oauth-protected-resource/mcp/server`;
  res.setHeader("WWW-Authenticate", `Bearer resource_metadata="${resourceMetadata}"`);
  res.status(401).json({ error: "authorization_required", message: "Este servidor MCP requiere autorización OAuth." });
});

export default router;

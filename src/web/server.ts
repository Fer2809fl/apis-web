import cookieParser from "cookie-parser";
import "dotenv/config";
import express from "express";
import fileUpload from "express-fileupload";
import rateLimit from "express-rate-limit";
import session from "express-session";
import helmet from "helmet";
import crypto from "node:crypto";
import fs from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import passport from "passport";
import { config } from "../config.js";
import { dbStatus,initDatabase } from "./db/database.js";
import { SqlJsSessionStore,purgeExpiredSessions } from "./db/sessionStore.js";
import { initUploadsStore,uploadsFallback } from "./db/uploadsStore.js";
import { setUser } from "./middleware/auth.js";
import adminRoutes from "./routes/admin.js";
import astaBridgeRoutes from "./routes/astaBridge.js";
import apiRoutes from "./routes/apiRoutes.js";
import apisRoutes from "./routes/apis.js";
import authRoutes from "./routes/auth.js";
import commandRoutes from "./routes/commands.js";
import dashboardRoutes from "./routes/dashboard.js";
import flowRoutes from "./routes/flows.js";
import minecraftRoutes from "./routes/minecraft.js";
import mcpRoutes from "./routes/mcp.js";
import mainbotAssets from "./routes/mainbotAssets.js";
import newsRoutes from "./routes/news.js";
import profileRoutes from "./routes/profile.js";
import publicApiV1Routes from "./routes/publicApi.js";
import subbotRoutes from "./routes/subbots.js";
import socialRoutes from "./routes/social.js";
import battleRoutes from "./routes/battle.js";
import { initSocketIO } from "./socket.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));



const app: any = express();
app.set("trust proxy", 1);
const PORT = config.port;

// ── IP real del visitante cuando el tráfico llega por el proxy del bot (astabot.hidenplay.net) ──
// El bot manda x-asta-client-ip junto con x-asta-proxy-key (= BOT_API_KEY). Solo si la clave coincide
// se usa esa IP; así nadie puede falsificarla desde fuera y los límites de peticiones son por visitante.
const PROXY_KEY = (process.env.BOT_API_KEY || "").trim();
function sameKey(a: string, b: string): boolean {
  const ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
app.use((req: any, _res: any, next: any) => {
  const key = req.headers["x-asta-proxy-key"];
  const ip = req.headers["x-asta-client-ip"];
  if (PROXY_KEY && typeof key === "string" && typeof ip === "string" && ip && sameKey(key, PROXY_KEY)) {
    Object.defineProperty(req, "ip", { value: ip.slice(0, 64), configurable: true });
  }
  next();
});

// ── Dominios viejos → nuevo ──
// 1) Si el dominio viejo apunta directo a Render (Host = astabot.hidenplay.net).
// 2) Si el bot (proxy) manda la visita con x-forwarded-host del dominio viejo y la clave correcta:
//    las páginas de navegador se redirigen a la URL real de la web (así el login/cookies viven en un solo dominio).
app.use((req: any, res: any, next: any) => {
  if (req.path.startsWith("/socket.io")) return next();
  const host = String(req.headers.host || "").split(":")[0].toLowerCase();
  let fromOld = config.oldHosts.includes(host);
  if (!fromOld) {
    const fwd = String(req.headers["x-forwarded-host"] || "").split(",")[0].split(":")[0].trim().toLowerCase();
    const key = req.headers["x-asta-proxy-key"];
    const isBrowser = (req.method === "GET" || req.method === "HEAD") && String(req.headers.accept || "").includes("text/html");
    fromOld = !!(PROXY_KEY && isBrowser && typeof key === "string" && sameKey(key, PROXY_KEY) && config.oldHosts.includes(fwd));
  }
  if (fromOld) {
    const code = req.method === "GET" || req.method === "HEAD" ? 302 : 307;
    return res.redirect(code, config.webUrl + req.originalUrl);
  }
  next();
});
app.get("/health", (_req: any, res: any) => res.json({
  ok: true,
  db: dbStatus.mode,
  dbReady: dbStatus.ready,
  lastSave: dbStatus.lastSaveAt ? new Date(dbStatus.lastSaveAt).toISOString() : null,
  dbError: dbStatus.lastError || undefined,
}));

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));

// Los archivos estáticos (css, js, imágenes…) NO cuentan: antes cada página gastaba ~15 de las 200 peticiones
// y a los pocos minutos el login devolvía "Demasiadas solicitudes".
const STATIC_RE = /\.(css|js|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|json|xml|txt|mp3|mp4|webm)$/i;
app.use(/^\/(?!socket\.io|api\/v1).*/, rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  skip: (req: any) => STATIC_RE.test(req.path) || req.path.startsWith("/uploads/") || req.path.startsWith("/icons/") || req.path === "/health",
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas solicitudes. Intenta de nuevo más tarde." },
}));

app.use(/^\/api\/v1\/.*/, rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 3000,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Demasiadas solicitudes desde esta IP. Intenta de nuevo más tarde." },
}));

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
  const secretDir = path.join(process.cwd(), "database");
  const secretPath = path.join(secretDir, ".session_secret");
  try {
    if (!fs.existsSync(secretDir)) fs.mkdirSync(secretDir, { recursive: true });
    if (fs.existsSync(secretPath)) process.env.SESSION_SECRET = fs.readFileSync(secretPath, "utf8").trim();
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
      process.env.SESSION_SECRET = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(secretPath, process.env.SESSION_SECRET);
    }
    console.warn("⚠️ [Web] SESSION_SECRET no configurado en .env. Usando secreto persistente en database/.session_secret (recomendado: agrégalo a tu .env).");
  } catch (err) {
    console.warn("⚠️ [Web] No se pudo persistir SESSION_SECRET en disco, generando uno temporal (las sesiones no sobrevivirán un reinicio):", err);
    process.env.SESSION_SECRET = crypto.randomBytes(32).toString("hex");
  }
}

const sessionSecret = process.env.SESSION_SECRET!;

app.use(cookieParser(sessionSecret));
app.use(session({
  name: "asta.sid",
  store: new SqlJsSessionStore(7 * 24 * 60 * 60 * 1000),
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  proxy: true,
  cookie: {
    secure: config.isProduction,
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    sameSite: "lax",
  },
}));

app.use(passport.initialize());
app.use(passport.session());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Multer procesa las cargas de /social. No ejecutar express-fileupload antes:
 // ambos leen el mismo multipart stream y el primero deja al segundo sin archivo.
app.use((req: any, res: any, next: any) => {
  if (req.path === "/social" || req.path.startsWith("/social/")) return next();
  return fileUpload({
    createParentPath: true,
    limits: { fileSize: 300 * 1024 * 1024 },
    abortOnLimit: true,
  })(req, res, next);
});
app.use(express.static(path.join(__dirname, "public")));
// Archivos subidos que ya no están en el disco (deploy nuevo): se sirven desde PostgreSQL
app.use("/uploads", uploadsFallback);

import("./db/database.js").then(({ purgeOldStories }) => {
  setInterval(() => purgeOldStories().catch(() => {}), 6 * 60 * 60 * 1000).unref();
  setInterval(() => purgeExpiredSessions().catch(() => {}), 6 * 60 * 60 * 1000).unref();
});

let assetVersion = Date.now().toString(36);
try {
  const cssPath = path.join(__dirname, "public", "css", "style.css");
  assetVersion = fs.statSync(cssPath).mtimeMs.toString(36);
} catch { }
app.locals.assetVersion = assetVersion;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(setUser);

app.use("/", battleRoutes);
app.use("/", mainbotAssets);
app.use("/auth", authRoutes);
app.use("/api/asta-bridge", astaBridgeRoutes);
app.use("/", dashboardRoutes);
app.use("/subbots", subbotRoutes);
app.use("/commands", commandRoutes);
app.use("/flows", flowRoutes);
app.use("/api", apiRoutes);
app.use("/apis", apisRoutes);
app.use("/api/v1", publicApiV1Routes);
app.use("/profile", profileRoutes);
app.use("/social", socialRoutes);
app.use("/admin", adminRoutes);
app.use("/news", newsRoutes);
app.use("/minecraft", minecraftRoutes);
const mcpIssuer = () => String(process.env.BASE_URL || "").trim().replace(/\/+$/, "");
app.get("/.well-known/oauth-authorization-server", (req: any, res: any) => {
  const issuer = mcpIssuer() || `${req.protocol}://${req.get("host")}`;
  res.json({
    issuer,
    authorization_endpoint: `${issuer}/mcp/authorize`,
    token_endpoint: `${issuer}/mcp/token`,
    registration_endpoint: `${issuer}/mcp/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["mcp"]
  });
});
app.get("/.well-known/oauth-protected-resource/mcp/server", (req: any, res: any) => {
  const issuer = mcpIssuer() || `${req.protocol}://${req.get("host")}`;
  res.json({
    resource: `${issuer}/mcp/server`,
    authorization_servers: [issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["mcp"]
  });
});
app.use("/mcp", mcpRoutes);

app.use((_req: any, res: any) => {
  res.status(404).render("error", {
    title: "404 - No Encontrado",
    error: "La página que buscas no existe.",
    user: res.locals.user,
  });
});

app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[Web] Error:", err);
  res.status(500).render("error", {
    title: "Error del Servidor",
    error: "Ha ocurrido un error interno.",
    user: res.locals.user,
  });
});

export function startWebServer(): void {
  try {
    const httpServer = createServer(app);
    // Abre la base YA (restaura desde PostgreSQL) para ver cualquier error de conexión en el log al arrancar
    initDatabase().then(() => initUploadsStore()).catch(() => {
      console.error("❌ [Web] La base de datos no está disponible. Revisa DATABASE_URL; se reintentará en cada petición.");
      initUploadsStore();
    });
    initSocketIO(httpServer);
    httpServer.listen(PORT, "0.0.0.0", () => {
      console.log(`✅ [Web] Escuchando en ${PORT} — ${config.webUrl}`);
    });
  } catch (err) {
    console.error("[Web] Error al iniciar servidor:", err);
  }
}

export default app;

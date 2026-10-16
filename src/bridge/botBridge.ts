import crypto from "node:crypto";
import type { Namespace, Server, Socket } from "socket.io";
import { setMainBotInfo } from "./mainBot.js";

/**
 * PUENTE WEB <-> BOT
 * ------------------
 * El bot (que corre en otro servidor) se conecta AQUÍ por Socket.IO (namespace /bot)
 * con la clave BOT_API_KEY. Una sola conexión, dos direcciones:
 *
 *   bot -> web : "db"     (consultas a la base de datos de la web, solo funciones permitidas)
 *                "relay"  (reenviar un evento en tiempo real a un usuario/sub-bot de la web)
 *                "hello"  (nombre / logo / prefijo del bot principal)
 *   web -> bot : "call"   (pedirle algo al bot: código de vinculación, QR, instalar plugin...)
 *
 * Como es el bot quien abre la conexión, el bot puede estar en cualquier lado
 * (VPS, panel, PC) sin abrir puertos.
 */

const DB_ALLOWED = new Set([
  "getAllSubBots", "getSubBot", "updateSubBot", "incrementSubBotStat",
  "getCommandByName", "getCommandsBySubBot", "updateCommand", "logCommandAction", "claimActiveBotToken",
]);

let botSocket: Socket | null = null;
let botMeta: Record<string, any> = {};
let nsp: Namespace | null = null;

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function initBotBridge(io: Server): void {
  const key = (process.env.BOT_API_KEY || "").trim();
  if (!key) console.warn("⚠️  [Bridge] BOT_API_KEY no está definida: el bot NO podrá conectarse a la web.");
  nsp = io.of("/bot");

  nsp.use((socket, next) => {
    const sent = String(socket.handshake.auth?.key || socket.handshake.headers["x-bot-key"] || "");
    if (key && sent && safeEqual(sent, key)) return next();
    next(new Error("unauthorized"));
  });

  nsp.on("connection", (socket) => {
    if (botSocket && botSocket.id !== socket.id) { try { botSocket.disconnect(true); } catch {} }
    botSocket = socket;
    console.log("🤖 [Bridge] Bot conectado a la web");

    socket.on("hello", (info: any) => {
      botMeta = info || {};
      setMainBotInfo({ name: info?.name, logo: info?.logo, prefix: info?.prefix });
    });

    socket.on("db", async (req: { fn: string; args?: any[] }, ack?: (r: any) => void) => {
      try {
        if (!DB_ALLOWED.has(req?.fn)) throw new Error(`Función no permitida: ${req?.fn}`);
        let out: any;
        if (req.fn === "claimActiveBotToken") {
          const pairing: any = await import("../web/services/pairingTokens.js");
          out = await pairing.claimActiveBotToken(...(req.args || []));
        } else {
          const mod: any = await import("../web/db/database.js");
          out = await mod[req.fn](...(req.args || []));
        }
        ack?.({ ok: true, data: out ?? null });
      } catch (e: any) {
        ack?.({ ok: false, error: e?.message || String(e) });
      }
    });

    socket.on("relay", (m: { room: string; event: string; data: any }) => {
      if (m?.room && m?.event) io.to(m.room).emit(m.event, m.data);
    });

    socket.on("disconnect", () => {
      if (botSocket?.id === socket.id) { botSocket = null; console.log("🔌 [Bridge] Bot desconectado"); }
    });
  });
}

export const isBotOnline = (): boolean => !!botSocket?.connected;
export const getBotMeta = (): Record<string, any> => botMeta;

/** Llama una función del bot y espera la respuesta. */
export function callBot<T = any>(fn: string, args: any[] = [], timeoutMs = 30_000): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!botSocket?.connected) return reject(new Error("El bot está desconectado en este momento."));
    botSocket.timeout(timeoutMs).emit("call", { fn, args }, (err: any, res: any) => {
      if (err) return reject(new Error("El bot no respondió a tiempo."));
      if (res?.ok) resolve(res.data as T);
      else reject(new Error(res?.error || "Error en el bot"));
    });
  });
}

/** Igual que callBot pero nunca lanza: devuelve `fallback` si el bot no está. */
export async function tryCallBot<T = any>(fn: string, args: any[] = [], fallback: T | null = null, timeoutMs = 15_000): Promise<T | null> {
  try { return await callBot<T>(fn, args, timeoutMs); } catch { return fallback; }
}

/** Instala un plugin (archivo .ts) en el bot y lo activa en caliente si puede. */
export async function installPlugin(fileName: string, code: string): Promise<{ saved: boolean; live: boolean; online: boolean }> {
  try {
    const r: any = await callBot("plugin:install", [fileName, code], 30_000);
    return { saved: !!r?.saved, live: !!r?.live, online: true };
  } catch {
    return { saved: false, live: false, online: false };
  }
}

/** Genera un comando con IA (OpenRouter) EN LA WEB y lo instala en el bot. */
export async function generateAndInstall(prompt: string, apiKey: string) {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { generateCommandWithAI } = await import("../services/botServices.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "asta-ai-"));
  try {
    const result = await generateCommandWithAI(prompt, apiKey, dir);
    if (!result) return null;
    const inst = await installPlugin(`${result.name}.ts`, result.code);
    return { result, live: inst.live, saved: inst.saved, online: inst.online };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

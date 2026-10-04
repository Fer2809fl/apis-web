/**
 * RESPALDO DE LA WEB EN EL BOT
 * ============================
 * Además del snapshot en PostgreSQL/disco, la web envía una copia COMPLETA de
 * su base de datos al bot (que corre en un servidor con disco persistente).
 *
 * Así, si Render borra el disco y PostgreSQL falla o no está configurado, al
 * arrancar la web restaura TODO desde el bot y no se pierde nada:
 * usuarios, API keys, sesiones de login, sub-bots, comandos, flujos,
 * marketplace, conversaciones, configuración...
 *
 * Optimizado:
 *  - Máximo 1 envío por minuto (el último estado pendiente se envía después).
 *  - No reenvía si la copia es idéntica a la anterior (hash SHA-1).
 *  - Nunca bloquea ni rompe el guardado normal si el bot está desconectado.
 */
import crypto from "node:crypto";

const MIN_PUSH_INTERVAL_MS = 60_000;      // como mucho 1 respaldo por minuto
const PUSH_TIMEOUT_MS = 45_000;
const RESTORE_TIMEOUT_MS = 60_000;
const MAX_BYTES = 10 * 1024 * 1024;       // el socket de la web acepta 15 MB
const WAIT_BOT_MS = 20_000;               // espera máx. a que el bot conecte al restaurar

let lastHash = "";
let lastPushAt = 0;
let pushing = false;
let pendingBuf: Buffer | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

/** Import perezoso para evitar ciclos de importación con botBridge. */
async function bridge(): Promise<any> {
  return import("../../bridge/botBridge.js");
}

/**
 * Envía el snapshot de la base de datos al bot.
 * force=true salta el throttle (se usa en el apagado limpio).
 */
export async function pushBackupToBot(buf: Buffer, force = false): Promise<void> {
  try {
    if (!buf?.length || buf.length > MAX_BYTES) return;
    const hash = crypto.createHash("sha1").update(buf).digest("hex");
    if (hash === lastHash) return;                       // copia idéntica: no reenviar

    const now = Date.now();
    if (!force && (pushing || now - lastPushAt < MIN_PUSH_INTERVAL_MS)) {
      pendingBuf = buf;                                  // guarda el estado más reciente
      if (!pendingTimer) {
        const wait = Math.max(1_000, MIN_PUSH_INTERVAL_MS - (now - lastPushAt));
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          const b = pendingBuf; pendingBuf = null;
          if (b) void pushBackupToBot(b);
        }, wait);
        (pendingTimer as any).unref?.();
      }
      return;
    }

    pushing = true;
    lastPushAt = now;
    const { tryCallBot } = await bridge();
    const res: any = await tryCallBot("web:backup", [buf.toString("base64")], null, PUSH_TIMEOUT_MS);
    if (res?.ok) {
      lastHash = hash;
      console.log(`💾 [Backup→Bot] Copia de la web guardada en el bot (${(buf.length / 1024).toFixed(0)} KB)`);
    }
  } catch {
    /* el bot está desconectado: se reintentará en el próximo flush */
  } finally {
    pushing = false;
  }
}

/**
 * Pide al bot la última copia de la base de datos de la web.
 * Se usa SOLO al arrancar, cuando no hay snapshot en PostgreSQL ni archivo local.
 */
export async function pullBackupFromBot(): Promise<Buffer | null> {
  try {
    const { tryCallBot, isBotOnline } = await bridge();

    // La web suele arrancar antes que el bot: espera a que conecte (máx. WAIT_BOT_MS).
    const deadline = Date.now() + WAIT_BOT_MS;
    while (!isBotOnline() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1_000));
    }
    if (!isBotOnline()) return null;

    const b64 = await tryCallBot<string>("web:restore", [], null, RESTORE_TIMEOUT_MS);
    if (!b64) return null;
    const buf = Buffer.from(String(b64), "base64");
    if (!buf.length) return null;
    lastHash = crypto.createHash("sha1").update(buf).digest("hex"); // no reenviar lo recién restaurado
    return buf;
  } catch {
    return null;
  }
}

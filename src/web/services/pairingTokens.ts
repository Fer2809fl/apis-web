import { randomBytes } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { createSubBot, getAllSubBots, updateSubBot } from "../db/database.js";

type PairingRequest = {
  userId: string;
  name: string;
  expiresAt: number;
  status: "pending" | "processing" | "claimed";
  subbotId?: string;
};

const requests = new Map<string, PairingRequest>();
const TTL_MS = 5 * 60_000;

function cleanPhone(value: unknown): string {
  return String(value || "").replace(/\D/g, "").slice(0, 20);
}

function purgeExpired(): void {
  const now = Date.now();
  for (const [token, item] of requests) {
    if (item.expiresAt <= now) requests.delete(token);
  }
}

export function issueActiveBotToken(userId: string, name: string): { token: string; expiresInSeconds: number } {
  purgeExpired();
  let token = "";
  do { token = randomBytes(6).toString("hex").toUpperCase(); } while (requests.has(token));
  requests.set(token, {
    userId: String(userId),
    name: String(name || "Bot conectado").trim().slice(0, 80) || "Bot conectado",
    expiresAt: Date.now() + TTL_MS,
    status: "pending",
  });
  return { token, expiresInSeconds: TTL_MS / 1000 };
}

/** Invocada solo por el puente autenticado del bot, no directamente por el navegador. */
export async function claimActiveBotToken(tokenValue: string, subbotPhone: string): Promise<any> {
  purgeExpired();
  const token = String(tokenValue || "").trim().toUpperCase();
  const item = requests.get(token);
  if (!item || item.status !== "pending" || item.expiresAt <= Date.now()) {
    return { ok: false, error: "Token inválido, vencido o ya utilizado. Genera otro desde la web." };
  }

  // Bloqueo inmediato para impedir que dos comandos consuman el mismo token a la vez.
  item.status = "processing";
  const phone = cleanPhone(subbotPhone);
  if (phone.length < 8) {
    item.status = "pending";
    return { ok: false, error: "No pude identificar el número del Sub-Bot. Ejecuta el comando desde el Sub-Bot activo." };
  }

  try {
    const all = await getAllSubBots();
    const existing = all.find((sb: any) => cleanPhone(sb.phone_number || sb.session_id) === phone);
    if (existing) {
      item.status = "pending";
      return { ok: false, error: existing.user_id === item.userId
        ? "Este bot ya está vinculado a tu cuenta."
        : "Este bot ya está vinculado a otra cuenta." };
    }

    const id = `subbot-${uuidv4().slice(0, 8)}`;
    const created = await createSubBot({ id, user_id: item.userId, name: item.name, prefix: "." });
    if (!created) {
      item.status = "pending";
      return { ok: false, error: "No se pudo guardar el Sub-Bot en la base de datos. Intenta otra vez." };
    }

    const updated = await updateSubBot(id, {
      phone_number: phone,
      session_id: phone,
      is_linked: 1,
      is_active: 1,
    });
    if (!updated) {
      // No liberar el token: ya se creó un registro y no debe duplicarse.
      item.status = "claimed";
      item.subbotId = id;
      item.expiresAt = Date.now() + 10 * 60_000;
      return { ok: false, error: "El registro se creó, pero faltó guardar el estado de conexión. Recarga Mis Sub-Bots y revisa el bot." };
    }

    item.status = "claimed";
    item.subbotId = id;
    item.expiresAt = Date.now() + 10 * 60_000;
    return { ok: true, subbotId: id, name: item.name };
  } catch {
    item.status = "pending";
    return { ok: false, error: "La base de datos no pudo completar la vinculación. Intenta de nuevo con el mismo token." };
  }
}

export function getActiveBotTokenStatus(tokenValue: string, userId: string): { status: string; subbotId?: string } {
  purgeExpired();
  const token = String(tokenValue || "").trim().toUpperCase();
  const item = requests.get(token);
  if (!item || item.userId !== String(userId)) return { status: "invalid" };
  return { status: item.status, subbotId: item.subbotId };
}

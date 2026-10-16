import { randomBytes } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { createSubBot, getAllSubBots, updateSubBot } from "../db/database.js";

type PairingRequest = {
  token: string;
  userId: string;
  name: string;
  expiresAt: number;
  status: "pending" | "claimed" | "expired";
  subbotId?: string;
  phone?: string;
};

const requests = new Map<string, PairingRequest>();
const TTL_MS = 5 * 60_000;

function cleanPhone(value: unknown): string {
  return String(value || "").replace(/\D/g, "").slice(0, 20);
}

function purgeExpired(): void {
  const now = Date.now();
  for (const [key, item] of requests) {
    if (item.expiresAt <= now && item.status !== "claimed") {
      item.status = "expired";
      requests.delete(key);
    }
  }
}

export function issueActiveBotToken(userId: string, name: string): { token: string; expiresInSeconds: number } {
  purgeExpired();
  const token = randomBytes(6).toString("hex").toUpperCase();
  requests.set(token, {
    token,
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

  const phone = cleanPhone(subbotPhone);
  if (phone.length < 8 || phone === "main") {
    return { ok: false, error: "No pude identificar el número del Sub-Bot. Ejecuta el comando desde el Sub-Bot activo." };
  }

  const all = await getAllSubBots();
  const existing = all.find((sb: any) => cleanPhone(sb.phone_number || sb.session_id) === phone);
  if (existing) {
    return { ok: false, error: existing.user_id === item.userId
      ? "Este bot ya está vinculado a tu cuenta."
      : "Este bot ya está vinculado a otra cuenta." };
  }

  const id = `subbot-${uuidv4().slice(0, 8)}`;
  const created = await createSubBot({ id, user_id: item.userId, name: item.name, prefix: "." });
  if (!created) return { ok: false, error: "No se pudo guardar el Sub-Bot en la base de datos. Intenta otra vez." };

  const updated = await updateSubBot(id, {
    phone_number: phone,
    session_id: phone,
    is_linked: 1,
    is_active: 1,
  });
  if (!updated) return { ok: false, error: "Se creó el registro, pero no se pudo completar la vinculación. Contacta al administrador." };

  item.status = "claimed";
  item.subbotId = id;
  item.phone = phone;
  return { ok: true, subbotId: id, name: item.name };
}

export function getActiveBotTokenStatus(tokenValue: string, userId: string): { status: string; subbotId?: string } {
  const token = String(tokenValue || "").trim().toUpperCase();
  const item = requests.get(token);
  if (!item || item.userId !== String(userId)) return { status: "invalid" };
  if (item.expiresAt <= Date.now() && item.status !== "claimed") {
    requests.delete(token);
    return { status: "expired" };
  }
  return { status: item.status, subbotId: item.subbotId };
}

import { randomBytes } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { createSubBot, getAllSubBots, getUserById, updateSubBot } from "../db/database.js";

type PairingRequest = {
  userId: string;
  name: string;
  expiresAt: number;
  status: "pending" | "processing" | "claimed";
  subbotId?: string;
};

const requests = new Map<string, PairingRequest>();
const TTL_MS = 5 * 60_000;
const MAX_ACCOUNTS_PER_BOT = 5;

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
export async function claimActiveBotToken(
  tokenValue: string,
  subbotPhone: string,
  senderNumber: string,
  isGlobalOwner = false,
): Promise<any> {
  purgeExpired();
  const token = String(tokenValue || "").trim().toUpperCase();
  const item = requests.get(token);
  if (!item || item.status !== "pending" || item.expiresAt <= Date.now()) {
    return { ok: false, error: "Token inválido, vencido o ya utilizado. Genera otro desde la web." };
  }

  // Bloquear el token antes de cualquier operación asíncrona para impedir doble uso concurrente.
  item.status = "processing";

  // El dueño normal debe coincidir con el teléfono guardado en la cuenta web que creó el token.
  // El owner global se autoriza desde el bot y el puente entre bot y web está autenticado.
  const account = await getUserById(item.userId).catch(() => null);
  const accountPhone = cleanPhone(account?.phone);
  if (!isGlobalOwner) {
    const sender = cleanPhone(senderNumber);
    if (!sender) {
      item.status = "pending";
      return { ok: false, error: "No pude identificar tu número de WhatsApp." };
    }
    if (!accountPhone || sender !== accountPhone) {
      item.status = "pending";
      return {
        ok: false,
        error: accountPhone
          ? "Este token pertenece a otra cuenta web. Usa el WhatsApp registrado en esa cuenta o pide al owner global que lo vincule."
          : "La cuenta web que generó el token no tiene un teléfono guardado en su perfil. Registra tu número en el perfil y genera otro token.",
      };
    }
  }

  const phone = cleanPhone(subbotPhone);
  if (phone.length < 8) {
    item.status = "pending";
    return { ok: false, error: "No pude identificar el número del Sub-Bot. Ejecuta el comando desde el Sub-Bot activo." };
  }

  try {
    const all = await getAllSubBots();
    const sameBot = all.filter((sb: any) => cleanPhone(sb.phone_number || sb.session_id) === phone);
    const existingForUser = sameBot.find((sb: any) => String(sb.user_id) === String(item.userId));
    if (existingForUser) {
      item.status = "pending";
      return { ok: false, error: "Este bot ya está vinculado a tu cuenta. No necesitas vincularlo otra vez." };
    }

    // Un mismo número puede estar vinculado a un máximo de cinco cuentas diferentes.
    const linkedAccounts = new Set(sameBot.filter((sb: any) => sb.is_linked || sb.is_active).map((sb: any) => String(sb.user_id)));
    if (linkedAccounts.size >= MAX_ACCOUNTS_PER_BOT) {
      item.status = "pending";
      return { ok: false, error: "Este bot ya alcanzó el límite de 5 cuentas vinculadas." };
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
    return { ok: true, subbotId: id, name: item.name, ownerPhone: accountPhone };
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

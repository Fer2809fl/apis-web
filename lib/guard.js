import { FREE_DAILY_LIMIT } from "./endpoints";
import { addUsage, findKeyByValue, findUserById, getUsage, touchKey } from "./store";

export async function readKey(request) {
  const url = new URL(request.url);
  const keyValue = request.headers.get("x-api-key") || url.searchParams.get("key") || "";
  if (!keyValue) return { error: "Falta la API key. Usa el header x-api-key.", status: 401 };
  const key = await findKeyByValue(keyValue);
  if (!key) return { error: "API key inválida.", status: 401 };
  const user = await findUserById(key.user_id);
  if (!user) return { error: "La key no tiene usuario.", status: 401 };
  return { key, user };
}

export async function authorizeKey(request, endpointId) {
  const url = new URL(request.url);
  const keyValue = request.headers.get("x-api-key") || url.searchParams.get("key") || "";
  if (!keyValue) return { error: "Falta la API key. Usa el header x-api-key.", status: 401 };
  const key = await findKeyByValue(keyValue);
  if (!key) return { error: "API key inválida.", status: 401 };
  const user = await findUserById(key.user_id);
  if (!user) return { error: "La key no tiene usuario.", status: 401 };
  const limit = user.role === "admin" ? -1 : FREE_DAILY_LIMIT;
  const day = new Date().toISOString().slice(0, 10);
  const used = await getUsage(key.id, endpointId, day);
  if (limit >= 0 && used >= limit) {
    return { error: "Límite diario de este endpoint alcanzado.", status: 429, meta: { endpoint: endpointId, used, limit, remaining: 0 } };
  }
  return { key, user, limit, day };
}

export async function finish(auth, endpointId, data) {
  const count = await addUsage(auth.key.id, endpointId, auth.day);
  await touchKey(auth.key.id);
  return {
    success: true,
    data,
    meta: {
      endpoint: endpointId,
      used: count,
      limit: auth.limit,
      remaining: auth.limit < 0 ? -1 : Math.max(0, auth.limit - count),
    },
  };
}

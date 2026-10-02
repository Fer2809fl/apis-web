import { NextResponse } from "next/server";
import crypto from "node:crypto";
import { ENDPOINTS, FREE_DAILY_LIMIT, QUOTES } from "../../../../lib/endpoints";
import { addUsage, findKeyByValue, findUserById, getUsage, touchKey } from "../../../../lib/store";

function today() {
  return new Date().toISOString().slice(0, 10);
}

async function readParam(request, name) {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get(name);
  if (fromQuery) return fromQuery;
  if (request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    return body?.[name] ? String(body[name]) : "";
  }
  return "";
}

async function run(request, endpointId) {
  const spec = ENDPOINTS.find((e) => e.id === endpointId);
  if (!spec) {
    return NextResponse.json({ success: false, error: "Endpoint no existe." }, { status: 404 });
  }
  const url = new URL(request.url);
  const keyValue = request.headers.get("x-api-key") || url.searchParams.get("key") || "";
  if (!keyValue) {
    return NextResponse.json({ success: false, error: "Falta la API key. Usa el header x-api-key." }, { status: 401 });
  }
  const key = await findKeyByValue(keyValue);
  if (!key) return NextResponse.json({ success: false, error: "API key inválida." }, { status: 401 });
  const user = await findUserById(key.user_id);
  if (!user) return NextResponse.json({ success: false, error: "La key no tiene usuario." }, { status: 401 });

  const limit = user.role === "admin" ? -1 : FREE_DAILY_LIMIT;
  const day = today();
  const used = await getUsage(key.id, spec.id, day);
  if (limit >= 0 && used >= limit) {
    return NextResponse.json({
      success: false,
      error: "Límite diario de este endpoint alcanzado.",
      meta: { endpoint: spec.id, used, limit, remaining: 0 },
    }, { status: 429 });
  }

  let data;
  try {
    data = await handle(spec.id, request);
  } catch (err) {
    return NextResponse.json({ success: false, error: err.message || "No se pudo completar la petición." }, { status: 400 });
  }

  const count = await addUsage(key.id, spec.id, day);
  await touchKey(key.id);
  return NextResponse.json({
    success: true,
    data,
    meta: {
      endpoint: spec.id,
      used: count,
      limit,
      remaining: limit < 0 ? -1 : Math.max(0, limit - count),
    },
  });
}

async function handle(id, request) {
  if (id === "status") {
    return { ok: true, service: "asta-apis", time: new Date().toISOString() };
  }
  if (id === "quote") {
    const text = QUOTES[crypto.randomInt(QUOTES.length)];
    return { text };
  }
  if (id === "weather") {
    const city = await readParam(request, "city");
    if (!city) throw new Error("Falta el parámetro city.");
    const geoRes = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=es`);
    const geo = await geoRes.json();
    const place = geo.results?.[0];
    if (!place) throw new Error("No se encontró esa ciudad.");
    const wRes = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code,wind_speed_10m`);
    const weather = await wRes.json();
    return {
      city: place.name,
      country: place.country,
      temperature_c: weather.current?.temperature_2m,
      wind_kmh: weather.current?.wind_speed_10m,
      code: weather.current?.weather_code,
    };
  }
  if (id === "crypto") {
    const coin = (await readParam(request, "coin") || "bitcoin").toLowerCase();
    if (!/^[a-z0-9-]{2,30}$/.test(coin)) throw new Error("Moneda no válida.");
    const res = await fetch(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(coin)}&vs_currencies=usd`);
    const json = await res.json();
    const price = json?.[coin]?.usd;
    if (price == null) throw new Error("No se encontró esa moneda.");
    return { coin, usd: price };
  }
  if (id === "country") {
    const name = await readParam(request, "name");
    if (!name) throw new Error("Falta el parámetro name.");
    const res = await fetch(`https://restcountries.com/v3.1/name/${encodeURIComponent(name)}?fields=name,capital,region,population,flag`);
    if (!res.ok) throw new Error("No se encontró ese país.");
    const json = await res.json();
    const item = json[0];
    return {
      name: item.name?.common,
      capital: item.capital?.[0] || null,
      region: item.region,
      population: item.population,
      flag: item.flag,
    };
  }
  if (id === "github") {
    const user = await readParam(request, "user");
    if (!/^[A-Za-z0-9-]{1,39}$/.test(user || "")) throw new Error("Usuario de GitHub no válido.");
    const res = await fetch(`https://api.github.com/users/${encodeURIComponent(user)}`, {
      headers: { "User-Agent": "asta-apis-web", Accept: "application/vnd.github+json" },
    });
    if (!res.ok) throw new Error("No se encontró ese usuario.");
    const json = await res.json();
    return {
      login: json.login,
      name: json.name,
      public_repos: json.public_repos,
      followers: json.followers,
      html_url: json.html_url,
    };
  }
  if (id === "hash") {
    const text = await readParam(request, "text");
    if (!text) throw new Error("Falta el parámetro text.");
    if (text.length > 500) throw new Error("El texto es demasiado largo.");
    return { sha256: crypto.createHash("sha256").update(text).digest("hex") };
  }
  if (id === "time") {
    const zone = (await readParam(request, "zone")) || "UTC";
    let local;
    try {
      local = new Intl.DateTimeFormat("es", {
        timeZone: zone,
        dateStyle: "full",
        timeStyle: "medium",
      }).format(new Date());
    } catch {
      throw new Error("Zona horaria no válida.");
    }
    return { zone, local, utc: new Date().toISOString() };
  }
  throw new Error("Endpoint no disponible.");
}

export async function GET(request, { params }) {
  return run(request, params.endpoint);
}

export async function POST(request, { params }) {
  return run(request, params.endpoint);
}
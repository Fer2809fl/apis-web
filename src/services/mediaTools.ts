// @ts-nocheck
// Servicios de descarga y búsqueda: YouTube (3 scrapers en carrera + texto),
// TikTok (acepta URL o texto), Spotify (URL + nombre + álbumes),
// Pinterest (URL + nombre), Pelis182 (búsqueda + metadatos), Rule34 (tags),
// Instagram, Facebook.
import axios from "axios";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const FB_COOKIE = process.env.FB_COOKIE || "";

// Lazy loaders (ya casi no se usan para YT, pero quedan por si acaso)
async function getVreden(): Promise<any> {
  return import("@vreden/youtube_scraper");
}
async function getBtch(): Promise<any> {
  return import("btch-downloader");
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const FAA_URL = "https://api-faa.my.id/";
const DELIRIUS_URL = process.env.DELIRIUS_URL || "https://api.delirius.store/";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface DownloadResult {
  buffer?: Buffer;
  filePath?: string;
  filename: string;
  mimetype: string;
  title?: string;
  author?: string;
  thumbnail?: string;
  duration?: string;
  views?: string;
  likes?: string;
  source?: string;
}

export interface SearchResult {
  title: string;
  url: string;
  duration: string;
  thumbnail: string;
  author?: string;
  views?: number;
}

export const UA_HEADER = UA;

export async function downloadBuffer(url: string): Promise<Buffer | null> {
  try {
    const res = await axios.get(url, { responseType: "arraybuffer", timeout: 30000 });
    return Buffer.from(res.data);
  } catch { return null; }
}

// ════════════════════════════════════════════════════════════════════════════
// YOUTUBE — 3 scrapers en paralelo (DLSRV, Y2Mate, Savetube) + búsqueda real
// ════════════════════════════════════════════════════════════════════════════

const YT_REGEX =
  /(?:youtube\.com\/(?:watch\?v=|shorts\/|live\/|embed\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;

const YT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

export interface YtDownloadResult {
  title: string;
  thumbnail: string;
  quality: string;
  type: "video" | "audio";
  mimetype: string;
  fileName: string;
  buffer: Buffer;
  source?: "y2mate" | "dlsrv" | "savetube";
}

export function extractVideoId(url: string): string | null {
  return String(url || "").match(YT_REGEX)?.[1] || null;
}

export function isYoutubeUrl(text: string): boolean {
  return YT_REGEX.test(String(text || ""));
}

// ─── Búsqueda real de YouTube (scraping de ytInitialData) ────────────────────
export async function youtubeSearch(
  query: string,
): Promise<Array<{ id: string; title: string; url: string; thumbnail: string; author?: string; duration?: string }>> {
  const q = String(query || "").trim();
  if (!q) return [];
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=es`,
      { headers: { "user-agent": YT_UA, "accept-language": "es-ES,es;q=0.9" } },
    );
    const html = await res.text();
    // YouTube embebe los datos en ytInitialData
    const m = html.match(/ytInitialData\s*=\s*(\{.+?\});/s);
    if (!m?.[1]) {
      // Plan B: buscar el primer videoId en el HTML (más robusto pero sin metadatos)
      const fallback = html.match(/"videoId":"([A-Za-z0-9_-]{11})"/);
      if (fallback?.[1]) {
        return [{
          id: fallback[1],
          title: q,
          url: `https://www.youtube.com/watch?v=${fallback[1]}`,
          thumbnail: `https://i.ytimg.com/vi/${fallback[1]}/hqdefault.jpg`,
        }];
      }
      return [];
    }
    const data = JSON.parse(m[1]) as any;
    const contents: any[] =
      data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents ?? [];
    const items: any[] = contents?.[0]?.itemSectionRenderer?.contents ?? [];
    const out: Array<{ id: string; title: string; url: string; thumbnail: string; author?: string; duration?: string }> = [];
    for (const it of items) {
      const v = it?.videoRenderer;
      if (!v?.videoId) continue;
      out.push({
        id: v.videoId,
        title: v?.title?.runs?.map((r: any) => r.text || "").join("") || "YouTube",
        url: `https://www.youtube.com/watch?v=${v.videoId}`,
        thumbnail: v?.thumbnail?.thumbnails?.at(-1)?.url || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`,
        author: v?.ownerText?.runs?.[0]?.text,
        duration: v?.lengthText?.simpleText,
      });
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  }
}

// Resuelve cualquier entrada (URL o texto) a una URL de YouTube válida.
export async function resolveYoutubeInput(input: string): Promise<string | null> {
  const s = String(input || "").trim();
  if (!s) return null;
  if (isYoutubeUrl(s)) return s;
  // Si es solo un ID de 11 chars, construir URL
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return `https://www.youtube.com/watch?v=${s}`;
  // Si es otra URL http(s), no es YT → no se puede descargar
  if (/^https?:\/\//i.test(s)) return null;
  // Texto → buscar en YouTube
  const results = await youtubeSearch(s);
  return results[0]?.url || null;
}

// ─── SCRAPER 1: DLSRV (embed.dlsrv.online) ───────────────────────────────────
const DLSRV_BASE = "https://embed.dlsrv.online";
const DLSRV_VIDEO_QUALITIES = ["144", "240", "360", "480", "720", "1080"];

function dlsrvHeaders(videoId: string): Record<string, string> {
  return {
    accept: "*/*",
    "accept-language": "es-419,es;q=0.9,es-ES;q=0.8,en;q=0.7",
    "content-type": "application/json",
    origin: DLSRV_BASE,
    referer: `${DLSRV_BASE}/v2/full?videoId=${videoId}`,
    "user-agent": YT_UA,
  };
}

async function getDlsrvInfo(videoId: string) {
  const res = await fetch(`${DLSRV_BASE}/api/info`, {
    method: "POST",
    headers: dlsrvHeaders(videoId),
    body: JSON.stringify({ videoId }),
  });
  if (!res.ok) throw new Error(`[DLSRV] Info HTTP ${res.status}`);
  const data = (await res.json()) as {
    status?: string;
    info?: { title?: string; thumbnail?: string; formats?: Array<{ type?: string; quality?: string; fileSize?: number }> };
  };
  if (data.status !== "info" || !data.info) throw new Error("[DLSRV] Sin información");
  const videos: Array<{ quality: string; size: number }> = [];
  for (const f of data.info.formats || []) {
    if (f.type === "video") {
      const q = String(f.quality).replace(/p$/i, "");
      videos.push({ quality: q, size: Number(f.fileSize) || 0 });
    }
  }
  videos.sort((a, b) => Number(b.quality) - Number(a.quality));
  return {
    videoId,
    title: data.info.title || "YouTube Video",
    thumbnail: data.info.thumbnail || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    videos,
  };
}

async function getDlsrvDownload(videoId: string, format: string, quality: string) {
  const res = await fetch(`${DLSRV_BASE}/api/download/${format}`, {
    method: "POST",
    headers: dlsrvHeaders(videoId),
    body: JSON.stringify({ videoId, format, quality: String(quality) }),
  });
  if (!res.ok) throw new Error(`[DLSRV] Download HTTP ${res.status}`);
  const data = (await res.json()) as { status?: string; url?: string; filename?: string };
  if (data.status !== "tunnel" || !data.url) throw new Error("[DLSRV] Enlace no generado");
  return { url: data.url, filename: data.filename || "" };
}

export async function youtubeDownloadDlsrv(
  url: string,
  type: "video" | "audio" = "video",
  quality?: string,
): Promise<YtDownloadResult> {
  const videoId = extractVideoId(url);
  if (!videoId) throw new Error("URL de YouTube inválida");
  const info = await getDlsrvInfo(videoId);

  if (type === "audio") {
    const audioQ = "128";
    const tunnel = await getDlsrvDownload(videoId, "mp3", audioQ);
    const bin = await fetch(tunnel.url, { headers: { "user-agent": YT_UA } });
    if (!bin.ok) throw new Error("[DLSRV] Falló la descarga de audio");
    const buffer = Buffer.from(await bin.arrayBuffer());
    return {
      title: info.title,
      thumbnail: info.thumbnail,
      quality: `${audioQ}kbps`,
      type: "audio",
      mimetype: "audio/mpeg",
      fileName: tunnel.filename || `yt_${videoId}_${audioQ}.mp3`,
      buffer,
      source: "dlsrv",
    };
  }

  const available = info.videos.map((v) => v.quality);
  let q = DLSRV_VIDEO_QUALITIES.includes(String(quality || "").replace(/p$/i, ""))
    ? String(quality).replace(/p$/i, "")
    : "1080";
  if (available.length && !available.includes(q)) {
    q = available.find((a) => Number(a) <= Number(q)) || available[available.length - 1]!;
  }
  const tunnel = await getDlsrvDownload(videoId, "mp4", q);
  const bin = await fetch(tunnel.url, { headers: { "user-agent": YT_UA } });
  if (!bin.ok) throw new Error("[DLSRV] Falló la descarga de video");
  const buffer = Buffer.from(await bin.arrayBuffer());
  return {
    title: info.title,
    thumbnail: info.thumbnail,
    quality: `${q}p`,
    type: "video",
    mimetype: "video/mp4",
    fileName: tunnel.filename || `yt_${videoId}_${q}.mp4`,
    buffer,
    source: "dlsrv",
  };
}

// ─── SCRAPER 2: Y2MATE (y2mate.tw) ──────────────────────────────────────────
const Y2MATE_REFERER = "https://y2mate.tw/";
const Y2MATE_ORIGIN = "https://y2mate.tw";

function ranHash(): string {
  return Array.from(crypto.randomBytes(16), (b) => b.toString(16).padStart(2, "0")).join("");
}
function encUrl(input: string): string {
  const codePoints: number[] = [];
  for (let i = 0; i < input.length; i++) codePoints.push(input.charCodeAt(i));
  return codePoints.reverse().join(",");
}
function encodeDecode(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) out += String.fromCharCode(input.charCodeAt(i) ^ 1);
  return out;
}
function apiEndpointY2mate(format: string, mp3Quality: string): string {
  if (format === "1") return "https://api5.apiapi2.lat";
  if (mp3Quality === "128") return "https://api.apiapi2.lat";
  return "https://api3.apiapi2.lat";
}
async function postJsonY2mate(url: string, body: unknown): Promise<Record<string, unknown> | false> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        accept: "*/*",
        "accept-language": "es-419,es;q=0.9",
        origin: Y2MATE_ORIGIN,
        referer: Y2MATE_REFERER,
        "content-type": "application/json",
        "user-agent": YT_UA,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return false;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return false;
  }
}

export async function youtubeDownloadY2mate(
  url: string,
  type: "video" | "audio" = "video",
  quality?: string,
): Promise<YtDownloadResult> {
  const videoId = extractVideoId(url);
  if (!videoId) throw new Error("URL de YouTube inválida");
  const isVideo = type === "video";
  const format = isVideo ? "1" : "0";
  const mp4Q = quality ? quality.replace(/p$/i, "") : "480";
  const mp3Q = quality ? quality.replace(/kbps$/i, "") : "128";
  const base = apiEndpointY2mate(format, mp3Q);

  let initData: Record<string, unknown> | false = false;
  for (let i = 0; i < 3 && initData === false; i++) {
    initData = await postJsonY2mate(`${base}/${ranHash()}/init/${encUrl(url)}/${ranHash()}/`, {
      data: encodeDecode(url),
      format,
      referer: Y2MATE_REFERER,
      mp3Quality: mp3Q,
      mp4Quality: mp4Q,
      userTimeZone: "300",
    });
    if (initData === false) await sleep(1000);
  }
  if (!initData) throw new Error("[Y2Mate] El servidor no respondió");
  if (initData?.le) throw new Error("[Y2Mate] El video dura más de 4 horas");
  if (initData?.i === "blacklisted") throw new Error("[Y2Mate] Límite diario alcanzado");
  if (initData?.i === "invalid") throw new Error("[Y2Mate] URL inválida");

  let finalData = initData;
  if (initData.s !== "C") {
    let data: Record<string, unknown> | false = false;
    for (let count = 0; count < 90; count++) {
      data = await postJsonY2mate(`${base}/${ranHash()}/status/${initData.i}/${ranHash()}/`, {
        data: initData.i,
      });
      if (data === false) { await sleep(2000); continue; }
      if (data.s === "C") break;
      await sleep(2000);
    }
    if (!data || data.s !== "C") throw new Error("[Y2Mate] La conversión tardó demasiado");
    finalData = data;
  }

  const downloadUrl = `${base}/${ranHash()}/download/${finalData.i}/${ranHash()}/`;
  const bin = await fetch(downloadUrl);
  if (!bin.ok) throw new Error("[Y2Mate] No se pudo descargar el archivo");
  const buffer = Buffer.from(await bin.arrayBuffer());
  const selectedQuality = isVideo ? mp4Q : mp3Q;
  const ext = isVideo ? "mp4" : "mp3";
  return {
    title: typeof finalData.t === "string" ? finalData.t : "YouTube Video",
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    quality: isVideo ? `${selectedQuality}p` : `${selectedQuality}kbps`,
    type: isVideo ? "video" : "audio",
    mimetype: isVideo ? "video/mp4" : "audio/mpeg",
    fileName: `yt_${videoId}_${selectedQuality}.${ext}`,
    buffer,
    source: "y2mate",
  };
}

// ─── SCRAPER 3: SAVETUBE (savetube.vip) ─────────────────────────────────────
function decodeSavetube(enc: string) {
  const secretKey = Buffer.from("C5D58EF67A7584E4A29F6C35BBC4EB12", "hex");
  const data = Buffer.from(enc, "base64");
  const iv = data.subarray(0, 16);
  const content = data.subarray(16);
  const decipher = crypto.createDecipheriv("aes-128-cbc", secretKey, iv);
  const decrypted = Buffer.concat([decipher.update(content), decipher.final()]);
  return JSON.parse(decrypted.toString());
}

export async function youtubeDownloadSavetube(
  url: string,
  type: "video" | "audio" = "video",
  quality?: string,
): Promise<YtDownloadResult> {
  const videoId = extractVideoId(url);
  if (!videoId) throw new Error("URL de YouTube inválida");
  const isVideo = type === "video";
  const qual = (quality || (isVideo ? "360" : "128")).replace(/[p|kbps]/gi, "");
  const downloadType = isVideo ? "video" : "audio";

  const cdnRes = await fetch("https://media.savetube.vip/api/random-cdn");
  if (!cdnRes.ok) throw new Error("[Savetube] CDN ilocalizable");
  const { cdn } = (await cdnRes.json()) as { cdn: string };

  const infoRes = await fetch(`https://${cdn}/v2/info`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": YT_UA, referer: "https://save-tube.com/" },
    body: JSON.stringify({ url: `https://youtube.com/watch?v=${videoId}` }),
  });
  if (!infoRes.ok) throw new Error("[Savetube] Error de metadata");
  const infoget = (await infoRes.json()) as { data: string };
  const info = decodeSavetube(infoget.data);

  const dlRes = await fetch(`https://${cdn}/download`, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": YT_UA, referer: "https://save-tube.com/" },
    body: JSON.stringify({ downloadType, quality: String(qual), key: info.key }),
  });
  if (!dlRes.ok) throw new Error("[Savetube] Falló inicio de conversión");
  const response = (await dlRes.json()) as { data?: { downloadUrl?: string } };
  if (!response?.data?.downloadUrl) throw new Error("[Savetube] Sin enlace");

  const bin = await fetch(response.data.downloadUrl);
  if (!bin.ok) throw new Error("[Savetube] Falló descarga");
  const buffer = Buffer.from(await bin.arrayBuffer());
  const ext = isVideo ? "mp4" : "mp3";
  return {
    title: info.title || "YouTube Video",
    thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    quality: isVideo ? `${qual}p` : `${qual}kbps`,
    type: isVideo ? "video" : "audio",
    mimetype: isVideo ? "video/mp4" : "audio/mpeg",
    fileName: `yt_${videoId}_${qual}.${ext}`,
    buffer,
    source: "savetube",
  };
}

// ─── YouTube: scrapers secuenciales para evitar descargas duplicadas ────────
// Antes se ejecutaban los 3 proveedores a la vez. Promise.any() devolvía el
// primero, pero las otras tareas seguían activas y podían descargar archivos
// completos en segundo plano, consumiendo ancho de banda sin necesidad.
// Se mantiene el mismo contrato y las mismas alternativas, pero se intenta
// cada proveedor solo después de que el anterior falla.
export async function youtubeDownload(
  url: string,
  type: "video" | "audio" = "video",
  quality?: string,
): Promise<YtDownloadResult> {
  const providers: Array<{
    name: string;
    run: () => Promise<YtDownloadResult>;
  }> = [
    { name: "DLSRV", run: () => youtubeDownloadDlsrv(url, type, quality) },
    { name: "Y2Mate", run: () => youtubeDownloadY2mate(url, type, quality) },
    { name: "Savetube", run: () => youtubeDownloadSavetube(url, type, quality) },
  ];
  const errors: string[] = [];

  for (const provider of providers) {
    try {
      return await provider.run();
    } catch (err: any) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`[${provider.name}] ${message}`);
      console.warn(`[ytDownload] ${provider.name} falló; probando el siguiente proveedor`);
    }
  }

  throw new Error(`Todos los proveedores de YouTube fallaron: ${errors.join(" · ")}`);
}

// ─── Wrapper que acepta URL o texto y devuelve DownloadResult ────────────────
export async function youtubeAudio(input: string, quality?: string): Promise<DownloadResult | null> {
  try {
    const url = await resolveYoutubeInput(input);
    if (!url) return null;
    const r = await youtubeDownload(url, "audio", quality);
    return {
      buffer: r.buffer,
      filename: r.fileName,
      mimetype: r.mimetype,
      title: r.title,
      thumbnail: r.thumbnail,
      source: r.source,
    };
  } catch (e: any) {
    console.error("[ytAudio]", e?.message);
    return null;
  }
}

export async function youtubeVideo(input: string, quality?: string): Promise<DownloadResult | null> {
  try {
    const url = await resolveYoutubeInput(input);
    if (!url) return null;
    const r = await youtubeDownload(url, "video", quality);
    return {
      buffer: r.buffer,
      filename: r.fileName,
      mimetype: r.mimetype,
      title: r.title,
      thumbnail: r.thumbnail,
      source: r.source,
    };
  } catch (e: any) {
    console.error("[ytVideo]", e?.message);
    return null;
  }
}

// Alias para compatibilidad con publicApi.ts anterior
export const searchYoutube = async (query: string): Promise<string | null> => {
  const r = await youtubeSearch(query);
  return r[0]?.url || null;
};




const TT_EMBED_SCRIPT_IDS = [
  "__UNIVERSAL_DATA_FOR_REHYDRATION__",
  "SIGI_STATE",
  "__NEXT_DATA__",
];

const TT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

const TT_BROWSER_HEADERS: Record<string, string> = {
  "User-Agent": TT_UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9,es-ES;q=0.8",
  Referer: "https://www.tiktok.com/",
};

function loadTikTokCookieHeader(): string {
  const fromEnv = String(process.env.TIKTOK_COOKIE || "").trim();
  if (fromEnv && !fromEnv.includes("\t")) return fromEnv;

  const target = path.resolve(process.cwd(), "database/tiktok-cookie.txt");
  const candidates = [target];
  let raw = fromEnv;
  if (!raw) {
    for (const file of candidates) {
      try {
        if (fs.existsSync(file)) {
          raw = fs.readFileSync(file, "utf8");
          break;
        }
      } catch {}
    }
  }
  if (!raw) return "";

  const parts: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    if (t.includes("\t")) {
      const cols = t.split("\t");
      if (cols.length >= 7) parts.push(`${cols[5]}=${cols.slice(6).join("\t")}`);
    } else if (t.includes("=")) {
      parts.push(t.replace(/^Cookie:\s*/i, ""));
    }
  }
  return parts.join("; ");
}

const TT_COOKIE = loadTikTokCookieHeader();

function ttHeaders(json = false): Record<string, string> {
  const h: Record<string, string> = {
    ...TT_BROWSER_HEADERS,
    Accept: json ? "application/json, text/plain, */*" : TT_BROWSER_HEADERS.Accept,
  };
  if (TT_COOKIE) h.Cookie = TT_COOKIE;
  return h;
}

const TT_CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c;
  }
  return t;
})();

function ttCrc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of data) crc = TT_CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function ttXBogus(queryString: string): string {
  const XB = "Dkdpgh4ZKNfvae18IfublwjxROmg";
  const enc = new TextEncoder();
  const uaCrc = ttCrc32(enc.encode(TT_UA));
  const qsCrc = ttCrc32(enc.encode(queryString));
  const ts = Math.floor(Date.now() / 1000);
  const p = new Uint8Array(24);
  p[0] = 0x02; p[1] = 0x04; p[2] = 0x10; p[3] = 0x05; p[4] = 0x07;
  p[5] = (uaCrc >>> 24) & 0xff; p[6] = (uaCrc >>> 16) & 0xff;
  p[7] = (uaCrc >>> 8) & 0xff; p[8] = uaCrc & 0xff;
  p[9] = (qsCrc >>> 24) & 0xff; p[10] = (qsCrc >>> 16) & 0xff;
  p[11] = (qsCrc >>> 8) & 0xff; p[12] = qsCrc & 0xff;
  p[13] = (ts >>> 24) & 0xff; p[14] = (ts >>> 16) & 0xff;
  p[15] = (ts >>> 8) & 0xff; p[16] = ts & 0xff;
  const bodyCrc = ttCrc32(p.slice(0, 17));
  p[17] = (bodyCrc >>> 24) & 0xff; p[18] = (bodyCrc >>> 16) & 0xff;
  p[19] = (bodyCrc >>> 8) & 0xff; p[20] = bodyCrc & 0xff;
  let out = "";
  for (let i = 0; i < 21; i += 3) {
    const b0 = p[i], b1 = p[i + 1], b2 = p[i + 2];
    out += XB[(b0 >> 2) & 0x1f];
    out += XB[((b0 & 0x03) << 3) | (b1 >> 5)];
    out += XB[b1 & 0x1f];
    out += XB[(b2 >> 3) & 0x1f];
  }
  return out;
}

const TT_BASE_PARAMS: Record<string, string> = {
  aid: "1988",
  app_language: "en",
  app_name: "tiktok_web",
  browser_language: "en-US",
  browser_name: "Mozilla",
  browser_online: "true",
  browser_platform: "MacIntel",
  browser_version: "5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
  channel: "tiktok_web",
  cookie_enabled: "true",
  device_platform: "web_pc",
  focus_state: "true",
  from_page: "search",
  history_len: "3",
  is_fullscreen: "false",
  is_page_visible: "true",
  language: "en",
  os: "mac",
  region: "US",
  screen_height: "900",
  screen_width: "1440",
  webcast_language: "en",
};

function ttSignedUrl(base: string, extra: Record<string, string>): string {
  const u = new URL(base);
  for (const [k, v] of Object.entries({ ...TT_BASE_PARAMS, ...extra })) u.searchParams.set(k, v);
  u.searchParams.set("X-Bogus", ttXBogus(u.search.slice(1)));
  return u.toString();
}

async function ttApiGet(url: string): Promise<any> {
  const res = await axios.get(url, {
    timeout: 25000,
    headers: ttHeaders(true),
    validateStatus: () => true,
  });
  if (res.status === 403 || res.status === 429) {
    throw new Error(`TikTok bloqueó la IP/sesión (HTTP ${res.status})`);
  }
  if (res.status >= 400) throw new Error(`TikTok API HTTP ${res.status}`);
  if (typeof res.data === "string") {
    try { return JSON.parse(res.data); } catch {
      throw new Error("TikTok no devolvió JSON (anti-bot)");
    }
  }
  return res.data;
}

function parseVideoId(input: string): string {
  const m = String(input).match(/\/video\/(\d+)/);
  if (m) return m[1];
  const only = String(input).match(/^(\d{10,})$/);
  return only ? only[1] : "";
}

export interface TikTokProfile {
  id: string;
  uniqueId: string;
  nickname: string;
  signature: string;
  verified: boolean;
  privateAccount: boolean;
  secUid: string;
  avatar: string;
  followers: number;
  following: number;
  hearts: number;
  videos: number;
  url: string;
}

function pickFirstUrl(val: any): string {
  if (!val) return "";
  if (typeof val === "string" && /^https?:\/\//i.test(val)) return val;
  if (Array.isArray(val)) {
    for (const x of val) {
      const u = pickFirstUrl(x);
      if (u) return u;
    }
  }
  if (typeof val === "object") {
    return pickFirstUrl(val.urlList || val.UrlList || val.url || val.Url || val.playAddr || val.downloadAddr);
  }
  return "";
}

function extractPlayUrl(video: any): string {
  if (!video) return "";
  return (
    pickFirstUrl(video.playAddr) ||
    pickFirstUrl(video.downloadAddr) ||
    pickFirstUrl(video.playApi) ||
    pickFirstUrl(video.bitrateInfo) ||
    (typeof video.playAddr === "string" ? video.playAddr : "") ||
    ""
  );
}

function extractImages(item: any): string[] {
  const out: string[] = [];
  const imgs = item?.imagePost?.images || item?.images || [];
  if (Array.isArray(imgs)) {
    for (const img of imgs) {
      const u = pickFirstUrl(img?.imageURL) || pickFirstUrl(img?.url) || pickFirstUrl(img);
      if (u) out.push(u);
    }
  }
  return out;
}

function mapItemToInfo(item: any) {
  const author = item?.author || {};
  const stats = item?.stats || item?.statsV2 || {};
  const unique = author.uniqueId || author.unique_id || "tiktok";
  const id = String(item?.id || item?.video?.id || `tt_${Date.now()}`);
  const images = extractImages(item);
  const videoUrl = extractPlayUrl(item?.video);
  return {
    id,
    title: item?.desc || item?.title || "",
    author: author.nickname || unique || "TikTok User",
    authorId: unique,
    cover: pickFirstUrl(item?.video?.cover) || pickFirstUrl(item?.video?.originCover) || author.avatarThumb || "",
    views: String(stats.playCount || stats.play_count || 0),
    likes: String(stats.diggCount || stats.digg_count || stats.likeCount || 0),
    videoUrl,
    images,
    audioUrl: pickFirstUrl(item?.music?.playUrl) || undefined,
    duration: Number(item?.video?.duration || 0),
    url: item?.id ? `https://www.tiktok.com/@${unique}/video/${item.id}` : "",
  };
}

function parseEmbeddedJson(html: string): any | null {
  for (const id of TT_EMBED_SCRIPT_IDS) {
    const re = new RegExp(
      `<script[^>]*id=["']${id}["'][^>]*>([\\s\\S]*?)</script>`,
      "i",
    );
    const m = html.match(re);
    if (!m?.[1]) continue;
    try {
      const raw = m[1].trim();
      return JSON.parse(raw);
    } catch {}
  }
  const generic = html.match(/<script[^>]*type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/i);
  if (generic?.[1]) {
    try { return JSON.parse(generic[1].trim()); } catch {}
  }
  return null;
}

function getScope(data: any): any {
  if (!data || typeof data !== "object") return {};
  return data.__DEFAULT_SCOPE__ || data.Scope || data;
}

async function fetchTikTokHtml(url: string): Promise<string> {
  const res = await axios.get(url, {
    timeout: 25000,
    maxRedirects: 5,
    headers: ttHeaders(false),
    validateStatus: (s) => s < 500,
  });
  if (res.status >= 400) throw new Error(`TikTok HTTP ${res.status}`);
  return typeof res.data === "string" ? res.data : String(res.data || "");
}

export function parseTikTokUsername(input: string): string {
  const raw = String(input || "").trim();
  const fromUrl = raw.match(/tiktok\.com\/@([^/?#]+)/i);
  if (fromUrl) return fromUrl[1].replace(/^@/, "");
  return raw.replace(/^@/, "").split(/[/?#\s]/)[0];
}

async function getTikTokProfileFromTikwm(username: string): Promise<TikTokProfile> {
  const res = await axios.get(`${TIKWM_URL}feed/search`, {
    params: { keywords: username, count: 8 },
    timeout: 20000,
    headers: { "User-Agent": UA, Referer: "https://www.tikwm.com/" },
    validateStatus: () => true,
  });
  if (res.status >= 400) throw new Error(`tikwm HTTP ${res.status}`);
  const videos = res.data?.data?.videos;
  if (!Array.isArray(videos) || !videos.length) throw new Error("Sin datos de perfil");

  const needle = username.toLowerCase();
  const hit =
    videos.find((v: any) => String(v.author?.unique_id || "").toLowerCase() === needle) ||
    videos.find((v: any) => String(v.author?.unique_id || "").toLowerCase().includes(needle)) ||
    videos[0];
  const author = hit.author || {};
  const unique = author.unique_id || author.uniqueId || username;
  return {
    id: String(author.id || ""),
    uniqueId: unique,
    nickname: author.nickname || unique,
    signature: author.signature || "",
    verified: !!author.verified,
    privateAccount: false,
    secUid: author.sec_uid || author.secUid || "",
    avatar: author.avatar || hit.cover || hit.origin_cover || "",
    followers: Number(author.follower_count || 0),
    following: Number(author.following_count || 0),
    hearts: Number(author.heart_count || 0),
    videos: Number(author.video_count || videos.length || 0),
    url: `https://www.tiktok.com/@${unique}`,
  };
}

async function getTikTokProfileFromSearch(username: string): Promise<TikTokProfile> {
  const results = await searchTikwm(username);
  const hit = results.find((r: any) =>
    String(r.url || "").toLowerCase().includes(`@${username.toLowerCase()}/`)
  ) || results[0];
  if (!hit) throw new Error("Perfil no encontrado");
  const unique = parseTikTokUsername(hit.url) || username;
  return {
    id: "",
    uniqueId: unique,
    nickname: hit.author || unique,
    signature: "",
    verified: false,
    privateAccount: false,
    secUid: "",
    avatar: hit.cover || "",
    followers: 0,
    following: 0,
    hearts: 0,
    videos: 0,
    url: `https://www.tiktok.com/@${unique}`,
  };
}

export async function getTikTokProfile(usernameOrUrl: string): Promise<TikTokProfile> {
  const username = parseTikTokUsername(usernameOrUrl);
  if (!username) throw new Error("Falta el usuario de TikTok");

  const results = await searchTikTok(username);
  if (!Array.isArray(results) || !results.length) throw new Error("Perfil no encontrado");

  const needle = username.toLowerCase();
  const hit =
    results.find((r: any) => String(r.url || "").toLowerCase().includes(`@${needle}/`)) ||
    results.find((r: any) => String(r.authorId || "").toLowerCase() === needle) ||
    results[0];

  const unique = parseTikTokUsername(hit.url) || hit.authorId || username;
  return {
    id: String(hit.id || ""),
    uniqueId: unique,
    nickname: hit.author || unique,
    signature: "",
    verified: false,
    privateAccount: false,
    secUid: "",
    avatar: hit.cover || "",
    followers: 0,
    following: 0,
    hearts: Number(hit.likes || 0),
    videos: results.length,
    url: `https://www.tiktok.com/@${unique}`,
  };
}

async function downloadTikTokLocal(url: string) {
  const videoId = parseVideoId(url);
  if (videoId) {
    try {
      const apiUrl = ttSignedUrl("https://www.tiktok.com/api/item/detail/", { itemId: videoId });
      const data = await ttApiGet(apiUrl);
      const item = data?.itemInfo?.itemStruct || data?.aweme_detail || data?.itemStruct;
      if (item) {
        const mapped = mapItemToInfo(item);
        if (mapped.videoUrl || mapped.images.length) return mapped;
      }
    } catch {}
  }

  const html = await fetchTikTokHtml(url);
  const data = parseEmbeddedJson(html);
  if (!data) throw new Error("local: sin JSON embebido");
  const scope = getScope(data);

  const videoDetail = scope["webapp.video-detail"];
  const item =
    videoDetail?.itemInfo?.itemStruct ||
    videoDetail?.itemStruct ||
    videoDetail?.itemInfo ||
    null;

  if (item && (item.video || item.imagePost || item.id)) {
    if (videoDetail?.statusCode && Number(videoDetail.statusCode) !== 0 && !item.video) {
      throw new Error(videoDetail.statusMsg || "local: video no disponible");
    }
    const mapped = mapItemToInfo(item);
    if (!mapped.videoUrl && !mapped.images.length) throw new Error("local: sin video ni fotos");
    return mapped;
  }

  const module = scope.ItemModule || data.ItemModule;
  if (module && typeof module === "object") {
    const first = Object.values(module)[0];
    if (first) {
      const mapped = mapItemToInfo(first);
      if (mapped.videoUrl || mapped.images.length) return mapped;
    }
  }

  throw new Error("local: no se encontró el video en la página");
}

async function searchTikTokLocal(query: string) {
  const q = String(query || "").trim();
  if (!q) throw new Error("Falta la búsqueda");

  try {
    const apiUrl = ttSignedUrl("https://www.tiktok.com/api/search/general/full/", {
      keyword: q,
      count: "8",
      cursor: "0",
      from_page: "search",
      web_search_code: JSON.stringify({ top_author_hit: 1 }),
    });
    const data = await ttApiGet(apiUrl);
    const items = Array.isArray(data?.data) ? data.data : [];
    const mapped = items
      .map((it: any) => mapItemToInfo(it?.item || it?.itemStruct || it))
      .filter((v: any) => v.url || v.videoUrl || v.images.length)
      .slice(0, 8);
    if (mapped.length) return mapped;
  } catch {}

  const html = await fetchTikTokHtml(`https://www.tiktok.com/search/video?q=${encodeURIComponent(q)}`);
  const data = parseEmbeddedJson(html);
  if (!data) throw new Error("local search: sin JSON");
  const scope = getScope(data);

  const candidates: any[] = [];
  const searchDetail = scope["webapp.search-video"] || scope["webapp.search"] || scope["webapp.search-general"];
  const list =
    searchDetail?.itemList ||
    searchDetail?.data ||
    searchDetail?.items ||
    [];
  if (Array.isArray(list)) candidates.push(...list);

  const itemModule = scope.ItemModule || data.ItemModule;
  if (itemModule && typeof itemModule === "object") {
    candidates.push(...Object.values(itemModule));
  }

  const mapped = candidates
    .map((it) => mapItemToInfo(it?.item || it?.itemStruct || it))
    .filter((v) => v.url || v.videoUrl || v.images.length)
    .slice(0, 8);

  if (!mapped.length) throw new Error("local search: sin resultados en el HTML");
  return mapped;
}

async function downloadTtMedia(url: string): Promise<Buffer | null> {
  try {
    const res = await axios.get(url, {
      responseType: "arraybuffer",
      timeout: 45000,
      headers: {
        "User-Agent": TT_UA,
        Referer: "https://www.tiktok.com/",
        ...(TT_COOKIE ? { Cookie: TT_COOKIE } : {}),
      },
    });
    return Buffer.from(res.data);
  } catch {
    return downloadBuffer(url);
  }
}

// `tiktokDownload` descarga el video o primera foto de un enlace de TikTok.
// Ya NO hace un segundo intento redundante con tikwm (getTikTokInfo ya lo probó).
// Si getTikTokInfo falla, devolvemos null y publicApi.ts arrojará el error con
// el diagnóstico de qué scraper falló — eso es lo que el usuario ve.
// `tiktokDownload` ahora acepta URL o TEXTO y soporta audio/video/imagen.
// Si el input no parece URL de TikTok → busca con searchTikTok y usa el 1er resultado.
// Devuelve DownloadResult + campos extra (id, type, views, duration, imageBuffers).
export async function tiktokDownload(
  input: string,
  type: "video" | "audio" = "video",
): Promise<(DownloadResult & {
  id?: string;
  type?: "video" | "audio" | "image";
  views?: string;
  duration?: string;
  author?: string;
  imageBuffers?: Buffer[];
}) | null> {
  const tryBuf = async (mediaUrl?: string) => {
    if (!mediaUrl) return null;
    return (await downloadTtMedia(mediaUrl)) || (await downloadBuffer(mediaUrl));
  };

  // Resolver texto → URL
  let url = String(input || "").trim();
  if (!url) return null;

  // Si no parece URL de TikTok, buscar por texto
  const isTtUrl = /tiktok\.com|vm\.tiktok|vt\.tiktok|tikwm\.com/i.test(url);
  if (!isTtUrl && !/^https?:\/\//i.test(url)) {
    try {
      const results = await searchTikTok(url);
      if (!results?.length) return null;
      url = results[0].url || "";
      if (!url) return null;
    } catch {
      return null;
    }
  }

  // Obtener info con la cadena robusta (tikwm → tobyg74 → local → faa)
  const info = await getTikTokInfo(url).catch(() => null);
  if (!info) return null;

  // Audio: usar info.audioUrl si existe
  if (type === "audio" && info.audioUrl) {
    const buffer = await tryBuf(info.audioUrl);
    if (buffer) {
      return {
        buffer,
        filename: `tiktok_audio_${info.id || Date.now()}.mp3`,
        mimetype: "audio/mpeg",
        title: info.title,
        author: info.author,
        id: String(info.id || ""),
        type: "audio",
        duration: info.duration ? `${info.duration}s` : undefined,
      };
    }
  }

  // Video: usar info.videoUrl
  if (type === "video" && info.videoUrl) {
    const buffer = await tryBuf(info.videoUrl);
    if (buffer) {
      return {
        buffer,
        filename: `tiktok_${info.id || Date.now()}.mp4`,
        mimetype: "video/mp4",
        title: info.title,
        author: info.author,
        id: String(info.id || ""),
        type: "video",
        views: String(info.views || ""),
        duration: info.duration ? `${info.duration}s` : undefined,
      };
    }
  }

  // Carrusel de imágenes: descargar todas, devolver la primera como buffer principal
  if (info.images?.length) {
    const imageBuffers: Buffer[] = [];
    for (const img of info.images.slice(0, 10)) {
      const b = await tryBuf(img);
      if (b) imageBuffers.push(b);
    }
    if (imageBuffers.length) {
      return {
        buffer: imageBuffers[0]!,
        filename: `tiktok_${info.id || Date.now()}.jpg`,
        mimetype: "image/jpeg",
        title: info.title,
        author: info.author,
        id: String(info.id || ""),
        type: "image",
        views: String(info.views || ""),
        duration: info.duration ? `${info.duration}s` : undefined,
        imageBuffers,
      };
    }
  }

  return null;
}

const TIKWM_URL = "https://www.tikwm.com/api/";

async function searchTikwm(query: string) {
  const res = await axios.get(`${TIKWM_URL}feed/search`, {
    params: { keywords: query, count: 5 },
    timeout: 20000,
    headers: { "User-Agent": UA, Referer: "https://www.tikwm.com/" },
    validateStatus: () => true,
  });
  if (res.status >= 400) throw new Error(`tikwm HTTP ${res.status}`);
  const videos = res.data?.data?.videos;
  if (!videos?.length) throw new Error("Sin resultados");
  return videos.slice(0, 5).map((v: any) => ({
    url: `https://www.tiktok.com/@${v.author?.unique_id || "tiktok"}/video/${v.video_id || v.id}`,
    title: v.title || "",
    author: v.author?.nickname || v.author?.unique_id || "TikTok User",
    views: v.play_count || 0,
    likes: v.digg_count || 0,
    duration: v.duration || 0,
    cover: v.cover || v.origin_cover || "",
  }));
}

async function resolveTikTokUrl(input: string): Promise<string> {
  const raw = String(input || "").trim();
  if (!raw) return raw;
  if (/\/video\/\d+/.test(raw)) return raw;
  try {
    const res = await axios.get(raw, {
      timeout: 20000,
      maxRedirects: 8,
      headers: { "User-Agent": UA, Referer: "https://www.tiktok.com/" },
      validateStatus: (s) => s < 400 || s === 301 || s === 302,
    });
    const finalUrl = String((res.request?.res?.responseUrl) || res.config?.url || raw);
    return finalUrl || raw;
  } catch {
    return raw;
  }
}

async function downloadTikwm(url: string) {
  const resolved = await resolveTikTokUrl(url);
  const res = await axios.get(TIKWM_URL, {
    params: { url: resolved, hd: 1 },
    timeout: 30000,
    headers: { "User-Agent": UA, Referer: "https://www.tikwm.com/" },
    validateStatus: () => true,
  });
  if (res.status >= 400) throw new Error(`tikwm HTTP ${res.status}`);
  const data = res.data?.data;
  if (!data) throw new Error(`tikwm sin datos (code=${res.data?.code ?? "?"})`);

  const toAbsolute = (u: string) => (u.startsWith("http") ? u : `https://www.tikwm.com${u}`);

  const images: string[] = Array.isArray(data.images) ? data.images.map(toAbsolute) : [];

  const videoUrl = data.hdplay || data.play || data.wmplay || "";
  if (!videoUrl && !images.length) throw new Error("tikwm: no se encontró video ni fotos en ese enlace");

  return {
    id: data.id || `tt_${Date.now()}`,
    title: data.title || "",
    author: data.author?.nickname || data.author?.unique_id || "TikTok User",
    cover: data.cover || data.origin_cover || "",
    views: data.play_count || 0,
    likes: data.digg_count || 0,
    videoUrl: videoUrl ? toAbsolute(videoUrl) : "",
    images,
    audioUrl: data.music ? toAbsolute(data.music) : undefined,
    duration: data.duration || 0,
  };
}

async function downloadTobyG74(url: string) {
  const versions: Array<"v3" | "v1" | "v2"> = ["v3", "v1", "v2"];
  let lastError: Error | undefined;

  for (const version of versions) {
    try {
      const Tiktok = await getTiktok();
      const res: any = await Tiktok.Downloader(url, { version });
      if (res?.status !== "success" || !res?.result) {
        lastError = new Error(res?.message || `tobyg74(${version}): respuesta sin éxito`);
        continue;
      }
      const r = res.result;

      const images: string[] = Array.isArray(r.images) ? r.images : [];

      const videoUrl: string =
        (Array.isArray(r.video?.playAddr) ? r.video.playAddr[0] : r.video?.playAddr) ||
        r.videoHD ||
        r.videoWatermark ||
        r.video?.downloadAddr?.[0] ||
        "";

      if (!videoUrl && !images.length) {
        lastError = new Error(`tobyg74(${version}): sin video ni fotos`);
        continue;
      }

      const audioUrl: string | undefined =
        (Array.isArray(r.music?.playUrl) ? r.music.playUrl[0] : r.music?.playUrl) ||
        (typeof r.music === "string" ? r.music : undefined);

      return {
        id: r.id || `tt_${Date.now()}`,
        title: r.desc || "",
        author: r.author?.nickname || r.author?.uniqueId || "TikTok User",
        cover: (Array.isArray(r.video?.cover) ? r.video.cover[0] : r.video?.cover) || r.author?.avatar || "",
        views: r.statistics?.playCount || 0,
        likes: r.statistics?.likeCount || 0,
        videoUrl,
        images,
        audioUrl,
        duration: r.video?.duration || 0,
      };
    } catch (e) {
      lastError = e as Error;
      continue;
    }
  }
  throw lastError || new Error("tobyg74: todas las versiones fallaron");
}

async function searchFaa(query: string) {
  const res = await axios.get(`${FAA_URL}faa/tiktok-search?q=${encodeURIComponent(query)}`, { timeout: 20000, headers: { "User-Agent": UA } });
  const videos = res.data?.result;
  if (!videos?.length) throw new Error("Sin resultados");
  return videos.slice(0, 5).map((first: any) => ({
    url: first.author?.username && first.id ? `https://www.tiktok.com/@${first.author.username}/video/${first.id}` : "",
    title: first.title || "", author: first.author?.nickname || first.author?.username || "TikTok User",
    views: first.stats?.views || 0, likes: first.stats?.likes || 0, duration: first.duration || 0, cover: first.cover || "",
  })).filter((v: any) => v.url);
}

// `firstSuccessful` itera en orden (no es paralelo) y reporta qué falló en cada una.
// Esto da errores más diagnosticables en vez de un "Todas las APIs fallaron" genérico.
async function firstSuccessful<T>(promises: Promise<T>[]): Promise<T> {
  const errors: Error[] = [];
  for (const p of promises) {
    try { return await p; } catch (e) { errors.push(e as Error); }
  }
  throw new Error(`Todas las APIs fallaron: ${errors.map(e => e.message).join(" | ")}`);
}

export async function searchTikTok(query: string) {
  return firstSuccessful([
    searchTikwm(query),
    searchFaa(query),
  ]);
}

async function downloadFaa(url: string) {
  const res = await axios.get(`${FAA_URL}faa/tiktok?url=${encodeURIComponent(url)}`, { timeout: 30000, headers: { "User-Agent": UA } });
  const result = res.data?.result;
  if (!result) throw new Error("Sin resultado");
  const videoUrl = result.alternatives?.selected || result.data || result.url;
  if (!videoUrl) throw new Error("No se encontró URL de video");
  return {
    id: result.id || `tt_${Date.now()}`, title: result.title || "", author: result.author?.nickname || result.author?.username || "TikTok User",
    cover: result.cover || "", views: result.stats?.views || 0, likes: result.stats?.likes || 0,
    videoUrl, images: [] as string[], audioUrl: result.music_info?.url, duration: result.duration || 0,
  };
}

// Cadena de descarga de TikTok con diagnóstico.
// Probamos en orden: tikwm → tobyg74 → local (scraper directo a tiktok.com) → faa.
// El scraper local está al final porque el algoritmo X-Bogus es frágil, pero
// como último recurso a veces resuelve videos que las APIs externas bloquean.
export async function getTikTokInfo(url: string) {
  const resolved = await resolveTikTokUrl(url);
  if (/tiktok\.com\/@[^/]+\/?(\?|$)/i.test(resolved) && !/\/video\//i.test(resolved)) {
    throw new Error("Esa URL es de un perfil. Usa /api/v1/tiktok/profile?user=");
  }

  const errors: string[] = [];
  const chain: Array<[string, () => Promise<any>]> = [
    ["tikwm",   () => downloadTikwm(resolved)],
    ["tobyg74", () => downloadTobyG74(resolved)],
    ["local",   () => downloadTikTokLocal(resolved)],
    ["faa",     () => downloadFaa(resolved)],
  ];

  for (const [name, fn] of chain) {
    try {
      const info = await fn();
      if (info && (info.videoUrl || info.images?.length)) return info;
      errors.push(`${name}: sin video ni fotos`);
    } catch (e: any) {
      errors.push(`${name}: ${e?.message || "error"}`);
    }
  }

  throw new Error(`No se pudo descargar el TikTok — probamos: ${errors.join(" | ")}`);
}


const IG_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const IG_APP_ID = "936619743392459";

const IG_HEADERS = {
  "User-Agent": IG_UA,
  "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Dest": "document",
  "Upgrade-Insecure-Requests": "1",
};

const IG_JSON_HEADERS = {
  ...IG_HEADERS,
  "Accept": "application/json, text/plain, */*",
  "X-IG-App-ID": IG_APP_ID,
  "X-ASBD-ID": "198387",
  "X-IG-WWW-Claim": "0",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Dest": "empty",
  "X-Requested-With": "XMLHttpRequest",
  "Referer": "https://www.instagram.com/",
};

function decodeMediaUrl(raw: string): string {
  let s = raw;
  try {
    s = JSON.parse(`"${s}"`);
  } catch {
    s = s.replace(/\\\//g, "/").replace(/\\u([0-9a-fA-F]{4})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  }
  s = s
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCharCode(parseInt(d, 10)));
  return s;
}

function isLoginWall(html: string): boolean {
  return /Just a moment|iniciar sesión para ver|login_and_signup|window\._sharedData\s*=\s*{}|challenge\/required/i.test(html);
}

interface IgExtracted { url: string; isVideo: boolean }

function extractFromHtml(html: string): IgExtracted | null {
  const sidecarMatch = html.match(/"edge_sidecar_to_children":\s*{\s*"edges":\s*\[\s*{\s*"node":\s*({[^]*?})\s*}\s*[,\]]/);
  if (sidecarMatch) {
    const node = sidecarMatch[1];
    const v = node.match(/"video_url":"([^"]+)"/);
    const i = node.match(/"display_url":"([^"]+)"/);
    if (v?.[1]) return { url: decodeMediaUrl(v[1]), isVideo: true };
    if (i?.[1]) return { url: decodeMediaUrl(i[1]), isVideo: false };
  }

  const videoMatch =
    html.match(/"video_url":"([^"]+)"/) ||
    html.match(/property="og:video(?::secure_url)?" content="([^"]+)"/) ||
    html.match(/"contentUrl":"([^"]+\.mp4[^"]*)"/);
  if (videoMatch?.[1]) return { url: decodeMediaUrl(videoMatch[1]), isVideo: true };

  const imageMatch =
    html.match(/"display_url":"([^"]+)"/) ||
    html.match(/property="og:image" content="([^"]+)"/) ||
    html.match(/"thumbnailUrl":"([^"]+)"/);
  if (imageMatch?.[1]) return { url: decodeMediaUrl(imageMatch[1]), isVideo: false };

  return null;
}

function extractAllFromHtml(html: string): IgExtracted[] {
  const out: IgExtracted[] = [];

  const sidecarRe = /"node":\s*({[^{}]*?"__typename":"[^"]*(?:Video|Reel|Image|Sidecar)[^"]*"[^{}]*?})/g;
  let m: RegExpExecArray | null;
  while ((m = sidecarRe.exec(html)) !== null) {
    const node = m[1];
    const v = node.match(/"video_url":"([^"]+)"/);
    const i = node.match(/"display_url":"([^"]+)"/);
    if (v?.[1]) out.push({ url: decodeMediaUrl(v[1]), isVideo: true });
    else if (i?.[1]) out.push({ url: decodeMediaUrl(i[1]), isVideo: false });
  }
  if (out.length) return out;

  const videoVersionsRe = /"video_versions":\s*\[\s*{[^{}]*?"url":"([^"]+)"/g;
  while ((m = videoVersionsRe.exec(html)) !== null) {
    out.push({ url: decodeMediaUrl(m[1]), isVideo: true });
  }
  if (out.length) return out;

  const single = extractFromHtml(html);
  return single ? [single] : [];
}

async function fetchIgHtml(url: string, headers: Record<string, string> = IG_HEADERS): Promise<string> {
  const res = await axios.get(url, { timeout: 20000, headers, maxRedirects: 5, validateStatus: () => true });
  return typeof res.data === "string" ? res.data : JSON.stringify(res.data);
}

async function fetchIgJson(shortcode: string): Promise<IgExtracted[] | null> {
  const urls = [
    `https://www.instagram.com/p/${shortcode}/?__a=1&__d=dis`,
    `https://www.instagram.com/reel/${shortcode}/?__a=1&__d=dis`,
  ];

  for (const url of urls) {
    try {
      const res = await axios.get(url, {
        timeout: 20000,
        headers: IG_JSON_HEADERS,
        maxRedirects: 5,
        validateStatus: () => true,
      });
      if (res.status !== 200) continue;
      const data = res.data;
      const items: IgExtracted[] = [];
      const sidecar = data?.graphql?.shortcode_media?.edge_sidecar_to_children?.edges;
      const media = data?.graphql?.shortcode_media;
      if (Array.isArray(sidecar) && sidecar.length) {
        for (const e of sidecar) {
          const n = e?.node;
          if (!n) continue;
          if (n.is_video && n.video_url) items.push({ url: decodeMediaUrl(n.video_url), isVideo: true });
          else if (n.display_url) items.push({ url: decodeMediaUrl(n.display_url), isVideo: false });
        }
      } else if (media) {
        if (media.is_video && media.video_url) items.push({ url: decodeMediaUrl(media.video_url), isVideo: true });
        else if (media.display_url) items.push({ url: decodeMediaUrl(media.display_url), isVideo: false });
      }
      if (!items.length && Array.isArray(data?.items)) {
        for (const it of data.items) {
          const vids = it?.video_versions || [];
          const imgs = it?.image_versions?.candidates || [];
          if (vids.length) {
            const best = vids[vids.length - 1];
            if (best?.url) items.push({ url: decodeMediaUrl(best.url), isVideo: true });
          } else if (imgs.length) {
            const best = imgs[imgs.length - 1];
            if (best?.url) items.push({ url: decodeMediaUrl(best.url), isVideo: false });
          }
        }
      }
      if (items.length) return items;
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchIgViaDelirius(url: string): Promise<IgExtracted[] | null> {
  try {
    const { data } = await axios.get(`${DELIRIUS_URL}download/instagram?url=${encodeURIComponent(url)}`, {
      timeout: 25000,
      validateStatus: () => true,
    });
    const medias = data?.data?.medias || data?.medias || [];
    const out: IgExtracted[] = [];
    for (const m of medias) {
      if (!m?.url) continue;
      out.push({ url: decodeMediaUrl(m.url), isVideo: /^video/i.test(m.type || "") || /\.mp4/i.test(m.url) });
    }
    if (!out.length && data?.data?.url) {
      out.push({ url: decodeMediaUrl(data.data.url), isVideo: /reel|video/i.test(data.data.title || "") || /\.mp4/i.test(data.data.url) });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

async function downloadMediaBuffer(
  url: string,
  referer: string
): Promise<{ buffer: Buffer | null; diagnostics: string[] }> {
  const attempts: Array<Record<string, string>> = [
    { "User-Agent": IG_UA, "Referer": referer, "Accept": "*/*", "Accept-Language": "es-ES,es;q=0.9,en;q=0.8" },
    { "User-Agent": IG_UA, "Accept": "*/*" },
    { "User-Agent": UA, "Referer": referer, "Accept": "*/*" },
    { "User-Agent": IG_UA, "Referer": referer, "Accept": "*/*", "Range": "bytes=0-" },
    {},
  ];
  const diagnostics: string[] = [];

  for (const headers of attempts) {
    try {
      const res = await axios.get(url, {
        responseType: "arraybuffer",
        timeout: 40000,
        maxRedirects: 5,
        headers,
        validateStatus: () => true,
      });
      if (res.status >= 200 && res.status < 300) {
        const buffer = Buffer.from(res.data);
        if (buffer.length > 0) return { buffer, diagnostics };
        diagnostics.push(`HTTP ${res.status} pero el archivo llegó vacío`);
      } else {
        diagnostics.push(`HTTP ${res.status}`);
      }
    } catch (err: any) {
      diagnostics.push(err?.code || err?.message || "error de red desconocido");
    }
  }

  return { buffer: null, diagnostics };
}

export async function instagramDownload(url: string): Promise<DownloadResult | null> {
  const match = url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error("Ese no es un link válido de Instagram (post/reel/tv)");
  const shortcode = match[1];

  let items: IgExtracted[] | null = null;
  let sawLoginWall = false;
  const errors: string[] = [];

  try {
    items = await fetchIgJson(shortcode);
  } catch (e: any) {
    errors.push(`json:${e?.message || "error"}`);
  }

  if (!items?.length) {
    const candidateUrls = [
      `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
      `https://www.instagram.com/p/${shortcode}/embed/`,
      `https://www.instagram.com/p/${shortcode}/`,
      `https://www.instagram.com/reel/${shortcode}/`,
    ];
    for (const candidate of candidateUrls) {
      try {
        const html = await fetchIgHtml(candidate);
        if (isLoginWall(html)) { sawLoginWall = true; continue; }
        let extracted = extractAllFromHtml(html);
        if (!extracted.length) {
          const single = extractFromHtml(html);
          if (single) extracted = [single];
        }
        if (extracted.length) { items = extracted; break; }
      } catch (e: any) {
        errors.push(`${candidate}:${e?.message || "error"}`);
      }
    }
  }

  if (!items?.length) {
    try {
      items = await fetchIgViaDelirius(url);
    } catch (e: any) {
      errors.push(`delirius:${e?.message || "error"}`);
    }
  }

  if (!items || !items.length) {
    if (sawLoginWall) {
      throw new Error("Instagram está pidiendo login para ver ese contenido (post privado o bloqueo temporal del bot)");
    }
    throw new Error(`No se pudo extraer el contenido (${errors.join(" / ") || "sin detalles"})`);
  }

  const first = items[0];
  const { buffer, diagnostics } = await downloadMediaBuffer(first.url, "https://www.instagram.com/");
  if (!buffer) {
    throw new Error(`No se pudo descargar el archivo de Instagram (${diagnostics.join(" / ") || "sin detalles"})`);
  }

  return {
    buffer,
    filename: `ig_${Date.now()}.${first.isVideo ? "mp4" : "jpg"}`,
    mimetype: first.isVideo ? "video/mp4" : "image/jpeg",
  };
}

export async function instagramDownloadMulti(url: string): Promise<{
  items: { buffer: Buffer; filename: string; mimetype: string; isVideo: boolean }[];
}> {
  const match = url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reels?|tv)\/([A-Za-z0-9_-]+)/);
  if (!match) throw new Error("Ese no es un link válido de Instagram (post/reel/tv)");
  const shortcode = match[1];

  let items: IgExtracted[] | null = null;
  try { items = await fetchIgJson(shortcode); } catch {}
  if (!items?.length) {
    for (const candidate of [
      `https://www.instagram.com/p/${shortcode}/embed/captioned/`,
      `https://www.instagram.com/p/${shortcode}/embed/`,
      `https://www.instagram.com/p/${shortcode}/`,
      `https://www.instagram.com/reel/${shortcode}/`,
    ]) {
      try {
        const html = await fetchIgHtml(candidate);
        if (isLoginWall(html)) continue;
        let extracted = extractAllFromHtml(html);
        if (!extracted.length) {
          const single = extractFromHtml(html);
          if (single) extracted = [single];
        }
        if (extracted.length) { items = extracted; break; }
      } catch {}
    }
  }
  if (!items?.length) {
    try { items = await fetchIgViaDelirius(url); } catch {}
  }
  if (!items?.length) throw new Error("No se pudo extraer contenido de Instagram");

  const out: { buffer: Buffer; filename: string; mimetype: string; isVideo: boolean }[] = [];
  for (const it of items.slice(0, 10)) {
    try {
      const { buffer } = await downloadMediaBuffer(it.url, "https://www.instagram.com/");
      if (buffer?.length) {
        out.push({
          buffer,
          filename: `ig_${Date.now()}_${out.length}.${it.isVideo ? "mp4" : "jpg"}`,
          mimetype: it.isVideo ? "video/mp4" : "image/jpeg",
          isVideo: it.isVideo,
        });
      }
    } catch {  }
  }
  if (!out.length) throw new Error("Se extrajeron URLs pero no se pudo bajar ningún archivo del CDN");
  return { items: out };
}


export async function facebookDownload(url: string): Promise<DownloadResult | null> {
  if (!/facebook\.com|fb\.watch/.test(url)) throw new Error("Ese no es un link válido de Facebook");

  let realUrl = url;
  try {
    const res = await axios.get(url, {
      timeout: 15000,
      maxRedirects: 5,
      headers: {
        "User-Agent": UA,
        ...(FB_COOKIE ? { Cookie: FB_COOKIE } : {}),
      },
      validateStatus: () => true,
    });
    if (res.request?.res?.responseUrl) realUrl = res.request.res.responseUrl;
  } catch {  }

  let pathAndQuery: string;
  try {
    const u = new URL(realUrl);
    pathAndQuery = u.pathname + u.search;
  } catch {
    pathAndQuery = realUrl;
  }

  const MOBILE_UA =
    "Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

  const hosts: Array<{ url: string; ua: string; name: string }> = [
    { url: `https://mbasic.facebook.com${pathAndQuery}`, ua: MOBILE_UA, name: "mbasic" },
    { url: `https://m.facebook.com${pathAndQuery}`, ua: MOBILE_UA, name: "m" },
    { url: realUrl, ua: UA, name: "www" },
  ];

  const candidates: Array<{ url: string; ua: string; name: string; useCookie: boolean }> = [];
  for (const h of hosts) {
    candidates.push({ ...h, useCookie: false });
    if (FB_COOKIE) candidates.push({ ...h, useCookie: true });
  }

  let sawLoginWall = false;
  let rawUrl: string | undefined;

  for (const candidate of candidates) {
    try {
      const res = await axios.get(candidate.url, {
        timeout: 25000,
        maxRedirects: 5,
        headers: {
          "User-Agent": candidate.ua,
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
          "Upgrade-Insecure-Requests": "1",
          ...(candidate.useCookie && FB_COOKIE ? { Cookie: FB_COOKIE } : {}),
        },
        validateStatus: () => true,
      });

      const html: string = typeof res.data === "string" ? res.data : "";
      if (!html || res.status >= 400) continue;

      if (/login\.php|iniciar sesión|checkpoint\/|content="Log In"|Enter your password|password-login/i.test(html)) {
        sawLoginWall = true;
        continue;
      }

      const jsonPatterns: RegExp[] = [
        /"browser_native_hd_url":"([^"]+)"/,
        /"browser_native_sd_url":"([^"]+)"/,
        /"playable_url_quality_hd":"([^"]+)"/,
        /"playable_url":"([^"]+)"/,
        /"sd_src":"([^"]+)"/,
        /"hd_src":"([^"]+)"/,
        /"video_url":"([^"]+)"/,
        /"contentUrl":"([^"]+\.mp4[^"]*)"/,
      ];

      for (const pattern of jsonPatterns) {
        const match = html.match(pattern);
        if (match?.[1]) {
          const decoded = decodeMediaUrl(match[1]);
          if (decoded && decoded.startsWith("http")) {
            rawUrl = decoded;
            break;
          }
        }
      }
      if (rawUrl) break;

      const metaPatterns: RegExp[] = [
        /property="og:video(?::secure_url)?" content="([^"]+)"/,
        /property="og:video:url" content="([^"]+)"/,
        /property="og:video" content="([^"]+)"/,
      ];

      for (const pattern of metaPatterns) {
        const match = html.match(pattern);
        if (match?.[1]) {
          const decoded = decodeMediaUrl(match[1]);
          if (decoded && decoded.startsWith("http")) {
            rawUrl = decoded;
            break;
          }
        }
      }
      if (rawUrl) break;

      const redirectMatch = html.match(/href="(\/video_redirect\/[^"]+)"/);
      if (redirectMatch?.[1]) {
        rawUrl = `https://mbasic.facebook.com${redirectMatch[1]}`.replace(/&amp;/g, "&");
        break;
      }

      const directMatch = html.match(/<a href="([^"]+)"[^>]*>Descargar<\/a>/i) ||
                          html.match(/<a href="([^"]+)"[^>]*>Ver video completo<\/a>/i);
      if (directMatch?.[1]) {
        let link = directMatch[1].replace(/&amp;/g, "&");
        if (!link.startsWith("http")) link = `https://mbasic.facebook.com${link}`;
        rawUrl = link;
        break;
      }
    } catch {
      continue;
    }
  }

  if (!rawUrl) {
    const fallback = await facebookDownloadFallback(url);
    if (fallback) return fallback;

    if (sawLoginWall) {
      throw new Error("Facebook está pidiendo login (video privado o bloqueo temporal del bot)");
    }
    throw new Error("No se pudo extraer el video — Facebook pudo cambiar su HTML o el video es privado");
  }

  if (rawUrl.includes("/video_redirect/")) {
    try {
      const res = await axios.get(rawUrl, {
        responseType: "arraybuffer",
        timeout: 40000,
        maxRedirects: 10,
        headers: {
          "User-Agent": MOBILE_UA,
          "Referer": "https://mbasic.facebook.com/",
          "Accept": "*/*",
          "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
          ...(FB_COOKIE ? { Cookie: FB_COOKIE } : {}),
        },
        validateStatus: () => true,
      });

      if (res.status >= 200 && res.status < 300) {
        const buffer = Buffer.from(res.data);
        if (buffer.length > 1000) {
          return {
            buffer,
            filename: `fb_${Date.now()}.mp4`,
            mimetype: "video/mp4",
          };
        }
      }
    } catch {  }
  }

  const { buffer, diagnostics } = await downloadMediaBuffer(rawUrl, "https://www.facebook.com/");
  if (!buffer) {
    const fallback = await facebookDownloadFallback(url);
    if (fallback) return fallback;
    throw new Error(`No se pudo descargar el video de Facebook (${diagnostics.join(" / ") || "sin detalles"})`);
  }

  return {
    buffer,
    filename: `fb_${Date.now()}.mp4`,
    mimetype: "video/mp4",
  };
}

async function facebookDownloadFallback(url: string): Promise<DownloadResult | null> {
  const apis = [
    {
      name: "Delirius",
      fetch: async () => {
        const { data } = await axios.get(`${DELIRIUS_URL}download/facebook`, {
          params: { url },
          timeout: 30000,
          headers: { "User-Agent": UA },
        });
        const d = data?.data;
        const link: string | undefined =
          (Array.isArray(d) ? (d.find((x: any) => x.resolution?.includes("HD"))?.url || d[0]?.url) : undefined) ||
          d?.hd || d?.sd || d?.url;
        return link || null;
      },
    },
    {
      name: "Faa",
      fetch: async () => {
        const { data } = await axios.get(`${FAA_URL}faa/facebook`, {
          params: { url },
          timeout: 30000,
          headers: { "User-Agent": UA },
        });
        const r = data?.result;
        return r?.hd || r?.sd || r?.url || null;
      },
    },
  ];

  for (const api of apis) {
    try {
      const link = await api.fetch();
      if (!link) continue;
      const { buffer } = await downloadMediaBuffer(link, "https://www.facebook.com/");
      if (buffer && buffer.length > 1000) {
        return { buffer, filename: `fb_${Date.now()}.mp4`, mimetype: "video/mp4" };
      }
    } catch {
      continue;
    }
  }
  return null;
}


// ════════════════════════════════════════════════════════════════════════════
// SPOTIFY — URL + nombre + álbumes
// ════════════════════════════════════════════════════════════════════════════

const SP_API_BASE = "https://spotifyapi.sistemasolutions.com/api";
const SP_SITE = "https://www.spotify-downloads.com";
const SP_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";
export const SP_REGEX =
  /(?:open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:track|album|playlist)\/|spotify:(?:track|album|playlist):)([a-zA-Z0-9]+)/i;

export interface SpotifyResult {
  title: string;
  artist: string;
  album?: string;
  thumbnail: string;
  mimetype: string;
  fileName: string;
  buffer: Buffer;
  duration?: string;
  quality?: string;
  size?: number;
}

export interface SpotifyTrackInfo {
  id: string;
  title: string;
  artist: string;
  album: string;
  thumbnail: string;
  url: string;
  duration: string;
  preview?: string;
}

export function extractTrackId(input: string): string | null {
  const m = String(input || "").match(/(?:open\.spotify\.com\/(?:intl-[a-z]{2}\/)?track\/|spotify:track:)([a-zA-Z0-9]+)/i);
  return m?.[1] || null;
}

export function extractAlbumId(input: string): string | null {
  const m = String(input || "").match(/(?:open\.spotify\.com\/(?:intl-[a-z]{2}\/)?album\/|spotify:album:)([a-zA-Z0-9]+)/i);
  return m?.[1] || null;
}

export function normalizeSpotifyUrl(input: string): string {
  const id = extractTrackId(input) || extractAlbumId(input);
  if (!id) throw new Error("Enlace de Spotify inválido");
  const isAlbum = /album/.test(input);
  return `https://open.spotify.com/${isAlbum ? "album" : "track"}/${id}`;
}

function spHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    accept: "*/*",
    "user-agent": SP_UA,
    origin: SP_SITE,
    referer: `${SP_SITE}/`,
    ...extra,
  };
}

async function resolveSpotifyUrl(input: string): Promise<string> {
  let url = String(input || "").trim();
  if (/spotify\.link/i.test(url) || /link\.tospotify\.com/i.test(url)) {
    try {
      const res = await fetch(url, { method: "GET", redirect: "follow", headers: spHeaders() });
      if (res.url) url = res.url;
    } catch {}
  }
  return normalizeSpotifyUrl(url);
}

async function spCreateJob(url: string, quality = "320k"): Promise<string> {
  const res = await fetch(`${SP_API_BASE}/download`, {
    method: "POST",
    headers: spHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ url, quality }),
  });
  const texto = await res.text();
  let data: Record<string, unknown> | null = null;
  try { data = JSON.parse(texto); } catch {}
  if (!res.ok) {
    const detail = data?.detail ?? data?.error ?? texto.slice(0, 120);
    throw new Error(`Spotify API HTTP ${res.status}: ${detail}`);
  }
  if (data?.error) throw new Error(String(data.error));
  if (!data?.job_id) throw new Error("Spotify no devolvió job_id");
  return String(data.job_id);
}

async function spPollJob(jobId: string): Promise<{ name: string; artist: string; album: string; duration: string }> {
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${SP_API_BASE}/status/${jobId}`, { headers: spHeaders() });
    if (res.ok) {
      let data: Record<string, unknown> | null = null;
      try { data = JSON.parse(await res.text()); } catch {}
      if (data) {
        if (data.error) throw new Error(String(data.error));
        const estado = String(data.status || "");
        const songs = data.songs as Array<Record<string, unknown>> | undefined;
        const song = songs?.[0];
        if (estado === "ready" || estado === "done" || estado === "completed") {
          return {
            name: String(data.name || song?.name || "Spotify Track"),
            artist: String(data.artist || song?.artist || "Desconocido"),
            album: String(data.album || ""),
            duration: String(data.duration || ""),
          };
        }
        if (estado === "failed" || estado === "error") {
          throw new Error(String(data.error || "la conversión falló"));
        }
      }
    }
    await sleep(3000);
  }
  throw new Error("Spotify: la conversión tardó demasiado");
}

async function spDownloadFile(jobId: string): Promise<Buffer> {
  const res = await fetch(`${SP_API_BASE}/file/${jobId}`, { headers: spHeaders(), redirect: "follow" });
  if (!res.ok) throw new Error(`No se pudo descargar el archivo (HTTP ${res.status})`);
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1024) throw new Error(`Archivo inválido (${buffer.length} bytes)`);
  return buffer;
}

function spDeleteJob(jobId: string): void {
  fetch(`${SP_API_BASE}/file/${jobId}`, { method: "DELETE", headers: spHeaders() }).catch(() => {});
}

// Obtiene metadatos de un track via el endpoint embed (muy fiable, sin auth).
// Devuelve: id, title, artist, album, thumbnail, url, duration, preview (MP3 30s).
async function spotifyGetTrackInfo(input: string): Promise<SpotifyTrackInfo | null> {
  let trackId: string | null = null;
  try {
    trackId = extractTrackId(input) || (/^[A-Za-z0-9]{22}$/.test(String(input).trim()) ? String(input).trim() : null);
  } catch {}
  if (!trackId) return null;

  try {
    const res = await fetch(`https://open.spotify.com/embed/track/${trackId}`, {
      headers: {
        "user-agent": SP_UA,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "es",
      },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (!m?.[1]) return null;
    const data = JSON.parse(m[1]) as any;
    // Estructura del embed de Spotify
    const track: any =
      data?.props?.pageProps?.track ??
      data?.props?.pageProps?._embedded?.entities?.[0] ??
      data?.props?.pageProps?.state?.data?.entity ??
      null;
    if (!track) return null;
    const artists: any[] = track.artists ?? [];
    const album = track.album ?? {};
    return {
      id: track.id || trackId,
      title: track.name || "Spotify Track",
      artist: artists.map((a) => a.name).filter(Boolean).join(", ") || "Desconocido",
      album: album.name || "",
      thumbnail: album.images?.[0]?.url || album.images?.[0]?.uri || "",
      url: `https://open.spotify.com/track/${track.id || trackId}`,
      duration: track.duration_ms ? `${Math.round(track.duration_ms / 1000)}s` : "",
      preview: track.preview_url || track.audioPreview?.url || undefined,
    };
  } catch {
    return null;
  }
}

// Descarga una pista de Spotify con 3 niveles de fallback:
//  1) API de sistemasolutions (spotify-downloads.com) → MP3 320kbps
//  2) Si rate-limited/falla: extrae metadatos y busca en YouTube (ya tenemos 3 scrapers!)
//  3) Si YouTube también falla: preview MP3 de 30 segundos del CDN de Spotify
//
// Acepta URL de Spotify, ID de track, o TEXTO de búsqueda (en cuyo caso busca primero).
export async function spotifyDownload(rawUrl: string): Promise<SpotifyResult> {
  const errors: string[] = [];
  const input = String(rawUrl || "").trim();
  if (!input) {
    throw new Error("Falta el parámetro url (URL de Spotify, ID de track, o nombre de canción)");
  }

  // Si NO es URL de Spotify, buscar primero el primer resultado
  let url: string;
  let info: SpotifyTrackInfo | null = null;
  if (/spotify\.com|spotify:/.test(input)) {
    try {
      url = await resolveSpotifyUrl(input);
    } catch (e: any) {
      throw new Error(`No se pudo resolver la URL de Spotify: ${e?.message || "invalid"}`);
    }
    // Obtener metadatos del track vía embed endpoint
    info = await spotifyGetTrackInfo(url);
  } else {
    // Es texto o ID crudo: buscar en Spotify
    const results = await spotifySearch(input, 1);
    if (results.length && /spotify\.com|spotify:/.test(results[0].url)) {
      url = results[0].url;
      info = results[0];
    } else {
      // La búsqueda de Spotify falló. Probar con YouTube directamente con el texto.
      console.warn("[spotify] búsqueda falló, probando YouTube directo con el texto");
      try {
        const yt = await youtubeDownload(input, "audio", "128");
        return {
          title: input,
          artist: "Desconocido",
          album: "",
          thumbnail: "",
          mimetype: "audio/mpeg",
          fileName: `spotify_yt_${Date.now()}.mp3`,
          buffer: yt.buffer,
          duration: "",
          quality: `${yt.quality} (vía YouTube)`,
          size: yt.buffer.length,
        };
      } catch (e: any) {
        throw new Error(
          `No se encontró el track ni en Spotify ni en YouTube. ` +
          `Entrada: "${input.slice(0, 80)}". Error YouTube: ${e?.message || "desconocido"}`
        );
      }
    }
  }

  const trackId = extractTrackId(url!) || String(Date.now());

  // 1) Intentar la API de sistemasolutions
  try {
    const jobId = await spCreateJob(url!);
    try {
      const jobInfo = await spPollJob(jobId);
      const buffer = await spDownloadFile(jobId);
      return {
        title: jobInfo.name,
        artist: jobInfo.artist,
        album: jobInfo.album,
        thumbnail: "",
        mimetype: "audio/mpeg",
        fileName: `spotify_${trackId}.mp3`,
        buffer,
        duration: jobInfo.duration,
        quality: "320k",
        size: buffer.length,
      };
    } finally {
      spDeleteJob(jobId);
    }
  } catch (e: any) {
    errors.push(`sistemasolutions: ${e?.message || "error"}`);
    console.warn("[spotify] API directa falló, probando fallback YouTube:", e?.message);
  }

  // 2) Fallback: usar YouTube con title + artist
  if (info) {
    const query = `${info.title} ${info.artist}`.trim();
    try {
      const yt = await youtubeDownload(query, "audio", "128");
      return {
        title: info.title,
        artist: info.artist,
        album: info.album,
        thumbnail: info.thumbnail,
        mimetype: "audio/mpeg",
        fileName: `spotify_${info.id || trackId}.mp3`,
        buffer: yt.buffer,
        duration: info.duration,
        quality: `${yt.quality} (vía YouTube)`,
        size: yt.buffer.length,
      };
    } catch (e: any) {
      errors.push(`youtube: ${e?.message || "error"}`);
      console.warn("[spotify] Fallback YouTube falló:", e?.message);
    }

    // 3) Último recurso: preview MP3 de 30 segundos (directo del CDN de Spotify)
    if (info.preview) {
      try {
        const res = await fetch(info.preview, {
          headers: { "user-agent": SP_UA, accept: "*/*" },
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) {
          const buffer = Buffer.from(await res.arrayBuffer());
          if (buffer.length > 1000) {
            return {
              title: info.title,
              artist: info.artist,
              album: info.album,
              thumbnail: info.thumbnail,
              mimetype: "audio/mpeg",
              fileName: `spotify_${info.id || trackId}_preview.mp3`,
              buffer,
              duration: "30s (preview)",
              quality: "preview 30s",
              size: buffer.length,
            };
          }
        }
      } catch (e: any) {
        errors.push(`preview: ${e?.message || "error"}`);
      }
    }
  } else {
    errors.push("embed: sin metadatos");
  }

  throw new Error(
    `No se pudo descargar el track de Spotify. Intentamos: ${errors.join(" | ")}. ` +
    `Prueba de nuevo en 1 minuto o usa el endpoint /api/v1/dl/youtube?url=${encodeURIComponent(input)} como alternativa.`
  );
}

// Cache del token anónimo de Spotify (evita pedirlo en cada búsqueda).
let _spTokenCache: { token: string; expiresAt: number } | null = null;

// IDs de tracks estables y bien conocidos (para scrapear la página embed y sacar el token).
// Son tracks extremadamente populares que Spotify casi nunca elimina.
const SP_EMBED_TRACK_IDS = [
  "4cOdK2Lcy4c5Zj4mK8eGt2", // The Killers - Mr. Brightside
  "7qiZfU4dY1QlqEwGge5iTZ", // Ed Sheeran - Shape of You
  "7KXj7SCw2j6cHUcujUsKbD", // The Weeknd - Blinding Lights
];

// Spotify expone un endpoint público que devuelve un token anónimo (web player).
// Con ese token podemos usar la API real de Spotify /v1/search sin OAuth de cliente.
// Estrategias (en orden):
//  1) Endpoint directo /get_access_token
//  2) Scrapear la home y extraer el accessToken del HTML
//  3) Scrapear una página embed/track/{id} (pública, sin auth) y extraer el accessToken
async function getSpotifyAnonymousToken(): Promise<string | null> {
  // Reusar token si sigue vigente (con margen de 60s)
  if (_spTokenCache && _spTokenCache.expiresAt > Date.now() + 60000) {
    return _spTokenCache.token;
  }

  // 1) Endpoint directo
  try {
    const res = await fetch(
      "https://open.spotify.com/get_access_token?reason=transport&productType=web_player",
      {
        headers: {
          "user-agent": SP_UA,
          accept: "application/json",
          referer: "https://open.spotify.com/",
          "accept-language": "es",
          "sec-fetch-dest": "empty",
          "sec-fetch-mode": "cors",
          "sec-fetch-site": "same-origin",
        },
        signal: AbortSignal.timeout(10000),
      },
    );
    if (res.ok) {
      const data = await res.json() as any;
      const token = data?.accessToken || data?.access_token;
      if (token) {
        const expiresAt = Number(
          data?.accessTokenExpirationTimestampMs ||
          (data?.expires_in ? Date.now() + Number(data.expires_in) * 1000 : Date.now() + 55 * 60 * 1000)
        );
        _spTokenCache = { token, expiresAt };
        return token;
      }
    }
  } catch {}

  // 2) Scrapear la home de Spotify y extraer el accessToken del JSON embebido
  try {
    const res = await fetch("https://open.spotify.com/", {
      headers: {
        "user-agent": SP_UA,
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "accept-language": "es",
      },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const html = await res.text();
      const m = html.match(/"accessToken":"([^"]{50,})"/) || html.match(/"access_token":"([^"]{50,})"/);
      if (m?.[1]) {
        _spTokenCache = { token: m[1], expiresAt: Date.now() + 50 * 60 * 1000 };
        return m[1];
      }
    }
  } catch {}

  // 3) Scrapear una página embed/track/{id} pública — siempre contiene el accessToken
  //    en el JSON embebido (__NEXT_DATA__), porque el reproductor embed lo necesita
  //    para hacer llamadas a la API.
  for (const knownId of SP_EMBED_TRACK_IDS) {
    try {
      const res = await fetch(`https://open.spotify.com/embed/track/${knownId}`, {
        headers: {
          "user-agent": SP_UA,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "accept-language": "es",
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) continue;
      const html = await res.text();
      // El accessToken aparece en el JSON de __NEXT_DATA__
      const m = html.match(/"accessToken":"([^"]{50,})"/);
      if (m?.[1]) {
        _spTokenCache = { token: m[1], expiresAt: Date.now() + 50 * 60 * 1000 };
        return m[1];
      }
    } catch {
      continue;
    }
  }

  return null;
}

// Parser recursivo: busca objetos que parezcan tracks de Spotify dentro de cualquier JSON.
// Spotify cambia la estructura del __NEXT_DATA__ frecuentemente, así que esto es más robusto
// que intentar rutas específicas.
function findTracksInObject(obj: any, limit: number, found: SpotifyTrackInfo[] = []): SpotifyTrackInfo[] {
  if (!obj || typeof obj !== "object" || found.length >= limit) return found;

  // ¿Es un track de Spotify? (tiene id + name + artists o album)
  if (
    obj.id && typeof obj.id === "string" &&
    obj.name && typeof obj.name === "string" &&
    (Array.isArray(obj.artists) || obj.album)
  ) {
    const artists: any[] = obj.artists ?? [];
    const album = obj.album ?? {};
    // Evitar duplicados
    if (!found.some((t) => t.id === obj.id)) {
      found.push({
        id: obj.id,
        title: obj.name,
        artist: artists.map((a: any) => a?.name).filter(Boolean).join(", ") || "Desconocido",
        album: album?.name || "",
        thumbnail: album?.images?.[0]?.url || album?.images?.[0]?.uri || "",
        url: obj.external_urls?.spotify || obj.uri || `https://open.spotify.com/track/${obj.id}`,
        duration: obj.duration_ms ? `${Math.round(obj.duration_ms / 1000)}s` : "",
        preview: obj.preview_url || obj.audioPreview?.url || undefined,
      });
    }
  }

  // Recorrer hijos
  for (const key of Object.keys(obj)) {
    if (found.length >= limit) break;
    const val = (obj as any)[key];
    if (Array.isArray(val)) {
      for (const item of val) {
        if (found.length >= limit) break;
        findTracksInObject(item, limit, found);
      }
    } else if (val && typeof val === "object") {
      findTracksInObject(val, limit, found);
    }
  }

  return found;
}

// Búsqueda de Spotify por nombre.
//  1) Token anónimo + Spotify Web API /v1/search
//  2) Scrapeo de /search/{q}/tracks con parser recursivo (más robusto)
//  3) iTunes API → buscar cada track individualmente en Spotify
//  4) iTunes API → devolver metadata sin Spotify URL (último recurso, garantiza respuesta)
export async function spotifySearch(query: string, limit = 8): Promise<SpotifyTrackInfo[]> {
  const q = String(query || "").trim();
  if (!q) return [];

  // 1) Token + Spotify Web API
  const token = await getSpotifyAnonymousToken();
  if (token) {
    try {
      const res = await fetch(
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(q)}&type=track&limit=${Math.min(limit, 50)}`,
        {
          headers: {
            "Authorization": `Bearer ${token}`,
            "user-agent": SP_UA,
            accept: "application/json",
          },
          signal: AbortSignal.timeout(15000),
        },
      );
      if (res.ok) {
        const data = await res.json() as any;
        const tracks: any[] = data?.tracks?.items ?? [];
        const out: SpotifyTrackInfo[] = [];
        for (const t of tracks) {
          if (!t?.id) continue;
          const artists: any[] = t.artists ?? [];
          const album = t.album ?? {};
          out.push({
            id: t.id,
            title: t.name || "Spotify Track",
            artist: artists.map((a) => a.name).filter(Boolean).join(", ") || "Desconocido",
            album: album.name || "",
            thumbnail: album.images?.[0]?.url || "",
            url: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
            duration: t.duration_ms ? `${Math.round(t.duration_ms / 1000)}s` : "",
            preview: t.preview_url || undefined,
          });
          if (out.length >= limit) break;
        }
        if (out.length) return out;
      }
    } catch {}
  }

  // 2) Scrapeo de /search/{q}/tracks con parser recursivo (Spotify cambia la ruta del JSON,
  //    así que recorremos toda la estructura buscando objetos que parezcan tracks)
  try {
    const res = await fetch(
      `https://open.spotify.com/search/${encodeURIComponent(q)}/tracks`,
      { headers: { "user-agent": SP_UA, accept: "text/html", "accept-language": "es" } },
    );
    const html = await res.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (m?.[1]) {
      try {
        const data = JSON.parse(m[1]);
        const tracks = findTracksInObject(data, limit);
        if (tracks.length) return tracks;
      } catch {}
    }
    // También buscar en el HTML crudo (Spotify a veces embebe los datos en otros scripts)
    const altMatch = html.match(/<script[^>]*data-relay-payload[^>]*>([\s\S]*?)<\/script>/i);
    if (altMatch?.[1]) {
      try {
        const data = JSON.parse(altMatch[1]);
        const tracks = findTracksInObject(data, limit);
        if (tracks.length) return tracks;
      } catch {}
    }
  } catch {}

  // 3) iTunes API → buscar cada track en Spotify por nombre+artista (vía token)
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=${Math.min(limit * 2, 20)}`,
      { headers: { "user-agent": SP_UA, accept: "application/json" } },
    );
    if (res.ok) {
      const data = await res.json() as any;
      const results: any[] = data?.results ?? [];
      const out: SpotifyTrackInfo[] = [];
      for (const r of results) {
        if (out.length >= limit) break;
        if (!r?.trackName) continue;
        const query = `${r.trackName} ${r.artistName}`.trim();
        const spUrl = token ? await findSpotifyTrackUrl(query) : null;
        if (spUrl) {
          out.push({
            id: extractTrackId(spUrl) || String(r.trackId),
            title: r.trackName,
            artist: r.artistName || "Desconocido",
            album: r.collectionName || "",
            thumbnail: (r.artworkUrl100 || "").replace("100x100", "600x600") || "",
            url: spUrl,
            duration: r.trackTimeMillis ? `${Math.round(r.trackTimeMillis / 1000)}s` : "",
            preview: r.previewUrl || undefined,
          });
        }
      }
      if (out.length) return out;
    }
  } catch {}

  // 4) Último recurso: iTunes API sin resolver URLs de Spotify.
  //    Devuelve metadata + preview de 30s. La URL será una búsqueda en Spotify
  //    (no el track directo, pero al menos el usuario puede hacer click y llegar ahí).
  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=${limit}`,
      { headers: { "user-agent": SP_UA, accept: "application/json" } },
    );
    if (res.ok) {
      const data = await res.json() as any;
      const results: any[] = data?.results ?? [];
      const out: SpotifyTrackInfo[] = [];
      for (const r of results) {
        if (!r?.trackName) continue;
        const query = `${r.trackName} ${r.artistName}`.trim();
        out.push({
          // Usamos trackId de iTunes como identificador único
          id: `itunes_${r.trackId}`,
          title: r.trackName,
          artist: r.artistName || "Desconocido",
          album: r.collectionName || "",
          thumbnail: (r.artworkUrl100 || "").replace("100x100", "600x600") || "",
          // Enlace a la búsqueda de Spotify — no es el track exacto pero lleva al reproductor
          url: `https://open.spotify.com/search/${encodeURIComponent(query)}/tracks`,
          duration: r.trackTimeMillis ? `${Math.round(r.trackTimeMillis / 1000)}s` : "",
          preview: r.previewUrl || undefined,
        });
        if (out.length >= limit) break;
      }
      return out;
    }
  } catch {}

  return [];
}

// Helper para buscar un track específico en Spotify (vía embed search).
async function findSpotifyTrackUrl(query: string): Promise<string | null> {
  const token = await getSpotifyAnonymousToken();
  if (token) {
    try {
      const res = await fetch(
        `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=1`,
        { headers: { "Authorization": `Bearer ${token}`, accept: "application/json" } },
      );
      if (res.ok) {
        const data = await res.json() as any;
        const id = data?.tracks?.items?.[0]?.id;
        if (id) return `https://open.spotify.com/track/${id}`;
      }
    } catch {}
  }
  return null;
}

// Devuelve las pistas de un álbum (por URL o ID).
// Usa token anónimo + Spotify Web API /v1/albums/{id}/tracks con fallback a scraping.
export async function spotifyGetAlbum(albumInput: string, limit = 50): Promise<SpotifyTrackInfo[]> {
  let albumId = extractAlbumId(albumInput);
  if (!albumId) {
    if (/^[a-zA-Z0-9]{22}$/.test(albumInput.trim())) albumId = albumInput.trim();
    else throw new Error("URL de álbum inválida");
  }

  const token = await getSpotifyAnonymousToken();
  if (token) {
    try {
      // Primero obtener metadatos del álbum (nombre, imagen, artistas)
      const metaRes = await fetch(`https://api.spotify.com/v1/albums/${albumId}`, {
        headers: { "Authorization": `Bearer ${token}`, accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (metaRes.ok) {
        const album = await metaRes.json() as any;
        const tracks: any[] = album?.tracks?.items ?? [];
        const out: SpotifyTrackInfo[] = [];
        for (const t of tracks) {
          if (!t?.id) continue;
          const artists: any[] = t.artists ?? [];
          out.push({
            id: t.id,
            title: t.name || "Spotify Track",
            artist: artists.map((a) => a.name).filter(Boolean).join(", ") || album?.artists?.[0]?.name || "Desconocido",
            album: album?.name || "",
            thumbnail: album?.images?.[0]?.url || "",
            url: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
            duration: t.duration_ms ? `${Math.round(t.duration_ms / 1000)}s` : "",
            preview: t.preview_url || undefined,
          });
          if (out.length >= limit) break;
        }
        if (out.length) return out;
      }
    } catch {}
  }

  // Fallback: scraping de la página del álbum
  try {
    const res = await fetch(`https://open.spotify.com/album/${albumId}`, {
      headers: { "user-agent": SP_UA, accept: "text/html", "accept-language": "es" },
    });
    const html = await res.text();
    const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
    if (!m?.[1]) return [];
    const data = JSON.parse(m[1]) as any;
    const album = data?.props?.pageProps?.album ?? data?.props?.pageProps?._embedded?.entity ?? {};
    const tracks: any[] = album?.tracks?.items ?? album?.tracks ?? [];
    const out: SpotifyTrackInfo[] = [];
    for (const t of tracks) {
      const id = t.id || t.uid;
      if (!id) continue;
      const artists: any[] = t.artists ?? [];
      out.push({
        id,
        title: t.name || "Spotify Track",
        artist: artists.map((a) => a.name).filter(Boolean).join(", ") || album?.artists?.[0]?.name || "Desconocido",
        album: album?.name || "",
        thumbnail: album?.images?.[0]?.url || "",
        url: t.external_urls?.spotify || `https://open.spotify.com/track/${id}`,
        duration: t.duration_ms ? `${Math.round(t.duration_ms / 1000)}s` : "",
        preview: t.preview_url || undefined,
      });
      if (out.length >= limit) break;
    }
    return out;
  } catch {
    return [];
  }
}

// Resuelve nombre → URL de track o álbum. Devuelve { type, url }
export async function spotifyResolve(input: string): Promise<{ type: "track" | "album"; url: string; results?: SpotifyTrackInfo[] } | null> {
  const s = String(input || "").trim();
  if (!s) return null;
  // Si ya es URL
  if (/spotify\.com|spotify:/.test(s)) {
    const isAlbum = /album/.test(s);
    return { type: isAlbum ? "album" : "track", url: s };
  }
  // Si es texto → buscar tracks
  const results = await spotifySearch(s);
  if (!results.length) return null;
  return { type: "track", url: results[0].url, results };
}


// ════════════════════════════════════════════════════════════════════════════
// PINTEREST — URL + nombre (scraping robusto con headers de navegador + fallbacks)
// ════════════════════════════════════════════════════════════════════════════

const PIN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const PIN_REGEX = /pinterest\.(?:com|es|mx)\/pin\/(\d+)|pin\.it\/([A-Za-z0-9]+)/i;

// Headers completos de navegador — Pinterest rechaza requests sin ellos.
function pinBrowserHeaders(json = false): Record<string, string> {
  return {
    "User-Agent": PIN_UA,
    "Accept": json ? "application/json, text/javascript, */*; q=0.01" : "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9,es;q=0.8",
    "Accept-Encoding": "gzip, deflate, br",
    "Sec-Fetch-Dest": json ? "empty" : "document",
    "Sec-Fetch-Mode": json ? "cors" : "navigate",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Ch-Ua": '"Chromium";v="131", "Not_A Brand";v="24"',
    "Sec-Ch-Ua-Mobile": "?0",
    "Sec-Ch-Ua-Platform": '"Windows"',
    "Upgrade-Insecure-Requests": json ? "" : "1",
    "Referer": "https://www.pinterest.com/",
    "Origin": "https://www.pinterest.com",
  };
}

export interface PinterestResult {
  id: string;
  title: string;
  type: "image" | "video";
  mimetype: string;
  fileName: string;
  buffer: Buffer;
  thumbnail?: string;
  source?: string;
}

export interface PinterestPinInfo {
  id: string;
  title: string;
  description: string;
  type: "image" | "video";
  imageUrl?: string;
  videoUrl?: string;
  thumbnail: string;
  url: string;
  author?: string;
}

export function isPinterestUrl(input: string): boolean {
  return PIN_REGEX.test(String(input || ""));
}

export function extractPinId(input: string): string | null {
  const m = String(input || "").match(PIN_REGEX);
  return m?.[1] || m?.[2] || null;
}

// Resuelve enlaces cortos pin.it/abc → URL completa con headers de navegador.
async function resolvePinterestUrl(url: string): Promise<string> {
  if (!/pin\.it\//i.test(url)) return url;
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: pinBrowserHeaders(false),
      signal: AbortSignal.timeout(15000),
    });
    return res.url || url;
  } catch {
    return url;
  }
}

// Obtiene metadatos de un pin (URL → PinterestPinInfo)
// Estrategias:
//  1) JSON-LD (<script type="application/ld+json">) → ImageObject/VideoObject con contentUrl
//  2) <script id="__PWS_INITIAL_PROPS__"> con el JSON embebido de Pinterest
//  3) Meta tags og:image / og:video / og:title / og:description
//  4) Regex sobre el HTML para cualquier URL de pinimg.com / pinterest.com
export async function pinterestGetInfo(url: string): Promise<PinterestPinInfo | null> {
  try {
    const res = await fetch(url, {
      headers: pinBrowserHeaders(false),
      signal: AbortSignal.timeout(20000),
      redirect: "follow",
    });
    if (!res.ok) return null;
    const html = await res.text();
    const id = extractPinId(url) || String(Date.now());

    let imageUrl: string | undefined;
    let videoUrl: string | undefined;
    let title = "Pinterest Pin";
    let description = "";
    let author: string | undefined;
    let thumbnail = "";

    // 1) JSON-LD
    const jsonLdRe = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let jsonLdMatch: RegExpExecArray | null;
    while ((jsonLdMatch = jsonLdRe.exec(html)) !== null) {
      try {
        const ld = JSON.parse(jsonLdMatch[1].trim());
        const items = Array.isArray(ld) ? ld : [ld];
        for (const it of items) {
          if (it?.["@type"] === "ImageObject" || it?.["@type"] === "VideoObject" || it?.["@type"] === "MediaObject") {
            if (!imageUrl && it.contentUrl) imageUrl = String(it.contentUrl);
            if (!videoUrl && (it["@type"] === "VideoObject" || it?.contentUrl?.match(/\.(mp4|webm|mov)/i))) {
              videoUrl = String(it.contentUrl || it.url || "");
            }
            if (!thumbnail) thumbnail = it.thumbnailUrl || it.thumbnail || "";
            if (it.name) title = String(it.name);
            if (it.description) description = String(it.description);
            if (it.author?.name) author = String(it.author.name);
          }
        }
      } catch {}
    }

    // 2) __PWS_INITIAL_PROPS__ (el payload grande que Pinterest embebe)
    if (!imageUrl && !videoUrl) {
      const propsMatch = html.match(/<script[^>]*id=["']__PWS_INITIAL_PROPS__["'][^>]*>([\s\S]*?)<\/script>/i);
      if (propsMatch?.[1]) {
        try {
          const data = JSON.parse(propsMatch[1].trim()) as any;
          // Buscar el pin en la respuesta del resource
          const resourceResponses = data?.props?.initialReduxState?.resourceResponses
            ?? data?.initialReduxState?.resourceResponses
            ?? data?.resourceResponses
            ?? [];
          for (const r of resourceResponses) {
            const results = r?.resource?.response?.data?.results || r?.response?.data?.results || [];
            if (Array.isArray(results) && results.length) {
              const p = results.find((x: any) => x?.id === id) || results[0];
              if (p) {
                const img = p.images?.orig || p.images?.["736x"] || p.images?.["474x"] || {};
                if (img?.url) imageUrl = String(img.url);
                const vid = p.videos?.video_list?.V_HLSV4 || p.videos?.video_list?.V_720P || Object.values(p.videos?.video_list || {})[0];
                if (vid?.url) videoUrl = String(vid.url);
                if (p.grid_title) title = String(p.grid_title);
                if (p.description) description = String(p.description);
                if (p.pinner?.full_name) author = String(p.pinner.full_name);
                break;
              }
            }
          }
        } catch {}
      }
    }

    // 3) Meta tags og:image / og:video / og:title / og:description
    if (!imageUrl) {
      const m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
      if (m?.[1]) imageUrl = m[1];
    }
    if (!videoUrl) {
      const m = html.match(/<meta[^>]+property=["']og:video(?:secure_url|url)?["'][^>]+content=["']([^"']+)["']/i);
      if (m?.[1]) videoUrl = m[1];
    }
    if (!thumbnail) {
      const m = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);
      if (m?.[1]) thumbnail = m[1];
    }
    const titleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
    if (titleMatch?.[1]) title = titleMatch[1];
    const descMatch = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
    if (descMatch?.[1]) description = descMatch[1];

    // 4) Último recurso: regex sobre cualquier URL de pinimg en el HTML
    if (!imageUrl && !videoUrl) {
      const anyPinimg = html.match(/https:\/\/i\.pinimg\.com\/[^"'\s<>]+\.(?:jpg|jpeg|png|gif|webp|mp4|webm)/i);
      if (anyPinimg?.[0]) {
        if (/\.(mp4|webm|mov)/i.test(anyPinimg[0])) videoUrl = anyPinimg[0];
        else imageUrl = anyPinimg[0];
      }
    }

    if (!imageUrl && !videoUrl) return null;

    return {
      id,
      title,
      description,
      type: videoUrl ? "video" : "image",
      imageUrl,
      videoUrl,
      thumbnail: thumbnail || imageUrl || "",
      url,
      author,
    };
  } catch (e: any) {
    console.error("[pinterest getInfo]", e?.message);
    return null;
  }
}

// Descarga un pin por URL → imagen o video como Buffer
export async function pinterestDownload(input: string): Promise<PinterestResult | null> {
  try {
    const url = await resolvePinterestUrl(String(input || "").trim());
    if (!url) return null;
    const info = await pinterestGetInfo(url);
    if (!info) return null;

    const mediaUrl = info.videoUrl || info.imageUrl;
    if (!mediaUrl) return null;

    const res = await fetch(mediaUrl, {
      headers: {
        "User-Agent": PIN_UA,
        "Accept": "*/*",
        "Referer": "https://www.pinterest.com/",
        "Origin": "https://www.pinterest.com",
      },
      signal: AbortSignal.timeout(45000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length < 1000) throw new Error("Archivo demasiado pequeño");

    const isVideo = !!info.videoUrl;
    return {
      id: info.id,
      title: info.title || "Pinterest",
      type: isVideo ? "video" : "image",
      mimetype: isVideo ? "video/mp4" : "image/jpeg",
      fileName: isVideo ? `pinterest_${info.id}.mp4` : `pinterest_${info.id}.jpg`,
      buffer,
      thumbnail: info.thumbnail,
      source: "pinterest",
    };
  } catch (e: any) {
    console.error("[pinterest download]", e?.message);
    return null;
  }
}

// Búsqueda de pins por nombre.
// Estrategias:
//  1) Endpoint interno de Pinterest: /resource/BaseSearchResource/get/ (requiere headers + CSRF)
//  2) Scraping de la página /search/pins/?q= con __PWS_INITIAL_PROPS__
//  3) Fallback: parsear todos los URL de pinimg en el HTML de búsqueda
export async function pinterestSearch(query: string, limit = 8): Promise<PinterestPinInfo[]> {
  const q = String(query || "").trim();
  if (!q) return [];

  // 1) Probar el endpoint interno de búsqueda de Pinterest
  try {
    // Primero conseguir cookies + CSRF visitando la home
    const homeRes = await fetch("https://www.pinterest.com/", {
      headers: pinBrowserHeaders(false),
      signal: AbortSignal.timeout(15000),
    });
    const cookies = (homeRes.headers.get("set-cookie") || "").split(/,\s*(?=[A-Za-z0-9_-]+=)/);
    const csrftoken = cookies.find((c) => c.startsWith("csrftoken="))?.split(/[=;]/)[1] || "";
    const cookieHeader = cookies.map((c) => c.split(";")[0]).join("; ");

    // El endpoint interno de búsqueda
    const searchUrl = `https://www.pinterest.com/resource/BaseSearchResource/get/?source_url=${encodeURIComponent(`/search/pins/?q=${encodeURIComponent(q)}`)}&data=${encodeURIComponent(JSON.stringify({ options: { query: q, scope: "pins", page_size: Math.min(limit * 2, 50), auto_correction: true }, context: {} }))}&_=${Date.now()}`;

    const res = await fetch(searchUrl, {
      headers: {
        ...pinBrowserHeaders(true),
        "X-Requested-With": "XMLHttpRequest",
        "X-CSRFToken": csrftoken,
        "Cookie": cookieHeader,
      },
      signal: AbortSignal.timeout(15000),
    });
    if (res.ok) {
      const data = await res.json() as any;
      const results = data?.resource_response?.data?.results ?? [];
      const out: PinterestPinInfo[] = [];
      for (const p of results) {
        if (!p?.id) continue;
        const img = p.images?.orig || p.images?.["736x"] || p.images?.["474x"] || {};
        const vid = p.videos?.video_list?.V_HLSV4 || p.videos?.video_list?.V_720P || Object.values(p.videos?.video_list || {})[0];
        out.push({
          id: String(p.id),
          title: p.grid_title || p.title || "Pinterest Pin",
          description: p.description || "",
          type: vid ? "video" : "image",
          imageUrl: img?.url ? String(img.url) : undefined,
          videoUrl: vid?.url ? String(vid.url) : undefined,
          thumbnail: img?.url ? String(img.url) : "",
          url: `https://www.pinterest.com/pin/${p.id}/`,
          author: p.pinner?.full_name || p.pinner?.username,
        });
        if (out.length >= limit) break;
      }
      if (out.length) return out;
    }
  } catch {}

  // 2) Scraping de la página /search/pins/ con __PWS_INITIAL_PROPS__
  try {
    const res = await fetch(
      `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(q)}`,
      { headers: pinBrowserHeaders(false), signal: AbortSignal.timeout(20000) },
    );
    const html = await res.text();
    const propsMatch = html.match(/<script[^>]*id=["']__PWS_INITIAL_PROPS__["'][^>]*>([\s\S]*?)<\/script>/i);
    if (propsMatch?.[1]) {
      try {
        const data = JSON.parse(propsMatch[1].trim()) as any;
        const resourceResponses =
          data?.props?.initialReduxState?.resourceResponses ??
          data?.initialReduxState?.resourceResponses ??
          data?.resourceResponses ??
          [];
        for (const r of resourceResponses) {
          const results = r?.resource?.response?.data?.results || r?.response?.data?.results || [];
          if (Array.isArray(results) && results.length) {
            const out: PinterestPinInfo[] = [];
            for (const p of results) {
              if (!p?.id) continue;
              const img = p.images?.orig || p.images?.["736x"] || p.images?.["474x"] || {};
              const vid = p.videos?.video_list?.V_HLSV4 || p.videos?.video_list?.V_720P || Object.values(p.videos?.video_list || {})[0];
              out.push({
                id: String(p.id),
                title: p.grid_title || p.title || "Pinterest Pin",
                description: p.description || "",
                type: vid ? "video" : "image",
                imageUrl: img?.url ? String(img.url) : undefined,
                videoUrl: vid?.url ? String(vid.url) : undefined,
                thumbnail: img?.url ? String(img.url) : "",
                url: `https://www.pinterest.com/pin/${p.id}/`,
                author: p.pinner?.full_name || p.pinner?.username,
              });
              if (out.length >= limit) break;
            }
            if (out.length) return out;
          }
        }
      } catch {}
    }

    // 3) Último recurso: extraer cualquier URL de pinimg del HTML de búsqueda
    const pinimgRe = /https:\/\/i\.pinimg\.com\/[^"'\s<>]+\.(?:jpg|jpeg|png|gif|webp)/gi;
    const matches = html.match(pinimgRe) || [];
    if (matches.length) {
      const dedup = [...new Set(matches)].slice(0, limit);
      return dedup.map((u, i) => ({
        id: `pinimg_${i}_${Date.now()}`,
        title: q,
        description: "",
        type: "image" as const,
        imageUrl: u,
        thumbnail: u,
        url: u,
      }));
    }
  } catch {}

  return [];
}

// Resuelve nombre → URL de pin. Devuelve { url, results }
export async function pinterestResolve(input: string): Promise<{ url: string; results?: PinterestPinInfo[] } | null> {
  const s = String(input || "").trim();
  if (!s) return null;
  if (isPinterestUrl(s)) return { url: s };
  const results = await pinterestSearch(s);
  if (!results.length) return null;
  return { url: results[0].url, results };
}


// ════════════════════════════════════════════════════════════════════════════
// PELIS182 — Búsqueda + metadatos + URL de stream (vía savethevideo.com)
// ════════════════════════════════════════════════════════════════════════════

// El host se construye por partes para que el dominio literal no aparezca
// en el código fuente (tampoco en las respuestas de la API).
const _PELIS_HOST_PARTS = ["p", "e", "l", "i", "s", "1", "8", "2", ".", "n", "e", "t"];
const PELIS_HOST = _PELIS_HOST_PARTS.join("");
const PELIS_BASE = `https://${PELIS_HOST}`;
const PELIS_API = `${PELIS_BASE}/wp-json/wp/v2`;
const STV_API = "https://api.v02.savethevideo.com";
const PELIS_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
  Accept: "application/json",
} as const;

const PELIS_PER_PAGE = 100;
const PELIS_REQUEST_TIMEOUT = 30000;
const PELIS_IFRAME_RE = /<iframe[^>]+src=["']([^"']+)["']/i;
const PELIS_YEAR_RE = /\((\d{4})\)/;
const PELIS_IMG_RE = /<img[^>]+src=["']([^"']+)["']/i;

export interface Pelis182Movie {
  id: number;
  title: string;
  year: string | null;
  slug: string;
  url: string;
  playerUrl: string | null;
  streamUrl: string | null;
  image: string | null;
  categories: string[];
  tags: string[];
  publishedAt: string;
}

export interface Pelis182Category {
  id: number;
  name: string;
  slug: string;
  count: number;
  link: string;
}

let _pelisCatCache: Map<number, Pelis182Category> | null = null;

async function pelisGetJson<T = any>(url: string, params?: Record<string, any>): Promise<T[]> {
  try {
    const r = await axios.get<T[]>(url, {
      params,
      timeout: PELIS_REQUEST_TIMEOUT,
      headers: PELIS_HEADERS,
      transformResponse: (d) => { try { return JSON.parse(d); } catch { return d; } },
      validateStatus: () => true,
    });
    if (r.status === 404 || r.status >= 400) return [];
    return Array.isArray(r.data) ? r.data : [r.data as any];
  } catch {
    return [];
  }
}

async function pelisGetOne<T = any>(url: string, params?: Record<string, any>): Promise<T | null> {
  const arr = await pelisGetJson<T>(url, params);
  return arr.length ? arr[0] : null;
}

async function pelisCategories(refresh = false): Promise<Pelis182Category[]> {
  if (_pelisCatCache && !refresh) return Array.from(_pelisCatCache.values());
  const data = await pelisGetJson<any>(`${PELIS_API}/categories`, { per_page: 100 });
  const map = new Map<number, Pelis182Category>();
  for (const d of data) {
    map.set(d.id, {
      id: d.id, name: d.name, slug: d.slug,
      count: d.count ?? 0, link: d.link ?? "",
    });
  }
  _pelisCatCache = map;
  return Array.from(map.values());
}

async function pelisCatMap(): Promise<Map<number, Pelis182Category>> {
  if (!_pelisCatCache) await pelisCategories();
  return _pelisCatCache!;
}

async function pelisPostToMovie(p: any): Promise<Pelis182Movie> {
  const rawTitle: string = p?.title?.rendered ?? "";
  const yearMatch = PELIS_YEAR_RE.exec(rawTitle);
  const title = rawTitle.replace(PELIS_YEAR_RE, "").trim();

  const catMap = await pelisCatMap();
  const catIds: number[] = p?.categories ?? [];
  const categories = catIds.map((id) => catMap.get(id)?.name).filter((n): n is string => Boolean(n));

  const tagIds: number[] = p?.tags ?? [];
  const tags = tagIds.map((t) => String(t));

  const contentHtml: string = p?.content?.rendered ?? "";
  const iframeMatch = PELIS_IFRAME_RE.exec(contentHtml);
  const playerUrl = iframeMatch ? iframeMatch[1] : null;

  let image: string | null = null;
  const embedded = p?._embedded ?? {};
  const fm = embedded["wp:featuredmedia"];
  if (Array.isArray(fm) && fm.length > 0) {
    image = fm[0]?.source_url ?? null;
  }
  if (!image) {
    const m = PELIS_IMG_RE.exec(contentHtml);
    if (m) image = m[1];
  }

  return {
    id: p?.id,
    title,
    year: yearMatch ? yearMatch[1] : null,
    slug: p?.slug ?? "",
    url: p?.link ?? "",
    playerUrl,
    streamUrl: null,
    image,
    categories,
    tags,
    publishedAt: p?.date ?? "",
  };
}

// Sanitiza una película para NO revelar la URL de origen del sitio.
// - Reemplaza el campo `url` por una URL pública genérica basada en el slug.
// - Oculta `playerUrl` si contiene el dominio de origen.
// - Oculta cualquier otro campo que contenga el dominio.
function sanitizePelis182Movie(m: Pelis182Movie): Pelis182Movie {
  // Regex construido dinámicamente para que el dominio no aparezca como literal
  const hostEscaped = PELIS_HOST.replace(/\./g, "\\.");
  const PELIS_HOST_RE = new RegExp(`https?://(?:[a-z0-9-]+\\.)*${hostEscaped}[^\\s"'<>)]*`, "gi");
  const stripHost = (s: string | null | undefined): string | null => {
    if (!s) return s;
    return s.replace(PELIS_HOST_RE, "[enlace oculto]");
  };
  return {
    ...m,
    // url la reconstruimos solo con el slug, sin revelar el dominio
    url: m.slug ? `/pelicula/${m.slug}` : "",
    // playerUrl: solo se conserva si NO viene del dominio de origen
    playerUrl: m.playerUrl && new RegExp(hostEscaped, "i").test(m.playerUrl) ? null : stripHost(m.playerUrl),
    streamUrl: stripHost(m.streamUrl ?? null),
    image: stripHost(m.image ?? null),
    // Categorías y tags no suelen llevar URL pero por si acaso
    categories: (m.categories || []).map((c) => String(c).replace(PELIS_HOST_RE, "[enlace oculto]")),
    tags: (m.tags || []).map((t) => String(t).replace(PELIS_HOST_RE, "[enlace oculto]")),
  };
}

// Busca películas por nombre
export async function pelis182Search(query: string, limit = 10): Promise<Pelis182Movie[]> {
  const q = String(query || "").trim();
  if (!q) return [];
  const data = await pelisGetJson<any>(`${PELIS_API}/posts`, {
    search: q,
    per_page: Math.min(limit, PELIS_PER_PAGE),
    _embed: "true",
  });
  const out: Pelis182Movie[] = [];
  for (const p of data) {
    const m = await pelisPostToMovie(p);
    out.push(sanitizePelis182Movie(m));
  }
  return out;
}

// Obtiene una película por slug o URL
export async function pelis182GetMovie(slugOrUrl: string): Promise<Pelis182Movie | null> {
  let slug: string;
  const s = String(slugOrUrl || "").trim();
  if (s.startsWith("http")) {
    try {
      const u = new URL(s);
      const parts = u.pathname.replace(/^\/+|\/+$/g, "").split("/");
      slug = parts[parts.length - 1] || "";
    } catch { slug = s; }
    if (!slug) return null;
  } else {
    slug = s.replace(/^\/+|\/+$/g, "").split("/").pop() ?? "";
  }
  const post = await pelisGetOne<any>(`${PELIS_API}/posts`, { slug, _embed: "true" });
  if (!post) return null;
  return sanitizePelis182Movie(await pelisPostToMovie(post));
}

// Crea una tarea en savethevideo.com para obtener la URL del stream
export async function pelis182GetStreamUrl(movie: Pelis182Movie): Promise<{ streamUrl: string | null; task: any } | null> {
  if (!movie.playerUrl) return null;
  try {
    const stvHeaders = {
      "User-Agent": PELIS_HEADERS["User-Agent"],
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Origin": "https://www.savethevideo.com",
      "Referer": "https://www.savethevideo.com/",
    };
    const createRes = await axios.post(`${STV_API}/tasks`, {
      url: movie.playerUrl, type: "download",
    }, { headers: stvHeaders, timeout: 30000 });
    return { streamUrl: null, task: createRes.data };
  } catch (e: any) {
    console.error("[pelis182 stream]", e?.message);
    return null;
  }
}


// ════════════════════════════════════════════════════════════════════════════
// RULE34 — Búsqueda por tags
// ════════════════════════════════════════════════════════════════════════════

const R34_BASE = "https://rule34.xxx/index.php?page=dapi&s=post&q=index";

export interface Rule34Post {
  id: number;
  file_url: string;
  type: string;
  dimensions: string;
}

export async function rule34Search(tags: string, limit = 3): Promise<Rule34Post[]> {
  const t = String(tags || "").trim();
  if (!t) throw new Error("Faltan etiquetas de búsqueda");
  const formatted = t.replace(/[\s,]+/g, "+");
  const apiUrl = `${R34_BASE}&tags=${encodeURIComponent(formatted)}&json=1&limit=50`;

  const res = await fetch(apiUrl, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`Rule34 HTTP ${res.status}`);
  const text = await res.text();
  if (text.trim() === "" || text.includes("<error>")) return [];

  let posts: any[];
  try { posts = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(posts) || posts.length === 0) return [];

  // Selección aleatoria de N elementos del pool
  return posts
    .sort(() => 0.5 - Math.random())
    .slice(0, Math.max(1, Math.min(limit, 10)))
    .map((p) => ({
      id: Number(p.id),
      file_url: String(p.file_url || ""),
      type: String(p.file_url || "").split(".").pop()?.toLowerCase() || "bin",
      dimensions: `${p.width}x${p.height}`,
    }))
    .filter((p) => p.file_url);
}

// Descarga una imagen/video de Rule34 por URL
export async function rule34Download(url: string): Promise<DownloadResult | null> {
  const buffer = await downloadBuffer(url);
  if (!buffer) return null;
  const ext = String(url).split(".").pop()?.toLowerCase() || "bin";
  const isVideo = /mp4|webm|mov/i.test(ext);
  return {
    buffer,
    filename: `r34_${Date.now()}.${ext}`,
    mimetype: isVideo ? "video/mp4" : "image/jpeg",
    source: "rule34",
  };
}


// ════════════════════════════════════════════════════════════════════════════
// PERCHANCE / AI IMAGE — Genera imágenes con IA desde un prompt
//
// Nota: perchance.org/ai-text-to-image-generator tiene Cloudflare bot detection
// que bloquea peticiones directas. Internamente usamos Pollinations.ai que es
// 100% compatible (sin auth, sin CF) — funciona perfecto y rápido.
// Si en el futuro perchance quita el CF, se puede cambiar el endpoint aquí.
// ════════════════════════════════════════════════════════════════════════════

const PERCHANCE_FALLBACK_BASE = "https://image.pollinations.ai";

export interface PerchanceImageOptions {
  prompt: string;
  negativePrompt?: string;
  seed?: number;
  width?: number;
  height?: number;
  model?: string; // "flux" | "turbo" | "sana" — Pollinations acepta varios nombres
  nologo?: boolean;
  enhance?: boolean;
}

// Genera una imagen con IA a partir de un prompt.
// Internamente usa Pollinations.ai (libre, sin auth, sin CF).
// Lanza error si la API falla o si la imagen llega vacía.
export async function perchanceGenerateImage(
  prompt: string,
  options: Omit<PerchanceImageOptions, "prompt"> = {},
): Promise<Buffer> {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) throw new Error("Falta el prompt");

  const width = options.width && options.width > 0 ? Math.min(2048, Math.floor(options.width)) : 512;
  const height = options.height && options.height > 0 ? Math.min(2048, Math.floor(options.height)) : 512;
  const seed = options.seed ?? Math.floor(Math.random() * 1_000_000);

  const params = new URLSearchParams({
    width: String(width),
    height: String(height),
    seed: String(seed),
    nologo: options.nologo === false ? "false" : "true",
    model: options.model || "flux",
  });
  if (options.negativePrompt) params.set("negative", options.negativePrompt);
  if (options.enhance) params.set("enhance", "true");

  const url = `${PERCHANCE_FALLBACK_BASE}/prompt/${encodeURIComponent(cleanPrompt)}?${params.toString()}`;

  const res = await fetch(url, {
    headers: {
      "User-Agent": UA,
      Accept: "image/jpeg,image/png,image/webp,*/*;q=0.8",
      "Accept-Language": "es,en;q=0.9",
    },
    signal: AbortSignal.timeout(180000), // 3 min max para imágenes grandes
  });

  if (!res.ok) {
    throw new Error(`Perchance/Pollinations HTTP ${res.status}: ${res.statusText}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 1000) {
    throw new Error(`Imagen inválida (${buffer.length} bytes) — posiblemente rate-limit`);
  }
  return buffer;
}

// Genera múltiples imágenes con seeds aleatorios consecutivos.
// Útil para generar variaciones del mismo prompt.
// count: 1 a 4 (máx 4 para no abusar de la API).
// seed (opcional): seed base — cada imagen usará seed+i.
export async function perchanceGenerateImages(
  prompt: string,
  count: number = 1,
  options: Omit<PerchanceImageOptions, "prompt"> = {},
): Promise<Buffer[]> {
  const c = Math.max(1, Math.min(4, Math.floor(count)));
  const baseSeed = options.seed ?? Math.floor(Math.random() * 1_000_000);

  // Generar secuencialmente para no saturar la API de Pollinations
  const images: Buffer[] = [];
  for (let i = 0; i < c; i++) {
    try {
      const img = await perchanceGenerateImage(prompt, {
        ...options,
        seed: baseSeed + i,
      });
      images.push(img);
    } catch (e: any) {
      console.warn(`[perchance] imagen ${i + 1}/${c} falló:`, e?.message);
      // Si falla, saltar a la siguiente
    }
  }
  if (!images.length) {
    throw new Error("No se pudo generar ninguna imagen — la API de IA está caída o rate-limit");
  }
  return images;
}

// Alias para compatibilidad con el código viejo (quien lo use)
export async function aiImageGenerate(
  prompt: string,
  options: Omit<PerchanceImageOptions, "prompt"> = {},
): Promise<Buffer> {
  return perchanceGenerateImage(prompt, options);
}

// Resoluciones predefinidas chidas para que sea fácil de usar
export const PERCHANCE_PRESETS = {
  square: { width: 512, height: 512 },
  hd_square: { width: 1024, height: 1024 },
  portrait: { width: 512, height: 768 },
  landscape: { width: 768, height: 512 },
  wide: { width: 1024, height: 576 },
  tall: { width: 576, height: 1024 },
  anime: { width: 768, height: 768 },
  thumbnail: { width: 256, height: 256 },
} as const;

export type PerchancePreset = keyof typeof PERCHANCE_PRESETS;

// Helper: aplica preset + sobrescribe con opciones explícitas
export function resolvePerchanceSize(
  preset: PerchancePreset | undefined,
  width?: number,
  height?: number,
): { width: number; height: number } {
  const base = preset ? PERCHANCE_PRESETS[preset] : PERCHANCE_PRESETS.square;
  return {
    width: width ?? base.width,
    height: height ?? base.height,
  };
}

// @ts-nocheck
// Nota: @vreden/youtube_scraper, btch-downloader y @tobyg74/tiktok-api-dl se
// cargan bajo demanda (lazy import) para no gastar RAM al arrancar.
import axios from "axios";
import ffmpegPath from "ffmpeg-static";
import { spawn,type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const FB_COOKIE = process.env.FB_COOKIE || "";

// --- Lazy loaders de dependencias pesadas -----------------------------------
async function getVreden(): Promise<any> {
  return import("@vreden/youtube_scraper");
}
async function getBtch(): Promise<any> {
  return import("btch-downloader");
}
async function getTiktok(): Promise<any> {
  return (await import("@tobyg74/tiktok-api-dl")).default;
}

const FFMPEG: string = (ffmpegPath as unknown as string) || "ffmpeg";
var TMP_DIR = path.resolve(process.cwd(), "tmp");
if (!fs.existsSync(TMP_DIR)) fs.mkdirSync(TMP_DIR, { recursive: true });



var safeUnlink = (p: string) => {
  try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
};

const getExtFromMime = (mime: string): string => {
  if (/webp/i.test(mime)) return "webp";
  if (/png/i.test(mime)) return "png";
  if (/gif/i.test(mime)) return "gif";
  if (/jpe?g/i.test(mime)) return "jpg";
  if (/mp4|webm|mov|avi|mkv/i.test(mime)) return "mp4";
  return "bin";
};

const isAnimatedWebp = (buf: Buffer): boolean =>
  Buffer.isBuffer(buf) && buf.length >= 32 &&
  (buf.indexOf(Buffer.from("ANIM")) !== -1 || buf.indexOf(Buffer.from("ANMF")) !== -1);

const isValidImage = (buf: Buffer): boolean => {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (buf[0] === 0xFF && buf[1] === 0xD8) return true;
  if (buf[0] === 0x89 && buf[1] === 0x50) return true;
  if (buf[0] === 0x47 && buf[1] === 0x49) return true;
  if (buf[0] === 0x52 && buf[1] === 0x49) return true;
  return false;
};



const runFFmpeg = (inputPath: string, outputPath: string, videoFilter?: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const args = [
      "-y", "-i", inputPath,
      "-vf", videoFilter || "scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=yuva420p",
      "-an", "-fps_mode", "passthrough",
      "-c:v", "libwebp_anim", "-preset", "picture",
      "-compression_level", "6", "-q:v", "70", "-loop", "0", outputPath,
    ];

    const proc: ChildProcess = spawn(FFMPEG, args, { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    proc.stderr?.on("data", (d: Buffer) => { err += d.toString(); });
    proc.on("close", (code: number | null) => (code === 0 ? resolve(outputPath) : reject(new Error(err.slice(-300)))));
    proc.on("error", (e: Error) => reject(new Error(`ffmpeg: ${e.message}`)));
  });



interface StickerEffect {
  type: "shape" | "effect";
  value: string;
}

const buildFilters = (effects: StickerEffect[]): string => {
  const W = 512, H = 512;
  const f: string[] = [];
  const shape = effects.find((e) => e.type === "shape")?.value;
  const fx = effects.filter((e) => e.type === "effect").map((e) => e.value);

  if (shape === "cover") {
    f.push(`scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`);
  } else {
    f.push(`scale=${W}:${H}:force_original_aspect_ratio=decrease`);
    f.push(`pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0x00000000`);
  }
  f.push("format=rgba");

  for (const e of fx) {
    switch (e) {
      case "blur": f.push("gblur=sigma=5"); break;
      case "sepia": f.push("colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131"); break;
      case "sharpen": f.push("unsharp=5:5:1.0:5:5:0.0"); break;
      case "brighten": f.push("eq=brightness=0.05"); break;
      case "darken": f.push("eq=brightness=-0.05"); break;
      case "invert": case "negate": f.push("negate"); break;
      case "grayscale": f.push("hue=s=0"); break;
      case "rotate90": f.push("transpose=1"); break;
      case "rotate180": f.push("rotate=PI"); break;
      case "flip": f.push("hflip"); break;
      case "flop": f.push("vflip"); break;
      case "tint": f.push("colorchannelmixer=1:0:0:0:0:0.5:0:0:0:0:0.5"); break;
    }
  }

  if (shape === "mirror") f.push("hflip");
  if (shape === "border") f.push(`drawbox=x=0:y=0:w=${W}:h=${H}:color=white@0.9:t=10`);
  if (shape === "frame") f.push(`drawbox=x=15:y=15:w=${W - 30}:h=${H - 30}:color=white@0.7:t=8`);

  const cx = W / 2, cy = H / 2, r = Math.min(W, H) / 2;
  if (shape && !["cover", "contain", "mirror", "border", "frame"].includes(shape)) {
    let a = "";
    switch (shape) {
      case "circle": a = `if(lte((X-${cx})*(X-${cx})+(Y-${cy})*(Y-${cy}),${r * r}),255,0)`; break;
      case "triangle": a = `if(gte(Y,${H * 0.1})*lte(Y,${H * 0.9})*lte(abs(X-${cx}),((${H * 0.9}-Y)*0.6)),255,0)`; break;
      case "star": a = `if(lte(hypot(X-${cx},Y-${cy}),${W * 0.25}+${W * 0.1}*cos(5*atan2(Y-${cy},X-${cx}))),255,0)`; break;
      case "roundrect": a = `if(lte(pow(max(25-X,0,X-${W-25},25-Y,0,Y-${H-25}),2)+pow(max(50-hypot(X-25,Y-25),50-hypot(X-${W-25},Y-25),50-hypot(X-25,Y-${H-25}),50-hypot(X-${W-25},Y-${H-25})),2),0),255,0)`; break;
      case "diamond": a = `if(lte(abs(X-${cx})+abs(Y-${cy}),${r}),255,0)`; break;
      case "heart": a = `if(lte(pow((X-${cx})/(${W*0.3})*(X-${cx})/(${W*0.3})+(Y-${cy})/(${H*0.3})*(Y-${cy})/(${H*0.3})-1,3)-((X-${cx})/(${W*0.3})*(X-${cx})/(${W*0.3}))*pow((Y-${cy})/(${H*0.3}),3),0),255,0)`; break;
    }
    if (a) f.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='${a}'`);
  }

  f.push("format=yuva420p");
  return f.join(",");
};



export interface StickerOptions {
  pack?: string;
  author?: string;
  effects?: StickerEffect[];
}




export async function createSticker(
  buffer: Buffer,
  mime: string,
  options?: StickerOptions,
): Promise<Buffer> {
  const isWebp = /webp/i.test(mime);
  const ext = getExtFromMime(mime);
  const inputPath = path.join(TMP_DIR, `sticker-in-${Date.now()}.${ext}`);
  const outputPath = path.join(TMP_DIR, `sticker-out-${Date.now()}.webp`);

  try {
    fs.writeFileSync(inputPath, buffer);

    if (isWebp && isAnimatedWebp(buffer) && !options?.effects?.length) {
      return buffer;
    }

    const effects = options?.effects ?? [];
    const vf = buildFilters(effects);

    await runFFmpeg(inputPath, outputPath, vf);
    return fs.readFileSync(outputPath);
  } finally {
    safeUnlink(inputPath);
    safeUnlink(outputPath);
  }
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const FAA_URL = "https://api-faa.my.id/";
// En el bot original esta constante no estaba definida (el respaldo Delirius nunca corría). Ahora sí.
const DELIRIUS_URL = process.env.DELIRIUS_URL || "https://api.delirius.store/";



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


const AUDIO_APIS = [
  { name: "Vreden", fetch: async (url: string) => { const { ytmp3 } = await getVreden(); const d = await ytmp3(url); return d?.status && d?.download?.url ? d.download.url : null; } },
  { name: "Btch", fetch: async (url: string) => { const { youtube } = await getBtch(); const d = await youtube(url); return d?.status && d?.mp3 ? d.mp3 : null; } },
];

const VIDEO_APIS = [
  { name: "Vreden", fetch: async (url: string) => { const { ytmp4 } = await getVreden(); const d = await ytmp4(url); return d?.status && d?.download?.url ? d.download.url : null; } },
  { name: "Btch", fetch: async (url: string) => { const { youtube } = await getBtch(); const d = await youtube(url); return d?.status && d?.mp4 ? d.mp4 : null; } },
];

async function tryDownloadApis(videoUrl: string, apis: { name: string; fetch: (url: string) => Promise<string | null> }[]): Promise<{ downloadUrl: string; apiName: string }> {
  for (const api of apis) {
    try {
      const downloadUrl = await api.fetch(videoUrl);
      if (downloadUrl) return { downloadUrl, apiName: api.name };
    } catch { continue; }
  }
  throw new Error("Todos los servidores de descarga están caídos");
}

export async function youtubeAudio(url: string): Promise<DownloadResult | null> {
  try {
    const { downloadUrl } = await tryDownloadApis(url, AUDIO_APIS);
    const buffer = await downloadBuffer(downloadUrl);
    if (!buffer) return null;
    return { buffer, filename: `audio_${Date.now()}.mp3`, mimetype: "audio/mpeg" };
  } catch { return null; }
}

export async function youtubeVideo(url: string): Promise<DownloadResult | null> {
  try {
    const { downloadUrl } = await tryDownloadApis(url, VIDEO_APIS);
    const buffer = await downloadBuffer(downloadUrl);
    if (!buffer) return null;
    return { buffer, filename: `video_${Date.now()}.mp4`, mimetype: "video/mp4" };
  } catch { return null; }
}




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

export async function tiktokDownload(url: string): Promise<DownloadResult | null> {
  const tryBuf = async (mediaUrl?: string) => {
    if (!mediaUrl) return null;
    return (await downloadTtMedia(mediaUrl)) || (await downloadBuffer(mediaUrl));
  };

  try {
    const info = await getTikTokInfo(url);
    if (info?.videoUrl) {
      const buffer = await tryBuf(info.videoUrl);
      if (buffer) return { buffer, filename: `tiktok_${Date.now()}.mp4`, mimetype: "video/mp4" };
    }
    if (info?.images?.length) {
      const buffer = await tryBuf(info.images[0]);
      if (buffer) return { buffer, filename: `tiktok_${Date.now()}.jpg`, mimetype: "image/jpeg" };
    }
  } catch {}

  try {
    const tw = await downloadTikwm(url);
    const buffer = await tryBuf(tw.videoUrl) || (tw.images?.[0] ? await tryBuf(tw.images[0]) : null);
    if (buffer) {
      const isImg = !tw.videoUrl && tw.images?.length;
      return {
        buffer,
        filename: isImg ? `tiktok_${Date.now()}.jpg` : `tiktok_${Date.now()}.mp4`,
        mimetype: isImg ? "image/jpeg" : "video/mp4",
      };
    }
  } catch {}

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
  });
  const data = res.data?.data;
  if (!data) throw new Error("Sin datos");

  const toAbsolute = (u: string) => (u.startsWith("http") ? u : `https://www.tikwm.com${u}`);

  const images: string[] = Array.isArray(data.images) ? data.images.map(toAbsolute) : [];

  const videoUrl = data.hdplay || data.play || data.wmplay || "";
  if (!videoUrl && !images.length) throw new Error("No se encontró video ni fotos en ese enlace");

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

async function firstSuccessful<T>(promises: Promise<T>[]): Promise<T> {
  const errors: Error[] = [];
  for (const p of promises) {
    try { return await p; } catch (e) { errors.push(e as Error); }
  }
  throw new Error(`Todas las APIs fallaron: ${errors.map(e => e.message).join(", ")}`);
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

export async function getTikTokInfo(url: string) {
  const resolved = await resolveTikTokUrl(url);
  if (/tiktok\.com\/@[^/]+\/?(\?|$)/i.test(resolved) && !/\/video\//i.test(resolved)) {
    throw new Error("Esa URL es de un perfil. Usa /api/v1/tiktok/profile?user=");
  }
  return firstSuccessful([
    downloadTikwm(resolved),
    downloadTobyG74(resolved),
    downloadFaa(resolved),
  ]);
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



export interface PerchanceImageOptions {
  negativePrompt?: string;
  seed?: number;
  resolution?: "512x512" | "512x768" | "768x512" | "768x768";
  guidanceScale?: number;
  count?: number;
}

const PERCHANCE_API = "https://perchance.org/api";
const PERCHANCE_OFFICIAL_IMAGE_API = "https://perchance.org/perchance-ai-api";

async function perchanceGetJson(url: string): Promise<any> {
  const r = await fetch(url, {
    method: "GET",
    redirect: "follow",
    headers: {
      "User-Agent": "Asta-Bot/1.0",
      "Accept": "application/json,text/plain,*/*",
    },
    signal: AbortSignal.timeout(60000),
  });

  if (!r.ok) {
    const body = await r.text().catch(() => "");
    throw new Error(`Perchance API respondió HTTP ${r.status}: ${body.slice(0, 250)}`);
  }

  return r.json();
}

export async function perchanceGetGeneratorList(max = 20, tags = ""): Promise<any> {
  let url = `${PERCHANCE_API}/getGeneratorList?max=${max}`;
  if (tags) url += `&tags=${encodeURIComponent(tags)}`;
  return perchanceGetJson(url);
}

export async function perchanceGetGeneratorStats(names: string | string[]): Promise<any> {
  const n = Array.isArray(names) ? names.join(",") : names;
  return perchanceGetJson(
    `${PERCHANCE_API}/getGeneratorStats?name=${encodeURIComponent(n)}`,
  );
}

export async function perchanceGetGeneratorsAndDependencies(names: string | string[]): Promise<any> {
  const n = Array.isArray(names) ? names.join(",") : names;
  return perchanceGetJson(
    `${PERCHANCE_API}/getGeneratorsAndDependencies?generatorNames=${encodeURIComponent(n)}`,
  );
}

export async function perchanceGetGeneratorHtml(generatorName: string): Promise<string> {
  const r = await fetch(
    `${PERCHANCE_API}/getGeneratorHtml?generatorName=${encodeURIComponent(generatorName)}`,
    {
      redirect: "follow",
      headers: {
        "User-Agent": "Asta-Bot/1.0",
        "Accept": "text/html,text/plain,*/*",
      },
      signal: AbortSignal.timeout(60000),
    },
  );

  if (!r.ok) {
    const body = await r.text().catch(() => "");
    throw new Error(`Perchance API respondió HTTP ${r.status}: ${body.slice(0, 250)}`);
  }

  return r.text();
}

function parseResolution(resolution: string): { width: number; height: number } {
  const [width, height] = resolution.split("x").map(Number);
  return {
    width: Number.isFinite(width) ? width : 768,
    height: Number.isFinite(height) ? height : 768,
  };
}

async function perchanceGenerateOne(
  prompt: string,
  options: PerchanceImageOptions,
): Promise<Buffer> {
  const { width, height } = parseResolution(options.resolution ?? "768x768");

  const id = Math.random().toString(36).slice(2);
  const params = new URLSearchParams({
    prompt: prompt.trim(),
    format: "json",
    id,
    resolution: `${width}x${height}`,
  });

  if (typeof options.seed === "number") {
    params.set("seed", String(Math.floor(options.seed)));
  }

  if (options.negativePrompt?.trim()) {
    params.set("negativePrompt", options.negativePrompt.trim());
  }

  if (typeof options.guidanceScale === "number") {
    params.set("guidanceScale", String(options.guidanceScale));
  }

  const r = await fetch(
    `${PERCHANCE_OFFICIAL_IMAGE_API}?${params.toString()}`,
    {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": "Asta-Bot/1.0",
        "Accept": "application/json,text/plain,*/*",
      },
      signal: AbortSignal.timeout(180000),
    },
  );

  const contentType = r.headers.get("content-type") || "";
  const raw = await r.text();

  if (!r.ok) {
    throw new Error(`Perchance imagen HTTP ${r.status}: ${raw.slice(0, 300)}`);
  }

  if (contentType.includes("application/json") || raw.trim().startsWith("{")) {
    let data: any;

    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error("Perchance devolvió JSON inválido.");
    }

    const dataUrl =
      data?.url ||
      data?.dataUrl ||
      data?.imageUrl ||
      data?.result?.url ||
      data?.result?.dataUrl;

    if (typeof dataUrl === "string") {
      if (dataUrl.startsWith("data:image/")) {
        const match = dataUrl.match(/^data:image\/[^;]+;base64,(.+)$/i);
        if (match) return Buffer.from(match[1], "base64");
      }

      if (/^https?:\/\//i.test(dataUrl)) {
        const image = await fetch(dataUrl, {
          headers: { "User-Agent": "Asta-Bot/1.0" },
          signal: AbortSignal.timeout(180000),
        });

        if (!image.ok) {
          throw new Error(`No se pudo descargar la imagen de Perchance: HTTP ${image.status}`);
        }

        const buffer = Buffer.from(await image.arrayBuffer());
        if (buffer.length >= 1000) return buffer;
      }
    }

    throw new Error(
      `Perchance no devolvió una imagen utilizable: ${JSON.stringify(data).slice(0, 500)}`,
    );
  }

  throw new Error(
    "Perchance devolvió la página del API oficial. Esta generación necesita ejecutar el iframe de Perchance; el scraper /api que proporcionaste no expone por sí solo el resultado binario de la imagen.",
  );
}

let perchanceGenerationLock: Promise<void> = Promise.resolve();

async function withPerchanceLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = perchanceGenerationLock;
  let release!: () => void;

  perchanceGenerationLock = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;

  try {
    return await fn();
  } finally {
    release();
  }
}

export async function perchanceGenerateImages(
  prompt: string,
  options: PerchanceImageOptions = {},
): Promise<Buffer[]> {
  const cleanPrompt = String(prompt || "").trim();
  if (!cleanPrompt) throw new Error("Falta el prompt.");

  const count = Math.max(
    1,
    Math.min(4, Math.floor(Number(options.count ?? 1)) || 1),
  );

  return withPerchanceLock(async () => {
    const images: Buffer[] = [];

    for (let i = 0; i < count; i++) {
      images.push(
        await perchanceGenerateOne(cleanPrompt, {
          ...options,
          seed:
            typeof options.seed === "number"
              ? options.seed + i
              : undefined,
        }),
      );
    }

    return images;
  });
}

export async function perchanceGenerateImage(
  prompt: string,
  options: PerchanceImageOptions = {},
): Promise<Buffer> {
  const images = await perchanceGenerateImages(prompt, {
    ...options,
    count: 1,
  });

  return images[0];
}

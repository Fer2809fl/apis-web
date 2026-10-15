import { Router } from "express";
import {
  facebookDownload,
  getTikTokInfo,
  getTikTokProfile,
  instagramDownload,
  instagramDownloadMulti,
  pelis182GetMovie,
  pelis182Search,
  perchanceGenerateImage,
  perchanceGenerateImages,
  PERCHANCE_PRESETS,
  pinterestDownload,
  pinterestGetInfo,
  pinterestSearch,
  resolvePerchanceSize,
  rule34Download,
  rule34Search,
  searchTikTok,
  spotifyDownload,
  spotifyGetAlbum,
  spotifySearch,
  tiktokDownload,
  youtubeAudio,
  youtubeSearch,
  youtubeVideo,
} from "../../services/mediaTools.js";
import { apiKeyStatusBreakdown } from "../db/database.js";
import { requireApiKey } from "../middleware/apiKey.js";

const router: any = Router();

router.get("/", (_req: any, res: any) => {
  res.json({
    success: true,
    name: "Asta Bot API",
    version: "v1",
    docs: "/apis",
    endpoints: [
      { method: "GET", path: "/api/v1/dl/instagram?url=&key=", notes: "Primer medio como binario. ?format=json para carrusel completo" },
      { method: "GET", path: "/api/v1/dl/facebook?url=&key=", beta: true },
      { method: "GET", path: "/api/v1/dl/youtube?url=&key=", notes: "URL o texto. &type=audio para MP3. &quality=720/1080/128/320 opcional" },
      { method: "GET", path: "/api/v1/youtube/search?q=&key=", notes: "Búsqueda pura de YouTube (sin descargar)" },
      { method: "GET", path: "/api/v1/dl/tiktok?url=&key=", notes: "URL o texto. &type=audio para MP3. Carrusel devuelve 1ra foto" },
      { method: "GET", path: "/api/v1/tiktok/profile?user=&key=", notes: "Perfil público" },
      { method: "GET", path: "/api/v1/tiktok/search?q=&key=", notes: "Búsqueda de videos" },
      { method: "GET", path: "/api/v1/dl/spotify?url=&key=", notes: "URL de track o nombre. Devuelve MP3 320kbps" },
      { method: "GET", path: "/api/v1/spotify/search?q=&key=", notes: "Búsqueda de tracks por nombre" },
      { method: "GET", path: "/api/v1/spotify/album?url=&key=", notes: "Lista de tracks de un álbum (URL o ID)" },
      { method: "GET", path: "/api/v1/dl/pinterest?url=&key=", notes: "URL de pin o nombre. Devuelve imagen o video" },
      { method: "GET", path: "/api/v1/pinterest/search?q=&key=", notes: "Búsqueda de pins por nombre" },
      { method: "GET", path: "/api/v1/pelis182/search?q=&key=", notes: "Búsqueda de películas (URL de origen oculta)" },
      { method: "GET", path: "/api/v1/pelis182/movie?slug=&key=", notes: "Metadatos de una película por slug o URL" },
      { method: "GET", path: "/api/v1/rule34?tags=&key=", notes: "3 resultados aleatorios por tags" },
      { method: "GET", path: "/api/v1/perchance?prompt=&key=", notes: "Genera imágenes con IA. &count=1-4 &size=512 &preset=square/anime/portrait &seed=12345" },
      { method: "GET", path: "/api/v1/perchance/batch?prompt=&count=4&key=", notes: "Genera 1-4 imágenes en paralelo con seeds diferentes (devuelve JSON base64)" },
      { method: "GET", path: "/api/v1/me?key=" },
    ],
  });
});

router.get("/me", requireApiKey(false), async (req: any, res: any) => {
  const k = req.apiKeyInfo;
  const today = new Date().toISOString().slice(0, 10);
  const usesToday = k.usage_date === today ? (k.uses_today || 0) : 0;
  const breakdown = await apiKeyStatusBreakdown(k.key_value).catch(() => null);
  res.json({
    success: true,
    tier: breakdown?.tier || k.tier,
    dailyLimit: k.daily_limit === -1 ? "unlimited" : k.daily_limit,
    usesToday,
    remaining: k.daily_limit === -1 ? "unlimited" : Math.max(0, k.daily_limit - usesToday),
    endpoints: breakdown?.endpoints || [],
  });
});

router.get("/dl/instagram", requireApiKey(false, "instagram"), async (req: any, res: any) => {
  try {
    const url = req.query.url as string;
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });
    const wantJson = (req.query.format as string)?.toLowerCase() === "json";
    if (wantJson) {
      const { items } = await instagramDownloadMulti(url);
      return res.json({
        success: true, url, count: items.length,
        items: items.map((it) => ({
          type: it.isVideo ? "video" : "image", mimetype: it.mimetype, filename: it.filename,
          data: it.buffer.toString("base64"), size: it.buffer.length,
        })),
      });
    }
    const result = await instagramDownload(url);
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de Instagram" });
  }
});

router.get("/dl/facebook", requireApiKey(false, "facebook"), async (req: any, res: any) => {
  try {
    const url = req.query.url as string;
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });
    const result = await facebookDownload(url);
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de Facebook" });
  }
});

router.get("/dl/youtube", requireApiKey(false, "youtube"), async (req: any, res: any) => {
  try {
    // Acepta url (URL de YouTube o texto) o q/query (texto de búsqueda explícita)
    const input = (req.query.url as string) || (req.query.q as string) || (req.query.query as string) || "";
    if (!input) return res.status(400).json({ success: false, error: "Falta el parámetro url (URL o texto de búsqueda)" });
    const wantAudio = (req.query.type as string)?.toLowerCase() === "audio";
    const wantJson = (req.query.format as string)?.toLowerCase() === "json";
    const quality = (req.query.quality as string) || undefined;

    if (wantJson) {
      const results = await youtubeSearch(String(input));
      return res.json({ success: true, query: input, count: results.length, results });
    }

    const result = wantAudio ? await youtubeAudio(input, quality) : await youtubeVideo(input, quality);
    if (!result?.buffer) {
      return res.status(502).json({
        success: false,
        error: `No se pudo descargar de YouTube. Entrada: ${String(input).slice(0, 80)}`,
      });
    }
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    if (result.title) res.set("X-Title", encodeURIComponent(result.title));
    if (result.source) res.set("X-Source", result.source);
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de YouTube" });
  }
});

router.get("/youtube/search", requireApiKey(false, "youtube"), async (req: any, res: any) => {
  try {
    const q = (req.query.q || req.query.query || "") as string;
    if (!q) return res.status(400).json({ success: false, error: "Falta el parámetro q" });
    const results = await youtubeSearch(q);
    res.json({ success: true, query: q, count: results.length, results });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en YouTube" });
  }
});

router.get("/dl/tiktok", requireApiKey(false, "tiktok"), async (req: any, res: any) => {
  try {
    const input = (req.query.url as string) || (req.query.q as string) || (req.query.query as string) || "";
    if (!input) return res.status(400).json({ success: false, error: "Falta el parámetro url (URL o texto de búsqueda)" });
    const wantAudio = (req.query.type as string)?.toLowerCase() === "audio";
    const wantJson = (req.query.format as string)?.toLowerCase() === "json";

    // Si es URL y piden JSON → devolver metadata
    if (wantJson && /^https?:\/\//i.test(input)) {
      const info = await getTikTokInfo(input);
      return res.json({ success: true, requestedUrl: input, ...info });
    }

    const result = await tiktokDownload(input, wantAudio ? "audio" : "video");
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar de TikTok — todos los scrapers fallaron" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    if (result.title) res.set("X-Title", encodeURIComponent(result.title));
    if (result.author) res.set("X-Author", encodeURIComponent(result.author));
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de TikTok" });
  }
});

router.get("/tiktok/profile", requireApiKey(false, "tiktok"), async (req: any, res: any) => {
  try {
    const user = (req.query.user || req.query.username || "") as string;
    if (!user) return res.status(400).json({ success: false, error: "Falta el parámetro user" });
    const profile = await getTikTokProfile(user);
    res.json({ success: true, profile });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al leer el perfil de TikTok" });
  }
});

router.get("/tiktok/search", requireApiKey(false, "tiktok"), async (req: any, res: any) => {
  try {
    const q = (req.query.q || req.query.query || "") as string;
    if (!q) return res.status(400).json({ success: false, error: "Falta el parámetro q" });
    const results = await searchTikTok(q);
    res.json({ success: true, query: q, count: results.length, results });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en TikTok" });
  }
});

// ─── SPOTIFY ─────────────────────────────────────────────────────────────────
router.get("/dl/spotify", requireApiKey(false, "spotify"), async (req: any, res: any) => {
  try {
    const input = (req.query.url as string) || (req.query.q as string) || (req.query.query as string) || "";
    if (!input) return res.status(400).json({ success: false, error: "Falta el parámetro url (URL de Spotify o nombre de track)" });
    // Si es texto → buscar primero, descargar el primer resultado
    let url = input;
    if (!/spotify\.com|spotify:/.test(input)) {
      const results = await spotifySearch(input, 1);
      if (!results.length) return res.status(404).json({ success: false, error: "No se encontraron tracks en Spotify" });
      url = results[0].url;
    }
    const result = await spotifyDownload(url);
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.fileName}"`);
    if (result.title) res.set("X-Title", encodeURIComponent(result.title));
    if (result.artist) res.set("X-Artist", encodeURIComponent(result.artist));
    if (result.album) res.set("X-Album", encodeURIComponent(result.album));
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de Spotify" });
  }
});

router.get("/spotify/search", requireApiKey(false, "spotify"), async (req: any, res: any) => {
  try {
    const q = (req.query.q || req.query.query || "") as string;
    if (!q) return res.status(400).json({ success: false, error: "Falta el parámetro q" });
    const results = await spotifySearch(q);
    res.json({ success: true, query: q, count: results.length, results });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en Spotify" });
  }
});

router.get("/spotify/album", requireApiKey(false, "spotify"), async (req: any, res: any) => {
  try {
    const url = (req.query.url as string) || (req.query.id as string) || "";
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url (URL o ID del álbum)" });
    const tracks = await spotifyGetAlbum(url);
    res.json({ success: true, count: tracks.length, tracks });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al obtener el álbum de Spotify" });
  }
});

// ─── PINTEREST ────────────────────────────────────────────────────────────────
router.get("/dl/pinterest", requireApiKey(false, "pinterest"), async (req: any, res: any) => {
  try {
    const input = (req.query.url as string) || (req.query.q as string) || (req.query.query as string) || "";
    if (!input) return res.status(400).json({ success: false, error: "Falta el parámetro url (URL de Pinterest o nombre de pin)" });
    // Si es texto → buscar primero, descargar el primer resultado
    let url = input;
    if (!/pinterest\.(?:com|es|mx)|pin\.it\//i.test(input)) {
      const results = await pinterestSearch(input, 1);
      if (!results.length) return res.status(404).json({ success: false, error: "No se encontraron pins en Pinterest" });
      url = results[0].url;
    }
    const result = await pinterestDownload(url);
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar de Pinterest" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.fileName}"`);
    if (result.title) res.set("X-Title", encodeURIComponent(result.title));
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de Pinterest" });
  }
});

router.get("/pinterest/search", requireApiKey(false, "pinterest"), async (req: any, res: any) => {
  try {
    const q = (req.query.q || req.query.query || "") as string;
    if (!q) return res.status(400).json({ success: false, error: "Falta el parámetro q" });
    const results = await pinterestSearch(q);
    res.json({ success: true, query: q, count: results.length, results });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en Pinterest" });
  }
});

router.get("/pinterest/info", requireApiKey(false, "pinterest"), async (req: any, res: any) => {
  try {
    const url = (req.query.url as string) || "";
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });
    const info = await pinterestGetInfo(url);
    if (!info) return res.status(404).json({ success: false, error: "No se encontró el pin" });
    res.json({ success: true, info });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al obtener info de Pinterest" });
  }
});

// ─── PELIS182 ─────────────────────────────────────────────────────────────────
router.get("/pelis182/search", requireApiKey(false, "pelis182"), async (req: any, res: any) => {
  try {
    const q = (req.query.q || req.query.query || "") as string;
    if (!q) return res.status(400).json({ success: false, error: "Falta el parámetro q" });
    const results = await pelis182Search(q, 10);
    res.json({ success: true, query: q, count: results.length, results });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en Pelis182" });
  }
});

router.get("/pelis182/movie", requireApiKey(false, "pelis182"), async (req: any, res: any) => {
  try {
    const slug = (req.query.slug as string) || (req.query.url as string) || "";
    if (!slug) return res.status(400).json({ success: false, error: "Falta el parámetro slug (o url)" });
    const movie = await pelis182GetMovie(slug);
    if (!movie) return res.status(404).json({ success: false, error: "No se encontró la película" });
    res.json({ success: true, movie });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al obtener la película" });
  }
});

// ─── RULE34 ───────────────────────────────────────────────────────────────────
router.get("/rule34", requireApiKey(false, "rule34"), async (req: any, res: any) => {
  try {
    const tags = (req.query.tags as string) || (req.query.q as string) || "";
    if (!tags) return res.status(400).json({ success: false, error: "Falta el parámetro tags" });
    const limit = Math.max(1, Math.min(10, Number(req.query.limit || 3)));
    const results = await rule34Search(tags, limit);
    res.json({ success: true, tags, count: results.length, results });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en Rule34" });
  }
});

router.get("/rule34/download", requireApiKey(false, "rule34"), async (req: any, res: any) => {
  try {
    const url = (req.query.url as string) || "";
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });
    const result = await rule34Download(url);
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de Rule34" });
  }
});

// ─── PERCHANCE / AI IMAGE ────────────────────────────────────────────────────
// Genera imágenes con IA a partir de un prompt.
// - ?prompt=... (required)
// - &count=1-4 (default 1). Si count=1 → devuelve JPEG directo.
//   Si count>1 o &format=json → devuelve JSON con todas las imágenes en base64.
// - &size=512 (default) — atajo para width=height=512
// - &width=N &height=N — tamaños explícitos (sobrescribe size)
// - &preset=square|hd_square|portrait|landscape|wide|tall|anime|thumbnail
// - &seed=12345 (opcional — sin seed usa random)
// - &model=flux|turbo|sana (default flux)
// - &negative=... (prompt negativo)
// - &nologo=true (default true) — quita watermark de Pollinations
// - &enhance=true — mejora el prompt automáticamente
router.get("/perchance", requireApiKey(false, "perchance"), async (req: any, res: any) => {
  try {
    const prompt = String(req.query.prompt || req.query.q || "").trim();
    if (!prompt) return res.status(400).json({ success: false, error: "Falta el parámetro prompt" });

    const count = Math.max(1, Math.min(4, Number(req.query.count || 1) || 1));
    const size = Number(req.query.size) || undefined;
    const width = Number(req.query.width) || size || undefined;
    const height = Number(req.query.height) || size || undefined;
    const preset = (req.query.preset as string) || undefined;
    const seed = req.query.seed ? Number(req.query.seed) : undefined;
    const model = (req.query.model as string) || "flux";
    const negative = (req.query.negative as string) || undefined;
    const nologo = (req.query.nologo as string) !== "false";
    const enhance = (req.query.enhance as string) === "true";
    const wantJson = (req.query.format as string)?.toLowerCase() === "json" || count > 1;

    // Resolver tamaño con preset
    const { width: w, height: h } = resolvePerchanceSize(preset as any, width, height);

    if (wantJson) {
      // Múltiples imágenes → JSON con base64
      const images = await perchanceGenerateImages(prompt, count, {
        width: w, height: h, seed, model, negativePrompt: negative, nologo, enhance,
      });
      return res.json({
        success: true,
        prompt,
        count: images.length,
        preset: preset || "custom",
        size: `${w}x${h}`,
        images: images.map((buffer, i) => ({
          index: i + 1,
          mime: "image/jpeg",
          data: buffer.toString("base64"),
          size: buffer.length,
        })),
      });
    }

    // Imagen única → binario directo
    const buffer = await perchanceGenerateImage(prompt, {
      width: w, height: h, seed, model, negativePrompt: negative, nologo, enhance,
    });
    res.set("Content-Type", "image/jpeg");
    res.set("Content-Disposition", `inline; filename="perchance_${Date.now()}.jpg"`);
    res.set("X-Width", String(w));
    res.set("X-Height", String(h));
    res.send(buffer);
  } catch (err: any) {
    console.error("[API/perchance]", err);
    res.status(502).json({ success: false, error: err?.message || "No se pudo generar la imagen" });
  }
});

// Alias /perchance/batch — siempre devuelve JSON (útil para mostrar varias opciones en UI)
router.get("/perchance/batch", requireApiKey(false, "perchance"), async (req: any, res: any) => {
  try {
    const prompt = String(req.query.prompt || req.query.q || "").trim();
    if (!prompt) return res.status(400).json({ success: false, error: "Falta el parámetro prompt" });

    const count = Math.max(1, Math.min(4, Number(req.query.count || 4) || 4));
    const preset = (req.query.preset as string) || "square";
    const { width, height } = resolvePerchanceSize(preset as any);
    const model = (req.query.model as string) || "flux";
    const negative = (req.query.negative as string) || undefined;
    const seed = req.query.seed ? Number(req.query.seed) : undefined;

    const images = await perchanceGenerateImages(prompt, count, {
      width, height, seed, model, negativePrompt: negative, nologo: true,
    });
    res.json({
      success: true,
      prompt,
      count: images.length,
      preset,
      size: `${width}x${height}`,
      images: images.map((buffer, i) => ({
        index: i + 1,
        mime: "image/jpeg",
        data: buffer.toString("base64"),
        size: buffer.length,
      })),
    });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err?.message || "No se pudieron generar las imágenes" });
  }
});

// Lista los presets disponibles (útil para autocompletar en la UI)
router.get("/perchance/presets", requireApiKey(false, "perchance"), (_req: any, res: any) => {
  res.json({ success: true, presets: PERCHANCE_PRESETS });
});

export default router;

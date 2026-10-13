import { Router } from "express";
import { facebookDownload,getTikTokInfo,getTikTokProfile,instagramDownload,instagramDownloadMulti,searchTikTok,searchYoutube,tiktokDownload,youtubeAudio,youtubeVideo } from "../../services/mediaTools.js";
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
      { method: "GET", path: "/api/v1/dl/instagram?url=&key=", notes: "Devuelve el primer medio como binario (video/mp4 o image/jpeg). Para carrusel completo usá ?format=json" },
      { method: "GET", path: "/api/v1/dl/instagram?url=&key=&format=json", notes: "Devuelve JSON con todos los medios del carrusel + metadata" },
      { method: "GET", path: "/api/v1/dl/facebook?url=&key=", beta: true },
      { method: "GET", path: "/api/v1/dl/youtube?url=&key=", notes: "Acepta URL de YouTube o texto de búsqueda. Devuelve video (mp4). Usá &type=audio para MP3" },
      { method: "GET", path: "/api/v1/dl/youtube?q=texto&key=", notes: "Alias de búsqueda: si envías texto en vez de URL, busca en YouTube y descarga el primer resultado" },
      { method: "GET", path: "/api/v1/dl/tiktok?url=&key=", notes: "Video o primera foto. Usá &format=json para metadata" },
      { method: "GET", path: "/api/v1/tiktok/profile?user=&key=", notes: "Perfil público de un usuario" },
      { method: "GET", path: "/api/v1/tiktok/search?q=&key=", notes: "Búsqueda de videos" },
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
        success: true,
        url,
        count: items.length,
        items: items.map((it) => ({
          type: it.isVideo ? "video" : "image",
          mimetype: it.mimetype,
          filename: it.filename,
          data: it.buffer.toString("base64"),
          size: it.buffer.length,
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
    // Acepta `url` (URL de YouTube) o `q`/`query` (texto de búsqueda).
    // Si llega solo `url`, se usa tal cual o se busca si parece texto.
    // Si llega `q`, se busca en YouTube y se descarga el primer resultado.
    const input = (req.query.url as string) || (req.query.q as string) || (req.query.query as string) || "";
    if (!input) return res.status(400).json({ success: false, error: "Falta el parámetro url (o q para búsqueda)" });

    const wantAudio = (req.query.type as string)?.toLowerCase() === "audio";
    const wantJson = (req.query.format as string)?.toLowerCase() === "json";

    // Si quieren JSON, devolvemos metadata + URL resuelta en vez del binario.
    if (wantJson) {
      const resolvedUrl = await (await import("../../services/mediaTools.js")).resolveYoutubeInput(input);
      return res.json({
        success: true,
        requested: input,
        resolvedUrl,
        type: wantAudio ? "audio" : "video",
      });
    }

    const result = wantAudio ? await youtubeAudio(input) : await youtubeVideo(input);
    if (!result?.buffer) {
      return res.status(502).json({
        success: false,
        error: `No se pudo descargar de YouTube — revisa que el texto/URL sea válido o que el video exista. Entrada: ${input.slice(0, 80)}`,
      });
    }
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al descargar de YouTube" });
  }
});

router.get("/dl/tiktok", requireApiKey(false, "tiktok"), async (req: any, res: any) => {
  try {
    const url = req.query.url as string;
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });

    const wantJson = (req.query.format as string)?.toLowerCase() === "json";
    if (wantJson) {
      const info = await getTikTokInfo(url);
      return res.json({ success: true, requestedUrl: url, ...info });
    }

    const result = await tiktokDownload(url);
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar — todos los scrapers fallaron (revisa el log del servidor para ver cuál)" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (err: any) {
    // El error ya trae diagnóstico de qué scraper falló (tikwm | tobyg74 | local | faa).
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

// ─── Búsqueda pura de YouTube (sin descargar) ────────────────────────────────
// Útil si quieres mostrarle al usuario los resultados antes de descargar.
router.get("/youtube/search", requireApiKey(false, "youtube"), async (req: any, res: any) => {
  try {
    const q = (req.query.q || req.query.query || "") as string;
    if (!q) return res.status(400).json({ success: false, error: "Falta el parámetro q" });
    const url = await searchYoutube(q);
    if (!url) return res.status(404).json({ success: false, error: "No se encontraron resultados en YouTube" });
    res.json({ success: true, query: q, url });
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al buscar en YouTube" });
  }
});

export default router;

import { Router } from "express";
import { createSticker,facebookDownload,getTikTokInfo,getTikTokProfile,instagramDownload,instagramDownloadMulti,perchanceGenerateImage,perchanceGenerateImages,searchTikTok,tiktokDownload,youtubeAudio,youtubeVideo } from "../../services/mediaTools.js";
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
      { method: "GET", path: "/api/v1/dl/youtube?url=&key=", notes: "Video por defecto. Usá &type=audio para MP3" },
      { method: "GET", path: "/api/v1/dl/tiktok?url=&key=", notes: "Video o primera foto. Usá &format=json para metadata" },
      { method: "GET", path: "/api/v1/tiktok/profile?user=&key=", notes: "Perfil público de un usuario" },
      { method: "GET", path: "/api/v1/tiktok/search?q=&key=", notes: "Búsqueda de videos" },
      { method: "GET", path: "/api/v1/sticker?url=&key=", beta: true },
      { method: "GET", path: "/api/v1/ali?prompt=&key=", notes: "Genera una imagen con Ali · AI Image" },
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
    const url = req.query.url as string;
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });

    const wantAudio = (req.query.type as string)?.toLowerCase() === "audio";
    const result = wantAudio ? await youtubeAudio(url) : await youtubeVideo(url);
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar" });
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
    if (!result?.buffer) return res.status(502).json({ success: false, error: "No se pudo descargar" });
    res.set("Content-Type", result.mimetype);
    res.set("Content-Disposition", `inline; filename="${result.filename}"`);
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

router.get("/ali", requireApiKey(false, "ali"), async (req: any, res: any) => {
  try {
    const prompt = String(req.query.prompt || req.query.q || "").trim();
    if (!prompt) return res.status(400).json({ success: false, error: "Falta el parámetro prompt" });

    const negativePrompt = String(req.query.negative || "").trim();
    const requested = String(req.query.resolution || "768x768");
    const allowed = new Set(["512x512", "512x768", "768x512", "768x768"]);
    const resolution = (allowed.has(requested) ? requested : "768x768") as any;

    const requestedCount = Number(req.query.n || req.query.count || 1);
    const count = Math.max(1, Math.min(4, Math.floor(requestedCount) || 1));

    if (String(req.query.format || "").toLowerCase() === "json" || count > 1) {
      const images = await perchanceGenerateImages(prompt, {
        negativePrompt,
        resolution,
        count,
      });

      return res.json({
        success: true,
        prompt,
        count: images.length,
        images: images.map((buffer, index) => ({
          index: index + 1,
          mime: "image/jpeg",
          data: buffer.toString("base64"),
          size: buffer.length,
        })),
      });
    }

    const image = await perchanceGenerateImage(prompt, { negativePrompt, resolution });
    res.set("Content-Type", "image/jpeg");
    res.set("Content-Disposition", `inline; filename="ali_${Date.now()}.jpg"`);
    return res.send(image);
  } catch (err: any) {
    console.error("[API/ali]", err);
    return res.status(502).json({ success: false, error: err?.message || "No se pudo generar la imagen" });
  }
});
router.get("/sticker", requireApiKey(false, "sticker"), async (req: any, res: any) => {
  try {
    const url = req.query.url as string;
    if (!url) return res.status(400).json({ success: false, error: "Falta el parámetro url" });

    const imgRes = await fetch(url, {
      signal: AbortSignal.timeout(30000),
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!imgRes.ok) return res.status(502).json({ success: false, error: `No se pudo descargar la imagen (HTTP ${imgRes.status})` });
    const mime = imgRes.headers.get("content-type") || "image/png";
    if (!/^image\//i.test(mime)) {
      return res.status(400).json({ success: false, error: "La URL no apunta a una imagen válida" });
    }
    const buffer = Buffer.from(await imgRes.arrayBuffer());

    const pack = (req.query.pack as string) || "Asta Bot";
    const author = (req.query.author as string) || "Asta Bot";
    const sticker = await createSticker(buffer, mime, { pack, author });

    res.set("Content-Type", "image/webp");
    res.set("Content-Disposition", `inline; filename="sticker_${Date.now()}.webp"`);
    res.send(sticker);
  } catch (err: any) {
    res.status(502).json({ success: false, error: err.message || "Error al crear el sticker" });
  }
});

export default router;
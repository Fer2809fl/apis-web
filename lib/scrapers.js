const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

async function getJson(url, headers = {}) {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(25000),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("El scraper no devolvió JSON.");
  }
}

function absTikwm(url) {
  if (!url) return "";
  return String(url).startsWith("http") ? String(url) : `https://www.tikwm.com${url}`;
}

export function youtubeId(input) {
  try {
    const url = new URL(input);
    if (url.hostname.includes("youtu.be")) return url.pathname.slice(1, 12);
    if (url.searchParams.get("v")) return url.searchParams.get("v");
    const shorts = url.pathname.match(/\/shorts\/([\w-]{6,})/);
    if (shorts) return shorts[1];
  } catch {
    return "";
  }
  return "";
}

export async function youtubeScrape(input, type = "video") {
  const id = youtubeId(input);
  if (!id) throw new Error("Pega un enlace válido de YouTube.");
  const page = `https://www.youtube.com/watch?v=${id}`;
  const oembed = await getJson(`https://www.youtube.com/oembed?url=${encodeURIComponent(page)}&format=json`).catch(() => ({}));
  let downloadUrl = "";
  let source = "oembed";
  try {
    const piped = await getJson(`https://pipedapi.kavin.rocks/streams/${id}`);
    if (type === "audio") {
      downloadUrl = piped.audioStreams?.[0]?.url || "";
    } else {
      const mixed = (piped.videoStreams || []).find((s) => s.videoOnly === false);
      downloadUrl = mixed?.url || piped.videoStreams?.[0]?.url || "";
    }
    if (downloadUrl) source = "piped";
  } catch {
    downloadUrl = "";
  }
  return {
    id,
    title: oembed.title || "",
    author: oembed.author_name || "",
    thumbnail: oembed.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    type,
    downloadUrl,
    source,
    page,
  };
}

export async function tiktokScrape(url) {
  if (!/tiktok\.com/i.test(url)) throw new Error("Pega un enlace válido de TikTok.");
  const json = await getJson(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, {
    Referer: "https://www.tikwm.com/",
  });
  const data = json.data;
  if (!data) throw new Error(json.msg || "No se pudo leer ese TikTok.");
  const images = Array.isArray(data.images) ? data.images.map(absTikwm) : [];
  return {
    id: data.id || "",
    title: data.title || "",
    author: data.author?.nickname || data.author?.unique_id || "",
    username: data.author?.unique_id || "",
    cover: absTikwm(data.cover || data.origin_cover || ""),
    views: data.play_count || 0,
    likes: data.digg_count || 0,
    videoUrl: absTikwm(data.hdplay || data.play || data.wmplay || ""),
    images,
    audioUrl: absTikwm(data.music || ""),
    duration: data.duration || 0,
    source: "tikwm",
  };
}

export async function tiktokProfile(user) {
  const username = String(user || "").replace(/^@/, "").trim();
  if (!/^[A-Za-z0-9._]{2,24}$/.test(username)) throw new Error("Usuario de TikTok no válido.");
  const json = await getJson(`https://www.tikwm.com/api/user/info?unique_id=${encodeURIComponent(username)}`, {
    Referer: "https://www.tikwm.com/",
  });
  const userInfo = json.data?.user || json.data;
  if (!userInfo) throw new Error("No se encontró ese perfil.");
  return {
    username: userInfo.uniqueId || username,
    nickname: userInfo.nickname || "",
    signature: userInfo.signature || "",
    followers: userInfo.followerCount || userInfo.stats?.followerCount || 0,
    following: userInfo.followingCount || 0,
    videos: userInfo.videoCount || 0,
    avatar: userInfo.avatarLarger || userInfo.avatarMedium || "",
    source: "tikwm",
  };
}

export async function tiktokSearch(query) {
  const q = String(query || "").trim();
  if (q.length < 2) throw new Error("Escribe una búsqueda de al menos 2 letras.");
  const json = await getJson(`https://www.tikwm.com/api/feed/search?keywords=${encodeURIComponent(q)}&count=8`, {
    Referer: "https://www.tikwm.com/",
  });
  const list = json.data?.videos || json.data || [];
  return (Array.isArray(list) ? list : []).slice(0, 8).map((item) => ({
    id: item.video_id || item.id || "",
    title: item.title || "",
    author: item.author?.nickname || item.author?.unique_id || "",
    cover: absTikwm(item.cover || item.origin_cover || ""),
    url: item.play ? absTikwm(item.play) : "",
    page: item.video_id ? `https://www.tiktok.com/@${item.author?.unique_id || "user"}/video/${item.video_id}` : "",
  }));
}

export async function instagramScrape(url) {
  if (!/instagram\.com/i.test(url)) throw new Error("Pega un enlace válido de Instagram.");
  const json = await getJson(`https://api-faa.my.id/faa/instagram?url=${encodeURIComponent(url)}`);
  const result = json.result || json.data || json;
  const medias = result.medias || result.media || result.url || [];
  const items = Array.isArray(medias)
    ? medias.map((m) => ({ url: m.url || m, type: m.type || (/mp4/i.test(m.url || m) ? "video" : "image") })).filter((m) => m.url)
    : [{ url: result.hd || result.sd || result.url || "", type: "video" }].filter((m) => m.url);
  if (!items.length) throw new Error("No se pudo extraer el medio de Instagram.");
  return {
    title: result.title || result.caption || "",
    author: result.author || result.username || "",
    items,
    source: "faa",
  };
}

export async function facebookScrape(url) {
  if (!/facebook\.com|fb\.watch/i.test(url)) throw new Error("Pega un enlace válido de Facebook.");
  const json = await getJson(`https://api-faa.my.id/faa/facebook?url=${encodeURIComponent(url)}`);
  const result = json.result || json.data || {};
  const videoUrl = result.hd || result.sd || result.url || "";
  if (!videoUrl) throw new Error("No se encontró video en ese enlace.");
  return {
    title: result.title || "",
    videoUrl,
    thumbnail: result.thumbnail || result.thumb || "",
    source: "faa",
  };
}

export async function stickerFromUrl(url) {
  if (!/^https?:\/\//i.test(url)) throw new Error("Falta una URL de imagen.");
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error("No se pudo abrir la imagen.");
  const mime = res.headers.get("content-type") || "";
  if (!/^image\//i.test(mime)) throw new Error("La URL no apunta a una imagen.");
  return {
    sourceUrl: url,
    mime,
    note: "Imagen válida. El panel devuelve el medio listo para usarlo como sticker.",
  };
}

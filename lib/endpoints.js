export const ENDPOINTS = [
  { id:"instagram", label:"Instagram", method:"GET", path:"/api/v1/dl/instagram", params:["url"], description:"Scraper de un post o reel público. Devuelve título y URLs del medio.", example:"/api/v1/dl/instagram?url=https://www.instagram.com/reel/XXXX" },
  { id:"facebook", label:"Facebook", method:"GET", path:"/api/v1/dl/facebook", params:["url"], description:"Scraper de un video público de Facebook.", example:"/api/v1/dl/facebook?url=https://www.facebook.com/watch/?v=XXXX" },
  { id:"youtube", label:"YouTube", method:"GET", path:"/api/v1/dl/youtube", params:["url","type"], description:"Datos del video y enlace de video o audio. type=audio para audio.", example:"/api/v1/dl/youtube?url=https://www.youtube.com/watch?v=XXXX&type=video" },
  { id:"tiktok", label:"TikTok", method:"GET", path:"/api/v1/dl/tiktok", params:["url"], description:"Scraper de un video o foto de TikTok, con portada, autor y enlace.", example:"/api/v1/dl/tiktok?url=https://www.tiktok.com/@user/video/XXXX" },
  { id:"tiktok-profile", label:"TikTok perfil", method:"GET", path:"/api/v1/tiktok/profile", params:["user"], description:"Perfil público de TikTok.", example:"/api/v1/tiktok/profile?user=usuario" },
  { id:"tiktok-search", label:"TikTok búsqueda", method:"GET", path:"/api/v1/tiktok/search", params:["q"], description:"Busca videos públicos de TikTok.", example:"/api/v1/tiktok/search?q=gatos" },
  { id:"sticker", label:"Sticker", method:"GET", path:"/api/v1/sticker", params:["url"], description:"Comprueba una imagen pública para usarla como sticker.", example:"/api/v1/sticker?url=https://ejemplo.com/imagen.png" }
];

export const FREE_DAILY_LIMIT = 35;
export const FREE_MAX_KEYS = 1;

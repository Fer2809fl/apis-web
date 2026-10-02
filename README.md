# Asta APIs Web

Panel de APIs con registro, inicio de sesión y los scrapers de medios que usaba Asta (Instagram, Facebook, YouTube, TikTok y sticker).

La key se envía con el header `x-api-key` o con `?key=`.

## Probar en local

```bash
npm install
npm run dev
```

Abre http://localhost:3000, crea una cuenta y genera una key.

## Ejemplo

```bash
curl -H "x-api-key: TU_KEY" "https://TU-DOMINIO.vercel.app/api/v1/dl/tiktok?url=ENLACE"
```

## Vercel

1. Sube esta carpeta a GitHub, sin `node_modules`.
2. Impórtala en Vercel como proyecto Next.js.
3. Conecta una base Neon y agrega `AUTH_SECRET`.
4. Vuelve a desplegar.

Sin Postgres en Vercel las cuentas no se guardan.

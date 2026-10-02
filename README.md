# Asta APIs Web

Panel de APIs con registro, inicio de sesión y los scrapers de medios que usaba Asta (Instagram, Facebook, YouTube, TikTok y sticker).

La página pública no muestra las APIs. La documentación solo se abre con sesión.

Registro con correo, Google o GitHub. En Vercel hacen falta `DATABASE_URL`, `AUTH_SECRET` y, para los botones sociales:

- `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`, callback `/api/auth/google/callback`
- `GITHUB_CLIENT_ID` y `GITHUB_CLIENT_SECRET`, callback `/api/auth/github/callback`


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

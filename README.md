# Asta Web (Render)

Toda la web de Asta Bot: login, dashboard, sub-bots, comandos, flujos, chat, perfil, noticias, minecraft, admin y API pública `/api/v1`.
El bot corre aparte y se conecta aquí por Socket.IO (`/bot`).

## Subir a Render
1. Sube esta carpeta a GitHub (`.env`, `node_modules` y `database/` ya están ignorados).
2. Render → New → Web Service → Build `npm install`, Start `npm start`, Health Check `/health` (o usa `render.yaml`).
3. Variables (ver `.env.example`). Imprescindibles: `BASE_URL`, `SESSION_SECRET`, `BOT_API_KEY`, `DATABASE_URL`, `OLD_HOSTS`.
4. Cambia en Google/GitHub los callbacks a `BASE_URL/auth/.../callback` y agrega el dominio nuevo a reCAPTCHA.

## Base de datos (importante)
La web usa SQLite en memoria con una copia completa en PostgreSQL (`DATABASE_URL`: Neon, Supabase o Render Postgres).
Para traer tus datos actuales, con el `database/web.db` del servidor viejo:
```bash
npm install
DATABASE_URL="postgresql://..." node scripts/import-db.mjs ruta/a/web.db
```
Hazlo ANTES del primer arranque en Render (si no, empieza con una base vacía).
Es una sola instancia: no escales a 2+ instancias (se pisarían las copias).

## Limitaciones del plan gratis de Render
- Se duerme tras 15 min sin visitas (el bot la despierta con un ping cada 10 min).
- Los archivos subidos (fotos de perfil, noticias, minecraft en `src/web/public/uploads`) se borran en cada deploy.
  Solución: Disk de Render + montarlo en `src/web/public/uploads`, o almacenamiento externo.

## Dominio viejo
`OLD_HOSTS` (por defecto `astabot.hidenplay.net`): si ese dominio llega a Render, redirige a `BASE_URL`.
Normalmente el dominio viejo sigue en el servidor del bot, que hace la redirección.

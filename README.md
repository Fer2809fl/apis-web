# Asta Web (Render)

Toda la web de Asta Bot: login, dashboard, sub-bots, comandos, flujos, chat, perfil, noticias, minecraft, admin y API pública `/api/v1`.
El bot corre aparte y se conecta aquí por Socket.IO (`/bot`).

## Subir a Render
1. Sube esta carpeta a GitHub (`.env`, `node_modules` y `database/` ya están ignorados).
2. Render → New → Web Service → Build `npm install`, Start `npm start`, Health Check `/health` (o usa `render.yaml`).
3. Variables (ver `.env.example`). Imprescindibles: `BASE_URL`, `SESSION_SECRET`, `BOT_API_KEY`, `DATABASE_URL`, `OLD_HOSTS`.
4. Cambia en Google/GitHub los callbacks a `BASE_URL/auth/.../callback` y agrega el dominio nuevo a reCAPTCHA.

## Base de datos (importante)
La web trabaja con SQLite en memoria y guarda una copia completa en PostgreSQL (`DATABASE_URL`: Neon, Supabase o Render Postgres).
- **`DATABASE_URL` debe ser tu cadena real.** Si queda el valor de ejemplo o Postgres no responde, la web NO arranca con una base vacía: avisa en el log y no toca tus datos.
- Los cambios se guardan en ~1,5 s; registro, sub-bots, comandos y API keys esperan la confirmación de Postgres.
- Copia de seguridad automática cada hora (12 últimas) en `asta_snapshot_history`.
- Los archivos subidos (`public/uploads`: avatares, fotos de sub-bots, noticias, minecraft) también se guardan en Postgres (`asta_uploads`) y se restauran solos tras cada deploy. Máx. 40 MB por archivo.
- `GET /health` muestra `db`, `dbReady`, `lastSave` y `dbError`.
- Si tu Postgres no usa SSL: `DATABASE_SSL=false`.

Para traer los datos del servidor viejo (`database/web.db`), ANTES del primer arranque:
```bash
npm install
DATABASE_URL="postgresql://..." node scripts/import-db.mjs ruta/a/web.db
```
Es una sola instancia: no escales a 2+ instancias (se pisarían las copias).

## Limitaciones del plan gratis de Render
- Se duerme tras 15 min sin visitas (el bot la despierta con un ping cada 10 min).
- Los archivos subidos se borran del disco en cada deploy, pero se restauran desde PostgreSQL al arrancar (ver arriba).

## Dominio viejo
`OLD_HOSTS` (por defecto `astabot.hidenplay.net`): si ese dominio llega a Render, redirige a `BASE_URL`.
Normalmente el dominio viejo sigue en el servidor del bot, que hace la redirección.

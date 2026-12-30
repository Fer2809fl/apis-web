# Asta Web (Render)

Toda la web de Asta Bot: login, dashboard, sub-bots, comandos, flujos, chat, perfil, noticias, minecraft, admin y API pública `/api/v1`.
El bot corre aparte y se conecta aquí por Socket.IO (`/bot`).

## Subir a Render
1. Sube esta carpeta a GitHub (`.env`, `node_modules` y `database/` ya están ignorados).
2. Render → New → Web Service → Build `npm install`, Start `npm start`, Health Check `/health` (o usa `render.yaml`).
3. Variables (ver `.env.example`). Imprescindibles: `BASE_URL`, `SESSION_SECRET`, `BOT_API_KEY`, `DATABASE_URL`, `OLD_HOSTS`.
4. Cambia en Google/GitHub los callbacks a `BASE_URL/auth/.../callback` y agrega el dominio nuevo a reCAPTCHA.

## Base de datos y Supabase (importante)
La web trabaja con SQLite en memoria y guarda una copia completa en PostgreSQL (`DATABASE_URL`: Supabase, Neon o Render Postgres). Para Supabase, en **Project → Connect → Session pooler**, copia la cadena PostgreSQL completa y colócala como variable `DATABASE_URL` en Render. La cadena del pooler normalmente usa un host `*.pooler.supabase.com`, puerto `5432` y un usuario con formato `postgres.<project-ref>`; usa exactamente los datos que muestra tu panel. No uses la clave `anon` ni la `service_role` como contraseña de PostgreSQL: aquí se necesita la contraseña de la base de datos.

La contraseña debe ser la contraseña actual de Database Settings. Si contiene caracteres especiales, la aplicación los normaliza. En producción, si `DATABASE_URL` falta o contiene un valor de ejemplo, el servidor ahora falla al iniciar en vez de arrancar en modo local y arriesgar los datos.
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

## Integración privada con Asta-web

Configura `ASTA_WEB_BRIDGE_SECRET` como secreto de entorno con un valor aleatorio de al menos 32 caracteres. Debe coincidir exactamente con el secreto configurado en el Worker de Asta-web. La ruta `/api/asta-bridge/*` no acepta solicitudes sin ese encabezado secreto y opera sobre la base SQLite ya persistida en `asta_snapshot`; no crea una base paralela de contraseñas. No publiques el secreto ni lo agregues a Git.

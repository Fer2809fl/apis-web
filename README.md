# Asta APIs Web

Panel de APIs separado del bot. Incluye registro, inicio de sesión, keys y endpoints públicos. Está listo para subirlo a GitHub y desplegarlo en Vercel.

## Qué incluye

- Registro con usuario, correo y contraseña cifrada
- Inicio de sesión con cookie httpOnly
- Cerrar sesión y cambiar contraseña
- Crear, ver, regenerar y borrar API keys
- Límite diario por endpoint (plan free: 35; el primer usuario queda admin)
- Endpoints públicos en `/api/v1/...` con header `x-api-key`

## Probar en tu computadora

```bash
npm install
npm run dev
```

Abre http://localhost:3000, crea una cuenta y entra al panel.

En local las cuentas se guardan en `data/db.json`. Ese archivo no se sube a GitHub.

## Subir a GitHub y Vercel

1. Crea un repositorio vacío en GitHub.
2. Sube esta carpeta (sin `node_modules` ni `.next`).
3. En Vercel: Add New → Project → importa el repo.
4. Framework: Next.js. Deploy.
5. Para que el registro quede guardado en producción:
   - Vercel → Storage → Create Database → Neon (Postgres).
   - Conecta la base al proyecto. Vercel agrega `DATABASE_URL` o `POSTGRES_URL`.
   - En Settings → Environment Variables agrega `AUTH_SECRET` con una clave larga aleatoria.
   - Redeploy.

La primera visita crea las tablas sola. La primera cuenta que se registre queda como admin.

## Usar una API

```bash
curl -H "x-api-key: TU_KEY" "https://TU-DOMINIO.vercel.app/api/v1/quote"
```

También vale `?key=TU_KEY`.

Endpoints: `status`, `quote`, `weather`, `crypto`, `country`, `github`, `hash`, `time`.

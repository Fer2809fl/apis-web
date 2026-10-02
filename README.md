# Asta APIs Web

Panel de APIs de Asta construido con **Next.js**. Incluye autenticación, cuentas, API Keys, límites de uso y endpoints para consultar medios públicos.

> **Uso responsable:** utiliza las APIs únicamente con contenido público y con autorización cuando sea necesario.

## Funciones
- 🔐 Registro e inicio de sesión con sesión mediante cookie HTTP-only.
- 🔑 Creación, copia, regeneración y eliminación de API Keys.
- 📊 Contador de uso por endpoint y día.
- 🆓 Plan free: 1 API Key y 35 solicitudes diarias por endpoint.
- 👑 Rol `admin` sin límite diario.
- 🗄️ Almacenamiento local y Postgres/Neon en Vercel.
- 🌐 Instagram, Facebook, YouTube, TikTok y validación de imágenes.
- 📖 Documentación integrada en `/docs`.
- ☁️ Compatible con Vercel.

## Estructura
```text
app/
├─ api/auth/       # login, registro, OAuth y sesión
├─ api/keys/       # gestión de API Keys
├─ api/v1/         # API autenticada
├─ dashboard/      # panel de usuario
├─ docs/           # documentación
├─ login/
└─ register/
lib/
├─ auth.js         # sesiones y contraseñas
├─ endpoints.js    # catálogo y límites
├─ guard.js        # API Key + rate limit
├─ oauth.js        # OAuth Google/GitHub
├─ scrapers.js     # fuentes públicas
└─ store.js        # almacenamiento
```

## Instalación
Requiere Node.js 18 o superior.
```bash
npm install
npm run dev
```
Abre `http://localhost:3000`.

## Variables de entorno
Copia `.env.example` a `.env.local`.
```env
AUTH_SECRET=una-clave-larga-y-aleatoria
DATABASE_URL=
APP_URL=http://localhost:3000
NEXT_PUBLIC_APP_URL=http://localhost:3000
```
Google y GitHub son opcionales. Sus callbacks son `/api/auth/google/callback` y `/api/auth/github/callback`.

**No subas secretos reales a GitHub.**

## Vercel
1. Importa `Fer2809fl/apis-web` como proyecto Next.js.
2. Configura `AUTH_SECRET`.
3. Conecta Neon/Postgres y configura `DATABASE_URL`.
4. Configura OAuth si lo necesitas.
5. Despliega.

En Vercel se necesita Postgres para conservar cuentas, keys y estadísticas entre ejecuciones.

## Autenticación
Usa el header:
```http
x-api-key: asta_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```
También se acepta `?key=...`, pero el header es preferible.

## Ejemplo
```bash
curl -H "x-api-key: TU_KEY" "https://TU-DOMINIO.vercel.app/api/v1/dl/tiktok?url=ENLACE"
```

Respuesta general:
```json
{
  "success": true,
  "data": {},
  "meta": { "endpoint": "tiktok", "used": 1, "limit": 35, "remaining": 34 }
}
```

## Endpoints
| Endpoint | Método | Parámetros |
|---|---|---|
| `/api/v1/dl/instagram` | GET | `url` |
| `/api/v1/dl/facebook` | GET | `url` |
| `/api/v1/dl/youtube` | GET | `url`, `type` |
| `/api/v1/dl/tiktok` | GET | `url` |
| `/api/v1/tiktok/profile` | GET | `user` |
| `/api/v1/tiktok/search` | GET | `q` |
| `/api/v1/sticker` | GET | `url` |
| `/api/v1/me` | GET | ninguno |

Consulta ejemplos completos en `/docs`.

## Health check
`GET /api/health` devuelve el estado básico y el modo de almacenamiento.

## Desarrollo
```bash
npm run dev
npm run build
npm start
```

## Licencia
MIT. Consulta `LICENSE`.
# Asta Web → Cloudflare Workers Free: plan de migración

Estado: **plan y auditoría; no desplegar todavía**.

Rama: `cloudflare-free-migration`  
Base: `main`  
Objetivo: migrar Asta Web sin sustituir ni borrar la implementación actual hasta que exista paridad funcional y una copia de seguridad verificada.

## 1. Resultado de la auditoría del código actual

El repositorio no es un sitio estático. Es una aplicación Node.js/Express con:

- Entrada `src/index.ts` → `startWebServer()`.
- Servidor HTTP creado con `node:http` y `listen()` en `src/web/server.ts`.
- Vistas EJS cargadas desde disco con `app.set("views", ...)`.
- Sesiones `express-session` y Passport (local, Google y GitHub).
- Socket.IO en `src/web/socket.ts`, incluido el puente con el bot.
- Persistencia principal `sql.js` en memoria y copia binaria SQLite en PostgreSQL (`asta_snapshot`, `asta_snapshot_history`).
- Archivos locales en `src/web/public/uploads`, sincronizados con `asta_uploads` en PostgreSQL.
- Middleware y rutas Express, carga de archivos y dependencias de Node.

Por eso `npx wrangler deploy` no puede desplegar la aplicación actual: no existe un Worker entrypoint ni una configuración Wrangler. Agregar únicamente `assets.directory` no convierte Express en un Worker.

## 2. Arquitectura objetivo sin cuota de Workers Paid

| Responsabilidad | Servicio objetivo | Motivo |
|---|---|---|
| HTML/CSS/JS e imágenes públicas | Workers Static Assets | Sirve archivos desde la red de Cloudflare |
| API y servidor HTTP | Workers (TypeScript) | Reemplaza Express y `node:http` |
| Datos de usuarios, API keys, subbots, comandos y demás | PostgreSQL existente mediante Hyperdrive | Evita mover o borrar la base externa |
| Sesiones | Tabla persistente en PostgreSQL mediante Hyperdrive | No depender de memoria local del isolate |
| Archivos subidos | R2 | Sustituye `fs`/disco local y mantiene las mismas rutas públicas |
| Chat, notificaciones, eventos del panel y puente realtime | Durable Objects + WebSocket estándar | Reemplaza Socket.IO; el cliente web y el bot también deben adaptarse |
| OAuth Google/GitHub | Flujos OAuth implementados con `fetch` y estado/PKCE | Sustituye Passport strategies incompatibles con el servidor Workers |

**Base de datos:** se conserva el PostgreSQL que ya usa el proyecto. Actualmente PostgreSQL guarda una copia binaria de sql.js, no todas las tablas de la aplicación como tablas PostgreSQL normales. Por ello, antes de cambiar el acceso de datos hay que extraer el snapshot SQLite, respaldarlo y migrar sus tablas/filas a un esquema relacional PostgreSQL. Se conservan las tablas de snapshot y sus backups hasta aprobar la migración.

**No migrar a D1 automáticamente.** D1 es una alternativa, pero obligaría a adaptar el esquema y SQL, además de trasladar datos. Para esta migración, Hyperdrive + el PostgreSQL actual reduce el riesgo de pérdida y permite conservar el proveedor de base de datos.

## 3. Bloqueos técnicos que requieren trabajo real

1. **Express y Node HTTP:** reemplazar el arranque `createServer/listen` y migrar cada middleware/ruta a handlers de Workers. No se debe envolver el servidor Node actual y asumir que funciona.
2. **EJS:** compilar/transformar las plantillas para renderizado compatible con Workers; eliminar lecturas dinámicas de plantillas desde `fs`.
3. **Base de datos:** sustituir `sql.js` y el snapshot completo por consultas PostgreSQL a través de Hyperdrive. Revisar SQL SQLite (`?`, `INSERT OR REPLACE`, funciones y tipos) y traducirlo con pruebas.
4. **Sesiones y autenticación:** reimplementar almacenamiento persistente, cookies seguras, CSRF/state OAuth, login local y callbacks Google/GitHub. No invalidar sesiones actuales antes del corte.
5. **Socket.IO:** Durable Objects exponen WebSocket estándar, no el protocolo Socket.IO. Actualizar el cliente del dashboard y el protocolo del bot/bridge; mantener eventos equivalentes y reconexión.
6. **Archivos:** sustituir `multer.diskStorage`, `express-fileupload`, `fs` y `uploadsStore.ts` por operaciones R2. Conservar las URLs públicas actuales mediante una ruta de compatibilidad.
7. **Dependencias:** revisar módulos que requieren filesystem, sockets TCP, procesos hijos o binarios nativos. Los módulos que dependan de `ffmpeg-static`, `child_process` o APIs Node no disponibles deben rediseñarse o ejecutarse en un servicio externo compatible; no se deben incluir a ciegas en el bundle Worker.
8. **Tareas periódicas:** reemplazar `setInterval` de proceso por Cron Triggers/Queues o tareas bajo demanda, según cada función.

## 4. Límites del plan gratuito que hay que vigilar

Los límites publicados pueden cambiar. Al preparar el despliegue, confirmar los valores vigentes en el Dashboard:

- Workers Free: 100.000 solicitudes al día y 10 ms de CPU por invocación HTTP.
- Hyperdrive Free: 100.000 consultas de base de datos al día.
- R2 Standard: cuota gratuita mensual publicada de 10 GB almacenados, 1 millón de operaciones Class A y 10 millones Class B.
- Durable Objects: disponibles en Free con almacenamiento SQLite; existen cuotas diarias de solicitudes, duración, lecturas y escrituras.
- D1: disponible en Free, pero no es la base elegida en esta migración.

Al superar límites gratuitos, las operaciones pueden fallar hasta el reinicio de la cuota. No prometer disponibilidad ilimitada ni uso ilimitado.

## 5. Orden seguro de migración

### Fase 0 — congelar y respaldar
- No tocar `main` ni el despliegue que hoy funciona.
- Exportar el snapshot SQLite actual desde PostgreSQL y generar checksum.
- Exportar `asta_snapshot_history`, `asta_uploads`, usuarios, sesiones, API keys y archivos.
- Guardar copia cifrada fuera del repositorio. Nunca subir `.env`, claves, contraseñas ni dumps con datos personales a GitHub.

### Fase 1 — normalizar la persistencia
- Crear un script de exportación de solo lectura que obtenga el snapshot y lo abra localmente con sql.js.
- Inventariar tablas, índices, filas y tamaño; comparar conteos antes/después.
- Crear esquema PostgreSQL relacional y un importador repetible/idempotente.
- Mantener intactos snapshot y backups; validar contraseñas (hashes sin re-hashear), IDs, relaciones, API keys y timestamps.

### Fase 2 — capa de datos compatible
- Implementar repositorios PostgreSQL con Hyperdrive.
- Migrar función por función de `src/web/db/database.ts`.
- Probar transacciones, concurrencia, lecturas posteriores a escrituras, sesiones y consultas de APIs.
- No eliminar la capa SQLite hasta superar todas las pruebas.

### Fase 3 — interfaz y APIs
- Migrar rutas por grupos, manteniendo exactamente métodos, paths, códigos HTTP, JSON y permisos.
- Compilar vistas y servir assets.
- Añadir compatibilidad de cookies, CSRF, OAuth, cargas y descargas.

### Fase 4 — realtime y almacenamiento
- Crear Durable Object para salas/usuarios y puente de eventos.
- Actualizar el cliente Socket.IO del panel y el bot para WebSocket estándar.
- Copiar archivos PostgreSQL → R2 conservando path, MIME, tamaño y checksum.
- Mantener las URLs `/uploads/...` mediante proxy/handler.

### Fase 5 — pruebas y corte
- Pruebas automatizadas de login/registro/OAuth, panel, subbots, comandos, flujos, APIs, perfil, noticias, administración, Minecraft, archivos y conexión del bot.
- Comparar respuestas y conteos de datos con la versión anterior.
- Desplegar primero en URL de prueba y probar con una cuenta de prueba.
- Cambiar DNS/dominio solo después de aprobación manual.
- Mantener la versión anterior y el snapshot para rollback. No borrar tablas ni backups durante el periodo de validación.

## 6. Criterios para declarar la migración lista

- [ ] El Worker compila y despliega en cuenta Free.
- [ ] Ninguna ruta requerida devuelve 404/500 inesperado.
- [ ] Login local, Google y GitHub funcionan; contraseñas existentes siguen válidas.
- [ ] Usuarios, API keys, subbots y demás registros coinciden con el origen.
- [ ] Los archivos mantienen sus rutas y checksums.
- [ ] El panel y el bot intercambian todos los eventos realtime requeridos.
- [ ] No hay dependencia de filesystem local ni de procesos persistentes en Workers.
- [ ] Límites y consumo Free están monitorizados.
- [ ] Rollback probado antes del cambio de dominio.

## 7. Regla de seguridad de datos

Este documento no ejecuta migraciones ni modifica recursos de Cloudflare. No se deben pegar secretos en issues, commits, chats ni archivos versionados. La migración de datos se realizará con credenciales locales/secretos de Cloudflare y comandos de exportación/importación explícitos, después de verificar una copia de seguridad restaurable.

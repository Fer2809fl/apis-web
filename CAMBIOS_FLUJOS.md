# Actualización del sistema de flujos (web)

Fecha: 2026-10-15

## Archivos modificados (obligatorios)

1. `src/web/views/flows/editor.ejs`
2. `src/web/public/css/flow-editor.css`
3. `src/web/routes/flows.ts`
4. `src/services/botServices.ts`

## Qué incluye

### Tutorial interactivo
- Asistente virtual "Asta" con panel tipo video
- Controles: pausar, repetir, anterior, siguiente, saltar
- Demos reales en el lienzo: .hola, .premio, .vip, bienvenida, .espera
- Se abre con el botón **?** del zoom

### Alcance del flujo
- Opciones: Ambos / Solo Grupos / Solo Privados
- Sin restricciones Premium ni Solo Dueño
- Se guarda `scope` en el JSON del flujo
- El plugin generado respeta el alcance

### Economía
- Cantidades de dinero limitadas de **100 a 3000**

### Conexiones
- Botón 🔗 en cada bloque (estilo oscuro del editor)
- Pulsar 🔗 del origen y luego el bloque destino
- Estado verde mientras conectas

## Cómo aplicar

Copia los 4 archivos sobre tu proyecto en las mismas rutas, o descomprime este zip completo.

Luego fuerza recarga en el navegador (Ctrl+F5) para limpiar CSS/JS en caché.

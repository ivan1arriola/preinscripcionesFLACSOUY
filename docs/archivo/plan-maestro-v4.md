# Plan maestro: panel admin, configuración en UI, seguridad, calidad y documentación

> Plan vigente del proyecto. Se actualiza junto con [docs/plans/bitacora.md](./bitacora.md) en el mismo commit de cada incremento.

Versión 4 (2026-12-03). Parte de la versión 3 e incorpora la revisión del plan contra el código y las decisiones de Iván de esa fecha: sin importación automática de ajustes, WordPress fuera del panel, sin tablero de analítica, sin TanStack Query, sin meta de cobertura del 90 % y errores del formulario público antes que el panel. El detalle de las épicas cerradas está en la [bitácora](./bitacora.md) y en la historia de este archivo.

## 1. Contexto
- Cerradas: E0, E1, E2, E3, E5 funcional (PRs #41–#44; contracción E5.4 implementada en `chore/e5-4-drop-admin-users`, pendiente de PR, CI PG16 y merge a `main`) y E7a (completa). En E4, el incremento 1 (PR #45, `3c9205f`).
- `main` está protegida, con 6 puertas de CI. La cobertura se mide y el CI impide que baje.
- Pendiente: E7b (resto del portal y wizard), el rediseño del panel, Meta, GA4 y retención en el panel, rendimiento, documentación y cierre.
- Producción: un solo contenedor de API (`postgres`, `api`, `web` en `deploy/docker-compose.production.yml`), PostgreSQL 16, Node 24.

## 2. Decisiones cerradas

**Del usuario (no se discuten, solo el cómo):** configuración de Meta, GA4 y retención editable por UI (WordPress queda en el entorno, 2026-12-03); administradores por UI con `ADMIN_ALLOWED_EMAILS` solo como bootstrap; `ADMIN_SESSION_TTL_MINUTES` obsoleta; SES fuera; reCAPTCHA y Telegram independientes de WordPress y plugin de WordPress sin tocar; ningún correo real versionado; documentación pensada para quien desarrolla; dependencias a la última versión (un mayor por commit); wouter como router; Radix y lucide-react; metodología de épicas e incrementos; trabajo pasable entre Claude, Codex y Antigravity. El 2026-12-03 Iván retiró la meta de cobertura del 90 %, el tablero de analítica y TanStack Query.

**Mías (cerradas salvo que el usuario diga otra cosa):**

| Tema | Decisión |
|---|---|
| Migraciones | **Se mantiene el runner actual** (`migrate.ts`, lista explícita e idempotente, corre al arrancar). Una migración `031` aditiva con `IF NOT EXISTS`. Sin `Migrator` de Kysely (su `FileMigrationProvider` cargaría `014_smtp_email_settings.test.js` desde `dist/` y fallaría en producción) y sin `pg_advisory_lock` a mano (una sola réplica). Si una migración lanza, la API **sale con error** en lugar de seguir como hoy (`main.ts:196-200`). |
| Comandos en producción | Los scripts usan `tsx` (devDependency, no existe en la imagen de producción). Todo comando de operador corre con `docker compose run --rm api node apps/api/dist/...`. |
| Administradores | `admin_users` **nunca se usó para autorizar** (solo existía en la migración 006 y `schema.ts`; la autorización es `getAllowedAdminEmails()`). Tabla nueva `admin_allowed_emails` (`email` en minúsculas como clave, `added_by`, `added_at`). La 006 deja de sembrar `admin_users` (el correo real salió del repo en E5). **La contracción de `admin_users` quedó implementada en E5.4** (`032_drop_admin_users.ts`, marcada `// @migration-contraction`, retirando la creación en `006` y eliminando `AdminUsersTable` y `admin_users` de `schema.ts`). Autorización = entorno ∪ tabla. Los correos del entorno son fijos e irremovibles. Nadie puede quitarse a sí mismo. Al quitar a alguien se borran su membresía y sus sesiones en una transacción (columna `email` de `admin_sessions`; también en `MemoryAdminSessionStore`) y la autorización se revalida en el middleware y en `/me`. **Sin comando `admin:add`**: la recuperación es editar `ADMIN_ALLOWED_EMAILS` y reiniciar. **El estado del login OAuth queda en memoria** (una sola réplica; un reinicio a mitad de un login solo obliga a repetirlo). |
| Sin `ADMIN_ALLOWED_EMAILS` | El compose de producción la exige (`:?`), así que el deploy aborta con un mensaje claro. Si en ejecución la lista queda vacía, la API arranca, registra el error y rechaza el login admin; el formulario público sigue funcionando. |
| Sesión admin | Constante de 12 h, deslizante como hoy. Antes de retirar la variable, confirmar que producción no la usa con otro valor. |
| Cifrado de ajustes | Solo los **secretos** (token de Meta CAPI y `GA4_API_SECRET`, secreto de Measurement Protocol) van cifrados con `EncryptedSettingsService`, con lectura estricta y `PUT` con 503 si falta `APP_SETTINGS_ENCRYPTION_KEY`. Los no secretos (Pixel ID, GA4 ID, días de retención) van en claro en `system_settings`. Los secretos son de solo escritura: la API devuelve "configurado sí/no". Validar Pixel ID (dígitos) y GA4 (`^G-[A-Z0-9]+$`). |
| WordPress | `WORDPRESS_URL` y `WORDPRESS_CATALOG_TOKEN` quedan en el entorno; el panel solo muestra su estado (2026-12-03). Un error al editarlos dejaría sin ofertas al formulario público. |
| Sweeper | Solo lectura en la UI; activarlo sigue el checklist de `docs/operacion-envios.md` (`sweep:once --dry-run`). |
| Retención | Un helper único con el valor de la UI. **Incidentes y archivos:** de 7 a 30 días; aplica a vencimientos nuevos y los existentes conservan el suyo. **Notificaciones:** de 30 a 365 días; es **retroactiva**, porque la purga calcula el corte al ejecutarse (`purge-notification-personal-data.ts`): al bajar el valor se borran en la corrida siguiente datos ya guardados, y subirlo no recupera lo borrado. La API rechaza con 400 lo que no sea un entero dentro del rango; el panel pide confirmación al bajar el de notificaciones. Hay **dos** retenciones: 7 días fijos para incidentes y archivos (hoy en `submission-routes.ts:437,445,511,519,552,584`, `sweep-abandoned-submissions.ts:65,94`, `sheets-task-executor.ts:109`, `postgres-submission-repository.ts:272,359`, `postgres-submission-recovery-repository.ts:61`, `in-memory-submission-recovery-repository.ts:15`, `in-memory-submission-repository.ts:84` (defaults `retentionDays = 7`), `temporary-file-storage.ts:35,311,356`) y `NOTIFICATION_PAYLOAD_RETENTION_DAYS` (90 días, `purge-notification-personal-data.ts:3-8`). **La UI edita las dos** (decidido por el usuario): dos campos en "Sistema e integraciones". |
| Cuándo entra en vigor un ajuste | Se lee de la base al usarse, **sin caché** (2026-12-03: unas 140 consultas por minuto en reposo y un descifrado barato no la justifican). `/api/config` se pide en cada carga; una pestaña abierta conserva el píxel anterior hasta recargar. Los valores se cargan **a mano en el panel**; no hay importación automática desde el entorno (reemplaza la decisión del 2026-11-26). Ver E6. |
| SES | Se quitan `@aws-sdk/client-sesv2` y `SETTING_SES_*`. Se **conservan** los tests de regresión sobre claves `ses_*` heredadas (con literales). Revisar el host SMTP sembrado por la migración 014, que apunta a AWS. |
| Subidas | Se arregla el PATCH: validar `uploadId`, sesión, rango y tamaño antes de leer el cuerpo, responder 413 en lugar de `req.destroy()`, límite por IP también en PATCH y tope global de bytes reanudables. **Sin ticket firmado con reCAPTCHA** (no se agrega al guard por archivo). |
| `GET /api/targets/:id` | Se mantiene la revalidación contra WordPress, pero con caché de 10 a 15 s y límite de frecuencia; nunca `stale` sin tope. |
| Envío con archivos sin sesión | Validar al inicio del handler: hoy guarda el envío y dispara Meta CAPI antes de rechazar (`submission-routes.ts:218,355-395`). |
| Deploy y rollback | Se diseña antes de endurecer el arranque: comprobar `/api/health`, mostrar los registros del contenedor ante fallo, y rollback manual documentado con el SHA previo de `last-deploy`, volviendo a apuntar `current` y `up -d`. La base **no** se restaura automáticamente. El entrypoint de la API pasa a `exit 1` solo tras verificar los permisos reales de `.secrets/` en el servidor. |
| CSP | `Content-Security-Policy-Report-Only` primero, con verificación real en navegador (reCAPTCHA, Meta, GA4, `blob:`/`data:`, worker de pdf.js, SVG de `form.css:124`). |
| Valores por defecto | Quitar la contraseña y el correo literales de `docker-compose.yml` exige actualizar a la vez `.github/workflows/ci.yml:70` y `playwright.config.ts:20-25` (arranca la API sin `DATABASE_URL`, apoyándose en `kysely.ts:10-13`). |
| PostgreSQL de pruebas | **Versión 16**, la misma que producción (hoy CI usa 17). |
| CI | Agregar `pnpm build`, `pnpm e2e` y `pnpm audit` antes de los saltos de versión mayores: hoy un fallo de compilación con TypeScript 7 o Vite 8 pasaría desapercibido. |
| Login admin en e2e | Playwright siembra una sesión en la base y fija la cookie; sin código de prueba en la aplicación. |
| Guarda de correos | Regex sobre direcciones (`[A-Za-z0-9._%+-]+@flacso\.edu\.uy`), no sobre el dominio, con lista corta de excepciones (correo público de contacto). |
| Diseño del panel | Marca FLACSO (`#073f8c`, `#fdd223`); `#175cd3` se retira. Ajustes como filas etiqueta + control separadas por líneas, tablas para datos, sin sombras salvo en diálogos. Menú lateral en escritorio y cajón en móvil; **sin puntos de estado vivos** en la primera entrega. |
| Estado general | `GET /api/admin/settings/overview` con **solo contadores de la base**; sin comprobaciones externas en la primera entrega. |
| Analítica | Sin tablero (2026-12-03). Quedan la descarga CSV y la API de exportación ([API-EXPORT.md](../API-EXPORT.md)). |
| Cobertura | El CI exige **no bajar** de la línea base (candado en `vitest.config.ts` y `vite.config.ts`). Sin meta final del 90 % (2026-12-03): cada cambio lleva sus pruebas. |
| Documentación | Mínima y útil: README actualizado, `primeros-pasos`, `variables-de-entorno`, una página del panel y el flujo de una preinscripción. Un solo archivo de plan en el repo (este) y un `AGENTS.md` corto con `CLAUDE.md` de una línea. Sin 14 archivos, sin carpeta de decisiones ni comprobación de enlaces en CI salvo que alguien lo pida. |
| Rendimiento | Solo los quick wins de E11; el resto solo si una medición lo pide. |
| Librerías (de 5c) | Radix `dialog` y `alert-dialog` y `lucide-react` sí (este último solo para identificar secciones y estados, siempre con texto al lado); sin TanStack Query (2026-12-03): se usa `apiClient`; combobox de países: `<select>` nativo con `<optgroup>` primero, Downshift solo si no alcanza. **Una librería por incremento.** |
| Integración continua | **`main` siempre es desplegable.** Desarrollo basado en tronco: ramas cortas (de horas a dos días) con **un PR por incremento**, no una rama por épica. Se fusiona **solo con CI completa en verde** y con merge *squash*, de modo que cada commit de `main` sea un PR que pasó todas las puertas (con merge normal o *rebase*, los commits intermedios nunca se verificaron). Ninguna rama vive más de unos días: lo grande se parte en incrementos que dejan el sistema funcionando. La protección de `main` (PR obligatorio y checks requeridos) la configura el usuario en GitHub. |
| Producción siempre lista | Cada commit de `main` debe poder desplegarse solo y volver atrás sin perder datos. Reglas: (1) **base de datos compatible hacia atrás**: migraciones solo aditivas (`IF NOT EXISTS`); borrar tablas o columnas va en una migración posterior y en otro despliegue, después de una ventana de rollback, nunca en el mismo commit que retira el código que las usa; (2) **funciones a medio hacer no se muestran**: se agregan por detrás (ruta nueva sin enlace, endpoint sin uso, ajuste con el comportamiento actual como valor por defecto) y se activan en un commit propio; sin librería de *feature flags*; (3) **migrar por sustitución gradual**: lo nuevo convive con lo viejo hasta que cubre todo, y lo viejo se retira en un commit aparte; (4) un ajuste pasa a leerse solo de la base recién cuando su valor ya está cargado en el panel de producción (ver E6); (5) nada de commits que "rompen y arreglan después". |
| Entrega continua | **Decidido por el usuario: un comando desde la PC, solo SHAs verdes; fusión *squash*, un PR por incremento.** Sin acceso SSH para GitHub y sin despliegue automático. Se mantiene `scripts/deploy-production.sh` (despliega un SHA por SSH a `servidor-flacso`, levanta el stack nuevo en paralelo y el cambio de Apache lo hace el operador). Se le agrega: negarse a desplegar un SHA que no sea de `main` o cuya CI no esté en verde; **`--rollback`** de un comando (vuelve a apuntar `current` a la release anterior y `up -d`, sin tocar la base, lo que es seguro porque las migraciones son aditivas); y una prueba de humo posterior (`/api/health`, `/api/health/catalog`, la web y un `GET /api/targets`). |

## 3. Pendiente de confirmar con el usuario
1. **Nombre completo del postulante hacia Telegram** (`preinscription-telegram-notification.ts:44-45`): por defecto queda como está; se decide al final.
2. **Comprobaciones en el servidor, que solo el usuario puede hacer** (sin constancia en la bitácora): réplicas en `docker compose ps`, permisos de `/opt/flacso/backups`, valor de `ADMIN_SESSION_TTL_MINUTES` y de `GOOGLE_SERVICE_ACCOUNT_SUBJECT`, que el worker no se lance a mano, HSTS en Apache, y dos cuentas reales de Google para probar el acceso de administradores.

**Ventana de rollback:** 7 días sin incidentes desde el despliegue. Rige el retiro de variables de E6. `--rollback` vuelve solo un despliegue atrás.

## 4. Reglas comunes
- **Incremento = un PR = un commit de `main`:** pequeño, con tests, que deja el sistema funcionando y **desplegable tal cual**. El relevo entre proveedores ocurre entre incrementos y basta con `git log` y el mensaje de commit.
- **Definición de "listo para producción" (cada commit de `main`):** pasa toda la CI (`.github/workflows/ci.yml`); migraciones aditivas; sin funciones visibles a medio hacer; ajustes que pasan al panel cargados antes de dejar de leer el entorno; sin correos reales ni secretos versionados; README y documento afectados actualizados en el mismo commit; y se puede deshacer con `--rollback` sin tocar la base.
- **Si algo se rompe en `main`:** se **revierte primero** (un `git revert` en un PR nuevo) y se corrige después; no se arregla hacia adelante sobre un `main` roto.
- **Modelos:** explorar con el tier bajo, implementar con el medio, y el alto para acceso, cifrado, migraciones y revisión de cierre. Se avisa qué modelo corre cada subagente.

### 4b. Metodología de agentes y delegación
Definida en detalle en [`AGENTS.md`](../../AGENTS.md) para trabajar por incrementos entre personas y agentes:
- **Equipo base (política por familia/tier —Carbon/Hydrogen/Neon— o mapeo a tiers disponibles):**
  - `Orchestrator` (`gemini-4-neon-medium`): coordina alcance, asignación, consolidación, PR y CI.
  - `Explorer` (`gemini-4-carbon-low`, tier rápido, solo lectura): hallazgos con `archivo:línea` y evidencia.
  - `Architect` (`gemini-4-neon-high`, tier alto, solo lectura): archivos a tocar, contratos, riesgos, tests y criterios de aceptación.
  - `Implementer` (`gemini-4-carbon-medium`, tier medio, escritura acotada): código y tests del incremento.
  - `Reviewer` (`gemini-4-neon-high`, tier alto, solo lectura): revisión crítica del diff completo por severidad.
  - `QA` (`gemini-4-carbon-high`, tier alto, sin editar): verificación real, casos negativos/límites y aceptación.
- **Especialistas bajo demanda:** Seguridad y Base de datos (`gemini-4-neon-high`), UX/UI, Accesibilidad y Rendimiento (`gemini-4-carbon-high`), en solo lectura; Documentación (`gemini-4-carbon-low`, única que escribe solo documentos). Si la plataforma solo expone tiers genéricos (`flash`/`inherit`/`pro`), se mapean por nivel manteniendo la misma separación de permisos.
- **Independencia y atajo documental:** ningún incremento cierra sin `Reviewer` ni `QA` independientes (si detectan fallos, vuelve a `Implementer`). En cambios triviales de documentación alcanza con `Implementer` + `Reviewer`.
- **Trazabilidad:** todo incremento registra rol y modelo usado en [`docs/plans/bitacora.md`](./bitacora.md) y en el mensaje de commit.

## 5. Orden de entregas
1. **E7a** errores del formulario público.
2. **E4** resto del panel.
3. **E6** Meta, GA4 y retención en el panel.
4. **E7b**, **E11** y **E9**.
5. **E10** cierre.

**E8** se eliminó.

## 6. Épicas

### Cerradas
| Épica | Resultado |
|---|---|
| E0 Hotfixes | PR #15 |
| E1 Base de calidad e integración continua | PRs #16–#20; protección de `main` activa |
| E2 Dependencias y retiro de SES | PRs #25–#33, #39 y #40; `pnpm audit` bloqueante |
| E3 Seguridad | PRs #34–#38. Los quick wins de rendimiento que le tocaban pasan a E11 |
| E4 incremento 1 (`wouter`, `React.lazy`, logo como botón) | PR #45 |
| E5 Administradores por UI | PRs #41–#44; contracción E5.4 (`admin_users`) implementada en `chore/e5-4-drop-admin-users` (pendiente de PR, CI PG16 y merge a `main`) |
| E7a Errores del formulario público que afectan a postulantes | PRs #47, #48, #50, #51 y #52; desplegada en producción |

### E5.4 Contracción de `admin_users` *(Implementada en `chore/e5-4-drop-admin-users`; pendiente de PR, CI PG16 y merge a `main`)*
- Ningún código lee la tabla, así que no necesita ventana de rollback.
- El mismo PR agrega la migración marcada `// @migration-contraction` (`032_drop_admin_users.ts`), quita la creación en la 006 (las migraciones corren en cada arranque y la volverían a crear) y retira la tabla de `schema.ts`.
- **Hecho cuando:** una base nueva y una ya migrada arrancan sin la tabla *(cubierto por pruebas unitarias y de integración PG16 en `migrate.test.ts`)*.

### E7a Errores que afectan a postulantes (va primero)
Un PR por punto; cada uno empieza con un test que reproduce el error (hoy están leídos en el código, no reproducidos en el navegador).
1. **Envío con subidas en curso:** *(Cerrado en PR #47 (`eb42669c`) y desplegado)* `handleNext` y `handleFinalConfirm` de `PreinscriptionWizard.tsx` no saben que hay un archivo subiendo (segundo archivo o documento opcional). Bloquear «Siguiente», «Atrás», los pasos y la confirmación. Contar envolviendo `onUpload` en el asistente: cubre los tres usos de `ResumableFileUploader` y no se pierde al cambiar de paso.
2. **Errores del servidor:** *(Cerrado en PR #48 (`409ffe84`) y desplegado)* mostrar el resumen (`setSummaryVisible(true)` y `currentStepHasServerErrors`) y borrar cada error al corregirlo (`dismissedServerErrors` + `clearServerError`).
3. **Enlace directo:** *(Cerrado en PR #50 (`69979156`) y desplegado)* no mostrar la portada mientras se resuelve la ruta (`App.tsx`).
4. **Buscador:** *(Cerrado en PR #51 (`3ee2f655`) y desplegado)* no distinguir tildes (`HomePage.tsx`).
5. **Oferta cerrada:** *(Cerrado en PR #52 (`38c65f89`) y desplegado)* mensaje en el asistente (`PreinscriptionWizard.tsx`).
- **Hecho cuando:** cada punto tiene su test y `pnpm e2e` pasa.

### E4 Panel: navegación y base de UI
**Dirección:** panel interno para el equipo de FLACSO, sobrio y con la marca actual (diales de antislop: energía 1, ritmo 1, movimiento 1). Todo sigue el FLACSO UI/UX Design Framework de 10 pasos.

**Aprobaciones de Iván antes de construir el resto:** wireframe, diseño visual y prototipo de Estado general, Operación y Comunicaciones. Sus patrones se trasladan a las demás secciones después.

#### Estructura
- **Secciones y rutas:**
  1. `/admin/estado/` Estado general (solo contadores de la base).
  2. `/admin/operacion/` Envíos fallidos y cola de correos (hoy la cola comparte componente y carga con la configuración de correo en `AdminNotificationsSettingsCard.tsx`: separarlas).
  3. `/admin/almacenamiento/` Drive y planillas.
  4. `/admin/comunicaciones/` SMTP o Mautic, remitente, destinatarios maestros, prueba y Telegram. Los campos SMTP no son obligatorios si se elige Mautic. Nota de que WordPress tiene su propia configuración de Telegram y reCAPTCHA.
  5. `/admin/seguridad/` reCAPTCHA y administradores.
  6. `/admin/marketing/` exportación CSV (accesos rápidos de rango y aviso de datos personales) y, desde E6, Meta y GA4.
  7. `/admin/formularios/` Estructura de los formularios.
  8. `/admin/sistema/` estado de solo lectura de WordPress, credenciales de Google, clave de cifrado y sweeper; desde E6, retención. Hasta que tenga contenido no aparece en el menú.
- `/admin`, `/admin/perfiles/` y cualquier ruta desconocida redirigen a `/admin/estado/` (ojo con `normalizePath()` y `legacy-permalink-resolution.ts`, que fuerza `/` final). `AdminProfilesPage` repite `getAdminMe()` y ante un error distinto de 401 queda en «Verificando sesión…»: corregirlo. Un 401 lleva al login y vuelve a la misma URL.
- Filtros, orden y página van en el query string (`?estado=failed&pagina=2`), así el Estado general enlaza a una lista filtrada.
- Menú lateral de 256 px en escritorio (activo con fondo azul muy claro y barra amarilla) y cajón en móvil. Solo «Operación» lleva contador (fallidas pendientes y correos `failed`/`unknown`, desde `overview`). Las secciones con varios bloques usan sub-navegación con anclas, sin pestañas.
- Migas en el encabezado, ancho máximo de 1440 px y padding de 32/24/16 px. `PageHeader`: título, una línea de descripción, acción principal a la derecha y «Actualizado hace N min» en vistas de datos.

#### Secciones
- **Estado general:** tres indicadores (fallidas, correos, planillas) con estado en texto y color, una explicación de qué cuentan y enlace a la lista filtrada. «Requiere atención» se ordena por urgencia (primero archivos que vencen en menos de 24 h, después fallos y bloqueos), distingue problemas de avisos, dice qué acción los resuelve y no repite un incidente. Sin pendientes: una línea «Todo en orden». Sin gráficos. Si una consulta falla, el indicador muestra el error en su lugar.
- **Fallidas:** chips de estado con contador («Pendientes» por defecto), búsqueda 400 ms después de dejar de escribir, columnas oferta e ID, etapa, error breve, vencimiento (destacado si faltan menos de 24 h) y acciones. «Reintentar» visible; «Ver detalle» y «Descartar…» en `⋯`. Detalle en panel lateral (pantalla completa en móvil) con incidente, documentos, etapa, intentos, primer fallo, último intento, último error, retención restante y acciones; `GET /recoveries/:id` no guarda historial por intento, así que no hay línea temporal. Paginación con `limit`/`offset`.
- **Cola de correos:** contadores como `<button aria-pressed>`; estados y audiencias en español; título de la oferta en lugar de `targetId`; el estado va separado de los intentos («Enviado · 3 intentos», sin error). Columnas: fecha, destinatario enmascarado, oferta, audiencia, intentos y estado; solo los no enviados muestran el último error, completo en el detalle. «Procesar cola ahora» en el encabezado, separado de las acciones por fila. «Forzar reintento…» avisa del duplicado. Búsqueda por destinatario y filtro por fecha (`search`, `from`, `to` en `GET /notifications`, aditivo y validado con Zod). El error de carga se muestra en pantalla.
- **Orden por columnas** (PR propio, después de las secciones): en el servidor, con `sort` y `dir` aditivos validados con `z.enum`. Fallidas: `createdAt`, `expiresAt`, `stage`. Cola: `createdAt`, `attemptCount`, `status`. Sin parámetros, el orden de hoy. Se refleja en la URL; encabezados `<button>` en `<th aria-sort>`. Tests de columna permitida, rechazada con 400 y con paginación.
- **Almacenamiento:** cada planilla es una ficha compacta con estado, vínculo, `rootFolderId`, enlace (desde `spreadsheetId`) y `lastDiscoveredAt`; no se simulan datos que el backend no da. Chip «Desvinculadas» (`summary.detached`), un badge por fila, «Desvincular…» en `⋯`, y «Reintentar preparación» pasa a «Sincronizar formato». En Drive, «Cambiar carpeta» sigue el patrón de `SecretField` y la reconciliación muestra el título de cada oferta.
- **Comunicaciones:** solo el bloque del proveedor elegido; botón «Verificar conexión SMTP» (`POST /email/verify` y `apiClient.verifyAdminEmail` existen sin uso); chat IDs de Telegram como chips enmascarados, con «Quitar todos…» que envía `[]`.
- **Integraciones (SMTP, Mautic, Telegram, Drive):** configuración («Configurado»/«Sin configurar») separada de verificación, con el mensaje de la API si falla. SMTP, Mautic y Telegram guardan fecha y resultado de la última prueba; Drive no, así que dice «Estado al cargar la página». El resultado dice qué se comprobó y qué no garantiza (la conexión no garantiza la entrega).
- **Estructura de los formularios** (reemplaza «Formularios Canónicos», sin backend nuevo):
  - Por tipo: matriz paso/campo × `SUPPORTED_CANONICAL_OFFER_TYPES`, con obligatorio, opcional, condicional (con su condición) o «no se pide», columna de planilla y, en documentos, máximo, tamaño, formatos y alternativa. «Solo diferencias» (manteniendo el encabezado de paso), totales, aviso de doctorado no soportado y «Copiar como texto» (confirma «Copiado»). Se calcula con `getCanonicalFormDefinition()` sobre un target sintético; un test comprueba los totales.
  - Por oferta publicada: el formulario de `GET /api/targets/:id` con menciones, convenios y revisión; ante 409, los `issues`. Enlaces al formulario y a la planilla.
  - Escritorio: primera columna fija y panel lateral al elegir un campo. Móvil: sin matriz; se elige un tipo y opcionalmente se compara con un segundo.

#### Convenciones
- **Guardar:** al pie de cada bloque, visible solo si hay cambios, con «Descartar» y aviso al salir sin guardar. Un error conserva lo escrito.
- **Secretos (`SecretField`):** con valor guardado, fila de solo lectura «Configurado», valor enmascarado y «Reemplazar». Al reemplazar: aviso «Vas a sobrescribir el valor actual. Al guardar, el anterior se pierde.», «Cancelar» y el botón «Guardar (reemplaza <campo>)». Nunca un input vacío con placeholder sobre un valor guardado. Test: sin pasar por «Reemplazar» no se envía nada.
- **Avisos:** el éxito se cierra a los 6 s; el error queda fijo. Resultados y errores importantes con `aria-live`.
- **Acciones:** las irreversibles (descartar, desvincular, quitar chat IDs, forzar un correo `unknown`) van en rojo, con «…», explican la consecuencia y piden confirmación. Solo se ofrecen las que el estado permite. Todo botón de acción muestra carga y bloquea el doble envío.
- **Datos:** primera carga con placeholders del mismo tamaño; al actualizar no se borran los datos; si falla, aviso y última información con su hora real; vacío y sin coincidencias tienen mensajes distintos, este último con «Limpiar filtros». Cambiar un filtro vuelve a la página 1; cerrar un detalle conserva filtros y página. Contador de resultados (si falta el total, se agrega como campo aditivo con test).
- **Texto:** fechas `dd/mm HH:MM` de Montevideo, ningún estado crudo de la API, voseo y «propuesta» en lugar de «destino».
- **Móvil (<768 px):** sin scroll horizontal; cada registro es un bloque (oferta y estado; identificador y vencimiento, o destinatario y fecha), el resto en el detalle, acciones en `⋯`, filtros en panel desplegable y alto táctil de 44 px.
- **Accesibilidad:** WCAG 2.2 AA, teclado completo, zoom al 200 %, `aria-describedby` en errores, tablas con `<th scope>` y `<caption>`, ningún estado solo con color, `prefers-reduced-motion`, un `<h1>` por vista, `:focus-visible` global; el foco entra al panel de detalle y vuelve a la fila.

#### Base de UI
- `apps/web/src/styles/` (`tokens.css` → `base.css` → `ui.css` → `public.css` → `form.css` → `admin.css`), sin Tailwind; se borra el subconjunto falso de `app.css`.
- Tokens: Tinta `#12233f`, Azul `#073f8c` (hover `#052f6a`), Amarillo `#fdd223` (solo CTA principal, con texto Tinta, nunca blanco, y nunca como texto sobre claro), Papel `#f3f6fb`, Línea `#dbe4f0`, secundario `#56667f`; Al día `#067647`, Atención `#8a5a00`, Error `#b42318`. Fuentes del sistema; tamaños 12/14/16/20/24/32 px, pesos 400 y 600; radios 8/11/16/20 px; `z-index` con nombre; breakpoints 640/768/1024. Ajustes como filas etiqueta + control con divisores; tarjetas solo para indicadores y grupos independientes; sombras solo en diálogos.
- **Componentes:** se comparte recién al aparecer el segundo uso. Candidatos: `Dialog` y `ConfirmDialog` (Radix), `Button`, `Field`, `SecretField`, `PageHeader`.
- **Librerías, una por PR:** Radix y lucide-react. Páginas admin ya cargadas con `React.lazy`.

#### Entrega
- Primero el menú y las rutas mostrando las tarjetas actuales; después **una sección por PR**; al final se retiran la vista de pestañas, «Formularios Canónicos», el nombre `AdminProfilesPage`, «gestión de perfiles» del login y los `window.confirm`/`alert`. El botón «Administración» pasa de la cabecera pública al pie.
- Auditar los tests de UI restantes y retirar fixtures de perfiles antiguos.
- **Hecho cuando:** las 8 secciones cargan, guardan y respetan sesión y CSRF; capturas a 1280, 390 y 360 px; recorrido con teclado; contraste verificado; tests de `aria-current`, textos de estado y diálogos.



### E6 Configuración en UI (Meta, GA4 y retención)
- Claves: Meta Pixel ID, token de Meta CAPI, `META_CAPI_TEST_EVENT_CODE`, `GA4_MEASUREMENT_ID`, `GA4_API_SECRET` y las dos retenciones. Validaciones y cifrado según la sección 2.
- **Orden, cada paso desplegable:**
  1. Endpoints y tarjetas, visibles, con el aviso «Todavía se usa el valor del servidor».
  2. Iván carga los valores en producción y **prueba cada grupo** (abajo). «Configurado» solo indica presencia.
  3. Un PR por grupo cambia la lectura a «solo panel» y quita el aviso: primero Meta y GA4, después retención. No se despliega sin el paso 2 hecho para ese grupo y su resultado anotado en la bitácora.
- **Prueba antes del corte** (la tarjeta tiene «Enviar evento de prueba», que usa los valores guardados en el panel, no los del entorno):
  - Meta: exige `META_CAPI_TEST_EVENT_CODE`, muestra la respuesta de la API y el evento tiene que verse en «Probar eventos» del Administrador de eventos.
  - GA4: Measurement Protocol responde con éxito aunque el secreto esté mal, así que solo vale ver el evento en el informe en tiempo real de GA4.
  - Retención: los valores del panel coinciden con los vigentes en el servidor, o la diferencia es intencional.
  - Después del despliegue se repite la prueba y se comprueba en el navegador que cargan el píxel y `gtag`. Si falla, `--rollback`.
- Los ajustes se leen de la base al usarse, sin caché.
- **Sin valor en el panel**, la integración queda desactivada: Meta sin píxel ni CAPI; sin `GA4_MEASUREMENT_ID` no hay GA4, y sin `GA4_API_SECRET` funciona `gtag` pero `ga4.serverEvents` es `false`. Retención sin valor usa los defaults actuales (7 y 90 días).
- **Lectores que cambian:** `createMetaCapiTrackerFromEnv`, `createGa4TrackerFromEnv` y `/api/config` (`app.ts`), el envío (`submission-routes.ts`), `getNotificationRetentionDays` y los lugares de la retención de 7 días de la sección 2. Sus tests pasan a probar el lector de ajustes.
- **Rollback:** las variables siguen en el `.env` durante la ventana. Un valor cambiado solo en el panel no lo ve el binario anterior; documentarlo en `docs/DEPLOY.md`. Pasada la ventana se quitan de los compose y los `.example`, junto con `ADMIN_SESSION_TTL_MINUTES` (`admin-session.ts`).
- **Hecho cuando:** guardar un ajuste lo aplica sin reiniciar, un secreto nunca vuelve al navegador, hay tests de los límites de ambas retenciones y las pruebas de Meta y GA4 quedaron anotadas en la bitácora.

### E7b Resto del portal y wizard
Antes de cada punto se confirma que el error sigue existiendo.
- **Hecho cuando:** cada punto confirmado tiene su test y `pnpm e2e` cubre el flujo completo de una preinscripción.
- Doble fetch en enlaces directos; reiniciar scroll y `document.title`.
- Catálogo: el buscador cierra los grupos en cada tecla.
- Wizard: enlaces de `FormErrorSummary` que no encuentran el campo; «Mención» duplicada y marcada obligatoria; progreso de documentos que ignora `sinTituloActual`; celular sin normalizar con Enter; superposición de envío que no bloquea.
- Selector de países: hoy `CountrySelect.tsx` es propio; cambiarlo solo si se confirma un problema.
- Fugas de jerga ("destinos", errores de `target.issues`, la promesa de "consultar el estado" en `TargetPage.tsx:116`). Código muerto a confirmar y borrar: rama de una sola página de `DynamicForm.tsx`, rama `confirmacion` de `FormStep.tsx`.



### E9 Documentación (mínima)
- README al día (secciones de administración, tabla de variables con `ADMIN_ALLOWED_EMAILS` como bootstrap, gestión de admins, comandos de prueba y cobertura, `/admin/perfiles`; `README.md:63` aún describe perfiles editables en PostgreSQL) y revisado completo en E10; `docs/primeros-pasos.md`; `docs/variables-de-entorno.md` (qué hace, obligatoria, entorno o UI (los ajustes de E6 figuran como «solo panel»), ejemplo ficticio); el flujo de una preinscripción (formulario → Drive → Sheets → notificaciones → recuperación); una página del panel con capturas, al final.
- Borrar `docs/SES-NOTIFICACIONES.md`; sanear correos; mover `docs/superpowers/` a un `docs/archivo/`.
- Cada comando y ruta citados se prueba tal como está escrito.
- **Hecho cuando:** alguien nuevo levanta el entorno y corre los tests solo con `primeros-pasos.md`.

### E10 Cierre de calidad
- `coverage/` como artefacto de CI. Flujos a cubrir con tiempo: envío completo de cada tipo de oferta (con reCAPTCHA activo y caído, con y sin UTM/fbclid), carga reanudable (límites, firma, recuperación), fallo en cada etapa (Drive, Sheets, notificaciones), reintento, descarte y sweeper, login admin (entorno, agregado, quitado, no autorizado, `state` reutilizado, CSRF inválido, sesión vencida), cada tarjeta de configuración, cola con SMTP y Mautic, ofertas cerradas y enlaces legacy, catálogo caído.
- Revisión final de seguridad, README completo y despliegue de ensayo sobre una copia.

### E11 Rendimiento: solo quick wins
**Regla:** no se optimiza sin medir; cada mejora se acepta con su medición antes y después. Ningún índice sin `EXPLAIN ANALYZE` en una copia con volumen real.

**Línea base (2026-11-21):** bundle inicial `684.636 B` (`175.175 B` gzip); 140 `SELECT` por minuto en reposo, 136 sobre `system_settings`; `POST /api/uploads` con 0, 500 y 2.000 archivos retenidos: mediana de 17, 678 y 2.163 ms. Tras E4.1 el bundle inicial quedó en `674.09 kB` (`181.89 kB` gzip, medido por Vite).

| Quick win | Detalle |
|---|---|
| Caché de estáticos | `Cache-Control: public, max-age=31536000, immutable` en `/assets/*` y `no-cache` en `index.html` (`nginx.conf`). La compresión ya funciona en producción. |
| El despachador de correo mira la cola primero | `email-notification-dispatcher.ts` resuelve el proveedor (lee y descifra) antes de reclamar filas. |
| Subidas | Ya hay un índice de reanudables en memoria: repetir la medición antes de decidir si queda trabajo. No pasar a `PostgresTemporaryUploadRepository` (no cubre `countResumable` y dejaría archivos huérfanos). |
| Banderas | `CountrySelect.tsx` importa todas (`import * as Flags`). |
| Teléfono | `UniversalFields.tsx` recalcula ~250 países en cada tecla: calcularlos una vez a nivel de módulo. |
| `RangeError` posible | `migrate-target-spreadsheets.ts:262`: `Math.max(0, ...)` con planillas grandes; usar `reduce`. |

**No se hace, salvo que una medición lo pida:** caché de ajustes, `INSERT` multi-fila, índices nuevos, fixes de Big-O, concurrencia en Drive, caché de Sheets y miniaturas, pool de `pg`, bloques de subida más grandes, CSV en streaming, `statement_timeout`, `libphonenumber-js/min`, Brotli.

**Hecho cuando:** cada fila aplicada tiene medición o test.

## 7. Qué no se hace (decidido con ponytail)
Desde el 2026-12-03 tampoco: importación automática de ajustes, caché de `system_settings`, WordPress editable, tablero de analítica, TanStack Query, meta de cobertura del 90 %, menú contraíble, atajos de teclado ni densidad de tablas.

Estado del login OAuth en PostgreSQL, comando `pnpm admin:add`, `Migrator` de Kysely, ticket firmado de reCAPTCHA para subidas, revisión compartida con vuelta atrás para WordPress, librería de 9 primitivos, comprobaciones externas en `overview`, 11 archivos de épicas y notas de traspaso por incremento, 14 documentos y una carpeta de decisiones, `tus`, `express-session`, `pg-boss`, `googleapis`, `rate-limiter-flexible`, `multer`, `file-type`, `react-hook-form`, `pino`, React Router, y los índices, la concurrencia de Drive y los fixes de Big-O sin medición.

## 8. Verificación general
- Por incremento: `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e` cuando se toca la navegación o el envío, `docker compose config` (sin `--env-file` y con el de producción), capturas a 1280 y 360 px para cambios visuales.
- Seguridad: pruebas de 401/403/CSRF por endpoint nuevo, ninguna respuesta devuelve secretos, guarda de correos en CI.
- Migraciones: base nueva, base ya migrada, fallo de migración y volver al binario anterior sobre la base ya migrada.

## 9. Límites de las revisiones
La versión 4 se contrastó con el código leyendo, sin ejecutar pruebas ni abrir el navegador. De producción solo se comprobó que el JS público llega comprimido. Varias cifras de versiones anteriores vienen de informes de agentes y se confirman al implementar cada punto.

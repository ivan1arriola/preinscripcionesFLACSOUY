# Plan de preinscripciones FLACSO Uruguay

Fuente única de verdad del trabajo pendiente (versión del 2026-12-09). Es autocontenido: alcanza con este archivo y el código. El histórico (plan v4 y bitácora hasta el 2026-12-09) está en `docs/archivo/` y no hace falta leerlo. Iván Arriola es el responsable del proyecto y el único que opera los servicios externos (Meta, GA4, Apache). Lo ejecuta Antigravity.

## 1. El sistema
- **Qué es:** el formulario público de preinscripción a las ofertas académicas de FLACSO Uruguay. Las ofertas vienen de WordPress.
  - Cada envío guarda datos y documentos.
  - Los documentos se suben a Google Drive y se escribe una fila en la planilla de Google Sheets de la oferta.
  - Se notifica por correo (SMTP o Mautic) y Telegram.
  - Si algo falla, el envío queda en recuperación para reintentarlo desde el panel `/admin`.
  - El *sweeper* (`sweep-abandoned-submissions.ts`) barre los envíos abandonados y procesa las tareas diferidas de `submission_tasks`. Se activa con una variable de entorno o se corre a mano con `sweep:once`; el procedimiento está en `docs/operacion-envios.md`, empezando por `--dry-run`. No se activa como parte de este plan.
- **Monorepo `pnpm`:**
  - `apps/api`: Express, Kysely, PostgreSQL 16 y Zod, en TypeScript ESM `NodeNext`, con Node 24.
  - `apps/web`: SPA React 19 con Vite 8, ruteo con `wouter` y CSS propio (`src/app.css`, `src/form.css`, `src/pages/admin-responsive.css`), sin Tailwind.
  - `packages/contracts` (`@flacso/contracts`): tipos y formulario canónico (`canonical-forms.ts`, `CANONICAL_SCHEMA_VERSION = 'canonical-v3'`). API y web lo consumen desde `dist/`.
  - `tests/e2e`: Playwright.
- **Comandos:**
  - `pnpm --filter @flacso/contracts build`, después de tocar contratos;
  - `pnpm typecheck`;
  - `pnpm test`: con `PREINSCRIPTIONS_TEST_DATABASE_URL` apuntando a un PostgreSQL 16 descartable corren también las suites de integración; sin ella se saltan, y hay que decirlo;
  - `pnpm test:coverage`, `pnpm build`;
  - `pnpm e2e`: con `WEB_URL` usa un stack ya levantado;
  - `node scripts/ci/check-hygiene.mjs --all` y `git diff --check`;
  - `docker compose config --quiet` y `docker compose --env-file .env.production.example -f deploy/docker-compose.production.yml config --quiet`.
  - En producción no existe `tsx`: los scripts de operador corren con `docker compose run --rm api node apps/api/dist/...`.
- **CI** (`.github/workflows/ci.yml`, seis puertas requeridas en `main`):
  - Verificar y cobertura (candado: no bajar de la línea base en `apps/api/vitest.config.ts` y `apps/web/vite.config.ts`);
  - Compilar e imágenes Docker;
  - Migraciones (aditivas e idempotentes, sobre PG16);
  - Docker Compose config;
  - Playwright E2E sobre imágenes Docker;
  - Seguridad e higiene (`pnpm audit --audit-level=high` y la guarda de correos `[A-Za-z0-9._%+-]+@flacso\.edu\.uy`, con la única excepción del correo público de inscripciones).
- **Producción:** `servidor-flacso` (SSH), en `/opt/flacso/preinscripcionesFLACSOUY`.
  - `releases/<sha>`, el enlace `current`, `last-deploy` (`SHA`, `PREVIOUS_SHA`, `BACKUP` y `WEB_PORT`) y `.env.production`.
  - Contenedores `postgres` (16), `api` (1 réplica) y `web` (nginx en `127.0.0.1:3300`).
  - Apache (`/etc/apache2/sites-available/preinscripciones.flacso.edu.uy.vhost`) hace de proxy al puerto 3300, que es fijo: un despliegue **no** requiere tocar Apache.
  - Backups diarios en `/opt/flacso/backups/preinscripcionesFLACSOUY/daily`, con permisos 600. Cada despliegue hace además su propio `pg_dump`.

## 2. Estado al 2026-12-09
- En producción está `1777b788`.
- Cerrado:
  - hotfixes; base de calidad y CI;
  - dependencias al día y retiro de SES;
  - seguridad: endurecimiento de subidas, caché de 15 s y límite en `GET /api/targets/:id`, rechazo temprano de envíos sin sesión, CSP en Report-Only, migración que falla y hace salir a la API, `deploy-production.sh` con `--rollback` y prueba de humo;
  - administradores por UI: tabla `admin_allowed_emails`, entorno ∪ tabla, revalidación en middleware y `/me`; `admin_users` eliminada;
  - ruteo `wouter` y `React.lazy` en el panel;
  - errores del formulario que afectaban a postulantes;
  - requisitos de ingreso R1–R4 (PRs #53–#56): ayudas por documento, lenguas, canal de conocimiento, apoyos de accesibilidad excluidos de correos y exportaciones, y reporte cruzado de campañas.
- Servidor:
  - `ADMIN_SESSION_TTL_MINUTES` no está definida, así que rige la constante de 12 h del código;
  - `GOOGLE_SERVICE_ACCOUNT_SUBJECT` está definida;
  - no hay workers ni timers lanzados a mano;
  - no se envía HSTS (ver §6).

## 3. Reglas de trabajo
1. **Incrementos:** una rama corta = un PR = un commit squash en `main`, solo con las seis puertas en verde.
   - `main` siempre se puede desplegar y volver atrás sin perder datos.
   - Mensajes en español: `tipo(ámbito): descripción`.
2. **Base de datos:** migraciones solo aditivas (`IF NOT EXISTS`), con el runner propio `apps/api/src/infrastructure/database/migrate.ts` (lista explícita e idempotente, corre al arrancar).
   - Borrar tablas o columnas va en una migración posterior marcada `// @migration-contraction`, en otro despliegue y después de 7 días sin incidentes.
3. **Nada a medio hacer a la vista:** lo nuevo entra por detrás (ruta sin enlace, endpoint sin uso, ajuste con el comportamiento actual por defecto) y se activa en su propio PR. No hay librería de feature flags.
4. Un ajuste pasa a leerse solo del panel recién cuando su valor está cargado en producción.
5. Sin correos reales ni secretos en el repo; usar `admin@example.test`. Nunca leer ni versionar `.env*` (excepto `.env.example` y `.env.production.example`) ni `.secrets/`. La única excepción es comprobar en el servidor si una variable está definida, sin imprimir su valor.
6. Si `main` se rompe: primero un `git revert` en un PR, después se corrige.
7. **Verificación por PR:**
   - `pnpm typecheck`, `pnpm test` (con PG16 si se toca la base), `pnpm build` y `check-hygiene`;
   - `pnpm e2e` si se toca navegación, formulario o envío;
   - capturas a 1280 y 360 px (y 390 en el panel) si el cambio es visual;
   - pruebas de 401, 403 y CSRF en cada endpoint admin nuevo, y ningún secreto en las respuestas;
   - si hay migración: base nueva, base ya migrada, migración que falla, y el binario anterior sobre la base ya migrada;
   - el README y la documentación afectados se actualizan en el mismo PR;
   - nadie afirma que algo funciona sin comprobarlo. Cada agente informa el modelo usado, qué ejecutó y qué no pudo verificar.
8. **Registro = descripción del PR:**
   - quién, con qué modelo y con qué agentes;
   - qué se cambió;
   - verificaciones con su resultado exacto (incluidas las suites saltadas);
   - qué quedó sin verificar o pendiente.
   - Al cerrar un ítem, se marca en este archivo con `✅ #PR` en el mismo PR.
9. **Agentes** (definidos como skills en `.agents/skills/` del workspace padre `FLACSO Uruguay/`, fuera de este repo, e invocados como subagentes en Antigravity con separación estricta de permisos):
   - `code-explorer` (`explorer`, solo lectura): lee y rastrea código local sin modificar archivos;
   - `architect` (solo lectura): diseña cuando el incremento toca acceso, cifrado o migraciones;
   - `scoped-implementer` (`implementer`, escritura acotada): edita únicamente los archivos del incremento asignado;
   - `reviewer` (solo lectura): revisa el diff completo de forma independiente;
   - `qa-verifier` (`qa`, sin editar código): ejecuta las verificaciones;
   - `prod-explorer` (solo lectura SSH): inspecciona producción sin modificar nada (producción es solo lectura salvo el despliegue de la regla 10).
   - Ningún incremento se fusiona sin `reviewer` y `qa-verifier`; en documentación alcanza con `reviewer`.
   - Push, PR y merge squash están autorizados tras la revisión, el QA y la CI en verde.
10. **Despliegue autónomo:** al cerrar cada épica (E7b, E11, cada paso de E4 que cambie la UI de forma visible, cada paso de E6).
    - Solo entre las **22:00 y las 07:00 de Montevideo**. Fuera de esa franja se anota el SHA y se sigue trabajando.
    - Comando, desde la raíz del repo con el árbol limpio y **con Git Bash** (en esta PC `bash` resuelve a WSL y falla): `"C:\Program Files\Git\bin\bash.exe" scripts/deploy-production.sh --sha <SHA>`.
    - El script exige que el SHA sea de `origin/main` y tenga las seis puertas en verde. Hace un backup, levanta la release y corre la prueba de humo (`/api/health`, la web, `/api/health/catalog` y `/api/targets`).
    - Después del despliegue: `prod-explorer` confirma la release y la salud, y `qa-verifier` recorre el formulario en producción sin enviar.
    - Si algo falla: `"C:\Program Files\Git\bin\bash.exe" scripts/deploy-production.sh --rollback` (no toca la base) y se anota en el PR.
    - Nunca ejecutar `spreadsheets/provision`: borra columnas agregadas a mano en las planillas.
11. **Autonomía:** el agente avanza sin preguntar. Se detiene solo:
    - (a) en el paso 2 de E6;
    - (b) si un rollback no recupera el servicio;
    - (c) si el código contradice una decisión de §4.
    - Mientras espera, sigue con el siguiente ítem que no dependa de eso.
12. **Criterios de texto por defecto:**
    - voseo; «propuesta» en lugar de «destino»;
    - fechas `dd/mm HH:MM` en hora de Montevideo;
    - ningún estado crudo de la API a la vista.

## 4. Decisiones vigentes (no se reabren)
- **Panel, estilo:**
  - colores: Tinta `#12233f`, Azul `#073f8c` (hover `#052f6a`), Amarillo `#fdd223` (solo la CTA principal, con texto Tinta y nunca como texto sobre fondo claro), Papel `#f3f6fb`, Línea `#dbe4f0`, secundario `#56667f`; estados Al día `#067647`, Atención `#8a5a00` y Error `#b42318`. `#175cd3` se retira;
  - tipografía: fuentes del sistema, tamaños de 12/14/16/20/24/32 px y pesos 400/600;
  - formas y medidas: radios de 8/11/16/20 px, `z-index` con nombre, breakpoints de 640/768/1024;
  - tokens y estilos del panel en un solo `apps/web/src/pages/admin.css`. Lo crea E4.1: incorpora `admin-responsive.css`, que se borra, y quita de `app.css` las clases tipo Tailwind (`space-y-6`, `bg-white`…) que queden sin uso después de E7b;
  - ajustes como filas etiqueta + control con divisores; tarjetas solo para indicadores; sombras solo en diálogos.
- **Panel, técnica:**
  - `<dialog>` nativo con `showModal()` para diálogos y confirmaciones, sin Radix ni librería de íconos;
  - datos con `apiClient` (`apps/web/src/api/client.ts`), sin TanStack Query;
  - un componente se comparte recién cuando aparece su segundo uso.
- **Estado general:** `GET /api/admin/settings/overview` solo con contadores de la base, sin consultar servicios externos.
- **Ajustes en el panel (E6):**
  - los secretos (token de Meta CAPI y `GA4_API_SECRET`) van cifrados con `EncryptedSettingsService`, con lectura estricta;
  - un `PUT` sin `APP_SETTINGS_ENCRYPTION_KEY` devuelve 503;
  - los secretos son de solo escritura: la API responde «configurado sí/no»;
  - los valores no secretos van en claro en `system_settings`;
  - validación: Pixel ID solo con dígitos; GA4 con `^G-[A-Z0-9]+$`;
  - se leen de la base en cada uso, sin caché; una pestaña abierta conserva el píxel anterior hasta recargar;
  - sin valor, la integración queda apagada: sin Pixel ID no hay Meta; sin `GA4_MEASUREMENT_ID` no hay GA4; sin `GA4_API_SECRET` funciona `gtag`, pero `ga4.serverEvents` es `false`;
  - no hay importación automática desde el entorno: se cargan a mano.
- **Retenciones (dos, editables en el panel):**
  - **Incidentes y archivos:** de 7 a 30 días, con 7 por defecto. Solo afecta a los vencimientos nuevos.
  - **Notificaciones:** de 30 a 365 días, con 90 por defecto. Es retroactiva, porque la purga calcula el corte al ejecutarse: bajarla borra en la corrida siguiente y subirla no recupera nada. El panel pide confirmación al bajarla.
  - Lo que no sea un entero dentro del rango devuelve 400.
- **Fuera del panel:**
  - `WORDPRESS_URL` y `WORDPRESS_CATALOG_TOKEN` quedan en el entorno (un error dejaría sin ofertas al formulario); el panel solo muestra su estado;
  - el sweeper es de solo lectura en el panel;
  - la recuperación de administradores es editar `ADMIN_ALLOWED_EMAILS` y reiniciar; esos correos no se pueden quitar desde el panel y nadie puede quitarse a sí mismo.
- **Telegram:** el nombre completo del postulante en la notificación queda como está (decidido el 2026-12-09).
- **Rendimiento:** no se optimiza sin medición antes y después. Ningún índice sin `EXPLAIN ANALYZE` sobre volumen real.

## 5. Pendiente, en orden
Cada punto es un PR con su test, salvo que diga otra cosa. Las referencias `archivo:línea` son del 2026-12-09: antes de editar, el `explorer` confirma que el problema sigue.

### E7b. Formulario público
1. ✅ #59 El buscador del catálogo cierra los grupos en cada tecla (`apps/web/src/pages/HomePage.tsx:246-249`, `setOpenGroup(null)` en el `onChange`). Los grupos abiertos se conservan mientras se escribe.
2. ✅ #60 El celular no se normaliza al apretar Enter: solo se hace en `onBlur` (`finishPhone`, `apps/web/src/components/UniversalFields.tsx:138-148`). Hay que normalizar también antes del submit o en `onKeyDown` de Enter.
3. El progreso de documentos ignora `sinTituloActual` (`apps/web/src/components/preinscription-form-view-model.ts:109-116`), aunque la validación sí lo considera (`PreinscriptionWizard.tsx:280`).
4. El enlace de `FormErrorSummary` a `tituloDenominacion` no encuentra el campo: el id real es `titulo-denominacion` (`TitleDocumentFields.tsx:124`) y el resumen apunta a `#input-${key}` (`FormErrorSummary.tsx:25`).
5. Al cambiar de ruta no se reinician el scroll ni `document.title` (`apps/web/src/App.tsx`). Título: «<oferta> · Preinscripciones FLACSO Uruguay»; en la portada, «Preinscripciones FLACSO Uruguay».
6. Doble fetch en el enlace directo: `App.tsx:97` llama a `listTargets()` (que hoy solo devuelve el diagnóstico resumido `DiagnosticTarget[]`) para resolver la ruta y `TargetPage.tsx:44` llama después a `getTarget(id)` (que devuelve el `FormDefinition` completo con revalidación de 15 s). Hay que resolver ruta y formulario evitando peticiones redundantes sin perder la revalidación del servidor ni inventar datos desde caché.
7. **Código muerto** (va antes que la jerga, porque borra texto con «destino»):
   - la rama de una sola página de `DynamicForm.tsx` (desde la l. 138): todos los formularios tienen pasos (`CANONICAL_STEPS`), y `DynamicForm` sigue en uso (`TargetPage.tsx:8`);
   - la rama `'confirmacion'` de `FormStep.tsx:47`: ningún paso tiene ese id.
8. **Jerga visible:**
   - «destino» pasa a «propuesta» en `TargetPage.tsx:57,150,174`, `TargetList.tsx:76`, `HomePage.tsx:104` y los mensajes de `api/client.ts:146,160`, además de cualquier otro texto visible que encuentre `grep -rni "destino" apps/web/src`;
   - los `issues` crudos de `TargetPage.tsx:163-169` pasan a «Esta propuesta no está disponible por ahora. Escribinos a» + `HELP_EMAIL` (`apps/web/src/content/form-copy.ts:5`);
   - en `TargetPage.tsx:117` se quita la promesa de «consultar el estado», y el código queda como «código de referencia para consultas».
- **Descartados:**
  - «Mención» es obligatoria cuando la oferta la incluye (`FormStep.tsx:147` está bien) y no está duplicada;
  - la superposición de envío ya bloquea el formulario (`PreinscriptionWizard.tsx:475-477`);
  - `CountrySelect.tsx` se queda.
- **Hecho cuando:** cada punto tiene su test y `pnpm e2e` cubre el flujo completo de una preinscripción. Al final se despliega.

### E11. Rendimiento, quick wins
Línea base: bundle inicial `674.09 kB` (`181.89 kB` gzip, medido por Vite tras el ruteo con `wouter`); `POST /api/uploads` con 0, 500 y 2.000 archivos retenidos: medianas de 17, 678 y 2.163 ms. Cada PR informa la medición antes y después.
1. **Caché de estáticos** en `apps/web/nginx.conf`:
   - `Cache-Control: public, max-age=31536000, immutable` en `/assets/*`;
   - `no-cache` en `index.html`.
   - Respetar los bloques de CSP Report-Only de las l. 12 y 34: en nginx, un `add_header` dentro de un `location` anula los heredados.
   - Verificar con `curl -I` contra el stack local.
2. **Banderas:** `CountrySelect.tsx:2` importa todas con `import * as Flags from 'country-flag-icons/react/3x2'`. Hay que importar solo lo necesario o cargarlas de forma diferida, y medir el bundle.
3. **Países del teléfono:** `UniversalFields.tsx:252-255` reconstruye unas 250 opciones en cada render con `getCountries().map(... regionNames.of ...)`. Hay que calcularlas una vez, a nivel de módulo.
4. **`RangeError` posible:** `apps/api/src/application/migrate-target-spreadsheets.ts:262` usa `Math.max(0, ...existingRows.map(...))`, que con planillas grandes desborda la pila. Hay que usar `reduce`, con un test de 200.000 filas.
5. **Subidas:** repetir la medición de `POST /api/uploads`. Si no hay regresión, se cierra sin código. No pasar a `PostgresTemporaryUploadRepository`: no cubre `countResumable` y deja archivos huérfanos.
- **Hecho cuando:** cada fila tiene su medición. Al final se despliega.

### E4. Panel `/admin`
Hoy el panel es `apps/web/src/pages/AdminProfilesPage.tsx` (238 l.), con pestañas que montan estas tarjetas de `apps/web/src/components/`:

| Tarjeta | Líneas |
|---|---|
| `AdminNotificationsSettingsCard` (configuración de correo y cola, mezcladas) | 792 |
| `AdminFailedSubmissionsCard` | 528 |
| `AdminAdminsSettingsCard` | 346 |
| `AdminRecoverySettingsCard` | 340 |
| `AdminSpreadsheetSettingsCard` y `AdminSpreadsheetTargetRow` | 290 y 157 |
| `AdminDriveSettingsCard` | 225 |
| `AdminMauticSettingsCard` | 198 |
| `AdminRecaptchaSettingsCard` | 152 |
| `AdminCampaignTrackingCard` | 74 |

No hay compuerta de aprobación: se construye según esta especificación, cada PR visual lleva capturas a 1280, 390 y 360 px, y lo que Iván objete se corrige en un PR posterior.

1. **Navegación y rutas:**
   - menú lateral de 256 px en escritorio, con el ítem activo en fondo azul muy claro y barra amarilla; cajón en móvil;
   - migas en el encabezado; ancho máximo de 1440 px; padding de 32/24/16 px;
   - `PageHeader`: título, una línea de descripción, acción principal a la derecha y «Actualizado hace N min» en las vistas de datos;
   - rutas:
     - `/admin/estado/`;
     - `/admin/operacion/` (fallidas y cola de correos);
     - `/admin/almacenamiento/` (Drive y planillas);
     - `/admin/comunicaciones/` (SMTP o Mautic, remitente, destinatarios maestros, prueba y Telegram);
     - `/admin/seguridad/` (reCAPTCHA y administradores);
     - `/admin/marketing/` (CSV de campañas; Meta y GA4 desde E6);
     - `/admin/formularios/` (la vista actual de formularios);
     - `/admin/sistema/` (no aparece en el menú hasta tener contenido).
   - En este paso cada ruta monta sus tarjetas actuales.
   - `/admin`, `/admin/perfiles/` y cualquier ruta desconocida redirigen a `/admin/estado/`. Ojo con `normalizePath()` y `legacy-permalink-resolution.ts`, que fuerzan la `/` final.
   - Arreglar que, ante un error distinto de 401, la página quede en «Verificando sesión…» (hoy repite `getAdminMe()`). Un 401 lleva al login y vuelve a la misma URL.
   - Filtros, orden y página van en el query string (`?estado=failed&pagina=2`).
   - Las secciones con varios bloques (Operación, Comunicaciones) usan sub-navegación con anclas, sin pestañas.
   - Actualizar `tests/e2e/admin-session.spec.ts`, que abre `/admin/perfiles` directamente y deja de funcionar con la redirección.
2. **Estado general:**
   - **endpoint:** `GET /api/admin/settings/overview` con contadores de la base: fallidas pendientes, correos `failed`/`unknown`, planillas con problemas y archivos que vencen en menos de 24 h;
   - **indicadores:** tres (fallidas, correos, planillas), cada uno con estado en texto y color, qué cuenta y un enlace a la lista filtrada;
   - **«Requiere atención»:**
     - se ordena por urgencia: primero los archivos que vencen en menos de 24 h, después fallos y bloqueos;
     - distingue problema de aviso, dice qué acción lo resuelve y no repite incidentes;
     - si no hay nada, muestra «Todo en orden»;
   - **errores:** si una consulta falla, el indicador muestra el error en su lugar;
   - sin gráficos;
   - el ítem «Operación» del menú lleva un contador (fallidas pendientes + correos `failed`/`unknown`).
3. **Operación, fallidas:**
   - **lista:**
     - chips de estado con contador, con «Pendientes» por defecto;
     - búsqueda con 400 ms de espera;
     - columnas: oferta e ID, etapa, error breve, vencimiento (destacado si faltan menos de 24 h) y acciones;
     - «Reintentar» visible; «Ver detalle» y «Descartar…» en `⋯`;
   - **detalle** en panel lateral (pantalla completa en móvil): incidente, documentos, etapa, intentos, primer fallo, último intento, último error, retención restante y acciones. No hay historial por intento, así que no hay línea temporal;
   - **paginación** con `limit`/`offset`.
4. **Operación, cola de correos:**
   - separarla de `AdminNotificationsSettingsCard.tsx`, que hoy comparte componente y carga con la configuración;
   - **contadores** como `<button aria-pressed>`;
   - **textos:** estados y audiencias en español; título de la oferta en lugar de `targetId`; estado separado de los intentos («Enviado · 3 intentos»);
   - **columnas:** fecha, destinatario enmascarado, oferta, audiencia, intentos y estado. Solo los no enviados muestran el último error, completo en el detalle;
   - **acciones:**
     - «Procesar cola ahora» en el encabezado;
     - «Forzar reintento…» avisa que puede duplicar el correo;
   - **API:** `search`, `from` y `to` aditivos en `GET /notifications`, validados con Zod y con tests;
   - **errores:** el error de carga se muestra en pantalla.
5. **Comunicaciones:**
   - se muestra solo el bloque del proveedor elegido; los campos SMTP no son obligatorios si se elige Mautic;
   - botón «Verificar conexión SMTP» con `apiClient.verifyAdminEmail` (`client.ts:425`, hoy sin uso) y `POST /email/verify`. El resultado dice qué se comprobó y aclara que la conexión no garantiza la entrega;
   - chat IDs de Telegram como chips enmascarados, con «Quitar todos…», que envía `[]`;
   - nota: WordPress tiene su propia configuración de Telegram y reCAPTCHA;
   - en SMTP, Mautic y Telegram, la configuración («Configurado» o «Sin configurar») va separada de la verificación. Si la verificación falla, se muestra el mensaje de la API. Se guarda y se muestra la fecha y el resultado de la última prueba. Drive no guarda esa fecha, así que dice «Estado al cargar la página».
6. **Sistema:** estado de solo lectura de WordPress (URL y si el catálogo responde), credenciales de Google, clave de cifrado presente y sweeper. Desde este paso aparece en el menú.
7. **Cierre:**
   - retirar la barra de pestañas, el nombre `AdminProfilesPage` y «gestión de perfiles» del login (en `/admin/formularios/` se conserva el bloque actual de formularios canónicos `canonical-v3`);
   - reemplazar `alert` (`AdminNotificationsSettingsCard.tsx:196`) y `window.confirm` (`AdminSpreadsheetSettingsCard.tsx:78`) por `<dialog>`;
   - mover el botón «Administración» de la cabecera pública (`App.tsx:178`) al pie;
   - retirar los fixtures de perfiles viejos y auditar los tests de UI restantes.
- **Convenciones de todo el panel:**
  - **Guardar:** al pie de cada bloque y visible solo si hay cambios, con «Descartar». Avisa al salir sin guardar, y un error conserva lo escrito.
  - **`SecretField`:** con un valor guardado, se muestra una fila de solo lectura «Configurado», el valor enmascarado y «Reemplazar».
    - Al reemplazar, avisa: «Vas a sobrescribir el valor actual. Al guardar, el anterior se pierde.», con «Cancelar» y «Guardar (reemplaza <campo>)».
    - Nunca un input vacío sobre un valor guardado.
    - Test: sin pasar por «Reemplazar» no se envía nada.
  - **Avisos:** el éxito se cierra a los 6 s; el error queda fijo; ambos con `aria-live`.
  - **Acciones irreversibles** (descartar, desvincular, quitar chat IDs, forzar un correo `unknown`):
    - van en rojo, con «…», explican la consecuencia y piden confirmación;
    - solo se ofrecen las que el estado permite;
    - todo botón muestra la carga y bloquea el doble envío.
  - **Datos:**
    - la primera carga usa placeholders del mismo tamaño; al actualizar no se borra lo visible;
    - si falla, muestra un aviso y la última información con su hora;
    - «vacío» y «sin coincidencias» son mensajes distintos, el segundo con «Limpiar filtros»;
    - cambiar un filtro vuelve a la página 1; cerrar un detalle conserva los filtros;
    - las listas tienen contador de resultados. Si la API no devuelve el total, se agrega como campo aditivo, con test.
  - **Móvil (<768 px):** sin scroll horizontal; cada registro es un bloque; acciones en `⋯`; filtros en un panel desplegable; alto táctil de 44 px.
  - **Accesibilidad:**
    - WCAG 2.2 AA, teclado completo y zoom al 200 %;
    - `aria-describedby` en los errores;
    - tablas con `<th scope>` y `<caption>`;
    - ningún estado se comunica solo con color;
    - `prefers-reduced-motion` y `:focus-visible`;
    - un `<h1>` por vista;
    - el foco entra al panel de detalle y vuelve a la fila.
- Almacenamiento, Seguridad, Marketing y Formularios conservan sus tarjetas actuales, sin rediseño.
- **Hecho cuando:**
  - las secciones cargan, guardan y respetan la sesión y el CSRF;
  - hay tests de `aria-current`, de los textos de estado y de los diálogos;
  - hay capturas a 1280, 390 y 360 px, un recorrido con teclado y el contraste verificado.

### E6. Meta, GA4 y retención en el panel
Claves:
- Meta: Pixel ID (`META_PIXEL_ID`), token de CAPI (`META_CAPI_ACCESS_TOKEN`) y `META_CAPI_TEST_EVENT_CODE`;
- GA4: `GA4_MEASUREMENT_ID` y `GA4_API_SECRET`;
- las dos retenciones.

Hoy se leen solo del entorno: `apps/api/src/infrastructure/meta/meta-capi.ts:133-134` (`createMetaCapiTrackerFromEnv`), `createGa4TrackerFromEnv`, `/api/config` en `apps/api/src/presentation/http/app.ts:210` y el envío en `submission-routes.ts`. Para las retenciones:
- notificaciones: `getNotificationRetentionDays` / `NOTIFICATION_PAYLOAD_RETENTION_DAYS` en `purge-notification-personal-data.ts`;
- 7 días: `submission-routes.ts`, `sweep-abandoned-submissions.ts`, `sheets-task-executor.ts`, `postgres-submission-repository.ts`, `postgres-submission-recovery-repository.ts`, los repositorios en memoria (`retentionDays = 7`) y `temporary-file-storage.ts`.
- Todos esos lugares pasan a usar **un solo helper** de retención, que lee el ajuste del panel.

1. **Endpoints y tarjetas** (Meta y GA4 en Marketing; las retenciones en Sistema):
   - las tarjetas muestran el aviso «Todavía se usa el valor del servidor»;
   - botón «Enviar evento de prueba» con los valores guardados en el panel. Meta exige `META_CAPI_TEST_EVENT_CODE` y muestra la respuesta de la API;
   - tests: 401, 403 y CSRF; límites de las dos retenciones; que ningún secreto vuelva al navegador; y que un `PUT` sin clave de cifrado devuelva 503.
   - Se despliega.
2. **Iván** carga los valores en producción y prueba:
   - Meta: el evento debe verse en «Probar eventos» del Administrador de eventos;
   - GA4: el evento debe verse en el informe de tiempo real. Measurement Protocol responde con éxito aunque el secreto esté mal;
   - retención: los valores coinciden con los vigentes, o la diferencia es intencional.

   El agente avisa que el paso está listo y, mientras tanto, sigue con E9 y E10.

   **Cómo se confirma:** Iván marca `✅` en la línea de E6.2 de §6 de este archivo (en un commit o PR), indicando qué grupo probó. Sin esa marca no se empieza el paso 3 de ese grupo.
3. **Corte a «solo panel»**, un PR por grupo y solo con el paso 2 confirmado para ese grupo:
   - primero Meta y GA4 (los lectores pasan a leer el ajuste y sus tests prueban el lector);
   - después la retención;
   - se quita el aviso;
   - después del despliegue se repite la prueba y se comprueba en el navegador que cargan el píxel y `gtag`. Si falla, `--rollback`.
   - Documentar en `docs/DEPLOY.md` que el binario anterior no ve un valor cambiado solo en el panel.
4. **Retiro de variables:** pasados 7 días sin incidentes, se quitan las variables de los compose y de los `.example`, junto con `ADMIN_SESSION_TTL_MINUTES` (`apps/api/src/application/admin-session.ts:15`; en producción ya no está definida).
- **Hecho cuando:** guardar un ajuste lo aplica sin reiniciar, ningún secreto vuelve al navegador, los límites tienen tests y las pruebas de Meta y GA4 quedaron anotadas en el PR del corte.

### E9. Documentación mínima (para quien desarrolla)
1. **`README.md`:**
   - sacar los perfiles versionados en PostgreSQL y `/admin/perfiles` (l. 72-82);
   - describir las secciones del panel;
   - agregar una tabla de variables con `ADMIN_ALLOWED_EMAILS` como bootstrap;
   - explicar la gestión de administradores y los comandos de prueba y cobertura.
2. **`docs/primeros-pasos.md`:** clonar, instalar, levantar PostgreSQL 16 con Docker, migrar, `pnpm dev`, tests (con y sin PG16) y e2e.
3. **`docs/variables-de-entorno.md`:** por variable, qué hace, si es obligatoria, si vive en el entorno o en el panel (los ajustes de E6 figuran como «solo panel») y un ejemplo ficticio.
4. **`docs/flujo-preinscripcion.md`:** formulario → subida reanudable → Drive → Sheets → notificaciones → recuperación y sweeper.
5. **`docs/panel.md`:** las secciones con capturas tomadas en un entorno local con datos ficticios. Se escribe después de E4.
6. Borrar `docs/SES-NOTIFICACIONES.md` (SES ya no existe) y mover `docs/superpowers/` a `docs/archivo/`.
- Cada comando y cada ruta citados se prueban tal como están escritos.
- **Hecho cuando:** alguien nuevo levanta el entorno y corre los tests solo con `primeros-pasos.md`.

### E10. Cierre de calidad
1. `coverage/` como artefacto de CI.
2. **Tests E2E o de integración** de los flujos que faltan:
   - envío completo de cada tipo de oferta (maestría, diploma, diplomado, especialización y seminario), con reCAPTCHA activo y caído y con y sin UTM o fbclid;
   - carga reanudable (límites, firma y recuperación);
   - fallo en Drive, en Sheets y en notificaciones;
   - reintento, descarte y sweeper;
   - login admin: entorno, agregado, quitado, no autorizado, `state` reutilizado, CSRF inválido y sesión vencida;
   - cada tarjeta de configuración;
   - cola con SMTP y con Mautic;
   - ofertas cerradas, enlaces legacy y catálogo caído.
3. **CSP aplicada:**
   - recorrer el formulario de producción con un navegador con DevTools, **sin enviar**: catálogo, un enlace directo, el asistente hasta el resumen y una subida de PDF con vista previa;
   - leer las violaciones de CSP en la consola (reCAPTCHA, Meta, GA4, `blob:`/`data:`, el worker de pdf.js y el SVG de `form.css`);
   - sin violaciones, pasar `Content-Security-Policy-Report-Only` (`apps/web/nginx.conf:12,34`) a `Content-Security-Policy` en un PR; si las hay, primero ajustar la política.
4. **Permisos de secretos:** hoy `apps/api/docker-entrypoint.sh:15-18` solo sale con 1 si `node` no puede leer un secreto.
   - `prod-explorer` verifica los permisos reales de `.secrets/` en el servidor;
   - si son estrictos (600 en archivos, 700 en el directorio, dueño uid 1000), el entrypoint pasa a rechazar permisos más abiertos. Si no lo son, el agente le deja a Iván el comando para corregirlos y no cambia el entrypoint hasta que estén bien.
5. **Revisión final de seguridad** del repo completo (`reviewer`), con el README revisado entero.
6. **Ensayo de despliegue en `ubuntu-local` (SSH):** Iván deja el host disponible.
   - El agente copia ahí la release de `main` y el último backup diario de la base.
   - Levanta el stack en otro puerto, verifica las migraciones, corre la prueba de humo y un recorrido E2E, y prueba `--rollback` sobre la copia.
   - La copia tiene datos personales: no sale de `ubuntu-local` y se borra al terminar.
   - Si el host no responde, queda pendiente y se avisa.

## 6. Tareas de Iván
- **HSTS**, a mano en el vhost :443 de `/etc/apache2/sites-available/preinscripciones.flacso.edu.uy.vhost`:
  - las líneas están comentadas; hay que agregar o descomentar `Header always set Strict-Transport-Security "max-age=31536000"`;
  - después: `sudo apache2ctl configtest && sudo systemctl reload apache2`.
- **E6, paso 2:** cargar los valores y probar cada grupo. Al terminar, cambiar `[ ]` por `✅` en la línea que corresponda:
  - [ ] Meta y GA4 probados en producción.
  - [ ] Retención revisada en producción.
- Probar el login admin con dos cuentas reales de Google (una del entorno y una agregada desde el panel).
- Dejar disponible `ubuntu-local` para el ensayo de E10.
- **Pendientes externos de R1–R4:**
  - la coordinación confirma que la copia legalizada del título de maestría puede presentarse después;
  - los apoyos de accesibilidad se consultan solo en la planilla;
  - comunicaciones incluye UTM en todos los enlaces que difunde.
- **Fuera de este repo:** `flacso-phase2.service` figura como failed en `servidor-flacso`.

## 7. Qué no se hace
- **Panel:**
  - Radix, lucide-react ni otra librería de íconos;
  - carpeta `styles/` con varios archivos de CSS;
  - matriz «Estructura de los formularios»;
  - orden por columnas;
  - rediseño de Almacenamiento, Seguridad, Marketing y Formularios;
  - menú contraíble, atajos de teclado y densidad de tablas;
  - puntos de estado en vivo;
  - comprobaciones externas en `overview`;
  - tablero de analítica (quedan el CSV y la API de exportación).
- **Ajustes:**
  - importación automática desde el entorno;
  - caché de `system_settings`;
  - WordPress editable desde el panel;
  - TanStack Query.
- **Administradores:**
  - comando `admin:add`;
  - estado del login OAuth en PostgreSQL (queda en memoria, con una sola réplica);
  - `Migrator` de Kysely.
- **Subidas:**
  - ticket firmado de reCAPTCHA;
  - `tus`, `pg-boss`, `googleapis` ni React Router.
- **Calidad:** meta de cobertura del 90 % (alcanza con no bajar de la línea base).
- **Rendimiento, salvo que una medición lo pida:**
  - `INSERT` multi-fila, índices nuevos y arreglos de Big-O;
  - concurrencia en Drive y caché de Sheets;
  - pool de `pg`, bloques de subida más grandes y CSV en streaming;
  - `statement_timeout`, `libphonenumber-js/min` y Brotli.

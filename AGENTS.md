# Guía para desarrolladores e IAs (`AGENTS.md`)

Fuente única de verdad: [`docs/plans/plan.md`](docs/plans/plan.md) (autocontenido: estado, reglas, decisiones y pendiente). Histórico en `docs/archivo/`, no hace falta leerlo.

## Estructura del monorepo (`pnpm`)
- `apps/api`: backend Express + Kysely + PostgreSQL 16 + Zod (TypeScript, ESM `NodeNext`).
- `apps/web`: SPA React 19 + Vite 8 con CSS propio (`app.css`, `form.css`, `pages/admin-responsive.css`).
- `packages/contracts`: tipos compartidos y definición canónica de formularios (`@flacso/contracts`). API y web lo consumen desde `dist/`.
- `tests/e2e`: pruebas de extremo a extremo con Playwright.
- `deploy/` y `scripts/`: despliegue en producción (`deploy/docker-compose.production.yml`, `scripts/deploy-production.sh`) y scripts de CI (`scripts/ci/`).

## Comandos principales
- `pnpm --filter @flacso/contracts build`: compila contratos (necesario tras cambios en `packages/contracts` antes de validar API/web).
- `pnpm typecheck`: verificación de tipos en todo el monorepo.
- `pnpm test`: ejecuta pruebas unitarias y de integración (`PREINSCRIPTIONS_TEST_DATABASE_URL` habilita las suites reales contra PostgreSQL 16).
- `pnpm test:coverage`: ejecuta Vitest con cobertura V8 y candado mínimo.
- `pnpm build`: compila `contracts`, `api` y `web`.
- `pnpm e2e`: corre Playwright (con `WEB_URL` apunta a un stack ya levantado sin lanzar servidores de desarrollo).
- `docker compose config --quiet` / `docker compose --env-file .env.production.example -f deploy/docker-compose.production.yml config --quiet`: valida sintaxis y variables requeridas de Compose.
- En producción **no existe `tsx`** (es `devDependency`): todo script operativo corre con `docker compose run --rm api node apps/api/dist/...`.

## Reglas de trabajo obligatorias
Las reglas son las de la sección 3 (Reglas de trabajo) de `docs/plans/plan.md` y las decisiones son las de su sección 4 (Decisiones vigentes). No se repiten acá para que no se desincronicen.
- Si el código contradice una decisión, frenar y avisar.
- El registro de cada incremento va en la descripción del PR: quién y modelo, qué se hizo, verificaciones con resultado, y pendientes o no verificado. No hay bitácora.
- Nadie afirma que algo funciona sin comprobarlo.

## Agentes
Definidos como skills en `.agents/skills/` del workspace padre (`FLACSO Uruguay/.agents/skills/`, no dentro de este repo) e invocados como subagentes en Antigravity con separación estricta de permisos:
- `code-explorer` (`explorer`, solo lectura): exploración y rastreo de código local sin editar archivos.
- `prod-explorer` (solo lectura SSH): inspección de producción sin modificar nada (producción es solo lectura salvo el despliegue de la regla 10).
- `architect` (solo lectura): diseño, contratos, riesgos y criterios de aceptación.
- `scoped-implementer` (`implementer`, escritura acotada): implementación y tests acotados al incremento asignado.
- `reviewer` (solo lectura): revisión crítica independiente del diff completo.
- `qa-verifier` (`qa`, sin editar código): typecheck, tests, build, E2E y validación de criterios de aceptación.

Reglas:
- `reviewer` lee el diff real, no el informe del `implementer`.
- Dos agentes nunca editan los mismos archivos a la vez.
- Ningún incremento se fusiona sin `reviewer` y `qa-verifier` independientes (en documentación alcanza con `reviewer`).
- Push, PR y merge squash están autorizados tras revisión, QA y CI en verde.
- Se despliega solo como describe la regla 10 de la sección 3 de `docs/plans/plan.md`.
- Nunca leer `.env*` (excepto `.env.example` y `.env.production.example`) ni `.secrets/` (salvo las comprobaciones de presencia que indica `plan.md`).

# Política de CI y protección de main

## Objetivo

Cada pull request debe demostrar que mantiene la integridad funcional, la seguridad, la compatibilidad de despliegue y la higiene del repositorio. La tubería separa los controles por responsabilidad para que un fallo de formato o de una herramienta no oculte el resultado de las demás puertas.

## Puertas obligatorias

### Workflow CI

| Check | Qué verifica |
|---|---|
| `Verificar y cobertura` | PostgreSQL 16 real, compilación de contratos, TypeScript y cobertura V8 con umbrales mínimos |
| `Compilar e imágenes Docker` | Build del monorepo, exclusión de tests de `dist/`, imágenes de API/Web y escaneo Trivy |
| `Migraciones (aditivas e idempotentes)` | Rechazo de contracciones destructivas y aplicación doble sobre una base vacía |
| `Docker Compose config` | Configuración de desarrollo/producción y pruebas del despliegue/rollback |
| `Playwright E2E sobre imágenes Docker` | Flujo E2E contra las imágenes de producción y PostgreSQL 16 |
| `Políticas de calidad y workflows` | Pruebas de las guardas, ausencia de tests enfocados/omitidos, antipatrones nuevos, diff limpio y actionlint |
| `CodeQL` | Análisis estático de seguridad para JavaScript/TypeScript |
| `Seguridad e higiene` | Gitleaks, higiene institucional, auditoría de GitHub Actions con zizmor e inventario de dependencias |

## Controles implementados

- Acciones de GitHub fijadas a SHA completos; Dependabot mantiene las versiones actualizadas mediante PRs.
- Permisos del `GITHUB_TOKEN` mínimos por workflow/job y checkout sin persistencia de credenciales.
- CodeQL con consultas `security-extended`.
- Gitleaks CLI v8.30.1 descargado con SHA-256 verificado; escanea el rango completo `BASE_SHA..HEAD_SHA` (o todo el historial en ejecuciones sin base), además de la guarda institucional existente.
- zizmor con perfil auditor para detectar configuraciones peligrosas en GitHub Actions y Dependabot.
- actionlint valida sintaxis, expresiones, contexto y comandos de workflows.
- Trivy inventaría vulnerabilidades, secretos y configuración en ambas imágenes de producción. Los informes JSON se conservan como artefactos durante 14 días.
- AST TypeScript para bloquear `.only`, alias de tests enfocados, `.todo` y omisiones incondicionales. Los skips condicionales existentes requieren una condición verificable y motivo.
- Política incremental para impedir nuevos casts inseguros, `any`, supresiones de TypeScript/lint, `debugger`, ejecución dinámica e inyección directa de HTML.
- Los propios controles tienen pruebas positivas y negativas.

## Auditoría diferencial de dependencias

El repositorio no tiene habilitado GitHub Dependency Graph, por lo que no se usa la acción oficial Dependency Review. Para no dejar sin control las nuevas dependencias, el CI compara el JSON de `pnpm audit` con `.github/security/dependency-audit-baseline.json`.

La línea base se generó el 2026-11-30 y contiene 22 pares GHSA/paquete conocidos: 1 hallazgo bajo, 12 moderados, 7 altos y 2 críticos. Esos hallazgos históricos siguen visibles en el artefacto `pnpm-audit.json` y no bloquean por sí solos mientras E2 sanea la deuda.

**Bloqueo activo:** cualquier advisory nuevo de severidad moderada, alta o crítica que no esté en la línea base, o cualquier escalada de severidad de un advisory conocido, hace fallar `Seguridad e higiene`. La comparación usa GHSA + nombre de paquete, no solo el identificador, para evitar que una vulnerabilidad conocida en un paquete silencie la misma alerta en otro.

La línea base es una lista de excepciones, no una lista blanca permanente. Cuando se corrige un advisory, debe eliminarse de la línea base. Solo se agregan excepciones nuevas con revisión, justificación y registro en el plan/bitácora. Los hallazgos bajos nuevos quedan visibles en el informe, pero no bloquean.

Trivy publica el inventario de las imágenes para disponer de una línea base antes de convertir el escaneo de contenedores en bloqueo.

## Protección de la rama main

La configuración del workflow no activa por sí sola la protección de la rama. En GitHub, configurar un ruleset para `main` con:

1. Exigir pull request; no permitir push directo.
2. Exigir que la rama esté actualizada antes de integrar.
3. Exigir los ocho checks del workflow `ci.yml`.
4. Exigir resolución de conversaciones de revisión.
5. Exigir historial lineal y bloquear force-push y borrado.
6. Permitir únicamente squash merge como método de integración.

Los nombres de checks deben seleccionarse después de que esta versión del CI haya ejecutado al menos una vez y GitHub los haya publicado. El despliegue también verifica los ocho jobs del workflow `ci.yml` para el SHA exacto de `main`.

## Ejecución local

```bash
pnpm install --frozen-lockfile
pnpm ci:policy:test
pnpm ci:policy
pnpm audit --json > pnpm-audit.json || true
node scripts/ci/check-dependency-audit.mjs pnpm-audit.json
```

El control incremental usa `BASE_SHA` cuando está disponible; en CI se entrega el SHA base del PR o el SHA anterior del push.

## Integridad de ejecución y arquitectura (E1.7)

- API y Web ejecutan cobertura por separado, aunque el typecheck falle. Los reportes JSON bloquean ejecuciones vacías, pruebas omitidas, pendientes, fallidas y conteos incoherentes. La API exige las 13 suites PostgreSQL históricas y la variable de conexión. Se verifican los cuatro mínimos de cobertura existentes. Playwright rechaza resultados vacíos, omitidos, inestables o fallidos.
- Guarda AST incremental contra el merge-base: tipos sin control, afirmaciones no nulas, modificadores de pruebas, dependencias prohibidas entre capas y paquetes, ciclos de imports relativos, y crecimiento de deuda de archivos de más de 400 líneas no vacías, funciones de más de 80 y complejidad estimada superior a 15. Los tests quedan fuera de los presupuestos de tamaño y arquitectura. No sustituye un analizador semántico.
- Las métricas son por archivo; mover deuda a otro archivo requiere corregirla o revisar la política. Los ciclos se comparan por arista. Imports mixtos de tipos y valores se cuentan conservadoramente como dependencias de ejecución.
- Sintaxis Bash de scripts versionados. Sin dependencias nuevas ni cambios en los ocho jobs que exige el despliegue.
- Pendientes: ESLint semántico, Prettier, Knip, duplicación, mutación, accesibilidad, rendimiento y pruebas funcionales de idempotencia, leases, recuperación y migraciones fallidas.

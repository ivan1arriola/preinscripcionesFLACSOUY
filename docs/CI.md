# Política de CI y protección de main

## Objetivo

Cada pull request debe demostrar que mantiene la integridad funcional, la seguridad, la compatibilidad de despliegue y la higiene del repositorio. La tubería separa los controles por responsabilidad para que un fallo de formato o de una herramienta no oculte el resultado de las demás puertas.

## Puertas obligatorias

### Workflow CI

| Check | Qué verifica |
|---|---|
| \`Verificar y cobertura\` | PostgreSQL 16 real, compilación de contratos, TypeScript y cobertura V8 con umbrales mínimos |
| \`Compilar e imágenes Docker\` | Build del monorepo, exclusión de tests de \`dist/\`, imágenes de API/Web y escaneo Trivy |
| \`Migraciones (aditivas e idempotentes)\` | Rechazo de contracciones destructivas y aplicación doble sobre una base vacía |
| \`Docker Compose config\` | Configuración de desarrollo/producción y pruebas del despliegue/rollback |
| \`Playwright E2E sobre imágenes Docker\` | Flujo E2E contra las imágenes de producción y PostgreSQL 16 |
| \`Políticas de calidad y workflows\` | Pruebas de las guardas, ausencia de tests enfocados/omitidos, antipatrones nuevos, diff limpio y actionlint |
| \`CodeQL\` | Análisis estático de seguridad para JavaScript/TypeScript |
| \`Seguridad e higiene\` | Gitleaks, higiene institucional, auditoría de GitHub Actions con zizmor e inventario de dependencias |

## Controles implementados

- Acciones de GitHub fijadas a SHA completos; Dependabot mantiene las versiones actualizadas mediante PRs.
- Permisos del \`GITHUB_TOKEN\` mínimos por workflow/job y checkout sin persistencia de credenciales.
- CodeQL con consultas \`security-extended\`.
- Gitleaks sobre el historial Git, además de la guarda institucional existente.
- zizmor con perfil auditor para detectar configuraciones peligrosas en GitHub Actions y Dependabot.
- actionlint valida sintaxis, expresiones, contexto y comandos de workflows.
- Trivy inventaría vulnerabilidades, secretos y configuración en ambas imágenes de producción. Los informes JSON se conservan como artefactos durante 14 días.
- AST TypeScript para bloquear \`.only\`, alias de tests enfocados, \`.todo\` y omisiones incondicionales. Los skips condicionales existentes requieren una condición verificable y motivo.
- Política incremental para impedir nuevos casts inseguros, \`any\`, supresiones de TypeScript/lint, \`debugger\`, ejecución dinámica e inyección directa de HTML.
- Los propios controles tienen pruebas positivas y negativas.

## Auditoría de dependencias y línea base

El repositorio aún no tiene habilitado GitHub Dependency Graph. Por eso, el workflow oficial Dependency Review no puede ejecutarse aquí y no se presenta como una puerta activa.

El CI genera \`pnpm-audit.json\` y lo conserva como artefacto. La auditoría completa \`pnpm audit\` continúa como aviso hasta cerrar E2, tal como establece el plan maestro. Al cerrar E2, revisar la deuda residual, resolver o documentar cada excepción y convertir la auditoría en bloqueo.

No se debe afirmar que las dependencias nuevas están protegidas por Dependency Review mientras Dependency Graph no esté habilitado. La habilitación manual se realiza en GitHub: **Settings → Code security and analysis → Dependency graph → Enable**. Luego de activarlo, se puede reintroducir el workflow Dependency Review con umbral moderado o superior y hacerlo obligatorio.

Trivy publica el inventario de las imágenes para disponer de una línea base antes de convertir el escaneo de contenedores en bloqueo.

## Protección de la rama main

La configuración del workflow no activa por sí sola la protección de la rama. En GitHub, configurar un ruleset para \`main\` con:

1. Exigir pull request; no permitir push directo.
2. Exigir que la rama esté actualizada antes de integrar.
3. Exigir los ocho checks del workflow \`ci.yml\`.
4. Exigir resolución de conversaciones de revisión.
5. Exigir historial lineal y bloquear force-push y borrado.
6. Permitir únicamente squash merge como método de integración.

Los nombres de checks deben seleccionarse después de que esta versión del CI haya ejecutado al menos una vez y GitHub los haya publicado. El despliegue también verifica los ocho jobs del workflow \`ci.yml\` para el SHA exacto de \`main\`.

## Ejecución local

\`\`\`bash
pnpm install --frozen-lockfile
pnpm ci:policy:test
pnpm ci:policy
\`\`\`

El control incremental usa \`BASE_SHA\` cuando está disponible; en CI se entrega el SHA base del PR o el SHA anterior del push.

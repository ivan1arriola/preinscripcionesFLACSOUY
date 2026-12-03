# Exportación de preinscripciones

`GET /api/export/preinscripciones`: sólo lectura. Responde con `Cache-Control: private, no-store`.

## Autenticación

Cabecera `Authorization: Bearer <token>`. Las variables van en `.env.production` del servidor.

| Variable | Obligatoria | Efecto |
|---|---|---|
| `EXPORT_API_TOKEN` | Sí | Acceso analítico, sin nombre, apellido, correo ni teléfono. |
| `EXPORT_HASH_KEY` | Sí | Clave del `emailHash`. Si cambia, cambian todos los hashes. |
| `EXPORT_PII_TOKEN` | No | Acceso con datos personales: agrega `firstName`, `lastName` y `email`. |

Todas requieren 32 caracteres o más. `EXPORT_PII_TOKEN` además debe ser distinto de `EXPORT_API_TOKEN`; si es corto o igual, se ignora.

## Límite y registro

- 120 solicitudes por minuto por IP, incluidas las rechazadas por token inválido. Al superarlo responde `429` con `Retry-After` (segundos). Con `limit=500` alcanza para 60.000 filas por minuto. El contador vive en memoria de la API.
- Cada lectura con `EXPORT_PII_TOKEN` deja una línea `[Export]` en el log de la API con la ruta, `from`, `to` y la cantidad de ítems, sin datos personales.

## Parámetros

| Parámetro | Valor | Por defecto |
|---|---|---|
| `from` | `AAAA-MM-DD`, día de Montevideo incluido | sin límite |
| `to` | `AAAA-MM-DD`, día de Montevideo incluido | sin límite |
| `offerWpId` | id de la oferta en WordPress | todas |
| `limit` | 1 a 500 | 100 |
| `offset` | 0 o más | 0 |

## Respuesta

`{ ok, items, total, limit, offset }`, ordenado por fecha de envío e id, de más antiguo a más nuevo. `total` cuenta todo lo que coincide con los filtros.

| Campo | Contenido | Columna del CSV «Seguimiento de campañas» |
|---|---|---|
| `submissionId` | id de la preinscripción | |
| `submittedAt` | fecha y hora ISO 8601 en UTC | `fecha_hora` (el CSV la muestra en hora de Montevideo) |
| `targetId` | id del destino en el portal | |
| `targetKind` | `academic_offer` o `seminar` | `tipo` |
| `offerWpId` | id de la oferta en WordPress o `null` | |
| `offerName` | nombre de la oferta o seminario | `oferta` |
| `programTitle` | título del destino | |
| `edition` | cohorte o edición | `edicion` |
| `processingStatus` | estado del procesamiento | |
| `residenceCountry` | país de residencia | `pais` |
| `residenceCity`, `birthCountry` | ciudad de residencia y país de nacimiento | |
| `emailHash` | HMAC-SHA256 en hexadecimal del correo en minúsculas y sin espacios | |
| `utm.source`, `utm.medium`, `utm.campaign`, `utm.term`, `utm.content`, `utm.id` | parámetros de campaña | `utm_*` |
| `fbclid` | identificador de clic de Meta | `fbclid` |
| `firstName` | sólo con `EXPORT_PII_TOKEN` | `nombre` |
| `lastName` | sólo con `EXPORT_PII_TOKEN` | `apellido` |
| `email` | sólo con `EXPORT_PII_TOKEN` | `correo` |

Límites:

- Con cualquiera de los dos tokens, un país, ciudad, `utm` o `fbclid` que contenga `@` o `%40` sale como `null`.
- `offerWpId` sale del catálogo vigente: un destino que WordPress ya no publica queda en `null` y no entra en el filtro `offerWpId`.
- En preinscripciones sin seguimiento de campañas, `utm` y `fbclid` son `null`, y `offerName` y `edition` salen del catálogo vigente (`null` si el destino ya no se publica).
- El CSV sólo incluye preinscripciones con seguimiento; la API las incluye todas.

## Errores

| Código | Motivo |
|---|---|
| `400` | parámetro inválido |
| `401` | token ausente o incorrecto |
| `429` | se superó el límite por IP |
| `503` | falta `EXPORT_API_TOKEN` o `EXPORT_HASH_KEY`, o tienen menos de 32 caracteres |

## Ejemplo

```bash
curl -H "Authorization: Bearer REEMPLAZAR_POR_EL_TOKEN" \
  "https://preinscripciones.flacso.edu.uy/api/export/preinscripciones?from=2026-11-01&to=2026-11-30&limit=500"
```

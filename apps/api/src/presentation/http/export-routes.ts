import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AcademicCatalog } from '../../ports/academic-catalog.js';
import type { SubmissionRepository } from '../../ports/submission-repository.js';
import { montevideoDayStart, nextMontevideoMidnight } from '../../domain/campaign-tracking.js';
import { internalContacts, offerWpIdOf, toExportItem } from '../../domain/preinscription-export.js';

const MIN_SECRET_LENGTH = 32;

const day = z.string().date();
const querySchema = z.object({
  from: day.optional(),
  to: day.optional(),
  offerWpId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
  excludeInternal: z.enum(['0', '1']).default('0'),
});

function tokenMatches(authorization: string | undefined, expected: string): boolean {
  const provided = Buffer.from(authorization?.match(/^Bearer (.+)$/i)?.[1] ?? '');
  const expectedBuffer = Buffer.from(expected);
  return provided.length === expectedBuffer.length && crypto.timingSafeEqual(provided, expectedBuffer);
}

/** Exportación de sólo lectura. Nombre, apellido y correo sólo salen con EXPORT_PII_TOKEN. */
export function createExportRoutes(catalog: AcademicCatalog, repository: SubmissionRepository): Router {
  const router = Router();

  router.get('/preinscripciones', async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    const token = process.env.EXPORT_API_TOKEN?.trim() ?? '';
    const hashKey = process.env.EXPORT_HASH_KEY?.trim() ?? '';
    if (token.length < MIN_SECRET_LENGTH || hashKey.length < MIN_SECRET_LENGTH || !repository.listForExport) {
      res.status(503).json({ error: { code: 'EXPORT_NOT_CONFIGURED', message: 'La exportación no está configurada.' } });
      return;
    }
    const piiToken = process.env.EXPORT_PII_TOKEN?.trim() ?? '';
    // Un token personal corto o igual al analítico se ignora: nunca habilita datos personales.
    const piiEnabled = piiToken.length >= MIN_SECRET_LENGTH && piiToken !== token;
    const personalData = piiEnabled && tokenMatches(req.headers.authorization, piiToken);
    if (!tokenMatches(req.headers.authorization, token) && !personalData) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Token de exportación inválido o ausente.' } });
      return;
    }
    const query = querySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: { code: 'INVALID_QUERY', message: 'Parámetros de consulta inválidos.' } });
      return;
    }
    const { from, to, offerWpId, limit, offset, excludeInternal } = query.data;
    const internal = internalContacts(process.env.EXPORT_INTERNAL_DOMAINS, process.env.EXPORT_INTERNAL_EMAILS);

    // El id del destino es un hash de la cohorte: la oferta de WordPress sólo se conoce por el catálogo vigente.
    // shortcut: un destino que WordPress ya no publica queda sin offerWpId; si hace falta el histórico, guardarlo en `targets`.
    const targets = new Map((await catalog.listTargets()).map((target) => [target.id, target]));
    const { rows, total } = await repository.listForExport({
      from: from ? montevideoDayStart(from) : undefined,
      before: to ? nextMontevideoMidnight(montevideoDayStart(to)) : undefined,
      targetIds: offerWpId ? [...targets.values()].filter((t) => offerWpIdOf(t) === offerWpId).map((t) => t.id) : undefined,
      excludeInternal: excludeInternal === '1' ? internal : undefined,
      limit,
      offset,
    });

    if (personalData) {
      console.log(`[Export] Lectura con datos personales: ${req.baseUrl}${req.path} from=${from ?? '-'} to=${to ?? '-'} items=${rows.length}`);
    }

    res.json({
      ok: true,
      items: rows.map((row) => toExportItem(row, targets.get(row.targetId), hashKey, personalData, internal)),
      total,
      limit,
      offset,
    });
  });

  return router;
}

import type { AcademicTarget, FormDefinition } from '@flacso/contracts';
import type { AcademicCatalog } from '../ports/academic-catalog.js';
import { getCanonicalFormDefinition } from '../domain/canonical-forms.js';
import { mauticTargetCode } from '../domain/mautic-contact.js';
import { normalizePermalink, resolvePermalinks } from '../domain/permalink-availability.js';
import { CACHED_CATALOG_MAX_AGE_MS } from './submit-preinscription.js';

export const FORM_REVALIDATION_MAX_AGE_MS = 15 * 1000;

export type GetTargetFormResult =
  | { ok: true; form: FormDefinition }
  | { ok: false; code: 'NOT_FOUND' | 'INCOMPATIBLE_FORM' | 'CLOSED' | 'CATALOG_UNAVAILABLE'; message: string; issues?: string[] };

type CatalogFormResolution =
  | { ok: true; targets: AcademicTarget[] }
  | { ok: false };

async function resolveCatalogForForm(catalog: AcademicCatalog): Promise<CatalogFormResolution> {
  if (!catalog.listCachedTargets) {
    try {
      return { ok: true, targets: await catalog.revalidateTargets() };
    } catch (error) {
      console.warn(
        '[Catalog] Revalidación no disponible; usando catálogo cacheado:',
        error instanceof Error ? error.message : error,
      );
      return { ok: true, targets: await catalog.listTargets() };
    }
  }

  const recent = await catalog.listCachedTargets(FORM_REVALIDATION_MAX_AGE_MS);
  if (recent !== null) {
    return { ok: true, targets: recent };
  }

  try {
    return { ok: true, targets: await catalog.revalidateTargets() };
  } catch (error) {
    console.warn(
      '[Catalog] Revalidación no disponible; usando catálogo guardado:',
      error instanceof Error ? error.message : error,
    );
    const cached = await catalog.listCachedTargets(CACHED_CATALOG_MAX_AGE_MS);
    return cached !== null ? { ok: true, targets: cached } : { ok: false };
  }
}

export async function getTargetForm(
  catalog: AcademicCatalog,
  targetId: string = '',
): Promise<GetTargetFormResult> {
  // Cohortes y ediciones: el enlace de preinscripción debe resolver a este destino.
  const catalogResult = await resolveCatalogForForm(catalog);
  if (!catalogResult.ok) {
    return {
      ok: false,
      code: 'CATALOG_UNAVAILABLE',
      message: 'El catálogo académico no está disponible temporalmente. Intentá nuevamente en unos minutos.',
    };
  }
  const allTargets = catalogResult.targets;
  const target = allTargets.find((candidate) => candidate.id === targetId);
  if (!target) {
    return {
      ok: false,
      code: 'NOT_FOUND',
      message: `No se encontró el destino académico con ID "${targetId}".`,
    };
  }
  if (!target.registrationOpen) {
    return {
      ok: false,
      code: 'CLOSED',
      message: 'La preinscripción para este destino académico se encuentra cerrada.',
    };
  }
  const resolutions = resolvePermalinks(allTargets);
  const rawUrl = target.urls?.legacyRegistration;
  const permalink = rawUrl && rawUrl.trim() ? normalizePermalink(rawUrl) : null;
  const resolution = permalink ? resolutions.get(permalink) : undefined;

  if (resolution) {
    if (resolution.status === 'conflict') {
      return {
        ok: false,
        code: 'CLOSED',
        message: 'La preinscripción para esta propuesta presenta un conflicto en el catálogo.',
      };
    }
    if (resolution.status === 'closed' || resolution.targetId !== target.id) {
      return {
        ok: false,
        code: 'CLOSED',
        message: 'La preinscripción para este destino académico se encuentra cerrada.',
      };
    }
  } else if (target.registrationAvailability === 'conflict' || target.registrationAvailability === 'closed') {
    return {
      ok: false,
      code: 'CLOSED',
      message: 'La preinscripción para este destino académico se encuentra cerrada.',
    };
  }

  const agreements = catalog.listAgreements
    ? await catalog.listAgreements()
    : [];

  const composition = getCanonicalFormDefinition(target, agreements);
  if (!composition.ok) {
    return {
      ok: false,
      code: 'INCOMPATIBLE_FORM',
      message: composition.error.message,
      issues: composition.error.issues,
    };
  }

  return {
    ok: true,
    form: { ...composition.value, offerCode: mauticTargetCode(target) },
  };
}

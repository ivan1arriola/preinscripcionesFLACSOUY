import { describe, it, expect, vi } from 'vitest';
import type { AcademicCatalog } from '../ports/academic-catalog.js';
import type { AcademicTarget } from '@flacso/contracts';
import { FORM_REVALIDATION_MAX_AGE_MS, getTargetForm } from './get-target-form.js';
import { CACHED_CATALOG_MAX_AGE_MS } from './submit-preinscription.js';
import { WordPressAcademicCatalog } from '../infrastructure/wordpress/wordpress-academic-catalog.js';
import { MemoryWordPressCache } from '../infrastructure/wordpress/wordpress-cache.js';
import type { WordPressClient, WordPressV1Response } from '../infrastructure/wordpress/wordpress-client.js';

describe('getTargetForm Use Case', () => {
  const createMockCatalog = (targets: AcademicTarget[]): AcademicCatalog => ({
    listTargets: async () => targets,
    getTarget: async (id: string) => targets.find((t) => t.id === id) ?? null,
    revalidateTarget: async (id: string) => targets.find((t) => t.id === id) ?? null,
    revalidateTargets: async () => targets,
  });

  const baseSeminar = (id: string, editionId: number, open: boolean, availability?: 'open' | 'closed' | 'conflict'): AcademicTarget => ({
    id,
    kind: 'seminar',
    title: `Seminario Test Edición ${editionId}`,
    registrationOpen: open,
    registrationAvailability: availability,
    configRevision: 'rev-1',
    wordpress: { seminarId: 10, editionId },
    seminar: { id: 10, slug: 'sem-test', name: 'Seminario Test', type: 'seminar' },
    orientations: [],
    mentions: [],
    urls: { legacyRegistration: 'https://flacso.edu.uy/seminario/test/' },
  });

  it('rejects a closed academic offer target', async () => {
    const offer: AcademicTarget = {
      id: 'offer-closed',
      kind: 'academic_offer',
      title: 'Diploma Cerrado',
      offerType: 'diploma',
      registrationOpen: false,
      configRevision: 'rev-1',
      orientations: [],
      mentions: [],
    };
    const catalog = createMockCatalog([offer]);
    const result = await getTargetForm(catalog, 'offer-closed');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CLOSED');
    }
  });

  it('rejects a closed seminar edition', async () => {
    const targets = [
      baseSeminar('sem-1', 1, false, 'closed'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const catalog = createMockCatalog(targets);
    const result = await getTargetForm(catalog, 'sem-1');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CLOSED');
    }
  });

  it('rejects an edition in conflict (multiple open editions)', async () => {
    const targets = [
      baseSeminar('sem-1', 1, true, 'open'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const catalog = createMockCatalog(targets);
    const result = await getTargetForm(catalog, 'sem-1');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CLOSED');
    }
  });

  it('allows a unique open seminar edition to compose form', async () => {
    const targets = [
      baseSeminar('sem-1', 1, false, 'closed'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const catalog = createMockCatalog(targets);
    const result = await getTargetForm(catalog, 'sem-2');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.form.targetId).toBe('sem-2');
      expect(result.form.offerCode).toBe('seminario-test');
      expect(result.form.profileVersionId).toBe('canonical-v3');
      expect(result.form.steps).toHaveLength(5);
      expect(result.form.documents).toHaveLength(3);
    }
  });

  it('uses cached targets when WordPress revalidation times out', async () => {
    const targets = [
      baseSeminar('sem-1', 1, false, 'closed'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const catalog = createMockCatalog(targets);
    catalog.revalidateTargets = async () => {
      throw new Error('WordPress timeout');
    };

    const result = await getTargetForm(catalog, 'sem-2');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.form.targetId).toBe('sem-2');
  });

  it('composes canonical form for maestria with 2 recommendation letters and 6 total documents', async () => {
    const maestriaOffer: AcademicTarget = {
      id: 'maestria-test',
      kind: 'academic_offer',
      title: 'Maestría en Políticas Públicas',
      offerType: 'maestria',
      registrationOpen: true,
      configRevision: 'wp-rev-m1',
      orientations: [],
      mentions: [],
    };
    const catalog = createMockCatalog([maestriaOffer]);
    const result = await getTargetForm(catalog, 'maestria-test');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.form.profileVersionId).toBe('canonical-v3');
      expect(result.form.recommendationLettersCount).toBe(2);
      expect(result.form.documents).toHaveLength(6);
      const keys = result.form.documents.map((d) => d.key);
      expect(keys).toEqual([
        'identidad',
        'cv',
        'titulo',
        'cartaMotivacion',
        'cartaRecomendacion1',
        'cartaRecomendacion2',
      ]);
    }
  });

  it('reuses listCachedTargets(15_000) without calling revalidateTargets when recent cache exists', async () => {
    const targets = [
      baseSeminar('sem-1', 1, false, 'closed'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const revalidateTargets = vi.fn(async () => targets);
    const listCachedTargets = vi.fn(async () => targets);
    const catalog: AcademicCatalog = {
      ...createMockCatalog(targets),
      revalidateTargets,
      listCachedTargets,
    };

    const result = await getTargetForm(catalog, 'sem-2');

    expect(result.ok).toBe(true);
    expect(listCachedTargets).toHaveBeenCalledTimes(1);
    expect(listCachedTargets).toHaveBeenCalledWith(FORM_REVALIDATION_MAX_AGE_MS);
    expect(revalidateTargets).not.toHaveBeenCalled();
  });

  it('calls revalidateTargets when listCachedTargets(15_000) returns null', async () => {
    const targets = [
      baseSeminar('sem-1', 1, false, 'closed'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const revalidateTargets = vi.fn(async () => targets);
    const listCachedTargets = vi.fn(async () => null);
    const catalog: AcademicCatalog = {
      ...createMockCatalog(targets),
      revalidateTargets,
      listCachedTargets,
    };

    const result = await getTargetForm(catalog, 'sem-2');

    expect(result.ok).toBe(true);
    expect(listCachedTargets).toHaveBeenCalledWith(FORM_REVALIDATION_MAX_AGE_MS);
    expect(revalidateTargets).toHaveBeenCalledTimes(1);
  });

  it('falls back to listCachedTargets(CACHED_CATALOG_MAX_AGE_MS) when revalidateTargets fails and returns CATALOG_UNAVAILABLE when that is null', async () => {
    const targets = [
      baseSeminar('sem-1', 1, false, 'closed'),
      baseSeminar('sem-2', 2, true, 'open'),
    ];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const listTargets = vi.fn(async () => targets);
      const listCachedWithFallback = vi.fn(async (maxAgeMs: number) =>
        maxAgeMs === CACHED_CATALOG_MAX_AGE_MS ? targets : null,
      );
      const catalogWithFallback: AcademicCatalog = {
        ...createMockCatalog(targets),
        listTargets,
        revalidateTargets: async () => {
          throw new Error('WordPress timeout');
        },
        listCachedTargets: listCachedWithFallback,
      };

      const recovered = await getTargetForm(catalogWithFallback, 'sem-2');
      expect(recovered.ok).toBe(true);
      expect(listCachedWithFallback).toHaveBeenNthCalledWith(1, FORM_REVALIDATION_MAX_AGE_MS);
      expect(listCachedWithFallback).toHaveBeenNthCalledWith(2, CACHED_CATALOG_MAX_AGE_MS);
      expect(listTargets).not.toHaveBeenCalled();

      const listCachedExpired = vi.fn(async () => null);
      const catalogExpired: AcademicCatalog = {
        ...createMockCatalog(targets),
        listTargets,
        revalidateTargets: async () => {
          throw new Error('WordPress down');
        },
        listCachedTargets: listCachedExpired,
      };

      const unavailable = await getTargetForm(catalogExpired, 'sem-2');
      expect(unavailable).toEqual({
        ok: false,
        code: 'CATALOG_UNAVAILABLE',
        message: 'El catálogo académico no está disponible temporalmente. Intentá nuevamente en unos minutos.',
      });
      expect(listCachedExpired).toHaveBeenNthCalledWith(1, FORM_REVALIDATION_MAX_AGE_MS);
      expect(listCachedExpired).toHaveBeenNthCalledWith(2, CACHED_CATALOG_MAX_AGE_MS);
      expect(listTargets).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  describe('WordPressAcademicCatalog + MemoryWordPressCache integration', () => {
    const wpResponse = (open: boolean): WordPressV1Response => ({
      version: 1,
      targets: [
        {
          id: 'davia-c11',
          kind: 'academic_offer',
          title: 'Cohorte XI',
          registrationOpen: open,
          registrationWindow: { from: null, until: null },
          configRevision: open ? 'rev-open' : 'rev-closed',
          offer: {
            id: 12295,
            slug: 'davia',
            name: 'DAVIA',
            type: 'diploma',
          },
          orientations: [],
          mentions: [],
          urls: {
            public: 'https://example.test/ofertas/davia',
          },
        },
      ],
    });

    it('returns CATALOG_UNAVAILABLE (not an uncaught exception) on cold cache when WordPress is down', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const client = {
          getPreinscriptions: vi.fn(async () => {
            throw new Error('WordPress unreachable');
          }),
          getAgreements: vi.fn(async () => []),
        } as unknown as WordPressClient;
        const catalog = new WordPressAcademicCatalog(client, new MemoryWordPressCache(), { ttlSeconds: 60 });

        const result = await getTargetForm(catalog, 'davia-c11');

        expect(result).toEqual({
          ok: false,
          code: 'CATALOG_UNAVAILABLE',
          message: 'El catálogo académico no está disponible temporalmente. Intentá nuevamente en unos minutos.',
        });
      } finally {
        warn.mockRestore();
      }
    });

    it('returns CATALOG_UNAVAILABLE (not CLOSED) when cache is older than 6h with a closed target and WordPress is down', async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        vi.setSystemTime(new Date('2026-12-03T06:00:00Z'));
        const getPreinscriptions = vi.fn(async () => wpResponse(false));
        const client = {
          getPreinscriptions,
          getAgreements: vi.fn(async () => []),
        } as unknown as WordPressClient;
        const catalog = new WordPressAcademicCatalog(client, new MemoryWordPressCache(), { ttlSeconds: 60 });

        await catalog.revalidateTargets();

        vi.setSystemTime(new Date(Date.now() + CACHED_CATALOG_MAX_AGE_MS + 1000));
        getPreinscriptions.mockRejectedValueOnce(new Error('WordPress down'));

        const result = await getTargetForm(catalog, 'davia-c11');

        expect(result).toEqual({
          ok: false,
          code: 'CATALOG_UNAVAILABLE',
          message: 'El catálogo académico no está disponible temporalmente. Intentá nuevamente en unos minutos.',
        });
      } finally {
        warn.mockRestore();
        vi.useRealTimers();
      }
    });

    it('revalidates after 15s even inside 60s TTL when a closed target reopens in WordPress', async () => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2026-12-03T06:00:00Z'));
        const getPreinscriptions = vi
          .fn<() => Promise<WordPressV1Response>>()
          .mockResolvedValueOnce(wpResponse(false))
          .mockResolvedValueOnce(wpResponse(true));
        const client = {
          getPreinscriptions,
          getAgreements: vi.fn(async () => []),
        } as unknown as WordPressClient;
        const catalog = new WordPressAcademicCatalog(client, new MemoryWordPressCache(), { ttlSeconds: 60 });

        await catalog.revalidateTargets();

        // 20 s > 15 s (FORM_REVALIDATION_MAX_AGE_MS), aunque siga dentro del TTL de 60 s.
        vi.setSystemTime(new Date(Date.now() + 20 * 1000));

        const result = await getTargetForm(catalog, 'davia-c11');

        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.form.targetId).toBe('davia-c11');
          expect(result.form.configRevision).toBe('rev-open');
        }
        expect(getPreinscriptions).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

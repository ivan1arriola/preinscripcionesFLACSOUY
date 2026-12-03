import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AcademicTarget } from '@flacso/contracts';
import type { AcademicCatalog } from '../../ports/academic-catalog.js';
import { createApp } from './app.js';
import { FixtureAcademicCatalog } from '../../infrastructure/fixtures/fixture-academic-catalog.js';
import { InMemorySubmissionRepository } from '../../infrastructure/database/in-memory-submission-repository.js';

describe('Target HTTP Routes', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const catalog = new FixtureAcademicCatalog();
    const repository = new InMemorySubmissionRepository();
    const app = createApp({ catalog, repository });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://localhost:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/targets returns list of discovered targets with diagnostics', async () => {
    const res = await fetch(`${baseUrl}/api/targets`);
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.targets).toBeDefined();
    expect(Array.isArray(data.targets)).toBe(true);
    expect(data.targets.length).toBeGreaterThanOrEqual(4);

    const davia = data.targets.find((t: any) => t.id === 'davia-c11');
    expect(davia.status).toBe('operational');
    expect(davia?.urls?.edit).toBeUndefined();
  });

  it('GET /api/targets/:id returns FormDefinition for valid open target', async () => {
    const res = await fetch(`${baseUrl}/api/targets/davia-c11`);
    expect(res.status).toBe(200);

    const form = await res.json();
    expect(form.targetId).toBe('davia-c11');
    expect(form.configRevision).toBe('davia-c11-v1');
    expect(form.inputs).toBeDefined();
    expect(form.orientations).toBeDefined();
  });

  it('GET /api/targets/:id returns 404 for unknown target', async () => {
    const res = await fetch(`${baseUrl}/api/targets/target-no-existe`);
    expect(res.status).toBe(404);

    const data = await res.json();
    expect(data.error.code).toBe('NOT_FOUND');
  });

  it('GET /api/targets/:id returns 409 for incompatible target', async () => {
    const res = await fetch(`${baseUrl}/api/targets/oferta-incompatible`);
    expect(res.status).toBe(409);

    const data = await res.json();
    expect(data.error.code).toBe('INCOMPATIBLE_FORM');
    expect(data.error.issues).toBeDefined();
  });

  it('GET /api/targets/:id returns 409 CLOSED when target is closed in revalidated or recent catalog', async () => {
    const closedTarget: AcademicTarget = {
      id: 'davia-closed',
      kind: 'academic_offer',
      title: 'DAVIA Cerrada',
      offerType: 'diploma',
      registrationOpen: false,
      configRevision: 'rev-closed',
      orientations: [],
      mentions: [],
    };
    const catalog: AcademicCatalog = {
      listTargets: async () => [closedTarget],
      getTarget: async () => closedTarget,
      revalidateTarget: async () => closedTarget,
      revalidateTargets: async () => [closedTarget],
      listCachedTargets: async () => [closedTarget],
    };
    const customApp = createApp({ catalog, repository: new InMemorySubmissionRepository() });
    let customServer!: Server;
    await new Promise<void>((resolve) => {
      customServer = customApp.listen(0, () => resolve());
    });
    try {
      const addr = customServer.address();
      if (!addr || typeof addr === 'string') throw new Error('server address missing');
      const customBaseUrl = `http://localhost:${addr.port}`;

      const closedRes = await fetch(`${customBaseUrl}/api/targets/davia-closed`);
      expect(closedRes.status).toBe(409);
      expect((await closedRes.json()).error.code).toBe('CLOSED');
    } finally {
      await new Promise<void>((resolve) => customServer.close(() => resolve()));
    }
  });

  it('GET /api/targets/:id returns 503 CATALOG_UNAVAILABLE when revalidation fails and no recent cache exists even if getTarget returns stale data', async () => {
    const staleTarget: AcademicTarget = {
      id: 'davia-stale',
      kind: 'academic_offer',
      title: 'DAVIA Stale',
      offerType: 'diploma',
      registrationOpen: false,
      configRevision: 'rev-stale',
      orientations: [],
      mentions: [],
    };
    const catalog: AcademicCatalog = {
      listTargets: async () => [staleTarget],
      getTarget: async () => staleTarget,
      revalidateTarget: async () => null,
      revalidateTargets: async () => {
        throw new Error('WordPress down');
      },
      listCachedTargets: async () => null,
    };
    const customApp = createApp({ catalog, repository: new InMemorySubmissionRepository() });
    let customServer!: Server;
    await new Promise<void>((resolve) => {
      customServer = customApp.listen(0, () => resolve());
    });
    try {
      const addr = customServer.address();
      if (!addr || typeof addr === 'string') throw new Error('server address missing');
      const customBaseUrl = `http://localhost:${addr.port}`;

      const unavailableRes = await fetch(`${customBaseUrl}/api/targets/davia-stale`);
      expect(unavailableRes.status).toBe(503);
      expect((await unavailableRes.json()).error.code).toBe('CATALOG_UNAVAILABLE');
    } finally {
      await new Promise<void>((resolve) => customServer.close(() => resolve()));
    }
  });
});

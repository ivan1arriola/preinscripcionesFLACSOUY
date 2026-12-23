import crypto from 'node:crypto';
import type { Server } from 'node:http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { FixtureAcademicCatalog } from '../../infrastructure/fixtures/fixture-academic-catalog.js';
import { EXPORT_VALUE_KEYS, toExportItem, type PreinscriptionExportRow } from '../../domain/preinscription-export.js';

const TOKEN = 't'.repeat(32);
const PII_TOKEN = 'p'.repeat(32);
const HASH_KEY = 'h'.repeat(32);

const row: PreinscriptionExportRow = {
  submissionId: 'sub_1',
  submittedAt: new Date('2026-11-02T12:00:00Z'),
  targetId: 'davia-c11',
  targetKind: 'academic_offer',
  programTitle: 'DAVIA Cohorte 11',
  tracking: null,
  processingStatus: 'success',
  values: { email: '  Ana.Perez@Example.TEST ', nombre1: 'Ana', nombre2: 'María', apellido1: 'Pérez', paisResidencia: 'Uruguay', ciudadResidencia: 'ana@example.test', paisNacimiento: 'Chile' },
  utm: { source: 'ig', medium: 'ana%40example.test', campaign: 'c1', content: null, term: 'ana@example.test', id: '1202' },
  fbclid: 'IwAR-test',
  fbc: 'fb.1.1700000000.IwAR-test',
  landingUrl: 'https://flacso.edu.uy/diploma-davia/',
  referrer: 'https://l.facebook.com/l.php',
};

describe('GET /api/export/preinscripciones', () => {
  const listForExport = vi.fn(async (): Promise<{ rows: PreinscriptionExportRow[]; total: number }> => ({ rows: [row], total: 7 }));
  let server: Server;
  let url: string;

  beforeAll(async () => {
    const app = createApp({ catalog: new FixtureAcademicCatalog(), repository: { listForExport } as any, rateLimits: false });
    await new Promise<void>((resolve) => { server = app.listen(0, () => resolve()); });
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/export/preinscripciones`;
  });
  afterAll(() => { server.close(); });
  beforeEach(() => {
    vi.stubEnv('EXPORT_API_TOKEN', TOKEN);
    vi.stubEnv('EXPORT_HASH_KEY', HASH_KEY);
    vi.stubEnv('EXPORT_PII_TOKEN', PII_TOKEN);
    listForExport.mockClear();
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  const get = (query = '', token: string | null = TOKEN) =>
    fetch(url + query, { headers: token ? { Authorization: `Bearer ${token}` } : {} });

  it.each(['EXPORT_API_TOKEN', 'EXPORT_HASH_KEY'])('responde 503 si %s falta o es corta', async (name) => {
    for (const value of ['', 'x'.repeat(31)]) {
      vi.stubEnv(name, value);
      const response = await get();
      expect(response.status).toBe(503);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    }
    expect(listForExport).not.toHaveBeenCalled();
  });

  it('marca los correos del equipo y los excluye sólo si se pide', async () => {
    let body = await (await get()).json();
    expect(body.items[0].internal).toBe(false);
    expect(listForExport.mock.lastCall).toEqual([expect.objectContaining({ excludeInternal: undefined })]);

    vi.stubEnv('EXPORT_INTERNAL_EMAILS', ' Ana.Perez@Example.TEST ');
    body = await (await get('?excludeInternal=1')).json();
    expect(body.items[0].internal).toBe(true);
    expect(listForExport.mock.lastCall).toEqual([expect.objectContaining({
      excludeInternal: { domains: ['flacso.edu.uy'], emails: ['ana.perez@example.test'] },
    })]);

    expect((await get('?excludeInternal=si')).status).toBe(400);
  });

  it('responde 401 sin token o con uno incorrecto', async () => {
    for (const token of [null, 'x'.repeat(32), `${TOKEN}x`]) {
      expect((await get('', token)).status).toBe(401);
    }
    expect(listForExport).not.toHaveBeenCalled();
  });

  it('entrega sólo la lista blanca, con el correo como HMAC y sin textos con correos', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const text = await response.text();
    expect(text.toLowerCase()).not.toMatch(/example\.test|"ana|pérez|firstname|lastname|"email"/);
    expect(JSON.parse(text)).toStrictEqual({
      ok: true,
      total: 7,
      limit: 100,
      offset: 0,
      items: [{
        submissionId: 'sub_1',
        submittedAt: '2026-11-02T12:00:00.000Z',
        targetId: 'davia-c11',
        targetKind: 'academic_offer',
        offerWpId: 12295,
        offerCode: 'davia',
        offerName: 'Diploma Superior en Aprendizaje Visual e Inteligencia Artificial',
        programTitle: 'DAVIA Cohorte 11',
        edition: null,
        processingStatus: 'success',
        residenceCountry: 'Uruguay',
        residenceCountryCode: 'UY',
        residenceCity: null,
        birthCountry: 'Chile',
        emailHash: crypto.createHmac('sha256', HASH_KEY).update('ana.perez@example.test').digest('hex'),
        internal: false,
        utm: { source: 'ig', medium: null, campaign: 'c1', content: null, term: null, id: '1202' },
        fbclid: 'IwAR-test',
        hasFbclid: true,
        landingUrl: 'https://flacso.edu.uy/diploma-davia/',
        referrer: 'https://l.facebook.com/l.php',
      }],
    });
  });

  const items = async (token: string) => ((await (await get('', token)).json()) as { items: Record<string, unknown>[] }).items;

  it('registra sólo las lecturas con datos personales, sin datos personales en el log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await get('?from=2026-11-01', TOKEN);
      expect(log).not.toHaveBeenCalled();
      await get('?from=2026-11-01', PII_TOKEN);
      expect(log.mock.calls).toEqual([['[Export] Lectura con datos personales: /api/export/preinscripciones from=2026-11-01 to=- items=1']]);
    } finally {
      log.mockRestore();
    }
  });

  it('limita por IP, contando los intentos con token inválido', async () => {
    const app = createApp({
      catalog: new FixtureAcademicCatalog(), repository: { listForExport } as any,
      rateLimits: { export: { windowMs: 60_000, max: 2 } },
    });
    const limited = await new Promise<Server>((resolve) => { const s = app.listen(0, () => resolve(s)); });
    try {
      const target = `http://127.0.0.1:${(limited.address() as { port: number }).port}/api/export/preinscripciones`;
      const attempt = (token: string) => fetch(target, { headers: { Authorization: `Bearer ${token}` } });
      expect((await attempt('malo')).status).toBe(401);
      expect((await attempt('malo')).status).toBe(401);
      const blocked = await attempt(PII_TOKEN);
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('retry-after')).toBeTruthy();
      expect(listForExport).not.toHaveBeenCalled();
    } finally {
      limited.close();
    }
  });

  it('con el token personal agrega nombre, apellido y correo, y nada más', async () => {
    const [analytic] = await items(TOKEN);
    const [personal] = await items(PII_TOKEN);
    expect(personal).toStrictEqual({ ...analytic, firstName: 'Ana María', lastName: 'Pérez', email: 'ana.perez@example.test', fbc: 'fb.1.1700000000.IwAR-test' });
  });

  it('el token sin datos personales nunca incluye fbc ni nombre, y marca si hubo fbclid', async () => {
    const [withClick] = await items(TOKEN);
    expect(withClick).toMatchObject({ hasFbclid: true, residenceCountryCode: 'UY' });
    expect(withClick).not.toHaveProperty('fbc');
    listForExport.mockResolvedValueOnce({ rows: [{ ...row, fbclid: null, fbc: null, landingUrl: 'https://x.test/?e=ana@example.test', referrer: null }], total: 1 });
    const [noClick] = await items(TOKEN);
    expect(noClick).toMatchObject({ hasFbclid: false, landingUrl: null, referrer: null });
  });

  it('prefiere lo registrado en el seguimiento de campañas, como el CSV', async () => {
    const tracking = { nombre: 'Anita', apellido: 'P.', correo: 'anita@example.test', oferta: 'DAVIA', edicion: 'Cohorte 11' };
    listForExport.mockResolvedValueOnce({ rows: [{ ...row, tracking }], total: 1 });
    expect((await items(PII_TOKEN))[0]).toMatchObject({
      firstName: 'Anita', lastName: 'P.', email: 'anita@example.test', offerName: 'DAVIA', edition: 'Cohorte 11',
    });
  });

  it('sin seguimiento ni destino en el catálogo deja oferta y edición en null', async () => {
    listForExport.mockResolvedValueOnce({ rows: [{ ...row, targetId: 'retirado', values: {} }], total: 1 });
    expect((await items(PII_TOKEN))[0]).toMatchObject({
      offerWpId: null, offerName: null, edition: null, firstName: null, lastName: null, email: null,
    });
  });

  it('un token personal igual al analítico no habilita datos personales', async () => {
    vi.stubEnv('EXPORT_PII_TOKEN', TOKEN);
    expect((await items(TOKEN))[0]).not.toHaveProperty('email');
    expect((await get('', PII_TOKEN)).status).toBe(401);
  });

  it('un token personal corto o ausente se ignora', async () => {
    for (const value of ['', 'p'.repeat(31)]) {
      vi.stubEnv('EXPORT_PII_TOKEN', value);
      expect((await get('', value || PII_TOKEN)).status).toBe(401);
      expect((await items(TOKEN))[0]).not.toHaveProperty('email');
    }
  });

  it('traduce días de Montevideo, oferta y paginación al filtro', async () => {
    expect((await get('?from=2026-11-01&to=2026-11-02&offerWpId=12295&limit=500&offset=20')).status).toBe(200);
    expect(listForExport).toHaveBeenLastCalledWith({
      from: new Date('2026-11-01T03:00:00Z'),
      before: new Date('2026-11-03T03:00:00Z'),
      targetIds: ['davia-c11'],
      limit: 500,
      offset: 20,
    });
    await get('?offerWpId=999999');
    expect(listForExport).toHaveBeenLastCalledWith(expect.objectContaining({ targetIds: [] }));
  });

  it.each(['?from=2026-02-30', '?to=ayer', '?limit=501', '?limit=0', '?offset=-1', '?offerWpId=abc'])('rechaza %s', async (query) => {
    expect((await get(query)).status).toBe(400);
    expect(listForExport).not.toHaveBeenCalled();
  });

  it('captura rechazos asíncronos nativamente con Express 5 devolviendo 500', async () => {
    listForExport.mockRejectedValueOnce(new Error('PostgreSQL no responde'));
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);

    try {
      const response = await get();
      expect(response.status).toBe(500);
      expect((await response.json()).error.code).toBe('INTERNAL_ERROR');
      expect(rejections).toHaveLength(0);

      const ok = await get();
      expect(ok.status).toBe(200);
    } finally {
      process.off('unhandledRejection', onRejection);
    }
  });

  it('excluye apoyosAccesibilidad de EXPORT_VALUE_KEYS y de la exportación aunque exista en row.values (R3)', async () => {
    expect(EXPORT_VALUE_KEYS as readonly string[]).not.toContain('apoyosAccesibilidad');

    const rowWithHealthData = {
      ...row,
      values: {
        ...row.values,
        apoyosAccesibilidad: 'Dato sensible de accesibilidad',
      },
    } as unknown as PreinscriptionExportRow;

    const exportedItem = toExportItem(rowWithHealthData, undefined, HASH_KEY, true);
    expect(JSON.stringify(exportedItem)).not.toContain('Dato sensible de accesibilidad');
    expect(JSON.stringify(exportedItem)).not.toContain('apoyosAccesibilidad');

    listForExport.mockResolvedValueOnce({ rows: [rowWithHealthData], total: 1 });
    const response = await get('', PII_TOKEN);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).not.toContain('Dato sensible de accesibilidad');
    expect(body).not.toContain('apoyosAccesibilidad');
  });
});

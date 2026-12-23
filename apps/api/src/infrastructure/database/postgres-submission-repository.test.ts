import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  sql,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
} from 'kysely';
import { createKyselyDb, type KyselyDb } from './kysely.js';
import type { DatabaseSchema } from './schema.js';
import { PostgresSubmissionRepository } from './postgres-submission-repository.js';
import { runMigrations } from './migrate.js';

describe('PostgresSubmissionRepository.listCampaignTracking (unit)', () => {
  function createMockDb(rows: Array<Record<string, unknown>>) {
    const executed: CompiledQuery[] = [];
    const connection: DatabaseConnection = {
      async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
        executed.push(compiledQuery);
        return { rows: rows as R[] };
      },
      async *streamQuery() {
        throw new Error('streamQuery not implemented');
      },
    };
    const driver: Driver = {
      async init() {},
      async acquireConnection() {
        return connection;
      },
      async beginTransaction() {},
      async commitTransaction() {},
      async rollbackTransaction() {},
      async releaseConnection() {},
      async destroy() {},
    };
    const db = new Kysely<DatabaseSchema>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => driver,
        createIntrospector: (instance) => new PostgresIntrospector(instance),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
    });
    return { db, executed };
  }

  it('hace LEFT JOIN de fuente, fuenteDetalle y fuenteOtros sin apoyosAccesibilidad y soporta filas sin UTM o legadas', async () => {
    const createdAt = new Date('2026-04-01T15:00:00Z');
    const { db, executed } = createMockDb([
      {
        id: 'ct_1',
        submission_id: 'sub_1',
        nombre: 'Sofía',
        apellido: 'Pérez',
        correo: 'sofia@example.test',
        oferta: 'Maestría X',
        oferta_tipo: 'academic_offer',
        edicion: 'Cohorte 1',
        pais: 'Uruguay',
        utm_source: null,
        utm_medium: null,
        utm_campaign: null,
        utm_term: null,
        utm_content: null,
        utm_id: null,
        fbclid: null,
        created_at: createdAt,
        canal: 'Otro',
        canal_detalle: 'Feria',
        otros_canales: 'Instagram, Web',
      },
      {
        id: 'ct_2',
        submission_id: 'sub_2',
        nombre: 'Ana',
        apellido: 'Gómez',
        correo: 'ana@example.test',
        oferta: 'Maestría X',
        oferta_tipo: 'academic_offer',
        edicion: 'Cohorte 1',
        pais: null,
        utm_source: 'ig',
        utm_medium: null,
        utm_campaign: null,
        utm_term: null,
        utm_content: null,
        utm_id: null,
        fbclid: null,
        created_at: createdAt,
        canal: null,
        canal_detalle: null,
        otros_canales: null,
      },
    ]);

    const repo = new PostgresSubmissionRepository(db);
    const from = new Date('2026-04-01T03:00:00Z');
    const to = new Date('2026-04-02T03:00:00Z');
    const rows = await repo.listCampaignTracking({ from, to });

    expect(executed).toHaveLength(1);
    const query = executed[0]!;
    expect(query.sql).toContain('left join "submission_values" as "sv_canal"');
    expect(query.sql).toContain('left join "submission_values" as "sv_detalle"');
    expect(query.sql).toContain('left join "submission_values" as "sv_otros"');
    expect(query.sql).toContain('"ct"."created_at" >=');
    expect(query.sql).toContain('"ct"."created_at" <');
    expect(query.sql).toContain('order by "ct"."created_at" desc');
    expect(query.sql).not.toContain('apoyosAccesibilidad');
    expect(query.parameters).toContain('fuente');
    expect(query.parameters).toContain('fuenteDetalle');
    expect(query.parameters).toContain('fuenteOtros');
    expect(query.parameters).not.toContain('apoyosAccesibilidad');

    expect(rows[0]).toMatchObject({
      submissionId: 'sub_1',
      canal: 'Otro',
      canalDetalle: 'Feria',
      otrosCanales: 'Instagram, Web',
      utm: { utm_source: null },
    });
    expect(rows[1]).toMatchObject({
      submissionId: 'sub_2',
      canal: null,
      canalDetalle: null,
      otrosCanales: null,
      utm: { utm_source: 'ig' },
    });
  });
});

const dbUrl = process.env.PREINSCRIPTIONS_TEST_DATABASE_URL;
const integrationDescribe = dbUrl ? describe : describe.skip;

integrationDescribe('PostgresSubmissionRepository (Integration with PostgreSQL)', () => {
  let db: KyselyDb;
  let repository: PostgresSubmissionRepository;

  beforeAll(async () => {
    db = createKyselyDb(dbUrl);
    repository = new PostgresSubmissionRepository(db);
    await runMigrations(db);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('guarda el seguimiento de campaña junto con la preinscripción y lo lista por fecha incluyendo canales y filas sin UTM', async () => {
    const campaignTracking = {
      nombre: 'Ana', apellido: 'Pérez', correo: 'ana@example.com', oferta: 'Maestría X', ofertaTipo: 'academic_offer', edicion: 'Cohorte 1', pais: 'Uruguay',
      utm: { utm_source: 'ig', utm_medium: null, utm_campaign: 'c1', utm_term: null, utm_content: null, utm_id: '120200000000', fbclid: 'IwAR-test' },
    };
    const saved = await repository.save({
      clientSubmissionId: `ct-${Date.now()}`,
      targetId: 'davia-c11',
      configRevision: 'v1',
      targetTitle: 'DAVIA',
      targetKind: 'academic_offer',
      values: {
        fuente: 'Otro',
        fuenteDetalle: 'Feria educativa',
        fuenteOtros: 'Instagram, WhatsApp',
        apoyosAccesibilidad: 'Dato sensible no reportable',
      },
      campaignTracking,
    });
    const withoutUtm = {
      nombre: 'Sofía', apellido: 'López', correo: 'sofia@example.com', oferta: 'Maestría X', ofertaTipo: 'academic_offer', edicion: 'Cohorte 1', pais: 'Uruguay',
      utm: { utm_source: null, utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null, utm_id: null, fbclid: null },
    };
    const savedNoUtm = await repository.save({
      clientSubmissionId: `ct-noutm-${Date.now()}`,
      targetId: 'davia-c11',
      configRevision: 'v1',
      targetTitle: 'DAVIA',
      targetKind: 'academic_offer',
      values: { fuente: 'Web' },
      campaignTracking: withoutUtm,
    });
    const rows = await repository.listCampaignTracking({ from: new Date(Date.now() - 60_000) });
    expect(rows.find((row) => row.submissionId === saved.id)).toMatchObject({
      ...campaignTracking,
      canal: 'Otro',
      canalDetalle: 'Feria educativa',
      otrosCanales: 'Instagram, WhatsApp',
    });
    expect(rows.find((row) => row.submissionId === savedNoUtm.id)).toMatchObject({
      ...withoutUtm,
      canal: 'Web',
      canalDetalle: null,
      otrosCanales: null,
    });
    expect(await repository.listCampaignTracking({ to: new Date('2000-01-01T00:00:00-03:00') })).toEqual([]);
  });

  it('atomically marks completion and leaves a recoverable notification intent with the original links', async () => {
    const saved = await repository.save({ targetId: 'davia-c11', configRevision: 'v1', targetTitle: 'DAVIA', targetKind: 'academic_offer', values: { email: 'test@example.com' } });
    await repository.markSuccessWithNotificationIntent(saved.id, { targetId: 'davia-c11', spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/test/edit', documentsFolderUrl: 'https://drive.google.com/drive/folders/test' });
    const processing = await db.selectFrom('submission_processing').selectAll().where('submission_id', '=', saved.id).executeTakeFirst();
    const recovery = await db.selectFrom('submission_recoveries').selectAll().where('submission_id', '=', saved.id).executeTakeFirst();
    expect(processing?.status).toBe('success');
    expect(recovery).toMatchObject({ stage: 'notifications', status: 'pending', spreadsheet_url: 'https://docs.google.com/spreadsheets/d/test/edit', documents_folder_url: 'https://drive.google.com/drive/folders/test' });
  });

  it('persists submission and values in normalized 3NF tables', async () => {
    const submissionData = {
      targetId: 'davia-c11',
      configRevision: 'davia-c11-v1',
      targetTitle: 'DAVIA Cohorte 11',
      targetKind: 'academic_offer',
      values: {
        nombre: 'Carlos',
        apellido: 'Rodríguez',
        email: 'carlos@example.com',
        documento: '3.456.789-0',
        orientacion: 'educacion',
        mencion: 'tec-edu',
      },
    };

    const result = await repository.save(submissionData);
    expect(result.id).toBeDefined();
    expect(result.id).toMatch(/^sub_/);

    // 1. Verify row in `submissions` table
    const submissionRow = await db
      .selectFrom('submissions')
      .selectAll()
      .where('id', '=', result.id)
      .executeTakeFirst();

    expect(submissionRow).toBeDefined();
    expect(submissionRow?.target_id).toBe('davia-c11');
    expect(submissionRow?.config_revision).toBe('davia-c11-v1');

    // 2. Verify rows in `submission_values` table
    const valuesRows = await db
      .selectFrom('submission_values')
      .selectAll()
      .where('submission_id', '=', result.id)
      .execute();

    expect(valuesRows).toHaveLength(6);
    const valueMap = Object.fromEntries(valuesRows.map((r) => [r.input_key, r.value]));
    expect(valueMap.nombre).toBe('Carlos');
    expect(valueMap.apellido).toBe('Rodríguez');
    expect(valueMap.email).toBe('carlos@example.com');
    expect(valueMap.documento).toBe('3.456.789-0');
    expect(valueMap.orientacion).toBe('educacion');
    expect(valueMap.mencion).toBe('tec-edu');

    // 3. Verify target snapshot in `targets` table
    const targetRow = await db
      .selectFrom('targets')
      .selectAll()
      .where('id', '=', 'davia-c11')
      .executeTakeFirst();

    expect(targetRow).toBeDefined();
    expect(targetRow?.title).toBe('DAVIA Cohorte 11');
  });

  it('handles client submission idempotency via saveOrGet', async () => {
    const clientSubmissionId = `test-client-${Date.now()}-${Math.random()}`;
    const submissionData = {
      clientSubmissionId,
      targetId: 'davia-c11',
      configRevision: 'davia-c11-v1',
      targetTitle: 'DAVIA Cohorte 11',
      targetKind: 'academic_offer',
      values: {
        nombre: 'María',
        email: 'maria@example.com',
      },
    };

    const firstResult = await repository.saveOrGet(submissionData);
    expect(firstResult.id).toBeDefined();
    expect(firstResult.existing).toBe(false);

    const secondResult = await repository.saveOrGet(submissionData);
    expect(secondResult.id).toBe(firstResult.id);
    expect(secondResult.existing).toBe(true);
  });

  it('updates processing and file statuses', async () => {
    const fileToken = `token-${Date.now()}-${Math.random()}`;
    const submissionData = {
      targetId: 'davia-c11',
      configRevision: 'davia-c11-v1',
      targetTitle: 'DAVIA Cohorte 11',
      targetKind: 'academic_offer',
      values: {
        nombre: 'Pedro',
      },
      files: [
        {
          token: fileToken,
          fieldKey: 'cv',
          originalName: 'cv.pdf',
          mimeType: 'application/pdf',
          size: 1024,
        },
      ],
    };

    const result = await repository.save(submissionData);

    // markProcessing
    await repository.markProcessing(result.id, 'success');
    const procRow = await db
      .selectFrom('submission_processing')
      .selectAll()
      .where('submission_id', '=', result.id)
      .executeTakeFirst();
    expect(procRow?.status).toBe('success');

    // markFileStored
    await repository.markFileStored(fileToken, 'drive-123');
    const fileRow = await db
      .selectFrom('submission_files')
      .selectAll()
      .where('token', '=', fileToken)
      .executeTakeFirst();
    expect(fileRow?.status).toBe('success');
    expect(fileRow?.drive_file_id).toBe('drive-123');

    // markFileFailed
    await repository.markFileFailed(fileToken, 'Network error');
    const fileRowFailed = await db
      .selectFrom('submission_files')
      .selectAll()
      .where('token', '=', fileToken)
      .executeTakeFirst();
    expect(fileRowFailed?.status).toBe('failed');
    expect(fileRowFailed?.error_message).toBe('Network error');
  });

  it('manages reserved Drive file IDs for submission files (P2)', async () => {
    const fileToken = `token-res-${Date.now()}-${Math.random()}`;
    await repository.save({
      targetId: 'davia-c11',
      configRevision: 'davia-c11-v1',
      targetTitle: 'DAVIA',
      targetKind: 'academic_offer',
      values: { nombre: 'Lucia' },
      files: [{ token: fileToken, fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: 1024 }],
    });

    // Initially null
    expect(await (repository as any).getReservedDriveFileId(fileToken)).toBeNull();

    // First reservation succeeds
    const reserved1 = await (repository as any).reserveDriveFileId(fileToken, 'drive-res-1');
    expect(reserved1).toBe('drive-res-1');
    expect(await (repository as any).getReservedDriveFileId(fileToken)).toBe('drive-res-1');

    // Second reservation for same token returns the winner ID (first one), not the second candidate
    const reserved2 = await (repository as any).reserveDriveFileId(fileToken, 'drive-res-2');
    expect(reserved2).toBe('drive-res-1');
    expect(await (repository as any).getReservedDriveFileId(fileToken)).toBe('drive-res-1');
  });

  it('lista para exportación filtrando por destino y fecha, con orden estable y paginación', async () => {
    const targetId = `export-${Date.now()}`;
    const base = { targetId, configRevision: 'v1', targetTitle: 'Programa exportado', targetKind: 'academic_offer' };
    const first = await repository.save({
      ...base,
      values: { email: 'ana@example.test', paisResidencia: 'Uruguay', nombre1: 'Ana', apellido1: 'Pérez', documento: '1' },
      campaignTracking: {
        nombre: 'Ana', apellido: 'Pérez', correo: 'ana@example.test', oferta: 'X', ofertaTipo: 'academic_offer', edicion: 'Cohorte 1', pais: 'Uruguay',
        utm: { utm_source: 'ig', utm_medium: null, utm_campaign: 'c1', utm_term: null, utm_content: null, utm_id: null, fbclid: 'f' },
      },
    });
    const second = await repository.save({ ...base, values: {} });
    const page = { targetIds: [targetId], limit: 10, offset: 0 };

    // El valor por defecto de la base se lee como el instante real, sea cual sea la zona del proceso.
    const now = await repository.listForExport({ ...page, from: new Date(Date.now() - 60_000), before: new Date(Date.now() + 60_000) });
    expect(now.total).toBe(2);
    expect(Math.abs(now.rows[0]!.submittedAt.getTime() - Date.now())).toBeLessThan(60_000);

    const setDate = (id: string, iso: string) =>
      db.updateTable('submissions').set({ submitted_at: sql`${iso}::timestamptz` }).where('id', '=', id).execute();
    await setDate(second.id, '2001-03-11T02:59:59Z');
    await setDate(first.id, '2001-03-10T03:00:00Z');
    const day = { from: new Date('2001-03-10T00:00:00-03:00'), before: new Date('2001-03-11T00:00:00-03:00') };

    const all = await repository.listForExport({ ...page, ...day });
    expect(all.rows.map((r) => r.submissionId)).toEqual([first.id, second.id]);
    expect(all.rows[0]).toMatchObject({
      submittedAt: new Date('2001-03-10T03:00:00Z'), programTitle: 'Programa exportado', targetKind: 'academic_offer',
      tracking: { nombre: 'Ana', apellido: 'Pérez', correo: 'ana@example.test', oferta: 'X', edicion: 'Cohorte 1' }, processingStatus: 'pending', values: { email: 'ana@example.test', paisResidencia: 'Uruguay', nombre1: 'Ana', apellido1: 'Pérez' },
      utm: { source: 'ig', campaign: 'c1', medium: null }, fbclid: 'f',
    });
    expect(all.rows[0]!.values).not.toHaveProperty('documento');
    expect(all.rows[1]).toMatchObject({ tracking: null, values: {}, fbclid: null });

    const paged = await repository.listForExport({ ...page, ...day, limit: 1, offset: 1 });
    expect(paged).toMatchObject({ total: 2, rows: [{ submissionId: second.id }] });
    expect((await repository.listForExport({ ...page, before: day.from })).total).toBe(0);
    expect((await repository.listForExport({ ...page, from: day.before, before: new Date('2001-03-12T03:00:00Z') })).total).toBe(0);
    expect(await repository.listForExport({ ...page, targetIds: [] })).toEqual({ rows: [], total: 0 });

    // Sin los correos del equipo; las preinscripciones sin correo se conservan.
    const without = async (domains: string[], emails: string[]) =>
      (await repository.listForExport({ ...page, excludeInternal: { domains, emails } })).rows.map((r) => r.submissionId);
    expect(await without(['example.test'], [])).toEqual([second.id]);
    expect(await without([], ['ana@example.test'])).toEqual([second.id]);
    expect(await without(['flacso.edu.uy'], [])).toHaveLength(2);
  });
});

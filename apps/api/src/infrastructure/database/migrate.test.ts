import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { sql } from 'kysely';
import { createKyselyDb, type KyselyDb } from './kysely.js';
import { runMigrations, runStartupMigrations } from './migrate.js';
import { TEST_ADMIN_EMAIL } from '../fixtures/test-emails.js';

describe('runStartupMigrations', () => {
  it('resolves without invoking db.destroy() or exit when migrate succeeds', async () => {
    const db = { destroy: vi.fn().mockResolvedValue(undefined) };
    const migrate = vi.fn().mockResolvedValue(undefined);
    const logger = { error: vi.fn() };
    const exit = vi.fn();

    await expect(runStartupMigrations({ db, migrate, logger, exit })).resolves.toBeUndefined();

    expect(migrate).toHaveBeenCalledTimes(1);
    expect(db.destroy).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });

  it('logs via logger.error, destroys db and calls exit(1) when migrate fails', async () => {
    const migrationError = new Error('connection refused');
    const db = { destroy: vi.fn().mockResolvedValue(undefined) };
    const migrate = vi.fn().mockRejectedValue(migrationError);
    const logger = { error: vi.fn() };
    const exit = vi.fn();

    await runStartupMigrations({ db, migrate, logger, exit });

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      '[Startup] Error ejecutando migraciones; la API no puede iniciar:',
      migrationError
    );
    expect(db.destroy).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('still calls exit(1) when db.destroy() also rejects', async () => {
    const migrationError = new Error('migration failed');
    const db = { destroy: vi.fn().mockRejectedValue(new Error('pool close error')) };
    const migrate = vi.fn().mockRejectedValue(migrationError);
    const logger = { error: vi.fn() };
    const exit = vi.fn();

    await runStartupMigrations({ db, migrate, logger, exit });

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(db.destroy).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

const dbUrl = process.env.PREINSCRIPTIONS_TEST_DATABASE_URL;
const integrationDescribe = dbUrl ? describe : describe.skip;

integrationDescribe('runMigrations (Integration with PostgreSQL)', () => {
  let db: KyselyDb;

  beforeAll(() => {
    db = createKyselyDb(dbUrl);
  });

  afterEach(async () => {
    await db
      ?.deleteFrom('admin_allowed_emails')
      .where('email', 'in', [TEST_ADMIN_EMAIL, TEST_ADMIN_EMAIL.toUpperCase()])
      .execute()
      .catch(() => undefined);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('creates admin_allowed_emails and idx_admin_sessions_email idempotently', async () => {
    await runMigrations(db);
    await runMigrations(db);

    const tables = await sql<{ table_name: string }>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'admin_allowed_emails'
    `.execute(db);
    expect(tables.rows).toHaveLength(1);

    const indexes = await sql<{ indexname: string }>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'admin_sessions'
        AND indexname = 'idx_admin_sessions_email'
    `.execute(db);
    expect(indexes.rows).toHaveLength(1);
  });

  it('enforces PK and lowercase check constraint on admin_allowed_emails', async () => {
    await runMigrations(db);

    const inserted = await db
      .insertInto('admin_allowed_emails')
      .values({
        email: TEST_ADMIN_EMAIL,
        added_by: TEST_ADMIN_EMAIL,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    expect(inserted.email).toBe(TEST_ADMIN_EMAIL);
    expect(inserted.added_by).toBe(TEST_ADMIN_EMAIL);
    expect(inserted.added_at).toBeInstanceOf(Date);

    await expect(
      db
        .insertInto('admin_allowed_emails')
        .values({
          email: TEST_ADMIN_EMAIL,
          added_by: TEST_ADMIN_EMAIL,
        })
        .execute()
    ).rejects.toThrow();

    await expect(
      db
        .insertInto('admin_allowed_emails')
        .values({
          email: TEST_ADMIN_EMAIL.toUpperCase(),
          added_by: TEST_ADMIN_EMAIL,
        })
        .execute()
    ).rejects.toThrow();
  });
});

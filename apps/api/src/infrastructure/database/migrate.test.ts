import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';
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
import { runMigrations, runStartupMigrations } from './migrate.js';
import * as formProfilesAndAdminAuthSchema from './migrations/006_form_profiles_and_admin_auth.js';
import * as dropAdminUsersSchema from './migrations/032_drop_admin_users.js';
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

describe('E5.4 admin_users contraction migrations (unit)', () => {
  function createRecordingDb() {
    const sqlQueries: string[] = [];
    const connection: DatabaseConnection = {
      async executeQuery<R>(compiledQuery: CompiledQuery): Promise<QueryResult<R>> {
        sqlQueries.push(compiledQuery.sql);
        return { rows: [] };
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
    const db = new Kysely<any>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => driver,
        createIntrospector: (instance) => new PostgresIntrospector(instance),
        createQueryCompiler: () => new PostgresQueryCompiler(),
      },
    });
    return { db, sqlQueries };
  }

  it('006_form_profiles_and_admin_auth up and down do not touch admin_users and keep form profile + submission DDL', async () => {
    const upRun = createRecordingDb();
    await formProfilesAndAdminAuthSchema.up(upRun.db);
    await upRun.db.destroy();

    expect(upRun.sqlQueries.some((query) => /\badmin_users\b/i.test(query))).toBe(false);
    expect(upRun.sqlQueries.some((query) => /create table if not exists "form_profiles"/i.test(query))).toBe(true);
    expect(upRun.sqlQueries.some((query) => /create table if not exists "form_profile_versions"/i.test(query))).toBe(true);
    expect(
      upRun.sqlQueries.some((query) => /create unique index if not exists "idx_profile_version_unique"/i.test(query))
    ).toBe(true);
    expect(upRun.sqlQueries.some((query) => /create table if not exists "form_profile_audit_events"/i.test(query))).toBe(
      true
    );
    expect(
      upRun.sqlQueries.some((query) =>
        /ALTER TABLE submissions ADD COLUMN IF NOT EXISTS profile_version_id\b/i.test(query)
      )
    ).toBe(true);
    expect(
      upRun.sqlQueries.some((query) =>
        /ALTER TABLE submissions ADD COLUMN IF NOT EXISTS profile_snapshot\b/i.test(query)
      )
    ).toBe(true);

    const downRun = createRecordingDb();
    await formProfilesAndAdminAuthSchema.down(downRun.db);
    await downRun.db.destroy();

    expect(downRun.sqlQueries.some((query) => /\badmin_users\b/i.test(query))).toBe(false);
    expect(downRun.sqlQueries.some((query) => /drop table if exists "form_profiles"/i.test(query))).toBe(true);
    expect(downRun.sqlQueries.some((query) => /drop table if exists "form_profile_versions"/i.test(query))).toBe(true);
    expect(downRun.sqlQueries.some((query) => /drop table if exists "form_profile_audit_events"/i.test(query))).toBe(
      true
    );
    expect(downRun.sqlQueries.some((query) => /drop column "profile_snapshot"/i.test(query))).toBe(true);
    expect(downRun.sqlQueries.some((query) => /drop column "profile_version_id"/i.test(query))).toBe(true);
  });

  it('032_drop_admin_users.up drops admin_users and down is a no-op', async () => {
    const { db, sqlQueries } = createRecordingDb();

    await dropAdminUsersSchema.up(db);
    await expect(dropAdminUsersSchema.down()).resolves.toBeUndefined();
    await db.destroy();

    expect(sqlQueries).toHaveLength(1);
    expect(sqlQueries[0]).toMatch(/DROP TABLE IF EXISTS admin_users/i);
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

  async function withTemporaryDatabase(
    prefix: string,
    fn: (tempDb: KyselyDb) => Promise<void>
  ): Promise<void> {
    if (!dbUrl) {
      throw new Error('PREINSCRIPTIONS_TEST_DATABASE_URL es obligatoria para ejecutar esta prueba.');
    }
    const databaseName = `${prefix}_${process.pid}_${Date.now()}`;
    const sourceUrl = new URL(dbUrl);
    const adminUrl = new URL(sourceUrl);
    const testUrl = new URL(sourceUrl);
    adminUrl.pathname = '/postgres';
    testUrl.pathname = `/${databaseName}`;

    let databaseCreated = false;
    let tempDb: KyselyDb | undefined;

    const admin = new Client({ connectionString: adminUrl.toString() });
    await admin.connect();
    try {
      await admin.query(`CREATE DATABASE "${databaseName}"`);
      databaseCreated = true;
    } finally {
      await admin.end();
    }

    try {
      tempDb = createKyselyDb(testUrl.toString());
      await fn(tempDb);
    } finally {
      await tempDb?.destroy();
      if (databaseCreated) {
        const dropAdmin = new Client({ connectionString: adminUrl.toString() });
        await dropAdmin.connect();
        try {
          await dropAdmin.query(`DROP DATABASE IF EXISTS "${databaseName}"`);
        } finally {
          await dropAdmin.end();
        }
      }
    }
  }

  it('leaves clean database without admin_users and with admin_allowed_emails idempotently', async () => {
    await withTemporaryDatabase('flacso_e54_clean', async (tempDb) => {
      await runMigrations(tempDb);
      await runMigrations(tempDb);

      const adminUsersTables = await sql<{ table_name: string }>`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'admin_users'
      `.execute(tempDb);
      expect(adminUsersTables.rows).toHaveLength(0);

      const expectedTables = await sql<{ table_name: string }>`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN (
            'admin_allowed_emails',
            'form_profiles',
            'form_profile_versions',
            'form_profile_audit_events'
          )
      `.execute(tempDb);
      expect(expectedTables.rows).toHaveLength(4);
    });
  }, 30000);

  it('drops legacy admin_users table on already-migrated database while keeping admin_allowed_emails', async () => {
    await withTemporaryDatabase('flacso_e54_legacy', async (tempDb) => {
      await runMigrations(tempDb);

      await sql`
        CREATE TABLE IF NOT EXISTS admin_users (
          id varchar(64) PRIMARY KEY,
          email varchar(255) NOT NULL
        )
      `.execute(tempDb);

      const beforeTables = await sql<{ table_name: string }>`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'admin_users'
      `.execute(tempDb);
      expect(beforeTables.rows).toHaveLength(1);

      await runMigrations(tempDb);
      await runMigrations(tempDb);

      const afterAdminUsers = await sql<{ table_name: string }>`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'admin_users'
      `.execute(tempDb);
      expect(afterAdminUsers.rows).toHaveLength(0);

      const afterAllowedEmails = await sql<{ table_name: string }>`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'admin_allowed_emails'
      `.execute(tempDb);
      expect(afterAllowedEmails.rows).toHaveLength(1);
    });
  }, 30000);
});

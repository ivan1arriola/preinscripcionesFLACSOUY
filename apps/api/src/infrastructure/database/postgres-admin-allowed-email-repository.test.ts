import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createKyselyDb, type KyselyDb } from './kysely.js';
import { runMigrations } from './migrate.js';
import { PostgresAdminAllowedEmailRepository } from './postgres-admin-allowed-email-repository.js';
import { PostgresAdminSessionStore } from './postgres-admin-session-store.js';
import { TEST_ADMIN_EMAIL } from '../fixtures/test-emails.js';

const dbUrl = process.env.PREINSCRIPTIONS_TEST_DATABASE_URL;
const integrationDescribe = dbUrl ? describe : describe.skip;

describe('PostgresAdminAllowedEmailRepository (validation)', () => {
  it('rejects empty or whitespace-only email or addedBy before querying PostgreSQL', async () => {
    let insertCalled = false;
    const fakeDb = {
      insertInto: () => {
        insertCalled = true;
        throw new Error('Should not query DB');
      },
    } as unknown as KyselyDb;
    const repo = new PostgresAdminAllowedEmailRepository(fakeDb);

    await expect(repo.add('', 'owner@example.test')).rejects.toThrow('El correo y el actor son obligatorios.');
    await expect(repo.add('   ', 'owner@example.test')).rejects.toThrow('El correo y el actor son obligatorios.');
    await expect(repo.add(TEST_ADMIN_EMAIL, '')).rejects.toThrow('El correo y el actor son obligatorios.');
    await expect(repo.add(TEST_ADMIN_EMAIL, '   ')).rejects.toThrow('El correo y el actor son obligatorios.');
    expect(insertCalled).toBe(false);
  });
});

integrationDescribe('PostgresAdminAllowedEmailRepository (Integration with PostgreSQL)', () => {
  const SECONDARY_EMAIL = 'second-admin@example.test';
  const ADDED_BY_EMAIL = 'owner-admin@example.test';
  let db: KyselyDb;
  let repository: PostgresAdminAllowedEmailRepository;
  let sessionStore: PostgresAdminSessionStore;

  beforeAll(async () => {
    db = createKyselyDb(dbUrl);
    await runMigrations(db);
    repository = new PostgresAdminAllowedEmailRepository(db);
    sessionStore = new PostgresAdminSessionStore(db, 60 * 60 * 1000);
  });

  afterEach(async () => {
    await db
      ?.deleteFrom('admin_sessions')
      .where('email', 'in', [TEST_ADMIN_EMAIL, SECONDARY_EMAIL])
      .execute()
      .catch(() => undefined);
    await db
      ?.deleteFrom('admin_allowed_emails')
      .where('email', 'in', [TEST_ADMIN_EMAIL, SECONDARY_EMAIL])
      .execute()
      .catch(() => undefined);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('adds, checks, lists normalized emails in order and rejects duplicate PK (23505)', async () => {
    const addedFirst = await repository.add(` ${TEST_ADMIN_EMAIL.toUpperCase()} `, ` ${ADDED_BY_EMAIL.toUpperCase()} `);
    expect(addedFirst.email).toBe(TEST_ADMIN_EMAIL);
    expect(addedFirst.addedBy).toBe(ADDED_BY_EMAIL);
    expect(addedFirst.addedAt).toBeInstanceOf(Date);

    await new Promise((resolve) => setTimeout(resolve, 20));
    await repository.add(SECONDARY_EMAIL, TEST_ADMIN_EMAIL);

    expect(await repository.has(` ${TEST_ADMIN_EMAIL.toUpperCase()} `)).toBe(true);
    expect(await repository.has('missing@example.test')).toBe(false);
    expect(await repository.has('   ')).toBe(false);

    const listed = await repository.list();
    const testEmails = listed.filter((row) => row.email === TEST_ADMIN_EMAIL || row.email === SECONDARY_EMAIL);
    expect(testEmails.map((row) => row.email)).toEqual([TEST_ADMIN_EMAIL, SECONDARY_EMAIL]);

    await expect(repository.add(TEST_ADMIN_EMAIL, ADDED_BY_EMAIL)).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('removeAndRevokeSessions deletes allowed email and all its sessions transactionally while keeping others intact', async () => {
    await repository.add(TEST_ADMIN_EMAIL, ADDED_BY_EMAIL);
    await repository.add(SECONDARY_EMAIL, ADDED_BY_EMAIL);

    const s1 = await sessionStore.createSession({
      id: 'admin_target_1',
      googleSubject: 'sub_target_1',
      email: TEST_ADMIN_EMAIL,
      name: 'Target Admin',
      role: 'admin',
      createdAt: new Date(),
    });
    const s2 = await sessionStore.createSession({
      id: 'admin_target_2',
      googleSubject: 'sub_target_2',
      email: TEST_ADMIN_EMAIL.toUpperCase(),
      name: 'Target Admin 2',
      role: 'admin',
      createdAt: new Date(),
    });
    const otherSession = await sessionStore.createSession({
      id: 'admin_secondary',
      googleSubject: 'sub_secondary',
      email: SECONDARY_EMAIL,
      name: 'Secondary Admin',
      role: 'admin',
      createdAt: new Date(),
    });

    const outcome = await repository.removeAndRevokeSessions(` ${TEST_ADMIN_EMAIL.toUpperCase()} `);
    expect(outcome.removed).toBe(true);
    expect(outcome.revokedSessions).toBe(2);

    expect(await repository.has(TEST_ADMIN_EMAIL)).toBe(false);
    expect(await repository.has(SECONDARY_EMAIL)).toBe(true);
    expect(await sessionStore.getSession(s1.id)).toBeNull();
    expect(await sessionStore.getSession(s2.id)).toBeNull();
    expect(await sessionStore.getSession(otherSession.id)).not.toBeNull();
  });
});

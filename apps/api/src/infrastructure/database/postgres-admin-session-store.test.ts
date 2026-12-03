import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createKyselyDb, type KyselyDb } from './kysely.js';
import { runMigrations } from './migrate.js';
import { PostgresAdminSessionStore } from './postgres-admin-session-store.js';
import type { AdminUser } from '../../domain/admin-user.js';
import { TEST_ADMIN_EMAIL } from '../fixtures/test-emails.js';

const dbUrl = process.env.PREINSCRIPTIONS_TEST_DATABASE_URL;
const integrationDescribe = dbUrl ? describe : describe.skip;

integrationDescribe('PostgresAdminSessionStore (Integration with PostgreSQL)', () => {
  let db: KyselyDb;
  // 1 hour TTL for testing
  let sessionStore: PostgresAdminSessionStore;

  const mockAdmin: AdminUser = {
    id: 'admin_flacso_web',
    googleSubject: 'bootstrap_web_flacso',
    email: TEST_ADMIN_EMAIL,
    name: 'Webmaster FLACSO Uruguay',
    pictureUrl: 'https://flacso.edu.uy/avatar.png',
    role: 'admin',
    createdAt: new Date(),
    lastLoginAt: new Date(),
  };

  beforeAll(async () => {
    db = createKyselyDb(dbUrl);
    sessionStore = new PostgresAdminSessionStore(db, 60 * 60 * 1000);
    await runMigrations(db);
  });

  afterAll(async () => {
    await db?.destroy();
  });

  it('creates and retrieves a persistent session', async () => {
    const session = await sessionStore.createSession(mockAdmin);
    expect(session.id).toMatch(/^sess_/);
    expect(session.csrfToken).toMatch(/^csrf_/);
    expect(session.user.email).toBe(TEST_ADMIN_EMAIL);
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now());

    const retrieved = await sessionStore.getSession(session.id);
    expect(retrieved).not.toBeNull();
    expect(retrieved?.id).toBe(session.id);
    expect(retrieved?.user.email).toBe(mockAdmin.email);
    expect(retrieved?.user.name).toBe(mockAdmin.name);
    expect(retrieved?.csrfToken).toBe(session.csrfToken);
  });

  it('touches an existing session and extends its expiration', async () => {
    const session = await sessionStore.createSession(mockAdmin);
    const initialExpiry = session.expiresAt.getTime();

    // Advance 100ms
    await new Promise((resolve) => setTimeout(resolve, 100));

    const newExpiry = await sessionStore.touchSession(session.id);
    expect(newExpiry).not.toBeNull();
    expect(newExpiry!.getTime()).toBeGreaterThan(initialExpiry);

    const retrieved = await sessionStore.getSession(session.id);
    expect(retrieved?.expiresAt.getTime()).toBe(newExpiry!.getTime());
  });

  it('returns null for expired sessions and cleans them up', async () => {
    // Create a short-lived store
    const shortLivedStore = new PostgresAdminSessionStore(db, -1000); // already expired
    const expiredSession = await shortLivedStore.createSession(mockAdmin);

    const retrieved = await shortLivedStore.getSession(expiredSession.id);
    expect(retrieved).toBeNull();

    const cleaned = await shortLivedStore.cleanExpiredSessions();
    expect(cleaned).toBeGreaterThanOrEqual(1);
  });

  it('deletes a session upon logout', async () => {
    const session = await sessionStore.createSession(mockAdmin);
    await sessionStore.deleteSession(session.id);

    const retrieved = await sessionStore.getSession(session.id);
    expect(retrieved).toBeNull();
  });

  it('deleteSessionsByEmail deletes all sessions for the normalized email without affecting others', async () => {
    const otherAdmin: AdminUser = {
      ...mockAdmin,
      id: 'admin_other',
      googleSubject: 'sub_other',
      email: 'other-session@example.test',
    };

    const s1 = await sessionStore.createSession(mockAdmin);
    const s2 = await sessionStore.createSession({
      ...mockAdmin,
      email: TEST_ADMIN_EMAIL.toUpperCase(),
    });
    const otherSession = await sessionStore.createSession(otherAdmin);

    try {
      expect(await sessionStore.deleteSessionsByEmail('   ')).toBe(0);
      const deletedCount = await sessionStore.deleteSessionsByEmail(` ${TEST_ADMIN_EMAIL.toUpperCase()} `);
      expect(deletedCount).toBeGreaterThanOrEqual(2);

      expect(await sessionStore.getSession(s1.id)).toBeNull();
      expect(await sessionStore.getSession(s2.id)).toBeNull();
      expect(await sessionStore.getSession(otherSession.id)).not.toBeNull();
    } finally {
      await sessionStore.deleteSession(s1.id).catch(() => undefined);
      await sessionStore.deleteSession(s2.id).catch(() => undefined);
      await sessionStore.deleteSession(otherSession.id).catch(() => undefined);
    }
  });
});

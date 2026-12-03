import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import {
  ADMIN_SESSION_COOKIE,
  createAdminEmailAuthorizer,
  createRequireAdminSession,
  MemoryAdminSessionStore,
  type AdminSessionStore,
} from './admin-session.js';
import { InMemoryAdminAllowedEmailRepository } from '../infrastructure/database/in-memory-admin-allowed-email-repository.js';
import { TEST_ADMIN_EMAIL } from '../infrastructure/fixtures/test-emails.js';

describe('admin-session', () => {
  const previousAllowedEmails = process.env.ADMIN_ALLOWED_EMAILS;

  afterEach(() => {
    if (previousAllowedEmails === undefined) {
      delete process.env.ADMIN_ALLOWED_EMAILS;
    } else {
      process.env.ADMIN_ALLOWED_EMAILS = previousAllowedEmails;
    }
  });

  describe('createAdminEmailAuthorizer', () => {
    it('evaluates union of ADMIN_ALLOWED_EMAILS and repository, case-insensitive and trimmed', async () => {
      const repo = new InMemoryAdminAllowedEmailRepository();
      await repo.add('table-admin@example.test', TEST_ADMIN_EMAIL);
      process.env.ADMIN_ALLOWED_EMAILS = `  ${TEST_ADMIN_EMAIL.toUpperCase()} , second-env@example.test `;

      const checkAllowed = createAdminEmailAuthorizer(repo);

      await expect(checkAllowed(`  ${TEST_ADMIN_EMAIL.toUpperCase()} `)).resolves.toBe(true);
      await expect(checkAllowed('  TABLE-ADMIN@EXAMPLE.TEST ')).resolves.toBe(true);
      await expect(checkAllowed('second-env@example.test')).resolves.toBe(true);
      await expect(checkAllowed('outsider@example.test')).resolves.toBe(false);
    });

    it('returns false when email is empty or both sources are empty', async () => {
      delete process.env.ADMIN_ALLOWED_EMAILS;
      const repo = new InMemoryAdminAllowedEmailRepository();
      const checkAllowed = createAdminEmailAuthorizer(repo);

      await expect(checkAllowed('')).resolves.toBe(false);
      await expect(checkAllowed('   ')).resolves.toBe(false);
      await expect(checkAllowed(TEST_ADMIN_EMAIL)).resolves.toBe(false);
    });

    it('allows env-configured email without querying repository (resilient to DB errors)', async () => {
      process.env.ADMIN_ALLOWED_EMAILS = TEST_ADMIN_EMAIL;
      const hasSpy = vi.fn().mockRejectedValue(new Error('DB connection failed'));
      const checkAllowed = createAdminEmailAuthorizer({ has: hasSpy });

      await expect(checkAllowed(TEST_ADMIN_EMAIL)).resolves.toBe(true);
      expect(hasSpy).not.toHaveBeenCalled();

      await expect(checkAllowed('table-only@example.test')).rejects.toThrow('DB connection failed');
      expect(hasSpy).toHaveBeenCalledWith('table-only@example.test');
    });
  });

  describe('MemoryAdminSessionStore.deleteSessionsByEmail', () => {
    it('deletes all sessions matching normalized email without touching other users', async () => {
      const store = new MemoryAdminSessionStore();
      const s1 = await store.createSession({
        id: 'admin_1',
        googleSubject: 'sub-1',
        email: TEST_ADMIN_EMAIL,
        name: 'Admin 1',
        role: 'admin',
        createdAt: new Date(),
      });
      const s2 = await store.createSession({
        id: 'admin_1b',
        googleSubject: 'sub-1',
        email: TEST_ADMIN_EMAIL.toUpperCase(),
        name: 'Admin 1 Upper',
        role: 'admin',
        createdAt: new Date(),
      });
      const otherSession = await store.createSession({
        id: 'admin_2',
        googleSubject: 'sub-2',
        email: 'other@example.test',
        name: 'Other Admin',
        role: 'admin',
        createdAt: new Date(),
      });

      expect(await store.deleteSessionsByEmail('   ')).toBe(0);
      expect(await store.deleteSessionsByEmail(` ${TEST_ADMIN_EMAIL.toUpperCase()} `)).toBe(2);

      expect(await store.getSession(s1.id)).toBeNull();
      expect(await store.getSession(s2.id)).toBeNull();
      expect(await store.getSession(otherSession.id)).not.toBeNull();
    });
  });

  describe('createRequireAdminSession', () => {
    async function withMiddlewareServer(
      sessionStore: AdminSessionStore,
      options?: { isEmailAllowed?: (email: string) => Promise<boolean> },
      run?: (ctx: { baseUrl: string; handlerSpy: ReturnType<typeof vi.fn> }) => Promise<void>,
    ) {
      const app = express();
      app.use(cookieParser());
      const handlerSpy = vi.fn((_req, res) => {
        res.status(200).json({ ok: true });
      });
      app.use('/protected', createRequireAdminSession(sessionStore, options));
      app.get('/protected', handlerSpy);
      app.post('/protected', handlerSpy);

      let server!: Server;
      await new Promise<void>((resolve) => {
        server = app.listen(0, () => resolve());
      });
      try {
        const addr = server.address();
        const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
        if (run) {
          await run({ baseUrl, handlerSpy });
        }
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    }

    it('validates CSRF before calling touchSession on mutations (403 does not touchSession)', async () => {
      process.env.ADMIN_ALLOWED_EMAILS = TEST_ADMIN_EMAIL;
      const store = new MemoryAdminSessionStore();
      const touchSpy = vi.spyOn(store, 'touchSession');
      const session = await store.createSession({
        id: 'admin_csrf',
        googleSubject: 'sub-csrf',
        email: TEST_ADMIN_EMAIL,
        name: 'Admin CSRF',
        role: 'admin',
        createdAt: new Date(),
      });

      await withMiddlewareServer(store, undefined, async ({ baseUrl, handlerSpy }) => {
        const invalidRes = await fetch(`${baseUrl}/protected`, {
          method: 'POST',
          headers: {
            Cookie: `${ADMIN_SESSION_COOKIE}=${session.id}`,
            'x-csrf-token': 'wrong-token',
          },
        });
        expect(invalidRes.status).toBe(403);
        expect((await invalidRes.json()).error.code).toBe('INVALID_CSRF_TOKEN');
        expect(touchSpy).not.toHaveBeenCalled();
        expect(handlerSpy).not.toHaveBeenCalled();

        const validRes = await fetch(`${baseUrl}/protected`, {
          method: 'POST',
          headers: {
            Cookie: `${ADMIN_SESSION_COOKIE}=${session.id}`,
            'x-csrf-token': session.csrfToken,
          },
        });
        expect(validRes.status).toBe(200);
        expect(touchSpy).toHaveBeenCalledTimes(1);
        expect(touchSpy).toHaveBeenCalledWith(session.id);
        expect(handlerSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('revokes session, clears cookie and returns 401 without calling touchSession or handler when email loses authorization', async () => {
      delete process.env.ADMIN_ALLOWED_EMAILS;
      const store = new MemoryAdminSessionStore();
      const touchSpy = vi.spyOn(store, 'touchSession');
      const deleteSpy = vi.spyOn(store, 'deleteSession');
      const session = await store.createSession({
        id: 'admin_revoked',
        googleSubject: 'sub-revoked',
        email: TEST_ADMIN_EMAIL,
        name: 'Revoked Admin',
        role: 'admin',
        createdAt: new Date(),
      });

      let allowed = true;
      await withMiddlewareServer(store, { isEmailAllowed: async () => allowed }, async ({ baseUrl, handlerSpy }) => {
        const okRes = await fetch(`${baseUrl}/protected`, {
          headers: { Cookie: `${ADMIN_SESSION_COOKIE}=${session.id}` },
        });
        expect(okRes.status).toBe(200);
        expect(touchSpy).toHaveBeenCalledTimes(1);

        allowed = false;
        const revokedRes = await fetch(`${baseUrl}/protected`, {
          method: 'POST',
          headers: { Cookie: `${ADMIN_SESSION_COOKIE}=${session.id}` },
        });
        expect(revokedRes.status).toBe(401);
        expect((await revokedRes.json()).error.code).toBe('UNAUTHORIZED');
        expect(revokedRes.headers.get('set-cookie')).toMatch(/flacso_admin_session=;/);
        expect(deleteSpy).toHaveBeenCalledWith(session.id);
        expect(await store.getSession(session.id)).toBeNull();
        expect(touchSpy).toHaveBeenCalledTimes(1);
        expect(handlerSpy).toHaveBeenCalledTimes(1);
      });
    });
  });
});

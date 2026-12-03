import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { FixtureAcademicCatalog } from '../../infrastructure/fixtures/fixture-academic-catalog.js';
import { InMemorySubmissionRepository } from '../../infrastructure/database/in-memory-submission-repository.js';
import { MemoryAdminSessionStore } from '../../application/admin-session.js';
import { InMemoryAdminAllowedEmailRepository } from '../../infrastructure/database/in-memory-admin-allowed-email-repository.js';
import type { GoogleIdentityVerifierPort } from '../../infrastructure/auth/google-oidc.js';
import { TEST_ADMIN_EMAIL } from '../../infrastructure/fixtures/test-emails.js';

const REDIRECT_URI = 'https://example.com/callback';

describe('Admin Admins HTTP Routes (/api/admin/settings/admins)', () => {
  const previousAllowedEmails = process.env.ADMIN_ALLOWED_EMAILS;

  beforeEach(() => {
    process.env.ADMIN_ALLOWED_EMAILS = TEST_ADMIN_EMAIL;
  });

  afterEach(() => {
    if (previousAllowedEmails === undefined) {
      delete process.env.ADMIN_ALLOWED_EMAILS;
    } else {
      process.env.ADMIN_ALLOWED_EMAILS = previousAllowedEmails;
    }
  });

  async function withApp(
    options: {
      currentEmail?: string;
      seedDb?: (repo: InMemoryAdminAllowedEmailRepository) => Promise<void>;
      verifier?: GoogleIdentityVerifierPort;
    },
    run: (ctx: {
      baseUrl: string;
      sessionStore: MemoryAdminSessionStore;
      allowedRepo: InMemoryAdminAllowedEmailRepository;
      cookieHeader: string;
      csrfToken: string;
      headers: { Cookie: string; 'x-csrf-token': string; 'Content-Type': string };
    }) => Promise<void>,
  ) {
    const sessionStore = new MemoryAdminSessionStore();
    const allowedRepo = new InMemoryAdminAllowedEmailRepository(sessionStore);
    if (options.seedDb) {
      await options.seedDb(allowedRepo);
    }

    const currentEmail = options.currentEmail ?? TEST_ADMIN_EMAIL;
    const session = await sessionStore.createSession({
      id: 'admin_admins_test',
      googleSubject: 'sub-admins-1',
      email: currentEmail,
      name: 'Admin Test',
      role: 'admin',
      createdAt: new Date(),
      lastLoginAt: new Date(),
    });

    const app = createApp({
      catalog: new FixtureAcademicCatalog(),
      repository: new InMemorySubmissionRepository(),
      adminSessionStore: sessionStore,
      adminAllowedEmailRepository: allowedRepo,
      googleIdentityVerifier: options.verifier,
      rateLimits: false,
    });

    let server!: Server;
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    try {
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      const cookieHeader = `flacso_admin_session=${session.id}`;
      await run({
        baseUrl,
        sessionStore,
        allowedRepo,
        cookieHeader,
        csrfToken: session.csrfToken,
        headers: {
          Cookie: cookieHeader,
          'x-csrf-token': session.csrfToken,
          'Content-Type': 'application/json',
        },
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it('requires active admin session (401) for GET, POST and DELETE', async () => {
    await withApp({}, async ({ baseUrl }) => {
      const getRes = await fetch(`${baseUrl}/api/admin/settings/admins`);
      expect(getRes.status).toBe(401);

      const postRes = await fetch(`${baseUrl}/api/admin/settings/admins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'new@example.test' }),
      });
      expect(postRes.status).toBe(401);

      const delRes = await fetch(`${baseUrl}/api/admin/settings/admins/${encodeURIComponent('new@example.test')}`, {
        method: 'DELETE',
      });
      expect(delRes.status).toBe(401);
    });
  });

  it('requires valid CSRF token (403) on POST and DELETE without mutating repository or revoking sessions', async () => {
    await withApp(
      {
        seedDb: async (repo) => {
          await repo.add('panel@example.test', TEST_ADMIN_EMAIL);
        },
      },
      async ({ baseUrl, sessionStore, allowedRepo, cookieHeader }) => {
        const targetSession = await sessionStore.createSession({
          id: 'admin_target_csrf',
          googleSubject: 'sub-target-csrf',
          email: 'panel@example.test',
          name: 'Panel Admin',
          role: 'admin',
          createdAt: new Date(),
        });
        const addSpy = vi.spyOn(allowedRepo, 'add');
        const removeSpy = vi.spyOn(allowedRepo, 'removeAndRevokeSessions');
        const deleteByEmailSpy = vi.spyOn(sessionStore, 'deleteSessionsByEmail');
        const touchSpy = vi.spyOn(sessionStore, 'touchSession');

        const postNoCsrf = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          method: 'POST',
          headers: {
            Cookie: cookieHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email: 'added@example.test' }),
        });
        expect(postNoCsrf.status).toBe(403);
        expect((await postNoCsrf.json()).error.code).toBe('INVALID_CSRF_TOKEN');

        const deleteNoCsrf = await fetch(
          `${baseUrl}/api/admin/settings/admins/${encodeURIComponent('panel@example.test')}`,
          {
            method: 'DELETE',
            headers: { Cookie: cookieHeader },
          },
        );
        expect(deleteNoCsrf.status).toBe(403);
        expect((await deleteNoCsrf.json()).error.code).toBe('INVALID_CSRF_TOKEN');

        const deleteBadCsrf = await fetch(
          `${baseUrl}/api/admin/settings/admins/${encodeURIComponent('panel@example.test')}`,
          {
            method: 'DELETE',
            headers: {
              Cookie: cookieHeader,
              'x-csrf-token': 'invalid-token',
            },
          },
        );
        expect(deleteBadCsrf.status).toBe(403);
        expect((await deleteBadCsrf.json()).error.code).toBe('INVALID_CSRF_TOKEN');

        expect(addSpy).not.toHaveBeenCalled();
        expect(removeSpy).not.toHaveBeenCalled();
        expect(deleteByEmailSpy).not.toHaveBeenCalled();
        expect(touchSpy).not.toHaveBeenCalled();
        expect(await allowedRepo.has('added@example.test')).toBe(false);
        expect(await allowedRepo.has('panel@example.test')).toBe(true);
        expect(await sessionStore.getSession(targetSession.id)).not.toBeNull();
      },
    );
  });

  it('GET / combines env and DB entries, sets Cache-Control: no-store, and marks sources and nonRemovableReason', async () => {
    process.env.ADMIN_ALLOWED_EMAILS = 'zeta-env@example.test, alpha-env@example.test';

    await withApp(
      {
        currentEmail: 'self-db@example.test',
        seedDb: async (repo) => {
          // Present in both env and DB -> source: 'both'
          await repo.add('alpha-env@example.test', 'bootstrap@example.test');
          await new Promise((resolve) => setTimeout(resolve, 10));
          await repo.add('self-db@example.test', 'alpha-env@example.test');
          await new Promise((resolve) => setTimeout(resolve, 10));
          await repo.add('other-db@example.test', 'self-db@example.test');
        },
      },
      async ({ baseUrl, cookieHeader }) => {
        const res = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          headers: { Cookie: cookieHeader },
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');

        const body = await res.json();
        expect(body.currentUserEmail).toBe('self-db@example.test');
        expect(body.admins).toHaveLength(4);

        expect(body.admins[0]).toMatchObject({
          email: 'alpha-env@example.test',
          source: 'both',
          removable: false,
          nonRemovableReason: 'env_protected',
          isCurrentUser: false,
          addedBy: 'bootstrap@example.test',
        });
        expect(typeof body.admins[0].addedAt).toBe('string');

        expect(body.admins[1]).toEqual({
          email: 'zeta-env@example.test',
          source: 'env',
          removable: false,
          nonRemovableReason: 'env_protected',
          isCurrentUser: false,
          addedBy: null,
          addedAt: null,
        });

        expect(body.admins[2]).toMatchObject({
          email: 'self-db@example.test',
          source: 'database',
          removable: false,
          nonRemovableReason: 'self',
          isCurrentUser: true,
          addedBy: 'alpha-env@example.test',
        });
        expect(typeof body.admins[2].addedAt).toBe('string');

        expect(body.admins[3]).toMatchObject({
          email: 'other-db@example.test',
          source: 'database',
          removable: true,
          nonRemovableReason: null,
          isCurrentUser: false,
          addedBy: 'self-db@example.test',
        });
        expect(typeof body.admins[3].addedAt).toBe('string');
      },
    );
  });

  it('POST / validates email, rejects env/DB duplicates (409), adds normalized admin (201) and allows immediate Google login + /me', async () => {
    let issuedNonce = '';
    const mockVerifier: GoogleIdentityVerifierPort = {
      generateAuthUrl: (_redirectUri, state, nonce) => {
        issuedNonce = nonce;
        return `https://accounts.example.test/auth?state=${state}`;
      },
      verify: async ({ code, expectedNonce }) => {
        if (expectedNonce !== issuedNonce) {
          throw new Error('Invalid nonce');
        }
        if (code === 'code-new-admin') {
          return {
            sub: 'sub-new-admin',
            email: 'nuevo-admin@example.test',
            emailVerified: true,
            name: 'Nuevo Admin',
          };
        }
        throw new Error(`Unexpected code ${code}`);
      },
    };

    await withApp(
      {
        verifier: mockVerifier,
        seedDb: async (repo) => {
          await repo.add('existing-db@example.test', TEST_ADMIN_EMAIL);
        },
      },
      async ({ baseUrl, headers }) => {
        for (const badBody of [{}, { email: '' }, { email: '   ' }, { email: 'not-an-email' }]) {
          const invalidRes = await fetch(`${baseUrl}/api/admin/settings/admins`, {
            method: 'POST',
            headers,
            body: JSON.stringify(badBody),
          });
          expect(invalidRes.status).toBe(400);
          expect((await invalidRes.json()).error.code).toBe('INVALID_EMAIL');
        }

        const envDuplicate = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ email: `  ${TEST_ADMIN_EMAIL.toUpperCase()}  ` }),
        });
        expect(envDuplicate.status).toBe(409);
        expect((await envDuplicate.json()).error.code).toBe('ADMIN_ALREADY_EXISTS');

        const dbDuplicate = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ email: 'EXISTING-DB@EXAMPLE.TEST' }),
        });
        expect(dbDuplicate.status).toBe(409);
        expect((await dbDuplicate.json()).error.code).toBe('ADMIN_ALREADY_EXISTS');

        const createRes = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ email: '  Nuevo-Admin@Example.Test  ' }),
        });
        expect(createRes.status).toBe(201);
        const created = await createRes.json();
        expect(created.ok).toBe(true);
        expect(created.message).toBe('Administrador agregado.');
        expect(created.admin).toMatchObject({
          email: 'nuevo-admin@example.test',
          source: 'database',
          removable: true,
          nonRemovableReason: null,
          isCurrentUser: false,
          addedBy: TEST_ADMIN_EMAIL,
        });
        expect(typeof created.admin.addedAt).toBe('string');

        // Full login flow for the newly added admin
        const stateRes = await fetch(
          `${baseUrl}/api/admin/auth/google/url?redirectUri=${encodeURIComponent(REDIRECT_URI)}`,
        );
        const { state } = (await stateRes.json()) as { state: string };

        const loginRes = await fetch(`${baseUrl}/api/admin/auth/google`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            code: 'code-new-admin',
            redirectUri: REDIRECT_URI,
            state,
          }),
        });
        expect(loginRes.status).toBe(200);
        const setCookie = loginRes.headers.get('set-cookie');
        expect(setCookie).toMatch(/flacso_admin_session=/);
        const newAdminCookie = (setCookie?.split(';')[0]) ?? '';

        const meRes = await fetch(`${baseUrl}/api/admin/me`, {
          headers: { Cookie: newAdminCookie },
        });
        expect(meRes.status).toBe(200);
        expect((await meRes.json()).user.email).toBe('nuevo-admin@example.test');

        const listAsNewAdmin = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          headers: { Cookie: newAdminCookie },
        });
        expect(listAsNewAdmin.status).toBe(200);
        const listBody = await listAsNewAdmin.json();
        const selfEntry = listBody.admins.find(
          (entry: { email: string }) => entry.email === 'nuevo-admin@example.test',
        );
        expect(selfEntry).toMatchObject({
          email: 'nuevo-admin@example.test',
          source: 'database',
          removable: false,
          nonRemovableReason: 'self',
          isCurrentUser: true,
        });
      },
    );
  });

  it('DELETE /:email enforces env protection (409), self-removal guard (400), 404, and immediately revokes active sessions on 200', async () => {
    await withApp(
      {
        currentEmail: 'actor-db@example.test',
        seedDb: async (repo) => {
          await repo.add(TEST_ADMIN_EMAIL, 'bootstrap@example.test');
          await repo.add('actor-db@example.test', TEST_ADMIN_EMAIL);
          await repo.add('removable@example.test', 'actor-db@example.test');
        },
      },
      async ({ baseUrl, sessionStore, allowedRepo, headers, cookieHeader }) => {
        const invalidRes = await fetch(`${baseUrl}/api/admin/settings/admins/not-an-email`, {
          method: 'DELETE',
          headers,
        });
        expect(invalidRes.status).toBe(400);
        expect((await invalidRes.json()).error.code).toBe('INVALID_EMAIL');

        // Env-protected email (even when also present in DB) returns 409 and is not deleted
        const envRes = await fetch(
          `${baseUrl}/api/admin/settings/admins/${encodeURIComponent(TEST_ADMIN_EMAIL.toUpperCase())}`,
          {
            method: 'DELETE',
            headers,
          },
        );
        expect(envRes.status).toBe(409);
        expect((await envRes.json()).error.code).toBe('CANNOT_REMOVE_ENV_ADMIN');
        expect(await allowedRepo.has(TEST_ADMIN_EMAIL)).toBe(true);

        // Self-removal returns 400 and preserves actor membership and session
        const selfRes = await fetch(
          `${baseUrl}/api/admin/settings/admins/${encodeURIComponent('ACTOR-DB@EXAMPLE.TEST')}`,
          {
            method: 'DELETE',
            headers,
          },
        );
        expect(selfRes.status).toBe(400);
        expect((await selfRes.json()).error.code).toBe('CANNOT_REMOVE_SELF');
        expect(await allowedRepo.has('actor-db@example.test')).toBe(true);

        // Non-existent email returns 404
        const missingRes = await fetch(
          `${baseUrl}/api/admin/settings/admins/${encodeURIComponent('missing@example.test')}`,
          {
            method: 'DELETE',
            headers,
          },
        );
        expect(missingRes.status).toBe(404);
        expect((await missingRes.json()).error.code).toBe('ADMIN_NOT_FOUND');

        // Create two active sessions for removable@example.test
        const s1 = await sessionStore.createSession({
          id: 'rem_sess_1',
          googleSubject: 'sub-rem',
          email: 'removable@example.test',
          name: 'Removable 1',
          role: 'admin',
          createdAt: new Date(),
        });
        const s2 = await sessionStore.createSession({
          id: 'rem_sess_2',
          googleSubject: 'sub-rem',
          email: 'REMOVABLE@EXAMPLE.TEST',
          name: 'Removable 2',
          role: 'admin',
          createdAt: new Date(),
        });
        const targetCookie = `flacso_admin_session=${s1.id}`;

        expect((await fetch(`${baseUrl}/api/admin/me`, { headers: { Cookie: targetCookie } })).status).toBe(200);

        const delRes = await fetch(
          `${baseUrl}/api/admin/settings/admins/${encodeURIComponent(' Removable@Example.Test ')}`,
          {
            method: 'DELETE',
            headers,
          },
        );
        expect(delRes.status).toBe(200);
        expect(await delRes.json()).toEqual({
          ok: true,
          message: 'Administrador quitado y sesiones revocadas.',
          email: 'removable@example.test',
          revokedSessions: 2,
        });
        expect(await allowedRepo.has('removable@example.test')).toBe(false);
        expect(await sessionStore.getSession(s1.id)).toBeNull();
        expect(await sessionStore.getSession(s2.id)).toBeNull();

        // Revoked admin receives 401 on both /api/admin/me and /api/admin/settings/admins
        const revokedMe = await fetch(`${baseUrl}/api/admin/me`, {
          headers: { Cookie: targetCookie },
        });
        expect(revokedMe.status).toBe(401);

        const revokedAdmins = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          headers: { Cookie: targetCookie },
        });
        expect(revokedAdmins.status).toBe(401);

        // Actor's own session stays active
        const actorMe = await fetch(`${baseUrl}/api/admin/me`, {
          headers: { Cookie: cookieHeader },
        });
        expect(actorMe.status).toBe(200);
      },
    );
  });

  it('propagates unexpected repository errors to Express 5 errorHandler (HTTP 500)', async () => {
    await withApp({}, async ({ baseUrl, allowedRepo, headers }) => {
      const spy = vi.spyOn(allowedRepo, 'add').mockRejectedValueOnce(new Error('DB connection lost'));

      try {
        const res = await fetch(`${baseUrl}/api/admin/settings/admins`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ email: 'another@example.test' }),
        });
        expect(res.status).toBe(500);
        expect((await res.json()).error.code).toBe('INTERNAL_ERROR');
      } finally {
        spy.mockRestore();
      }
    });
  });
});

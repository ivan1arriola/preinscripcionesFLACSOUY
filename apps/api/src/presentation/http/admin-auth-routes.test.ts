import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { FixtureAcademicCatalog } from '../../infrastructure/fixtures/fixture-academic-catalog.js';
import { InMemorySubmissionRepository } from '../../infrastructure/database/in-memory-submission-repository.js';
import type { GoogleIdentityVerifierPort } from '../../infrastructure/auth/google-oidc.js';
import { MemoryAdminSessionStore } from '../../application/admin-session.js';

describe('Admin Auth HTTP Routes', () => {
  let server: Server;
  let baseUrl: string;

  const REDIRECT_URI = 'https://example.com/callback';
  let issuedNonce = '';

  // Pide la URL de autorización (que registra state y nonce en el servidor) y devuelve el state.
  const newState = async (redirectUri = REDIRECT_URI): Promise<string> => {
    const res = await fetch(`${baseUrl}/api/admin/auth/google/url?redirectUri=${encodeURIComponent(redirectUri)}`);
    return (await res.json()).state as string;
  };

  const mockVerifier: GoogleIdentityVerifierPort = {
    generateAuthUrl: (_redirectUri, state, nonce) => {
      issuedNonce = nonce;
      return `https://accounts.example.test/auth?state=${state}`;
    },
    verify: async ({ code, expectedNonce }) => {
      if (expectedNonce !== issuedNonce) {
        throw new Error('Invalid nonce in identity token');
      }
      if (code === 'code-unauthorized-email') {
        return {
          sub: 'sub-other',
          email: 'otro@gmail.com',
          emailVerified: true,
          name: 'Otro Usuario',
        };
      }
      if (code === 'code-unverified-email') {
        return {
          sub: 'sub-unverified',
          email: 'web@flacso.edu.uy',
          emailVerified: false,
          name: 'Unverified Admin',
        };
      }
      if (code === 'code-bad-nonce') {
        throw new Error('Invalid nonce in identity token');
      }
      if (code === 'code-secret-failure') {
        throw new Error('Token mismatch secret=abc123');
      }
      if (code === 'code-valid-webmaster') {
        return {
          sub: 'sub-webmaster-1',
          email: 'web@flacso.edu.uy',
          emailVerified: true,
          name: 'Webmaster FLACSO',
          picture: 'https://flacso.edu.uy/avatar.jpg',
        };
      }
      throw new Error(`Invalid code: ${code}`);
    },
  };

  beforeAll(async () => {
    const catalog = new FixtureAcademicCatalog();
    const repository = new InMemorySubmissionRepository();
    const app = createApp({
      catalog,
      repository,
      googleIdentityVerifier: mockVerifier,
    });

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

  it('rejects authentication for non-whitelisted email (403 Forbidden)', async () => {
    const res = await fetch(`${baseUrl}/api/admin/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'code-unauthorized-email',
        redirectUri: 'https://example.com/callback',
        state: await newState(),
      }),
    });

    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.code).toBe('FORBIDDEN');
    expect(data.error.message).toMatch(/autorizada/i);
  });

  it('rejects authentication when email is unverified by Google (403 Forbidden)', async () => {
    const res = await fetch(`${baseUrl}/api/admin/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'code-unverified-email',
        redirectUri: 'https://example.com/callback',
        state: await newState(),
      }),
    });

    expect(res.status).toBe(403);
  });

  it('rejects authentication on bad nonce (400 INVALID_NONCE) with safe fixed message', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await fetch(`${baseUrl}/api/admin/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'code-bad-nonce',
          redirectUri: 'https://example.com/callback',
          state: await newState(),
        }),
      });

      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error.code).toBe('INVALID_NONCE');
      expect(data.error.message).toBe('La solicitud de inicio de sesión no pudo validarse. Intentá nuevamente.');
      expect(JSON.stringify(data)).not.toContain('Invalid nonce in identity token');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AdminAuth] Error de autenticación:',
        'Invalid nonce in identity token',
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('rejects authentication on verifier error (401 AUTH_FAILED) without leaking internal details', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const res = await fetch(`${baseUrl}/api/admin/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'code-secret-failure',
          redirectUri: 'https://example.com/callback',
          state: await newState(),
        }),
      });

      expect(res.status).toBe(401);
      const data = await res.json();
      expect(data.error.code).toBe('AUTH_FAILED');
      expect(data.error.message).toBe('No se pudo completar la autenticación con Google. Intentá nuevamente.');
      expect(JSON.stringify(data)).not.toContain('Token mismatch');
      expect(JSON.stringify(data)).not.toContain('abc123');
      expect(warnSpy).toHaveBeenCalledWith(
        '[AdminAuth] Error de autenticación:',
        'Token mismatch secret=***',
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('authenticates verified web@flacso.edu.uy, issues secure session cookie and CSRF token', async () => {
    const res = await fetch(`${baseUrl}/api/admin/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'code-valid-webmaster',
        redirectUri: 'https://example.com/callback',
        state: await newState(),
      }),
    });

    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toBeDefined();
    expect(setCookie).toMatch(/flacso_admin_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);

    const body = await res.json();
    expect(body.user.email).toBe('web@flacso.edu.uy');
    expect(body.user.role).toBe('admin');
    expect(body.csrfToken).toBeDefined();

    const cookieHeader = (setCookie?.split(';')[0]) ?? '';

    // Verify session via GET /api/admin/me
    const meRes = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Cookie: cookieHeader },
    });
    expect(meRes.status).toBe(200);
    const meData = await meRes.json();
    expect(meData.user.email).toBe('web@flacso.edu.uy');
    expect(meData.csrfToken).toBeDefined();

    // Logout without CSRF token or with invalid CSRF token returns 403 and preserves session
    const logoutMissingCsrf = await fetch(`${baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
    });
    expect(logoutMissingCsrf.status).toBe(403);
    expect((await logoutMissingCsrf.json()).error.code).toBe('INVALID_CSRF_TOKEN');

    const logoutInvalidCsrf = await fetch(`${baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'x-csrf-token': 'invalid-csrf-token',
      },
    });
    expect(logoutInvalidCsrf.status).toBe(403);
    expect((await logoutInvalidCsrf.json()).error.code).toBe('INVALID_CSRF_TOKEN');

    const stillActiveMe = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Cookie: cookieHeader },
    });
    expect(stillActiveMe.status).toBe(200);

    // Logout with valid CSRF token deletes session
    const logoutRes = await fetch(`${baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'x-csrf-token': body.csrfToken,
      },
    });
    expect(logoutRes.status).toBe(200);

    // Subsequent /me should return 401
    const postLogoutMe = await fetch(`${baseUrl}/api/admin/me`, {
      headers: { Cookie: cookieHeader },
    });
    expect(postLogoutMe.status).toBe(401);

    // Idempotent logout without session returns 200
    const idempotentLogout = await fetch(`${baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
    });
    expect(idempotentLogout.status).toBe(200);
    expect(await idempotentLogout.json()).toEqual({ ok: true });
  });

  describe('OAuth state', () => {
    const login = (body: Record<string, unknown>) => fetch(`${baseUrl}/api/admin/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    it('rejects a login without a state issued by the server (login CSRF)', async () => {
      const missing = await login({ code: 'code-valid-webmaster', redirectUri: REDIRECT_URI });
      expect(missing.status).toBe(400);

      const forged = await login({ code: 'code-valid-webmaster', redirectUri: REDIRECT_URI, state: 'forjado' });
      expect(forged.status).toBe(400);
      expect((await forged.json()).error.code).toBe('INVALID_STATE');
    });

    it('consumes the state: it cannot be replayed', async () => {
      const state = await newState();
      const first = await login({ code: 'code-valid-webmaster', redirectUri: REDIRECT_URI, state });
      expect(first.status).toBe(200);

      const replay = await login({ code: 'code-valid-webmaster', redirectUri: REDIRECT_URI, state });
      expect(replay.status).toBe(400);
      expect((await replay.json()).error.code).toBe('INVALID_STATE');
    });

    it('rejects a state used with a different redirectUri', async () => {
      const state = await newState();
      const res = await login({ code: 'code-valid-webmaster', redirectUri: 'https://otro.example/callback', state });
      expect(res.status).toBe(400);
    });

    it('does not reveal which accounts are authorized', async () => {
      const res = await login({ code: 'code-unauthorized-email', redirectUri: REDIRECT_URI, state: await newState() });
      expect(res.status).toBe(403);
      expect(JSON.stringify(await res.json())).not.toContain('web@flacso.edu.uy');
    });
  });

  it('GET /api/admin/me returns 401 when not authenticated', async () => {
    const res = await fetch(`${baseUrl}/api/admin/me`);
    expect(res.status).toBe(401);
  });

  it('captures async rejections in auth and me routers via Express 5 errorHandler (HTTP 500)', async () => {
    const failingStore = new MemoryAdminSessionStore();
    failingStore.getSession = async () => {
      throw new Error('Session store unavailable');
    };
    failingStore.deleteSession = async () => {
      throw new Error('Cannot delete session');
    };

    const app = createApp({
      catalog: new FixtureAcademicCatalog(),
      repository: new InMemorySubmissionRepository(),
      googleIdentityVerifier: mockVerifier,
      adminSessionStore: failingStore,
      rateLimits: false,
    });

    let errServer!: Server;
    await new Promise<void>((resolve) => {
      errServer = app.listen(0, () => resolve());
    });

    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);
    try {
      const addr = errServer.address();
      const url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

      const meRes = await fetch(`${url}/api/admin/me`, {
        headers: { Cookie: 'flacso_admin_session=sess_test' },
      });
      expect(meRes.status).toBe(500);
      expect((await meRes.json()).error.code).toBe('INTERNAL_ERROR');

      const logoutRes = await fetch(`${url}/api/admin/auth/logout`, {
        method: 'POST',
        headers: { Cookie: 'flacso_admin_session=sess_test' },
      });
      expect(logoutRes.status).toBe(500);
      expect((await logoutRes.json()).error.code).toBe('INTERNAL_ERROR');

      expect(rejections).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onRejection);
      await new Promise<void>((resolve) => errServer.close(() => resolve()));
    }
  });
});

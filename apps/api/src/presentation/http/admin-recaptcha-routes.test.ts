import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { FixtureAcademicCatalog } from '../../infrastructure/fixtures/fixture-academic-catalog.js';
import { InMemorySubmissionRepository } from '../../infrastructure/database/in-memory-submission-repository.js';
import { MemoryAdminSessionStore } from '../../application/admin-session.js';
import { MemorySystemSettingsRepository } from '../../infrastructure/fixtures/memory-system-settings-repository.js';
import { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.js';
import { loadRecaptchaConfig } from '../../infrastructure/recaptcha/recaptcha.js';
import { TEST_ADMIN_EMAIL } from '../../infrastructure/fixtures/test-emails.js';

const MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Admin reCAPTCHA HTTP Routes (/api/admin/settings/recaptcha)', () => {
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
    run: (ctx: {
      baseUrl: string;
      settingsRepository: MemorySystemSettingsRepository;
      settings: EncryptedSettingsService;
      headers: { Cookie: string; 'x-csrf-token': string; 'Content-Type': string };
    }) => Promise<void>,
  ) {
    const settingsRepository = new MemorySystemSettingsRepository();
    const settings = new EncryptedSettingsService(settingsRepository, MASTER_KEY);
    const sessionStore = new MemoryAdminSessionStore();
    const session = await sessionStore.createSession({
      id: 'admin_recaptcha_test',
      googleSubject: 'sub-recaptcha-1',
      email: TEST_ADMIN_EMAIL,
      name: 'Admin Test',
      role: 'admin',
      createdAt: new Date(),
      lastLoginAt: new Date(),
    });

    const app = createApp({
      catalog: new FixtureAcademicCatalog(),
      repository: new InMemorySubmissionRepository(),
      systemSettingsRepository: settingsRepository,
      encryptedSettingsService: settings,
      adminSessionStore: sessionStore,
      rateLimits: false,
    });

    let server!: Server;
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    try {
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
      await run({
        baseUrl,
        settingsRepository,
        settings,
        headers: {
          Cookie: `flacso_admin_session=${session.id}`,
          'x-csrf-token': session.csrfToken,
          'Content-Type': 'application/json',
        },
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  it('requires active admin session and CSRF token', async () => {
    await withApp(async ({ baseUrl, headers }) => {
      expect((await fetch(`${baseUrl}/api/admin/settings/recaptcha`)).status).toBe(401);

      const noCsrf = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        method: 'PUT',
        headers: {
          Cookie: headers.Cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: false }),
      });
      expect(noCsrf.status).toBe(403);
    });
  });

  it('GET returns current masked configuration and PUT updates and persists settings', async () => {
    await withApp(async ({ baseUrl, settings, headers }) => {
      const initialRes = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        headers: { Cookie: headers.Cookie },
      });
      expect(initialRes.status).toBe(200);
      expect(await initialRes.json()).toEqual({
        recaptcha: {
          enabled: false,
          siteKey: '',
          minScore: 0.5,
          hasSecretKey: false,
        },
      });

      const putRes = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          enabled: true,
          siteKey: 'public-site-key',
          secretKey: 'super-secret-key',
          minScore: 0.7,
        }),
      });
      expect(putRes.status).toBe(200);
      const putBody = await putRes.json();
      expect(putBody.ok).toBe(true);
      expect(putBody.recaptcha).toEqual({
        enabled: true,
        siteKey: 'public-site-key',
        minScore: 0.7,
        hasSecretKey: true,
      });
      expect(JSON.stringify(putBody)).not.toContain('super-secret-key');

      const stored = await loadRecaptchaConfig(settings);
      expect(stored.secretKey).toBe('super-secret-key');

      const getUpdated = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        headers: { Cookie: headers.Cookie },
      });
      expect(getUpdated.status).toBe(200);
      expect(await getUpdated.json()).toEqual({
        recaptcha: {
          enabled: true,
          siteKey: 'public-site-key',
          minScore: 0.7,
          hasSecretKey: true,
        },
      });
    });
  });

  it('validates body payload and rejects incomplete configuration with 400', async () => {
    await withApp(async ({ baseUrl, headers }) => {
      const invalidPayload = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        method: 'PUT',
        headers: { Cookie: headers.Cookie, 'x-csrf-token': headers['x-csrf-token'] },
      });
      expect(invalidPayload.status).toBe(400);
      expect((await invalidPayload.json()).error.code).toBe('INVALID_REQUEST');

      const outOfRange = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ minScore: 0.99 }),
      });
      expect(outOfRange.status).toBe(400);
      expect((await outOfRange.json()).error.code).toBe('INVALID_REQUEST');

      const missingSecret = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ enabled: true, siteKey: 'public-only' }),
      });
      expect(missingSecret.status).toBe(400);
      expect((await missingSecret.json()).error.code).toBe('INVALID_RECAPTCHA_CONFIG');
    });
  });

  it('captures async rejections natively in Express 5 and responds HTTP 500 via errorHandler', async () => {
    await withApp(async ({ baseUrl, settingsRepository, headers }) => {
      const spy = vi.spyOn(settingsRepository, 'getSetting').mockRejectedValueOnce(new Error('Settings store failure'));
      const rejections: unknown[] = [];
      const onRejection = (reason: unknown) => rejections.push(reason);
      process.on('unhandledRejection', onRejection);

      try {
        const res = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
          headers: { Cookie: headers.Cookie },
        });
        expect(res.status).toBe(500);
        expect((await res.json()).error.code).toBe('INTERNAL_ERROR');
        expect(rejections).toHaveLength(0);

        const healthy = await fetch(`${baseUrl}/api/admin/settings/recaptcha`, {
          headers: { Cookie: headers.Cookie },
        });
        expect(healthy.status).toBe(200);
      } finally {
        spy.mockRestore();
        process.off('unhandledRejection', onRejection);
      }
    });
  });
});

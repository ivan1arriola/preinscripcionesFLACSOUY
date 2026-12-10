import cookieParser from 'cookie-parser';
import express from 'express';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdminSessionStore, type AdminSessionStore } from '../../application/admin-session.js';
import { MemorySystemSettingsRepository } from '../../infrastructure/fixtures/memory-system-settings-repository.js';
import { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.js';
import { TEST_ADMIN_EMAIL } from '../../infrastructure/fixtures/test-emails.js';
import { createAdminTrackingRoutes } from './admin-tracking-routes.js';

const MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const OLD_ALLOWED_EMAILS = process.env.ADMIN_ALLOWED_EMAILS;

describe('Admin tracking settings', () => {
  let sessionStore: AdminSessionStore;
  let cookie: string;
  let csrfToken: string;
  let repository: MemorySystemSettingsRepository;
  let encryptedSettings: EncryptedSettingsService;
  let baseUrl: string;
  let server: Server;
  const sendMetaTestEvent = vi.fn(async () => ({ ok: true as const, message: 'Meta test accepted.' }));
  const sendGa4TestEvent = vi.fn(async () => ({ ok: true as const, message: 'GA4 test sent.' }));

  beforeEach(async () => {
    process.env.ADMIN_ALLOWED_EMAILS = TEST_ADMIN_EMAIL;
    sendMetaTestEvent.mockClear();
    sendGa4TestEvent.mockClear();
    repository = new MemorySystemSettingsRepository();
    encryptedSettings = new EncryptedSettingsService(repository, MASTER_KEY);
    sessionStore = new MemoryAdminSessionStore();
    const session = await sessionStore.createSession({
      id: 'tracking_settings_test',
      googleSubject: 'tracking-test',
      email: TEST_ADMIN_EMAIL,
      name: 'Admin Test',
      role: 'admin',
      createdAt: new Date(),
      lastLoginAt: new Date(),
    });
    cookie = `flacso_admin_session=${session.id}`;
    csrfToken = session.csrfToken;
    const app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/api/admin/settings', createAdminTrackingRoutes(repository, sessionStore, encryptedSettings, {
      isEmailAllowed: async () => true,
      sendMetaTestEvent,
      sendGa4TestEvent,
    }));
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    baseUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (OLD_ALLOWED_EMAILS === undefined) delete process.env.ADMIN_ALLOWED_EMAILS;
    else process.env.ADMIN_ALLOWED_EMAILS = OLD_ALLOWED_EMAILS;
  });

  const get = (headers: Record<string, string> = { Cookie: cookie }) => fetch(`${baseUrl}/api/admin/settings/marketing`, { headers });
  const put = (body: unknown, headers: Record<string, string> = { Cookie: cookie, 'x-csrf-token': csrfToken, 'Content-Type': 'application/json' }) => fetch(`${baseUrl}/api/admin/settings/marketing`, { method: 'PUT', headers, body: JSON.stringify(body) });

  it('requires an admin session and CSRF for changes', async () => {
    expect((await get({})).status).toBe(401);
    expect((await put({ metaPixelId: '123' }, { Cookie: cookie, 'Content-Type': 'application/json' })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/admin/settings/marketing/test/meta`, { method: 'POST' })).status).toBe(401);
    expect((await fetch(`${baseUrl}/api/admin/settings/marketing/test/ga4`, { method: 'POST', headers: { Cookie: cookie } })).status).toBe(403);
  });

  it('stores secrets encrypted and never returns them to the browser', async () => {
    const response = await put({ metaPixelId: '123456', metaAccessToken: 'meta-secret', metaTestEventCode: 'TEST123', ga4MeasurementId: 'G-AB12', ga4ApiSecret: 'ga4-secret' });
    expect(response.status).toBe(200);
    const responseText = await response.text();
    expect(responseText).not.toContain('meta-secret');
    expect(responseText).not.toContain('ga4-secret');
    expect(responseText).toContain('"hasAccessToken":true');
    expect(responseText).toContain('"hasApiSecret":true');
    expect((await repository.getSetting('meta_capi_access_token'))).toMatch(/^enc:v1:/);
    expect((await repository.getSetting('ga4_api_secret'))).toMatch(/^enc:v1:/);
    expect(await encryptedSettings.getEncryptedSetting('meta_capi_access_token')).toBe('meta-secret');
    expect(await encryptedSettings.getEncryptedSetting('ga4_api_secret')).toBe('ga4-secret');
    expect((await repository.getSetting('meta_pixel_id'))).toBe('123456');

    const getResponse = await get();
    const getText = await getResponse.text();
    expect(getResponse.status).toBe(200);
    expect(getText).not.toContain('meta-secret');
    expect(getText).not.toContain('ga4-secret');
    expect(getText).toContain('"hasAccessToken":true');
    expect(getText).toContain('"hasApiSecret":true');
  });

  it('validates tracking identifiers and returns 503 when encryption is unavailable', async () => {
    expect((await put({ metaPixelId: '12x' })).status).toBe(400);
    expect((await put({ ga4MeasurementId: 'UA-123' })).status).toBe(400);
    const noKey = new EncryptedSettingsService(repository);
    const noKeyApp = express();
    noKeyApp.use(express.json());
    noKeyApp.use(cookieParser());
    noKeyApp.use('/api/admin/settings', createAdminTrackingRoutes(repository, sessionStore, noKey, { isEmailAllowed: async () => true }));
    const noKeyServer = noKeyApp.listen(0);
    await new Promise<void>((resolve) => noKeyServer.once('listening', resolve));
    try {
      const address = noKeyServer.address();
      const response = await fetch(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/api/admin/settings/marketing`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'x-csrf-token': csrfToken, 'Content-Type': 'application/json' },
        body: JSON.stringify({ metaPixelId: '123456' }),
      });
      expect(response.status).toBe(503);
    } finally {
      await new Promise<void>((resolve) => noKeyServer.close(() => resolve()));
    }
  });

  it('requires complete provider configuration before sending test events', async () => {
    expect((await fetch(`${baseUrl}/api/admin/settings/marketing/test/meta`, { method: 'POST', headers: { Cookie: cookie, 'x-csrf-token': csrfToken } })).status).toBe(400);
    await put({ metaPixelId: '123456', metaAccessToken: 'meta-secret', metaTestEventCode: 'TEST123', ga4MeasurementId: 'G-AB12', ga4ApiSecret: 'ga4-secret' });
    const meta = await fetch(`${baseUrl}/api/admin/settings/marketing/test/meta`, { method: 'POST', headers: { Cookie: cookie, 'x-csrf-token': csrfToken } });
    const ga4 = await fetch(`${baseUrl}/api/admin/settings/marketing/test/ga4`, { method: 'POST', headers: { Cookie: cookie, 'x-csrf-token': csrfToken } });
    expect(meta.status).toBe(200);
    expect(ga4.status).toBe(200);
    expect(sendMetaTestEvent).toHaveBeenCalledWith({ pixelId: '123456', accessToken: 'meta-secret', testEventCode: 'TEST123' });
    expect(sendGa4TestEvent).toHaveBeenCalledWith({ measurementId: 'G-AB12', apiSecret: 'ga4-secret' });
  });

  it('redacts provider secrets from test-event errors', async () => {
    await put({ metaPixelId: '123456', metaAccessToken: 'meta-secret', metaTestEventCode: 'TEST123', ga4MeasurementId: 'G-AB12', ga4ApiSecret: 'ga4-secret' });
    sendMetaTestEvent.mockRejectedValueOnce(new Error('Meta rejected meta-secret'));
    sendGa4TestEvent.mockRejectedValueOnce(new Error('GA4 rejected ga4-secret'));

    const metaResponse = await fetch(`${baseUrl}/api/admin/settings/marketing/test/meta`, {
      method: 'POST',
      headers: { Cookie: cookie, 'x-csrf-token': csrfToken },
    });
    const ga4Response = await fetch(`${baseUrl}/api/admin/settings/marketing/test/ga4`, {
      method: 'POST',
      headers: { Cookie: cookie, 'x-csrf-token': csrfToken },
    });
    const metaText = await metaResponse.text();
    const ga4Text = await ga4Response.text();

    expect(metaResponse.status).toBe(502);
    expect(ga4Response.status).toBe(502);
    expect(metaText).not.toContain('meta-secret');
    expect(ga4Text).not.toContain('ga4-secret');
    expect(metaText).toContain('[redactado]');
    expect(ga4Text).toContain('[redactado]');
  });
});

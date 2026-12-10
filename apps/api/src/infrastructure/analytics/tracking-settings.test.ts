import { describe, expect, it } from 'vitest';
import { MemorySystemSettingsRepository } from '../fixtures/memory-system-settings-repository.js';
import { EncryptedSettingsService } from '../security/encrypted-settings.js';
import { loadTrackingSettings, saveTrackingSettings } from './tracking-settings.js';

const MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('tracking settings', () => {
  it('keeps environment fallbacks active without importing them during a partial panel update', async () => {
    const repository = new MemorySystemSettingsRepository();
    const encryptedSettings = new EncryptedSettingsService(repository, MASTER_KEY);
    const env: NodeJS.ProcessEnv = {
      META_PIXEL_ID: '123456',
      META_CAPI_ACCESS_TOKEN: 'server-meta-token',
      META_CAPI_TEST_EVENT_CODE: 'SERVER_TEST',
      GA4_MEASUREMENT_ID: 'G-SERVER',
      GA4_API_SECRET: 'server-ga-secret',
    };

    await saveTrackingSettings(repository, encryptedSettings, { ga4MeasurementId: 'G-PANEL' });

    expect(await repository.getSetting('meta_pixel_id')).toBeNull();
    expect(await repository.getSetting('meta_capi_access_token')).toBeNull();
    expect(await repository.getSetting('meta_capi_test_event_code')).toBeNull();
    expect(await repository.getSetting('ga4_api_secret')).toBeNull();
    await expect(loadTrackingSettings(encryptedSettings, env)).resolves.toEqual({
      meta: { pixelId: '123456', accessToken: 'server-meta-token', testEventCode: 'SERVER_TEST' },
      ga4: { measurementId: 'G-PANEL', apiSecret: 'server-ga-secret' },
    });
  });

  it('preserves stored secrets when an update omits them or submits an empty value', async () => {
    const repository = new MemorySystemSettingsRepository();
    const encryptedSettings = new EncryptedSettingsService(repository, MASTER_KEY);
    await saveTrackingSettings(repository, encryptedSettings, {
      metaAccessToken: 'meta-token',
      ga4ApiSecret: 'ga-secret',
    });

    await saveTrackingSettings(repository, encryptedSettings, {
      metaPixelId: '123456',
      metaAccessToken: ' ',
    });

    await expect(encryptedSettings.getEncryptedSetting('meta_capi_access_token')).resolves.toBe('meta-token');
    await expect(encryptedSettings.getEncryptedSetting('ga4_api_secret')).resolves.toBe('ga-secret');
  });
});

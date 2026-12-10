import type { SystemSettingsRepository } from '../../ports/system-settings-repository.js';
import type { EncryptedSettingsService } from '../security/encrypted-settings.js';

export const TRACKING_SETTING_KEYS = {
  metaPixelId: 'meta_pixel_id',
  metaAccessToken: 'meta_capi_access_token',
  metaTestEventCode: 'meta_capi_test_event_code',
  ga4MeasurementId: 'ga4_measurement_id',
  ga4ApiSecret: 'ga4_api_secret',
} as const;

export interface TrackingSettings {
  meta: { pixelId: string; accessToken: string; testEventCode: string };
  ga4: { measurementId: string; apiSecret: string };
}

export interface MaskedTrackingSettings {
  meta: { pixelId: string; hasAccessToken: boolean; testEventCode: string };
  ga4: { measurementId: string; hasApiSecret: boolean };
}

export interface TrackingSettingsSources {
  meta: 'panel' | 'servidor' | 'sin_configurar';
  ga4: 'panel' | 'servidor' | 'sin_configurar';
}

export function isValidMetaPixelId(value: string): boolean {
  return /^\d+$/.test(value);
}

export function isValidGa4MeasurementId(value: string): boolean {
  return /^G-[A-Z0-9]+$/.test(value);
}

export async function getTrackingSettingsSources(
  repository: SystemSettingsRepository,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TrackingSettingsSources> {
  const [metaPixel, metaToken, metaTestEventCode, ga4Id, ga4Secret] = await Promise.all([
    repository.getSetting(TRACKING_SETTING_KEYS.metaPixelId),
    repository.getSetting(TRACKING_SETTING_KEYS.metaAccessToken),
    repository.getSetting(TRACKING_SETTING_KEYS.metaTestEventCode),
    repository.getSetting(TRACKING_SETTING_KEYS.ga4MeasurementId),
    repository.getSetting(TRACKING_SETTING_KEYS.ga4ApiSecret),
  ]);
  const hasPanelMeta = Boolean(metaPixel?.trim() || metaToken?.trim() || metaTestEventCode?.trim());
  const hasPanelGa4 = Boolean(ga4Id?.trim() || ga4Secret?.trim());
  const hasServerMeta = Boolean(env.META_PIXEL_ID?.trim() || env.META_CAPI_ACCESS_TOKEN?.trim());
  const hasServerGa4 = Boolean(env.GA4_MEASUREMENT_ID?.trim() || env.GA4_API_SECRET?.trim());
  return {
    meta: hasPanelMeta ? 'panel' : hasServerMeta ? 'servidor' : 'sin_configurar',
    ga4: hasPanelGa4 ? 'panel' : hasServerGa4 ? 'servidor' : 'sin_configurar',
  };
}

async function readValue(
  key: string,
  settings: EncryptedSettingsService,
  environmentValue: string | undefined,
): Promise<string> {
  const stored = await settings.getEncryptedSetting(key);
  return (stored ?? environmentValue ?? '').trim();
}

/** Lee el panel en cada uso; conserva el entorno como fallback temporal hasta cerrar el corte de E6. */
export async function loadTrackingSettings(
  settings: EncryptedSettingsService,
  env: NodeJS.ProcessEnv = process.env,
): Promise<TrackingSettings> {
  const keys = TRACKING_SETTING_KEYS;
  const [metaPixelId, metaAccessToken, metaTestEventCode, ga4MeasurementId, ga4ApiSecret] = await Promise.all([
    readValue(keys.metaPixelId, settings, env.META_PIXEL_ID),
    readValue(keys.metaAccessToken, settings, env.META_CAPI_ACCESS_TOKEN),
    readValue(keys.metaTestEventCode, settings, env.META_CAPI_TEST_EVENT_CODE),
    readValue(keys.ga4MeasurementId, settings, env.GA4_MEASUREMENT_ID),
    readValue(keys.ga4ApiSecret, settings, env.GA4_API_SECRET),
  ]);
  return {
    meta: { pixelId: metaPixelId, accessToken: metaAccessToken, testEventCode: metaTestEventCode },
    ga4: { measurementId: ga4MeasurementId, apiSecret: ga4ApiSecret },
  };
}

export function maskTrackingSettings(config: TrackingSettings): MaskedTrackingSettings {
  return {
    meta: {
      pixelId: config.meta.pixelId,
      hasAccessToken: config.meta.accessToken.length > 0,
      testEventCode: config.meta.testEventCode,
    },
    ga4: {
      measurementId: config.ga4.measurementId,
      hasApiSecret: config.ga4.apiSecret.length > 0,
    },
  };
}

export interface UpdateTrackingSettings {
  metaPixelId?: string;
  metaAccessToken?: string;
  metaTestEventCode?: string;
  ga4MeasurementId?: string;
  ga4ApiSecret?: string;
}

export async function saveTrackingSettings(
  repository: SystemSettingsRepository,
  encryptedSettings: EncryptedSettingsService,
  input: UpdateTrackingSettings,
  updatedBy?: string,
): Promise<void> {
  // Validate the encryption key before any setting is changed.
  encryptedSettings.encrypt('tracking-settings-key-check');
  const metaPixelId = input.metaPixelId?.trim();
  const ga4MeasurementId = input.ga4MeasurementId?.trim();

  if (metaPixelId && !isValidMetaPixelId(metaPixelId)) {
    throw new Error('El ID del píxel de Meta debe contener solo dígitos.');
  }
  if (ga4MeasurementId && !isValidGa4MeasurementId(ga4MeasurementId)) {
    throw new Error('El ID de medición de GA4 debe tener el formato G-XXXXXXXX.');
  }

  const keys = TRACKING_SETTING_KEYS;
  if (metaPixelId !== undefined) await repository.setSetting(keys.metaPixelId, metaPixelId, updatedBy);
  if (input.metaTestEventCode !== undefined) {
    await repository.setSetting(keys.metaTestEventCode, input.metaTestEventCode.trim(), updatedBy);
  }
  if (ga4MeasurementId !== undefined) await repository.setSetting(keys.ga4MeasurementId, ga4MeasurementId, updatedBy);
  if (input.metaAccessToken?.trim()) {
    await encryptedSettings.setEncryptedSetting(keys.metaAccessToken, input.metaAccessToken.trim(), updatedBy);
  }
  if (input.ga4ApiSecret?.trim()) {
    await encryptedSettings.setEncryptedSetting(keys.ga4ApiSecret, input.ga4ApiSecret.trim(), updatedBy);
  }
}

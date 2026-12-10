import { Router } from 'express';
import type { Response } from 'express';
import { z } from 'zod';
import type { SystemSettingsRepository } from '../../ports/system-settings-repository.js';
import type { EncryptedSettingsService } from '../../infrastructure/security/encrypted-settings.js';
import {
  isValidGa4MeasurementId,
  isValidMetaPixelId,
  loadTrackingSettings,
  getTrackingSettingsSources,
  maskTrackingSettings,
  saveTrackingSettings,
  type TrackingSettings,
} from '../../infrastructure/analytics/tracking-settings.js';
import { createRequireAdminSession, type AdminEmailAuthorizer, type AdminSessionStore, type RequestWithAdminSession } from '../../application/admin-session.js';
import { sendMetaTrackingTestEvent } from '../../infrastructure/meta/meta-capi.js';
import { sendGa4TrackingTestEvent } from '../../infrastructure/ga4/ga4-measurement-protocol.js';

const UpdateTrackingSchema = z.object({
  metaPixelId: z.string().max(40).optional(),
  metaAccessToken: z.string().max(1000).optional(),
  metaTestEventCode: z.string().max(100).optional(),
  ga4MeasurementId: z.string().max(32).optional(),
  ga4ApiSecret: z.string().max(1000).optional(),
});

function configError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : 'No se pudo guardar la configuración de seguimiento.';
  const missingEncryptionKey = message.includes('APP_SETTINGS_ENCRYPTION_KEY');
  res.status(missingEncryptionKey ? 503 : 400).json({
    error: {
      code: missingEncryptionKey ? 'ENCRYPTION_UNAVAILABLE' : 'INVALID_TRACKING_CONFIG',
      message: missingEncryptionKey
        ? 'No se puede guardar la configuración hasta habilitar el cifrado de ajustes.'
        : message,
    },
  });
}

function safeTestError(error: unknown, secrets: string[], fallback: string): string {
  let message = error instanceof Error ? error.message : fallback;
  for (const secret of secrets.filter(Boolean)) {
    message = message.replaceAll(secret, '[redactado]');
    message = message.replaceAll(encodeURIComponent(secret), '[redactado]');
  }
  return message.slice(0, 300) || fallback;
}

async function safeConfig(settings: EncryptedSettingsService): Promise<TrackingSettings> {
  return loadTrackingSettings(settings);
}

export function createAdminTrackingRoutes(
  repository: SystemSettingsRepository,
  sessionStore: AdminSessionStore,
  settings: EncryptedSettingsService,
  options?: {
    isEmailAllowed?: AdminEmailAuthorizer;
    sendMetaTestEvent?: typeof sendMetaTrackingTestEvent;
    sendGa4TestEvent?: typeof sendGa4TrackingTestEvent;
  },
) {
  const router = Router();
  router.use(createRequireAdminSession(sessionStore, options));

  router.get('/marketing', async (_req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ tracking: maskTrackingSettings(await safeConfig(settings)), sources: await getTrackingSettingsSources(repository) });
    } catch {
      res.status(503).json({ error: { code: 'TRACKING_SETTINGS_UNAVAILABLE', message: 'No se pudo leer la configuración de seguimiento.' } });
    }
  });

  router.put('/marketing', async (req: RequestWithAdminSession, res) => {
    const parsed = UpdateTrackingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Datos de seguimiento inválidos.', issues: parsed.error.issues } });
      return;
    }
    try {
      await saveTrackingSettings(repository, settings, parsed.data, req.adminUser?.email || 'admin');
      res.json({ ok: true, tracking: maskTrackingSettings(await safeConfig(settings)), sources: await getTrackingSettingsSources(repository) });
    } catch (error) {
      configError(res, error);
    }
  });

  router.post('/marketing/test/meta', async (_req, res) => {
    let accessToken = '';
    try {
      const config = await safeConfig(settings);
      accessToken = config.meta.accessToken;
      if (!isValidMetaPixelId(config.meta.pixelId) || !accessToken || !config.meta.testEventCode) {
        res.status(400).json({ error: { code: 'TRACKING_TEST_NOT_CONFIGURED', message: 'Para probar Meta, configurá el Pixel ID, el token de CAPI y el código de «Probar eventos».' } });
        return;
      }
      res.json(await (options?.sendMetaTestEvent ?? sendMetaTrackingTestEvent)(config.meta));
    } catch (error) {
      res.status(502).json({ error: { code: 'TRACKING_TEST_FAILED', message: safeTestError(error, [accessToken], 'No se pudo probar Meta.') } });
    }
  });

  router.post('/marketing/test/ga4', async (_req, res) => {
    let apiSecret = '';
    try {
      const config = await safeConfig(settings);
      apiSecret = config.ga4.apiSecret;
      if (!isValidGa4MeasurementId(config.ga4.measurementId) || !apiSecret) {
        res.status(400).json({ error: { code: 'TRACKING_TEST_NOT_CONFIGURED', message: 'Para probar GA4, configurá el ID de medición y el secreto de API.' } });
        return;
      }
      res.json(await (options?.sendGa4TestEvent ?? sendGa4TrackingTestEvent)(config.ga4));
    } catch (error) {
      res.status(502).json({ error: { code: 'TRACKING_TEST_FAILED', message: safeTestError(error, [apiSecret], 'No se pudo probar GA4.') } });
    }
  });

  return router;
}

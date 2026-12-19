import { expect, it, vi } from 'vitest';

// El entorno de pruebas corre en localhost: sirve de host ajeno a producción.
it('fuera del dominio de producción no carga el píxel de Meta', async () => {
  const cfg = { recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' } };
  const { apiClient } = await import('./client.js');
  vi.spyOn(apiClient, 'getPublicConfig').mockResolvedValue(cfg as never);
  const { initTracking, trackSubmitApplication } = await import('./meta-pixel.js');
  initTracking(cfg, '/', 'Inicio');
  await trackSubmitApplication('sub_1', 'Diploma');
  expect(window.fbq).toBeUndefined();
  expect(document.head.querySelector('script[src*="fbevents"]')).toBeNull();
});

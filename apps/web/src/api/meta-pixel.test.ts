// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://preinscripciones.flacso.edu.uy/" }
import { afterEach, describe, expect, it, vi } from 'vitest';

// El módulo guarda estado ("ya inicializado"), por eso se importa de nuevo en cada prueba.
async function load(config: unknown) {
  vi.resetModules();
  const { apiClient } = await import('./client.js');
  vi.spyOn(apiClient, 'getPublicConfig').mockImplementation(config instanceof Error ? () => Promise.reject(config) : () => Promise.resolve(config as never));
  return import('./meta-pixel.js');
}

const fbqCalls = () => (window.fbq!.queue as unknown[]).map((a) => Array.from(a as ArrayLike<unknown>));
const gtagCalls = () => (window.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>));

// Cada prueba recarga el módulo y trackFormStart deja oyentes globales: se retiran para que no se acumulen.
const listeners: [EventTarget, string, EventListener][] = [];
for (const target of [window, document]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = ((type: string, fn: EventListener, ...rest: unknown[]) => { listeners.push([target, type, fn]); add(type, fn, ...(rest as [])); }) as typeof target.addEventListener;
}

afterEach(() => {
  listeners.splice(0).forEach(([target, type, fn]) => target.removeEventListener(type, fn));
  delete window.fbq;
  delete window._fbq;
  delete window.gtag;
  delete window.dataLayer;
  window.history.replaceState({}, '', '/');
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  vi.restoreAllMocks();
});

describe('medición del formulario', () => {
  afterEach(() => {
    document.cookie.split(';').forEach((c) => { for (const domain of ['', '; domain=.flacso.edu.uy']) document.cookie = `${c.split('=')[0]!.trim()}=; max-age=0; path=/${domain}`; });
    localStorage.clear();
  });

  it('crea la cookie _fbc desde el fbclid guardado y la respeta si ya existe', async () => {
    localStorage.setItem('flacso:utm', JSON.stringify({ utm: { fbclid: 'IwAR-1' }, exp: Date.now() + 1000 }));
    const { initPixel } = await load({});
    initPixel('945523174290178');
    expect(document.cookie).toMatch(/_fbc=fb\.1\.\d+\.IwAR-1/);
    const first = document.cookie;
    localStorage.setItem('flacso:utm', JSON.stringify({ utm: { fbclid: 'otro' }, exp: Date.now() + 1000 }));
    const again = await load({});
    delete window.fbq;
    again.initPixel('945523174290178');
    expect(document.cookie).toBe(first);
  });

  it('pasa flacso_external_id al init del píxel', async () => {
    document.cookie = 'flacso_external_id=ext-7; path=/';
    const { initPixel } = await load({});
    initPixel('945523174290178');
    expect(fbqCalls()).toContainEqual(['init', '945523174290178', { external_id: 'ext-7' }]);
  });

  it('form_view fija offer_code y offer_type; form_start y form_error los llevan', async () => {
    const cfg = { recaptcha: { enabled: false }, ga4: { measurementId: 'G-TEST' } };
    const { initTracking, trackFormView, trackFormStart, trackFormError } = await load(cfg);
    initTracking(cfg);
    trackFormView({ offerCode: 'dgen', offerType: 'oferta' });
    trackFormStart();
    trackFormError('TOTAL_SIZE_EXCEEDED', 'cv');
    const calls = gtagCalls();
    expect(calls).toContainEqual(['set', { offer_code: 'dgen', offer_type: 'oferta' }]);
    expect(calls).toContainEqual(['event', 'form_view', { offer_code: 'dgen', offer_type: 'oferta' }]);
    expect(calls).toContainEqual(['event', 'form_start', { offer_code: 'dgen', offer_type: 'oferta' }]);
    expect(calls).toContainEqual(['event', 'form_error', { offer_code: 'dgen', offer_type: 'oferta', error_code: 'TOTAL_SIZE_EXCEEDED', field: 'cv' }]);
  });
});

describe('Meta Pixel en el formulario', () => {
  it('apaga autoConfig antes del init', async () => {
    const { initPixel } = await load({});
    initPixel('945523174290178');
    const calls = fbqCalls();
    expect(calls[0]).toEqual(['set', 'autoConfig', false, '945523174290178']);
    expect(calls[1]![0]).toBe('init');
  });

  it('envía FormView y FormStart como eventos personalizados con offer_code y content_ids', async () => {
    const cfg = { recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' } };
    const { initTracking, trackFormView, trackFormStart, trackFormError } = await load(cfg);
    initTracking(cfg);
    trackFormView({ offerCode: 'dgen', offerType: 'oferta' });
    trackFormStart();
    trackFormError('X');
    const params = { offer_code: 'dgen', content_ids: ['dgen'], offer_type: 'oferta' };
    const calls = fbqCalls();
    expect(calls).toContainEqual(['trackCustom', 'FormView', params]);
    expect(calls).toContainEqual(['trackCustom', 'FormStart', params]);
    expect(calls.filter((c) => c[0] === 'trackCustom')).toHaveLength(2);
  });

  it('no envía nada a fbq sin píxel configurado', async () => {
    const { trackFormView, trackFormStart } = await load({});
    trackFormView({ offerCode: 'dgen', offerType: 'oferta' });
    trackFormStart();
    expect(window.fbq).toBeUndefined();
  });
});

describe('detalle del embudo', () => {
  const cfg = { recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' }, ga4: { measurementId: 'G-TEST' } };
  const setup = async () => {
    const m = await load(cfg);
    m.initTracking(cfg);
    m.trackFormView({ offerCode: 'dgen', offerType: 'oferta' });
    return m;
  };
  const events = (name: string) => gtagCalls().filter((c) => c[0] === 'event' && c[1] === name);
  const base = { offer_code: 'dgen', offer_type: 'oferta' };

  it('form_begin va solo a GA4', async () => {
    const { trackFormBegin } = await setup();
    trackFormBegin();
    expect(events('form_begin')[0]).toEqual(['event', 'form_begin', base]);
    expect(fbqCalls().filter((c) => c[0] === 'trackCustom' && c[1] !== 'FormView')).toHaveLength(0);
  });

  it('form_step_complete va a GA4 y a Meta con el paso', async () => {
    const { trackFormStepComplete } = await setup();
    trackFormStepComplete(2, 'Residencia y contacto');
    expect(events('form_step_complete')[0]).toEqual(['event', 'form_step_complete', { ...base, step_number: 2, step_name: 'Residencia y contacto' }]);
    expect(fbqCalls()).toContainEqual(['trackCustom', 'FormStepComplete', { step_number: 2, step_name: 'Residencia y contacto', offer_code: 'dgen', content_ids: ['dgen'], offer_type: 'oferta' }]);
  });

  it('document_upload envía campo y tipo, sin nombre de archivo, solo a GA4', async () => {
    const { trackDocumentUpload } = await setup();
    trackDocumentUpload('cv', { name: 'Mi CV Ana.PDF', type: 'application/pdf' });
    trackDocumentUpload('foto', { name: 'x', type: 'image/png' });
    expect(events('document_upload')).toEqual([
      ['event', 'document_upload', { ...base, field: 'cv', file_type: 'pdf' }],
      ['event', 'document_upload', { ...base, field: 'foto', file_type: 'png' }],
    ]);
    expect(JSON.stringify(gtagCalls())).not.toContain('Mi CV');
    expect(fbqCalls().filter((c) => c[0] === 'trackCustom' && c[1] !== 'FormView')).toHaveLength(0);
  });

  it('form_abandon sale una vez al ocultar la página tras form_start', async () => {
    const { trackFormStart, setCurrentFormStep } = await setup();
    trackFormStart();
    setCurrentFormStep(3, 'Trayectoria académica');
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    expect(events('form_abandon')).toEqual([['event', 'form_abandon', { ...base, step_number: 3, step_name: 'Trayectoria académica', transport_type: 'beacon' }]]);
    expect(fbqCalls()).toContainEqual(['trackCustom', 'FormAbandon', { step_number: 3, step_name: 'Trayectoria académica', offer_code: 'dgen', content_ids: ['dgen'], offer_type: 'oferta' }]);
  });

  it('form_abandon no sale antes de form_start ni después del envío', async () => {
    const before = await setup();
    window.dispatchEvent(new Event('pagehide'));
    expect(events('form_abandon')).toHaveLength(0);
    before.trackFormStart();
    await before.trackSubmitApplication('sub_1');
    window.dispatchEvent(new Event('pagehide'));
    expect(events('form_abandon')).toHaveLength(0);
  });
});

describe('trackSubmitApplication', () => {
  it('no hace nada sin píxel ni GA4 configurados', async () => {
    const { trackSubmitApplication } = await load({ recaptcha: { enabled: false }, meta: { pixelId: null }, ga4: { measurementId: null } });
    await trackSubmitApplication('sub_1');
    expect(window.fbq).toBeUndefined();
    expect(window.gtag).toBeUndefined();
  });

  it('envía SubmitApplication con eventID y datos del usuario sin hash, tras un único PageView', async () => {
    const { initTracking, trackSubmitApplication } = await load({ recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' } });
    initTracking({ recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' } });
    await trackSubmitApplication('sub_1', 'Diploma en Género', { email: 'Ana@Mail.com', nombre1: 'Ana', apellido1: 'Pérez', celular: '+59899123456', paisResidencia: 'Uruguay' });
    const calls = fbqCalls();
    expect(calls.filter((c) => c[0] === 'track' && c[1] === 'PageView')).toHaveLength(1);
    expect(calls.filter((c) => c[0] === 'init' && c.length === 2)).toHaveLength(1);
    expect(document.head.querySelectorAll('script[src*="fbevents.js"]')).toHaveLength(1);
    expect(calls).toContainEqual(['init', '945523174290178', { em: 'Ana@Mail.com', fn: 'Ana', ln: 'Pérez', ph: '+59899123456', country: 'uy' }]);
    expect(calls.at(-1)).toEqual(['track', 'SubmitApplication', { content_category: 'preinscripcion', content_name: 'Diploma en Género' }, { eventID: 'sub_1' }]);
  });

  it('suma offer_code y content_ids al evento del píxel', async () => {
    const { trackSubmitApplication } = await load({ recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' } });
    await trackSubmitApplication('sub_1', 'Diploma en Género', {}, 'dgen');
    expect(fbqCalls().at(-1)).toEqual(['track', 'SubmitApplication', { content_category: 'preinscripcion', content_name: 'Diploma en Género', offer_code: 'dgen', content_ids: ['dgen'] }, { eventID: 'sub_1' }]);
  });

  it('dispara submit_application en GA4 e instala gtag una sola vez', async () => {
    const cfg = { recaptcha: { enabled: false }, ga4: { measurementId: 'G-TEST' } };
    const { initTracking, trackSubmitApplication } = await load(cfg);
    initTracking(cfg);
    await trackSubmitApplication('sub_1', 'Diploma en Género', { paisResidencia: 'Uruguay' });
    expect(document.head.querySelectorAll('script[src*="googletagmanager.com/gtag/js?id=G-TEST"]')).toHaveLength(1);
    expect(gtagCalls().filter((c) => c[0] === 'config')).toHaveLength(1);
    expect(gtagCalls().at(-1)).toEqual(['event', 'submit_application', { content_name: 'Diploma en Género', country: 'uy' }]);
  });

  it('nunca lanza si la configuración falla', async () => {
    const { trackSubmitApplication } = await load(new Error('red'));
    await expect(trackSubmitApplication('sub_1')).resolves.toBeUndefined();
  });

  it('tracks initial and subsequent public route views once per route', async () => {
    const cfg = { recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' }, ga4: { measurementId: 'G-TEST' } };
    const { initTracking } = await load(cfg);
    initTracking(cfg, '/', 'Inicio');
    initTracking(cfg, '/oferta/diploma/', 'Diploma');
    initTracking(cfg, '/oferta/diploma/', 'Diploma');

    expect(fbqCalls().filter((call) => call[0] === 'track' && call[1] === 'PageView')).toHaveLength(2);
    const pageViews = gtagCalls().filter((call) => call[0] === 'event' && call[1] === 'page_view');
    expect(pageViews).toHaveLength(2);
    expect(pageViews[1]).toEqual(['event', 'page_view', {
      page_path: '/oferta/diploma/',
      page_location: window.location.href,
      page_title: 'Diploma',
      page_referrer: window.location.href,
    }]);
    expect(gtagCalls().find((call) => call[0] === 'config')?.[2]).toEqual({ send_page_view: false });
  });

  it('conserva en la URL un fbclid de más de 200 caracteres', async () => {
    const fbclid = 'a'.repeat(212);
    window.history.replaceState({}, '', `/?fbclid=${fbclid}`);
    const cfg = { recaptcha: { enabled: false } };
    const { initTracking } = await load(cfg);
    initTracking(cfg, '/', 'Inicio');
    expect(window.location.search).toBe(`?fbclid=${fbclid}`);
  });

  it('does not install or send analytics for admin paths', async () => {
    const cfg = { recaptcha: { enabled: false }, meta: { pixelId: '945523174290178' }, ga4: { measurementId: 'G-TEST' } };
    const { initTracking } = await load(cfg);
    initTracking(cfg, '/admin/marketing/');
    initTracking(cfg, '/accounts/google/login/callback/');
    expect(window.fbq).toBeUndefined();
    expect(window.gtag).toBeUndefined();
  });

  it('preserves safe campaign attribution and removes personal data from page URLs', async () => {
    window.history.replaceState({}, '', '/?utm_source=instagram&utm_medium=ana%40example.test&utm_term=%2B59899123456&email=ana%40example.test');
    const cfg = { recaptcha: { enabled: false }, ga4: { measurementId: 'G-TEST' } };
    const { initTracking } = await load(cfg);
    initTracking(cfg, '/', 'Inicio');

    const pageView = gtagCalls().find((call) => call[0] === 'event' && call[1] === 'page_view');
    expect(pageView).toEqual(['event', 'page_view', {
      page_path: '/',
      page_location: `${window.location.origin}/?utm_source=instagram`,
      page_title: 'Inicio',
    }]);
    expect(window.location.search).toBe('?utm_source=instagram');
    expect(JSON.stringify(pageView)).not.toContain('ana@example.test');
    expect(JSON.stringify(pageView)).not.toContain('59899123456');
  });
});

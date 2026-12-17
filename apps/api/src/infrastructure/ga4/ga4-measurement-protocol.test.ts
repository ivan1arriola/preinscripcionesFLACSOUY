import { describe, expect, it, vi } from 'vitest';
import { createGa4Tracker, createGa4TrackerFromEnv, readGaClientId, readGaSessionId, sanitizePageLocation, sendGa4TrackingTestEvent } from './ga4-measurement-protocol.js';

describe('ga4-measurement-protocol', () => {
  it('lee el client_id y la sesión de las cookies de GA4', () => {
    expect(readGaClientId('a=1; _ga=GA1.1.123.456')).toBe('123.456');
    expect(readGaClientId('_ga=basura')).toBeUndefined();
    expect(readGaSessionId('_ga_ABC123=GS1.1.99.1.1.2.0.0.0', 'G-ABC123')).toBe('99');
    expect(readGaSessionId('_ga_ABC123=GS2.1.s88$o1$g1', 'G-ABC123')).toBe('88');
    expect(readGaSessionId('_ga_OTRA=GS1.1.99.1', 'G-ABC123')).toBeUndefined();
  });

  it('envía submit_application con el client_id del navegador y sin datos personales', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const tracker = createGa4Tracker({ measurementId: 'G-ABC123', apiSecret: 's3cr3t', fetch: fetchMock as never });
    await tracker.sendSubmitApplication({ eventId: 'sub-1', contentName: 'Diploma', offerCode: 'dgen', cookieHeader: '_ga=GA1.1.11.22; _ga_ABC123=GS1.1.99.1.1.2.0.0.0' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://www.google-analytics.com/mp/collect?measurement_id=G-ABC123&api_secret=s3cr3t');
    const body = JSON.parse(String(init.body));
    expect(body.client_id).toBe('11.22');
    expect(body.events[0]).toMatchObject({ name: 'submit_application', params: { content_name: 'Diploma', offer_code: 'dgen', session_id: '99', flacso_event_id: 'sub-1' } });
    expect(JSON.stringify(body)).not.toMatch(/@/);
  });

  it('envía la página (host), la oferta y el origen de campaña, sin consulta ni fbclid', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const tracker = createGa4Tracker({ measurementId: 'G-ABC123', apiSecret: 'x', fetch: fetchMock as never });
    await tracker.sendSubmitApplication({
      eventId: 'sub-3',
      offerCode: 'dgen',
      pageLocation: 'https://preinscripciones.flacso.edu.uy/diploma-en-genero?fbclid=IwAR1&utm_source=ig#paso-2',
      utmSource: 'instagram',
      utmMedium: 'paid',
      utmCampaign: 'posgrados-2027',
    });
    const params = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)).events[0].params;
    expect(params).toMatchObject({
      page_location: 'https://preinscripciones.flacso.edu.uy/diploma-en-genero',
      offer_code: 'dgen',
      utm_source: 'instagram',
      utm_medium: 'paid',
      utm_campaign: 'posgrados-2027',
    });
    expect(JSON.stringify(params)).not.toContain('fbclid');
  });

  it('sanitizePageLocation descarta lo que no es una URL http(s)', () => {
    expect(sanitizePageLocation(undefined)).toBeUndefined();
    expect(sanitizePageLocation('no es una url')).toBeUndefined();
    expect(sanitizePageLocation('javascript:alert(1)')).toBeUndefined();
    expect(sanitizePageLocation('https://preinscripciones.flacso.edu.uy/x?a=1')).toBe('https://preinscripciones.flacso.edu.uy/x');
  });

  it('sin cookie _ga deriva un client_id estable', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const tracker = createGa4Tracker({ measurementId: 'G-ABC123', apiSecret: 'x', fetch: fetchMock as never });
    await tracker.sendSubmitApplication({ eventId: 'sub-2' });
    await tracker.sendSubmitApplication({ eventId: 'sub-2' });
    const id = (i: number) => JSON.parse(String((fetchMock.mock.calls[i] as unknown as [string, RequestInit])[1].body)).client_id;
    expect(id(0)).toMatch(/^\d+\.\d+$/);
    expect(id(0)).toBe(id(1));
  });

  it('sends a test event with a GA4-compatible client id and does not claim delivery', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await sendGa4TrackingTestEvent(
      { measurementId: 'G-ABC123', apiSecret: 'api-secret' },
      fetchMock as never,
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));

    expect(url).toContain('measurement_id=G-ABC123');
    expect(body.client_id).toMatch(/^\d+\.\d+$/);
    expect(body.events[0].name).toBe('tracking_config_test');
    expect(result.message).toContain('confirmá el evento');
    expect(result.message).not.toContain('api-secret');
  });

  it('nunca lanza si GA4 falla y se arma solo con ambas variables', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tracker = createGa4Tracker({ measurementId: 'G-A', apiSecret: 'x', fetch: (async () => { throw new Error('red'); }) as never });
    await expect(tracker.sendSubmitApplication({ eventId: 'x' })).resolves.toBeUndefined();
    expect(createGa4TrackerFromEnv({ GA4_MEASUREMENT_ID: 'G-A' } as never)).toBeUndefined();
    expect(createGa4TrackerFromEnv({ GA4_MEASUREMENT_ID: 'G-A', GA4_API_SECRET: 'x' } as never)?.measurementId).toBe('G-A');
  });
});

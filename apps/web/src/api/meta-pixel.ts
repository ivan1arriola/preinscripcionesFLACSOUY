import { apiClient, type PublicConfig } from './client.js';
import { findCountryByName } from '../domain/countries.js';

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue: unknown[]; loaded?: boolean; version?: string; push?: unknown };

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let pixelStarted = false;
let ga4Started = false;
let lastTrackedPage: string | null = null;
let lastTrackedLocation: string | null = null;

const TRACKING_QUERY_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
]);

function pageLocationForAnalytics(value: string): string {
  if (!value) return '';
  try {
    const url = new URL(value, window.location.origin);
    const params = new URLSearchParams();
    for (const [key, rawValue] of url.searchParams) {
      const campaignValue = rawValue.trim().slice(0, 200);
      if (!TRACKING_QUERY_PARAMS.has(key) || !campaignValue) continue;
      const digits = campaignValue.replace(/\D/g, '');
      const looksLikePhone = /^[+()\d.\-\s]+$/.test(campaignValue) && digits.length >= 9 && digits.length <= 15;
      if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(campaignValue) || looksLikePhone) continue;
      params.append(key, campaignValue);
    }
    url.search = params.toString();
    url.hash = '';
    return url.href;
  } catch {
    return '';
  }
}

function pagePathForAnalytics(value: string): string {
  const safeLocation = pageLocationForAnalytics(value);
  if (!safeLocation) return '/';
  const url = new URL(safeLocation);
  return `${url.pathname}${url.search}`;
}

/** Código base oficial de Meta Pixel; solo se instala una vez. */
function installPixel(pixelId: string): void {
  if (!window.fbq) {
    const fbq = function (...args: unknown[]) {
      if (fbq.callMethod) fbq.callMethod(...args);
      else fbq.queue.push(args);
    } as Fbq;
    window.fbq = fbq;
    if (!window._fbq) window._fbq = fbq;
    fbq.push = fbq;
    fbq.loaded = true;
    fbq.version = '2.0';
    fbq.queue = [];
    const script = document.createElement('script');
    script.async = true;
    script.src = 'https://connect.facebook.net/en_US/fbevents.js';
    document.head.appendChild(script);
  }
  window.fbq!('init', pixelId);
}

/** Instala el píxel y registra el PageView inicial, una sola vez por carga de página. */
export function initPixel(pixelId: string): void {
  if (pixelStarted) return;
  pixelStarted = true;
  installPixel(pixelId);
}

/** Instala gtag.js y configura GA4, una sola vez por carga de página. */
export function initGa4(measurementId: string): void {
  if (ga4Started) return;
  ga4Started = true;
  window.dataLayer = window.dataLayer || [];
  // gtag.js exige que se encole el objeto `arguments`, no un arreglo.
  window.gtag = function () {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
  window.gtag('js', new Date());
  window.gtag('config', measurementId, { send_page_view: false });
}

/** Arranca los seguimientos configurados en el servidor (píxel de Meta y GA4). */
export function initTracking(
  config: PublicConfig,
  pagePath = `${window.location.pathname}${window.location.search}`,
  pageTitle = document.title,
): void {
  if (pagePath.startsWith('/admin') || pagePath.startsWith('/accounts/google/login/callback')) return;
  const pageLocation = pageLocationForAnalytics(window.location.href);
  if (pageLocation && pageLocation !== window.location.href) {
    const safeUrl = new URL(pageLocation);
    window.history.replaceState(window.history.state, document.title, `${safeUrl.pathname}${safeUrl.search}`);
  }
  if (config.meta?.pixelId) initPixel(config.meta.pixelId);
  if (config.ga4?.measurementId) initGa4(config.ga4.measurementId);
  const pageKey = `${pagePath}\n${pageLocation}`;
  if (lastTrackedPage === pageKey) return;
  const pageReferrer = lastTrackedLocation ?? pageLocationForAnalytics(document.referrer);
  lastTrackedPage = pageKey;
  lastTrackedLocation = pageLocation;

  if (config.meta?.pixelId) window.fbq!('track', 'PageView');
  if (config.ga4?.measurementId) {
    window.gtag!('event', 'page_view', {
      page_path: pagePathForAnalytics(pagePath),
      page_location: pageLocation,
      page_title: pageTitle,
      ...(pageReferrer ? { page_referrer: pageReferrer } : {}),
    });
  }
}

/**
 * Registra SubmitApplication en el navegador. `eventId` es el id del envío: el servidor envía el mismo
 * evento por Conversions API con ese id y Meta deduplica. Nunca lanza ni retrasa la pantalla de éxito.
 * `values` son los datos del formulario sin hash: el SDK del píxel los hashea antes de enviarlos.
 */
export async function trackSubmitApplication(eventId: string, contentName?: string, values: Record<string, string> = {}, offerCode?: string): Promise<void> {
  try {
    const config = await apiClient.getPublicConfig();
    initTracking(config);
    const country = findCountryByName(values.paisResidencia ?? '')?.code.toLowerCase();
    if (config.meta?.pixelId) {
      const phone = values.celular?.trim();
      const userData = Object.fromEntries(
        Object.entries({ em: values.email, fn: values.nombre1, ln: values.apellido1, ph: phone?.startsWith('+') ? phone : undefined, country })
          .map(([key, value]) => [key, value?.trim()])
          .filter(([, value]) => value && value !== '-')
      );
      window.fbq!('init', config.meta.pixelId, userData);
      window.fbq!('track', 'SubmitApplication', { content_category: 'preinscripcion', ...(contentName ? { content_name: contentName } : {}), ...(offerCode ? { offer_code: offerCode, content_ids: [offerCode] } : {}) }, { eventID: eventId });
    }
    // Con serverEvents el servidor ya lo envía a GA4: repetirlo desde el navegador lo contaría dos veces.
    if (config.ga4?.measurementId && !config.ga4.serverEvents) {
      window.gtag!('event', 'submit_application', { ...(contentName ? { content_name: contentName } : {}), ...(offerCode ? { offer_code: offerCode } : {}), ...(country ? { country } : {}) });
    }
  } catch {
    // El seguimiento es auxiliar: un fallo no afecta la preinscripción.
  }
}

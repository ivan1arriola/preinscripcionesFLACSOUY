import { apiClient, ApiError, type PublicConfig } from './client.js';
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
      const campaignValue = rawValue.trim().slice(0, key === 'fbclid' ? 500 : 200);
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

/** Solo producción alimenta el conjunto de datos de Meta: en cualquier otro host no hay píxel. */
const metaPixelId = (config: PublicConfig): string | null =>
  window.location.hostname === 'preinscripciones.flacso.edu.uy' ? config.meta?.pixelId ?? null : null;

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
  const externalId = externalIdFromCookie();
  window.fbq!('set', 'autoConfig', false, pixelId); // apaga los eventos automáticos de Meta (SubscribedButtonClick)
  window.fbq!('init', pixelId, ...(externalId ? [{ external_id: externalId }] : []));
}

function readCookie(name: string): string | undefined {
  const match = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) || undefined : undefined;
}

/** Cookie `flacso_external_id` (la escribe WordPress en .flacso.edu.uy): el SDK la hashea; el servidor envía el mismo valor. */
const externalIdFromCookie = () => readCookie('flacso_external_id');

/**
 * La app quita `fbclid` de la URL antes de que cargue el Pixel, así que el Pixel nunca escribe `_fbc`.
 * Se arma desde el `fbclid` que guardó utm.ts, con el mismo formato que usa Meta: fb.1.<ms>.<fbclid>.
 */
function ensureFbcCookie(): void {
  try {
    if (readCookie('_fbc')) return;
    const fbclid = (JSON.parse(localStorage.getItem('flacso:utm') ?? 'null')?.utm as Record<string, string> | undefined)?.fbclid;
    if (!fbclid) return;
    const domain = window.location.hostname.endsWith('flacso.edu.uy') ? '; domain=.flacso.edu.uy' : '';
    document.cookie = `_fbc=fb.1.${Date.now()}.${encodeURIComponent(fbclid)}${domain}; path=/; max-age=7776000; SameSite=Lax`;
  } catch {
    // Storage o cookies bloqueados: se pierde fbc, nunca se rompe la página.
  }
}

/** Instala el píxel y registra el PageView inicial, una sola vez por carga de página. */
export function initPixel(pixelId: string): void {
  if (pixelStarted) return;
  pixelStarted = true;
  installPixel(pixelId);
  ensureFbcCookie();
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

export interface FormTrackingContext { offerCode?: string; offerType: 'oferta' | 'seminario' }
let formContext: FormTrackingContext | undefined;

function sendFormEvent(name: string, params: Record<string, unknown> = {}, metaEvent?: 'FormView' | 'FormStart' | 'FormStepComplete' | 'FormAbandon'): void {
  try {
    if (metaEvent && pixelStarted && window.fbq) {
      const { transport_type: _transport, ...metaParams } = params; // transport_type es solo de GA4
      window.fbq('trackCustom', metaEvent, { ...metaParams, ...(formContext?.offerCode ? { offer_code: formContext.offerCode, content_ids: [formContext.offerCode] } : {}), ...(formContext ? { offer_type: formContext.offerType } : {}) });
    }
    window.gtag?.('event', name, { ...(formContext?.offerCode ? { offer_code: formContext.offerCode } : {}), ...(formContext ? { offer_type: formContext.offerType } : {}), ...params });
  } catch {
    // El seguimiento es auxiliar.
  }
}

/** Fija la oferta del formulario abierto y registra `form_view` (una vez por llamada; el llamador la hace al montar). */
export function trackFormView(context: FormTrackingContext): void {
  formContext = context;
  const params = { ...(context.offerCode ? { offer_code: context.offerCode } : {}), offer_type: context.offerType };
  window.gtag?.('set', params);
  sendFormEvent('form_view', {}, 'FormView');
}

let formStarted = false;
let formSubmitted = false;
let abandonSent = false;
let currentStep: { number: number; name: string } | undefined;

/** Paso que está viendo la persona; lo usa `form_abandon`. */
export const setCurrentFormStep = (number: number, name: string): void => { currentStep = { number, name }; };

function sendAbandon(): void {
  if (!formStarted || formSubmitted || abandonSent) return;
  abandonSent = true;
  sendFormEvent('form_abandon', { ...(currentStep ? { step_number: currentStep.number, step_name: currentStep.name } : {}), transport_type: 'beacon' }, 'FormAbandon');
}

export function trackFormStart(): void {
  sendFormEvent('form_start', {}, 'FormStart');
  if (formStarted) return;
  formStarted = true;
  try {
    window.addEventListener('pagehide', sendAbandon);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') sendAbandon(); });
  } catch {
    // El seguimiento es auxiliar.
  }
}

/** Una persona pulsó «Comenzar preinscripción» en la pantalla de introducción. */
export const trackFormBegin = (): void => sendFormEvent('form_begin');

/** Avanzó al paso siguiente con el actual validado (`stepNumber` desde 1). */
export const trackFormStepComplete = (stepNumber: number, stepName: string): void =>
  sendFormEvent('form_step_complete', { step_number: stepNumber, step_name: stepName }, 'FormStepComplete');

/** Subida correcta: solo la clave del campo y el tipo de archivo, nunca el nombre ni el contenido. */
export function trackDocumentUpload(field: string, file: { name?: string; type?: string }): void {
  const fileType = (file.name?.includes('.') ? file.name.split('.').pop() : file.type?.split('/').pop())?.toLowerCase();
  sendFormEvent('document_upload', { field, ...(fileType ? { file_type: fileType } : {}) });
}

export function trackFormError(code: string, field?: string): void {
  sendFormEvent('form_error', { error_code: code, ...(field ? { field } : {}) });
}

/** Errores de carga de archivos (p. ej. TOTAL_SIZE_EXCEEDED) con el código del servidor. */
export function trackUploadError(error: unknown, field?: string): void {
  if (error instanceof ApiError) trackFormError(error.code, field);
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
  const pixelId = metaPixelId(config);
  if (pixelId) initPixel(pixelId);
  if (config.ga4?.measurementId) initGa4(config.ga4.measurementId);
  const pageKey = `${pagePath}\n${pageLocation}`;
  if (lastTrackedPage === pageKey) return;
  const pageReferrer = lastTrackedLocation ?? pageLocationForAnalytics(document.referrer);
  lastTrackedPage = pageKey;
  lastTrackedLocation = pageLocation;

  if (pixelId) window.fbq!('track', 'PageView');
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
  formSubmitted = true;
  try {
    const config = await apiClient.getPublicConfig();
    initTracking(config);
    const country = findCountryByName(values.paisResidencia ?? '')?.code.toLowerCase();
    const pixelId = metaPixelId(config);
    if (pixelId) {
      const phone = values.celular?.trim();
      const userData = Object.fromEntries(
        Object.entries({ external_id: externalIdFromCookie(), em: values.email, fn: values.nombre1, ln: values.apellido1, ph: phone?.startsWith('+') ? phone : undefined, country })
          .map(([key, value]) => [key, value?.trim()])
          .filter(([, value]) => value && value !== '-')
      );
      window.fbq!('set', 'autoConfig', false, pixelId);
      window.fbq!('init', pixelId, userData);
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

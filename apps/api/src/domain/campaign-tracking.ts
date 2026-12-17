import type { AcademicTarget } from '@flacso/contracts';
import { joinNames } from './mautic-contact.js';

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'fbclid'] as const;
export type UtmKey = (typeof UTM_KEYS)[number];

/** Único dato que se guarda para el análisis de campañas (tabla campaign_tracking). */
export interface CampaignTrackingRecord {
  nombre: string;
  apellido: string;
  correo: string;
  oferta: string;
  ofertaTipo: string;
  edicion: string | null;
  pais: string | null;
  utm: Record<UtmKey, string | null>;
  /** Primera página del sitio que vio la persona (origen y ruta, sin consulta) y de dónde venía. */
  landing?: string | null;
  referrer?: string | null;
  /** Cookie `_fbc` (o la derivada del fbclid): identificador del clic en el anuncio de Meta. */
  fbc?: string | null;
}

/** Datos de entrada que manda el navegador; el servidor los depura antes de guardarlos. */
export interface CampaignEntry {
  landing?: string;
  referrer?: string;
  fbc?: string;
}

/** Solo origen y ruta de una URL http(s): sin consulta ni fragmento, que pueden traer datos personales. */
export function entryUrlOf(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return `${url.origin}${url.pathname}`.slice(0, 500);
  } catch {
    return null;
  }
}

export interface CampaignTrackingRow extends CampaignTrackingRecord {
  id: string;
  submissionId: string;
  createdAt: Date;
  canal?: string | null;
  canalDetalle?: string | null;
  otrosCanales?: string | null;
}

function nameOrNumber(value?: { name?: string; number?: number | string }): string | null {
  const text = value?.name?.trim() || (value?.number !== undefined ? String(value.number).trim() : '');
  return text || null;
}

/** Oferta y edición tal como las registra el seguimiento de campañas. */
export function campaignOfferOf(target: AcademicTarget): Pick<CampaignTrackingRecord, 'oferta' | 'edicion'> {
  return {
    oferta: target.offer?.name ?? target.seminar?.name ?? target.title,
    edicion: nameOrNumber(target.kind === 'seminar' ? target.edition : target.cohort),
  };
}

export function buildCampaignTracking(
  target: AcademicTarget,
  values: Record<string, string>,
  utm: Record<string, string | undefined> = {},
  entry: CampaignEntry = {},
): CampaignTrackingRecord {
  return {
    nombre: joinNames(values.nombre1, values.nombre2),
    apellido: joinNames(values.apellido1, values.apellido2),
    correo: (values.email ?? '').trim().toLowerCase(),
    ...campaignOfferOf(target),
    ofertaTipo: target.kind,
    pais: values.paisResidencia?.trim() || null,
    utm: Object.fromEntries(UTM_KEYS.map((key) => [key, utm[key]?.trim() || null])) as Record<UtmKey, string | null>,
    landing: entryUrlOf(entry.landing),
    referrer: entryUrlOf(entry.referrer),
    fbc: entry.fbc?.trim().slice(0, 256) || null,
  };
}

export const CAMPAIGN_TRACKING_MAX_ROWS = 100_000;

/** Inicio (00:00 en Montevideo) de un día YYYY-MM-DD. shortcut: Uruguay no usa horario de verano desde 2015 (UTC-3 fijo); revisar si vuelve. */
export function montevideoDayStart(day: string): Date {
  return new Date(`${day}T00:00:00-03:00`);
}

/** `to` es el inicio del último día incluido; el filtro es exclusivo en el inicio del día siguiente. */
export function nextMontevideoMidnight(to: Date): Date {
  return new Date(to.getTime() + 24 * 60 * 60 * 1000);
}

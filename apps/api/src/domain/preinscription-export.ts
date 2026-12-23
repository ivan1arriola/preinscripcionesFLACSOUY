import crypto from 'node:crypto';
import type { AcademicTarget } from '@flacso/contracts';
import { campaignOfferOf, type CampaignTrackingRecord } from './campaign-tracking.js';
import { joinNames, mauticTargetCode } from './mautic-contact.js';
import { isoCountryByName } from './country-iso.js';

export const EXPORT_VALUE_KEYS = [
  'paisResidencia', 'ciudadResidencia', 'paisNacimiento', 'email', 'nombre1', 'nombre2', 'apellido1', 'apellido2',
] as const;

/** Correos del equipo: dominios exactos y direcciones sueltas, en minúsculas. */
export interface InternalContacts {
  domains: string[];
  emails: string[];
}

/** Lee las listas separadas por comas; sin `domains` configurado vale `flacso.edu.uy`. */
export function internalContacts(domains: string | undefined, emails: string | undefined): InternalContacts {
  const items = (list: string) => list.split(',').map((item) => item.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
  return {
    // Un dominio con comodines de LIKE excluiría de más: se ignora.
    domains: items(domains?.trim() || 'flacso.edu.uy').filter((domain) => /^[a-z0-9.-]+$/.test(domain)),
    emails: items(emails ?? ''),
  };
}

export function isInternalEmail(email: string, internal: InternalContacts): boolean {
  const at = email.lastIndexOf('@');
  return at >= 0 && (internal.domains.includes(email.slice(at + 1)) || internal.emails.includes(email));
}

export interface PreinscriptionExportFilter {
  /** Instante inicial incluido. */
  from?: Date;
  /** Instante final excluido. */
  before?: Date;
  targetIds?: string[];
  /** Si viene, las preinscripciones de estos correos no se listan ni se cuentan. */
  excludeInternal?: InternalContacts;
  limit: number;
  offset: number;
}

export interface PreinscriptionExportRow {
  submissionId: string;
  submittedAt: Date;
  targetId: string;
  targetKind: string;
  programTitle: string;
  /** `null` en las preinscripciones anteriores al seguimiento de campañas. */
  tracking: Pick<CampaignTrackingRecord, 'nombre' | 'apellido' | 'correo' | 'oferta' | 'edicion'> | null;
  processingStatus: string | null;
  values: Partial<Record<(typeof EXPORT_VALUE_KEYS)[number], string>>;
  utm: Record<'source' | 'medium' | 'campaign' | 'content' | 'term' | 'id', string | null>;
  fbclid: string | null;
  fbc?: string | null;
  /** Primera página del sitio y referente de la sesión; `null` en envíos anteriores a guardarlos. */
  landingUrl?: string | null;
  referrer?: string | null;
}

/** Texto cargado por el visitante: si parece contener un correo, no sale. */
function withoutEmail(value: string | null | undefined): string | null {
  return !value || value.includes('@') || value.includes('%40') ? null : value;
}

export function offerWpIdOf(target: AcademicTarget): number | null {
  if (target.kind !== 'academic_offer') return null;
  const id = Number(target.wordpress?.offerId ?? target.offer?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Lista blanca: sólo lo que se enumera acá sale del portal. Nombre, apellido y correo, sólo con `includePersonalData`. */
export function toExportItem(
  row: PreinscriptionExportRow,
  target: AcademicTarget | undefined,
  hashKey: string,
  includePersonalData: boolean,
  internal: InternalContacts = internalContacts(undefined, undefined),
) {
  const email = row.values.email?.trim().toLowerCase();
  const offer = row.tracking ?? (target ? campaignOfferOf(target) : null);
  const item = {
    submissionId: row.submissionId,
    submittedAt: row.submittedAt.toISOString(),
    targetId: row.targetId,
    targetKind: row.targetKind,
    offerWpId: target ? offerWpIdOf(target) : null,
    offerCode: target ? mauticTargetCode(target) : null,
    offerName: offer?.oferta ?? null,
    programTitle: row.programTitle,
    edition: offer?.edicion ?? null,
    processingStatus: row.processingStatus,
    residenceCountry: withoutEmail(row.values.paisResidencia),
    residenceCountryCode: isoCountryByName(row.values.paisResidencia)?.toUpperCase() ?? null,
    residenceCity: withoutEmail(row.values.ciudadResidencia),
    birthCountry: withoutEmail(row.values.paisNacimiento),
    emailHash: email ? crypto.createHmac('sha256', hashKey).update(email).digest('hex') : null,
    internal: email ? isInternalEmail(email, internal) : false,
    utm: {
      source: withoutEmail(row.utm.source),
      medium: withoutEmail(row.utm.medium),
      campaign: withoutEmail(row.utm.campaign),
      content: withoutEmail(row.utm.content),
      term: withoutEmail(row.utm.term),
      id: withoutEmail(row.utm.id),
    },
    fbclid: withoutEmail(row.fbclid),
    hasFbclid: Boolean(row.fbclid),
    landingUrl: withoutEmail(row.landingUrl),
    referrer: withoutEmail(row.referrer),
  };
  if (!includePersonalData) return item;
  // Mismos valores que el CSV de seguimiento de campañas; sin fila de seguimiento, desde las respuestas.
  return {
    ...item,
    firstName: (row.tracking?.nombre ?? joinNames(row.values.nombre1, row.values.nombre2)) || null,
    lastName: (row.tracking?.apellido ?? joinNames(row.values.apellido1, row.values.apellido2)) || null,
    email: (row.tracking?.correo ?? email) || null,
    fbc: withoutEmail(row.fbc),
  };
}

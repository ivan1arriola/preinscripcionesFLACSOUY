import { getCountries } from 'libphonenumber-js';

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Nombre en español -> ISO-2; misma lista y nombres que apps/web/src/domain/countries.ts.
const regionNames = typeof Intl.DisplayNames === 'function' ? new Intl.DisplayNames(['es'], { type: 'region' }) : undefined;
const ISO_BY_NAME = new Map(getCountries().map((code) => [plain(regionNames?.of(code) ?? code), code.toLowerCase()]));

/** Código ISO-2 en minúsculas del país escrito en español, o undefined si no se reconoce. */
export function isoCountryByName(name: string | null | undefined): string | undefined {
  return ISO_BY_NAME.get(plain(name ?? ''));
}

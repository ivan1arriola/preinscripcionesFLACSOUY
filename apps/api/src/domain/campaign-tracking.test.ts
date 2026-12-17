import { describe, expect, it } from 'vitest';
import type { AcademicTarget } from '@flacso/contracts';
import { buildCampaignTracking } from './campaign-tracking.js';

const offerTarget: AcademicTarget = {
  id: 't1',
  kind: 'academic_offer',
  title: 'Maestría en Género — Cohorte VI',
  registrationOpen: true,
  configRevision: 'rev',
  orientations: [],
  mentions: [],
  offer: { id: 1, slug: 'mg', name: 'Maestría en Género', abbreviation: 'MG', type: 'maestria' },
  cohort: { number: 6, name: 'Cohorte VI' },
};
const values = { nombre1: ' Lucía ', nombre2: 'Ana', apellido1: 'Méndez', apellido2: '', email: ' Lucia@Example.COM ' };

describe('buildCampaignTracking', () => {
  it('arma el registro de una oferta con cohorte y utm', () => {
    expect(buildCampaignTracking(offerTarget, values, { utm_source: 'ig', utm_evil: 'x' })).toEqual({
      nombre: 'Lucía Ana',
      apellido: 'Méndez',
      correo: 'lucia@example.com',
      oferta: 'Maestría en Género',
      ofertaTipo: 'academic_offer',
      edicion: 'Cohorte VI',
      pais: null,
      utm: { utm_source: 'ig', utm_medium: null, utm_campaign: null, utm_term: null, utm_content: null, utm_id: null, fbclid: null },
      landing: null,
      referrer: null,
      fbc: null,
    });
  });

  it('guarda página de entrada y referente sin consulta ni fragmento, y descarta lo que no es http(s)', () => {
    const row = buildCampaignTracking(offerTarget, values, {}, {
      landing: 'https://flacso.edu.uy/maestria-en-genero/?utm_source=ig&e=ana@example.test#x',
      referrer: 'javascript:alert(1)',
      fbc: ' fb.1.1700000000.abc ',
    });
    expect(row.landing).toBe('https://flacso.edu.uy/maestria-en-genero/');
    expect(row.referrer).toBeNull();
    expect(row.fbc).toBe('fb.1.1700000000.abc');
  });

  it('guarda el país de residencia, utm_id y fbclid', () => {
    const row = buildCampaignTracking(offerTarget, { ...values, paisResidencia: ' Uruguay ' }, { utm_id: '123', fbclid: 'abc' });
    expect(row.pais).toBe('Uruguay');
    expect(row.utm.utm_id).toBe('123');
    expect(row.utm.fbclid).toBe('abc');
  });

  it('usa la edición del seminario, o su número si no tiene nombre', () => {
    const seminar: AcademicTarget = {
      ...offerTarget,
      kind: 'seminar',
      offer: undefined,
      cohort: undefined,
      seminar: { id: 2, slug: 's', name: 'Seminario X', type: 'seminar' },
      edition: { number: 3 },
    };
    const row = buildCampaignTracking(seminar, values);
    expect(row.oferta).toBe('Seminario X');
    expect(row.ofertaTipo).toBe('seminar');
    expect(row.edicion).toBe('3');
  });

  it('deja edición nula si falta y cae al título sin nombre de oferta', () => {
    const row = buildCampaignTracking({ ...offerTarget, offer: undefined, cohort: undefined }, { email: 'a@b.c' }, { utm_term: '  ' });
    expect(row.edicion).toBeNull();
    expect(row.oferta).toBe(offerTarget.title);
    expect(row.nombre).toBe('');
    expect(row.utm.utm_term).toBeNull();
  });
});

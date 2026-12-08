import { describe, it, expect } from 'vitest';
import type { AcademicTarget } from '@flacso/contracts';
import {
  getCanonicalFormDefinition,
  CANONICAL_SCHEMA_VERSION,
  CANONICAL_STEPS,
  CANONICAL_CORE_DOCUMENTS,
  parseLenguasValue,
  serializeLenguasValue,
} from './canonical-forms.js';

describe('Canonical Forms Specification', () => {
  const baseTarget: AcademicTarget = {
    id: 'diploma-davia',
    kind: 'academic_offer',
    title: 'Diploma en DAVIA',
    offerType: 'diploma',
    registrationOpen: true,
    configRevision: 'wp-rev-100',
    orientations: [],
    mentions: [],
  };

  it('defines the canonical steps including a separate orientation segment', () => {
    expect(CANONICAL_STEPS).toHaveLength(6);
    expect(CANONICAL_STEPS.map((s) => s.id)).toEqual([
      'personal',
      'contacto',
      'academico',
      'orientacion',
      'documentos',
      'declaracion',
    ]);
    expect(CANONICAL_STEPS.map((s) => s.title)).toEqual([
      'Datos personales y demográficos',
      'Residencia y contacto',
      'Trayectoria académica',
      'Mención',
      'Documentación requerida',
      'Convenios y declaraciones',
    ]);
  });

  it('composes standard form with canonical-v3 revision and 4 base documents for non-maestria', () => {
    const result = getCanonicalFormDefinition(baseTarget);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const form = result.value;
    expect(form.profileVersionId).toBe(CANONICAL_SCHEMA_VERSION);
    expect(form.effectiveRevision).toBe('wp-rev-100:canonical-v3');
    expect(form.steps).toHaveLength(5);

    // Documents check
    const docKeys = form.documents.map((d) => d.key);
    expect(docKeys).toEqual(['identidad', 'cv', 'titulo', 'cartaMotivacion']);
    expect(form.documents.every((d) => d.required === true)).toBe(true);
    expect(form.documents.every((d) => d.canDefer === false)).toBe(true);
    expect(form.recommendationLettersCount).toBe(0);

    // Inputs check: includes ciudadResidencia and tituloDenominacion, excludes escolaridad and full street domicilio
    const inputKeys = form.inputs.map((i) => i.key);
    expect(inputKeys).toContain('ciudadResidencia');
    expect(inputKeys).toContain('tituloDenominacion');
    expect(inputKeys).not.toContain('escolaridad');
    expect(inputKeys).not.toContain('domicilio');
  });

  it('adds 2 mandatory recommendation letters for maestria without deferral', () => {
    const maestriaTarget: AcademicTarget = {
      ...baseTarget,
      id: 'maestria-genero',
      title: 'Maestría en Género',
      offerType: 'maestria',
    };

    const result = getCanonicalFormDefinition(maestriaTarget);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const form = result.value;
    const docKeys = form.documents.map((d) => d.key);
    expect(docKeys).toEqual([
      'identidad',
      'cv',
      'titulo',
      'cartaMotivacion',
      'cartaRecomendacion1',
      'cartaRecomendacion2',
    ]);
    const rec1 = form.documents.find((d) => d.key === 'cartaRecomendacion1');
    const rec2 = form.documents.find((d) => d.key === 'cartaRecomendacion2');
    expect(rec1?.required).toBe(true);
    expect(rec1?.canDefer).toBe(false);
    expect(rec2?.required).toBe(true);
    expect(rec2?.canDefer).toBe(false);
    expect(form.recommendationLettersCount).toBe(2);

    const inputKeys = form.inputs.map((i) => i.key);
    expect(inputKeys).not.toContain('cartaRecomendacion1Pendiente');
    expect(inputKeys).not.toContain('cartaRecomendacion2Pendiente');
  });

  it('every document of every form accepts PDF and images (JPG, PNG, WebP)', () => {
    const expected = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
    for (const offerType of ['diploma', 'maestria', 'especializacion']) {
      const result = getCanonicalFormDefinition({ ...baseTarget, id: `t-${offerType}`, offerType });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.value.documents.length).toBeGreaterThan(0);
      for (const document of result.value.documents) {
        expect(document.acceptedMimeTypes, `${offerType}/${document.key}`).toEqual(expected);
      }
    }
  });

  it('canonicalDocumentsForSeminarExcludeLetters: seminar form excludes motivation and recommendations', () => {
    const seminarTarget: AcademicTarget = {
      id: 'seminar-test',
      kind: 'seminar',
      title: 'Seminario Internacional',
      registrationOpen: true,
      configRevision: 'sem-100',
      orientations: [],
      mentions: [],
    };

    const result = getCanonicalFormDefinition(seminarTarget);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const form = result.value;
    const docKeys = form.documents.map((d) => d.key);
    expect(docKeys).toEqual(['identidad', 'cv', 'titulo']);
    expect(docKeys).not.toContain('cartaMotivacion');
    expect(docKeys).not.toContain('cartaRecomendacion1');
    expect(docKeys).not.toContain('cartaRecomendacion2');
    expect(form.recommendationLettersCount).toBe(0);
  });

  it('omits orientations while retaining available mentions', () => {
    const targetWithOptions: AcademicTarget = {
      ...baseTarget,
      orientations: ['Educación', 'Políticas'],
      mentions: ['Gestión'],
    };

    const result = getCanonicalFormDefinition(targetWithOptions);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const inputKeys = result.value.inputs.map((i) => i.key);
    expect(inputKeys).not.toContain('orientacion');
    expect(inputKeys).toContain('mencion');

    const orientationOnly = getCanonicalFormDefinition({ ...baseTarget, orientations: ['Educación'] });
    expect(orientationOnly.ok).toBe(true);
    if (orientationOnly.ok) {
      expect(orientationOnly.value.inputs.map((input) => input.key)).not.toContain('orientacion');
      expect(orientationOnly.value.steps.map((step) => step.id)).not.toContain('orientacion');
    }

    const resultWithout = getCanonicalFormDefinition(baseTarget);
    if (!resultWithout.ok) return;
    const inputKeysWithout = resultWithout.value.inputs.map((i) => i.key);
    expect(inputKeysWithout).not.toContain('orientacion');
    expect(inputKeysWithout).not.toContain('mencion');
  });

  it('rejects unsupported offer types such as doctorado', () => {
    const doctoradoTarget: AcademicTarget = {
      ...baseTarget,
      offerType: 'doctorado',
    };
    const result = getCanonicalFormDefinition(doctoradoTarget);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('UNSUPPORTED_OFFER_TYPE');
    }
  });
});

describe('Textos de ayuda por documento (R1)', () => {
  const target = (offerType: string): AcademicTarget => ({
    id: `t-${offerType}`,
    kind: offerType === 'seminar' ? 'seminar' : 'academic_offer',
    title: `Oferta ${offerType}`,
    offerType,
    registrationOpen: true,
    configRevision: 'rev-1',
    orientations: [],
    mentions: [],
  });
  const helpOf = (offerType: string) => {
    const result = getCanonicalFormDefinition(target(offerType));
    if (!result.ok) throw new Error('composición inesperadamente fallida');
    return Object.fromEntries(result.value.documents.map((d) => [d.key, d.helpText]));
  };
  const RECOMENDACION =
    'De una persona que conozca tu trayectoria académica o laboral y pueda dar cuenta de tus capacidades para estudios de posgrado. Preferentemente una carta académica y otra profesional. Debe estar firmada e incluir nombre, cargo, institución y datos de contacto de quien la expide.';
  const TITULO_MAESTRIA =
    'Título universitario o terciario no universitario de 4 años o más de duración. Subí la copia legalizada por la oficina competente. Si todavía no la tenés, subí tu título y presentá la copia legalizada después.';

  it('maestría: todos los documentos tienen su texto exacto', () => {
    expect(helpOf('maestria')).toEqual({
      identidad: 'Documento de identidad vigente.',
      cv: 'Currículum Vitae actualizado.',
      titulo: TITULO_MAESTRIA,
      cartaMotivacion: 'Contá qué esperás de cursar este posgrado.',
      cartaRecomendacion1: RECOMENDACION,
      cartaRecomendacion2: RECOMENDACION,
    });
  });

  it.each(['diploma', 'diplomado', 'especializacion'])('%s: título sin texto de legalización', (offerType) => {
    const help = helpOf(offerType);
    expect(help.titulo).toBeUndefined();
    expect(help.identidad).toBe('Documento de identidad vigente.');
    expect(help.cartaMotivacion).toBe('Contá qué esperás de cursar este posgrado.');
    expect(Object.values(help).join(' ')).not.toMatch(/legaliz/i);
  });

  it('seminario: título sin texto de legalización', () => {
    const help = helpOf('seminar');
    expect(help.titulo).toBeUndefined();
    expect(Object.values(help).join(' ')).not.toMatch(/legaliz/i);
  });

  it('no muta las constantes compartidas al componer maestría', () => {
    helpOf('maestria');
    const titulo = CANONICAL_CORE_DOCUMENTS.find((d) => d.key === 'titulo');
    expect(titulo?.helpText).toBeUndefined();
    expect(JSON.stringify(CANONICAL_CORE_DOCUMENTS)).not.toMatch(/legaliz/i);
    helpOf('diploma');
    expect(helpOf('maestria').titulo).toBe(TITULO_MAESTRIA);
  });

  it('no cambia los labels de los documentos ni la versión del esquema', () => {
    const result = getCanonicalFormDefinition(target('maestria'));
    if (!result.ok) throw new Error('fallo');
    expect(result.value.documents.map((d) => d.label)).toEqual([
      'Documento de identidad',
      'Curriculum Vitae',
      'Título de grado o terciario',
      'Carta de motivación',
      'Primera carta de recomendación',
      'Segunda carta de recomendación',
    ]);
    expect(CANONICAL_SCHEMA_VERSION).toBe('canonical-v3');
  });
});

describe('Lenguas y canal de conocimiento (R2)', () => {
  const target = (offerType: string): AcademicTarget => ({
    id: `t-${offerType}`,
    kind: offerType === 'seminar' ? 'seminar' : 'academic_offer',
    title: `Oferta ${offerType}`,
    offerType,
    registrationOpen: true,
    configRevision: 'rev-r2',
    orientations: [],
    mentions: [],
  });

  it.each(['maestria', 'diploma', 'diplomado', 'especializacion', 'seminar'])(
    '%s: incluye lenguas en academico y fuente, fuenteDetalle, fuenteOtros en declaracion',
    (offerType) => {
      const result = getCanonicalFormDefinition(target(offerType));
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const inputs = result.value.inputs;
      const lenguas = inputs.find((i) => i.key === 'lenguas');
      const fuente = inputs.find((i) => i.key === 'fuente');
      const fuenteDetalle = inputs.find((i) => i.key === 'fuenteDetalle');
      const fuenteOtros = inputs.find((i) => i.key === 'fuenteOtros');

      expect(lenguas).toMatchObject({
        key: 'lenguas',
        label: '¿En qué lenguas extranjeras podés leer textos?',
        type: 'checkbox_group',
        required: true,
        stepId: 'academico',
        spreadsheetColumn: 'Lenguas que lee',
      });
      expect(fuente).toMatchObject({
        key: 'fuente',
        label: '¿Cuál fue el principal medio por el que conociste esta propuesta?',
        type: 'select',
        required: true,
        stepId: 'declaracion',
        spreadsheetColumn: 'Cómo conociste la propuesta',
      });
      expect(fuenteDetalle).toMatchObject({
        key: 'fuenteDetalle',
        label: 'Detalle del canal',
        type: 'text',
        required: false,
        stepId: 'declaracion',
        spreadsheetColumn: 'Detalle del canal',
      });
      expect(fuenteOtros).toMatchObject({
        key: 'fuenteOtros',
        label: '¿Dónde más viste información? (opcional)',
        type: 'checkbox_group',
        required: false,
        stepId: 'declaracion',
        spreadsheetColumn: 'Otros canales',
      });

      const idxFuente = inputs.findIndex((i) => i.key === 'fuente');
      const idxDetalle = inputs.findIndex((i) => i.key === 'fuenteDetalle');
      const idxOtros = inputs.findIndex((i) => i.key === 'fuenteOtros');
      expect(idxDetalle).toBe(idxFuente + 1);
      expect(idxOtros).toBe(idxDetalle + 1);
    },
  );

  it('parseLenguasValue no secuestra tokens fijos ni Ninguna escritos dentro de Otra:', () => {
    expect(parseLenguasValue('Otra: alemán, Inglés')).toEqual({
      selected: [],
      hasOther: true,
      otherText: 'alemán, Inglés',
      invalidTokens: [],
    });

    expect(parseLenguasValue('Otra: alemán, Ninguna')).toEqual({
      selected: [],
      hasOther: true,
      otherText: 'alemán, Ninguna',
      invalidTokens: [],
    });

    expect(parseLenguasValue('Inglés, Otra: alemán, Portugués, italiano')).toEqual({
      selected: ['Inglés'],
      hasOther: true,
      otherText: 'alemán, Portugués, italiano',
      invalidTokens: [],
    });

    expect(serializeLenguasValue(['Inglés', 'Otra'], 'alemán, italiano ')).toBe('Inglés, Otra: alemán, italiano');
  });
});

describe('Apoyos de accesibilidad (R3)', () => {
  const target = (offerType: string): AcademicTarget => ({
    id: `t-r3-${offerType}`,
    kind: offerType === 'seminar' ? 'seminar' : 'academic_offer',
    title: `Oferta ${offerType}`,
    offerType,
    registrationOpen: true,
    configRevision: 'rev-r3',
    orientations: [],
    mentions: [],
  });

  it.each(['maestria', 'diploma', 'diplomado', 'especializacion', 'seminar'])(
    '%s: incluye apoyosAccesibilidad opcional en declaracion como textarea y conserva canonical-v3',
    (offerType) => {
      const result = getCanonicalFormDefinition(target(offerType));
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.value.profileVersionId).toBe('canonical-v3');
      expect(CANONICAL_SCHEMA_VERSION).toBe('canonical-v3');

      const inputs = result.value.inputs;
      const accesibilidad = inputs.find((i) => i.key === 'apoyosAccesibilidad');
      expect(accesibilidad).toMatchObject({
        key: 'apoyosAccesibilidad',
        label: '¿Necesitás algún apoyo de accesibilidad para la entrevista o la cursada? (opcional)',
        type: 'textarea',
        required: false,
        stepId: 'declaracion',
        spreadsheetColumn: 'Apoyos de accesibilidad',
      });

      const idxOtros = inputs.findIndex((i) => i.key === 'fuenteOtros');
      const idxAcc = inputs.findIndex((i) => i.key === 'apoyosAccesibilidad');
      const idxDifusion = inputs.findIndex((i) => i.key === 'aceptaDifusion');
      expect(idxAcc).toBeGreaterThan(idxOtros);
      expect(idxAcc).toBeLessThan(idxDifusion);
    },
  );
});

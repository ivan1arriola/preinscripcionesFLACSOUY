import { describe, expect, it } from 'vitest';
import {
  buildSubmissionNotificationSnapshot,
  type SubmissionNotificationSnapshot,
  type FormFieldInfo,
} from './notification-snapshot.js';
import { getCanonicalFormDefinition } from '../domain/canonical-forms.js';
import type { AcademicTarget } from '@flacso/contracts';

describe('SubmissionNotificationSnapshot', () => {
  const sampleTarget: AcademicTarget = {
    id: 'diploma-educacion-imagenes',
    kind: 'academic_offer',
    title: 'Diploma Superior en Educación, Imágenes y Medios',
    registrationOpen: true,
    notificationEmails: ['Coordinacion.Educacion@example.test', 'secretaria@example.test', 'coordinacion.educacion@example.test'],
    configRevision: 'rev-1',
    orientations: [],
    mentions: [],
  };

  const sampleFields: FormFieldInfo[] = [
    { key: 'nombre', label: 'Nombres', type: 'text', required: true },
    { key: 'apellido', label: 'Apellidos', type: 'text', required: true },
    { key: 'documento', label: 'Documento de identidad', type: 'text', required: true },
    { key: 'email', label: 'Correo electrónico', type: 'email', required: true },
    { key: 'pais', label: 'País de residencia', type: 'select', required: true },
    { key: 'ciudad', label: 'Ciudad', type: 'text', required: true },
    { key: 'titulo_grado', label: 'Título de grado (PDF)', type: 'file', required: false },
  ];

  const samplePayload = {
    nombre: 'Ana',
    apellido: 'Silva',
    documento: '1.234.567-8',
    email: 'Ana.Silva@example.com',
    pais: 'Uruguay',
    ciudad: 'Montevideo',
    titulo_grado: { token: 'upl_secret_token_123' },
  };

  it('builds a frozen snapshot with normalized values, field labels, and clean metadata', () => {
    const snapshot: SubmissionNotificationSnapshot = buildSubmissionNotificationSnapshot({
      submissionId: 'sub_test_001',
      target: sampleTarget,
      fields: sampleFields,
      payload: samplePayload,
      spreadsheetRowUrl: 'https://docs.google.com/spreadsheets/d/sheet-123/edit#gid=0&range=5:5',
      documentsFolderUrl: 'https://drive.google.com/drive/folders/folder-abc',
    });

    expect(snapshot.submissionId).toBe('sub_test_001');
    expect(snapshot.targetId).toBe('diploma-educacion-imagenes');
    expect(snapshot.targetTitle).toBe('Diploma Superior en Educación, Imágenes y Medios');
    expect(snapshot.targetKind).toBe('academic_offer');
    expect(snapshot.applicantEmail).toBe('ana.silva@example.com');
    expect(snapshot.applicantName).toBe('Ana Silva');
    expect(snapshot.notificationEmails).toEqual(['coordinacion.educacion@example.test', 'secretaria@example.test']);
    expect(snapshot.templateVersion).toBe('preinscription-notification-v1');

    // Values should match labels from fields
    expect(snapshot.values['nombre']).toEqual({
      key: 'nombre',
      label: 'Nombres',
      value: 'Ana',
    });
    expect(snapshot.values['documento']).toEqual({
      key: 'documento',
      label: 'Documento de identidad',
      value: '1.234.567-8',
    });
    expect(snapshot.values['email']).toEqual({
      key: 'email',
      label: 'Correo electrónico',
      value: 'ana.silva@example.com',
    });
    expect(snapshot.values['pais']).toEqual({
      key: 'pais',
      label: 'País de residencia',
      value: 'Uruguay',
    });
    expect(snapshot.values['ciudad']).toEqual({
      key: 'ciudad',
      label: 'Ciudad',
      value: 'Montevideo',
    });

    // File field must NOT contain the secret upload token
    expect(snapshot.values['titulo_grado']?.value).not.toContain('upl_secret_token_123');
    expect(snapshot.values['titulo_grado']?.value).toBe('Archivo adjunto');

    // Snapshot links
    expect(snapshot.spreadsheetRowUrl).toBe('https://docs.google.com/spreadsheets/d/sheet-123/edit#gid=0&range=5:5');
    expect(snapshot.documentsFolderUrl).toBe('https://drive.google.com/drive/folders/folder-abc');
  });

  it('uses confirmed Drive storage rather than normalized form values for documents', () => {
    const fields = [
      ...sampleFields,
      { key: 'cv', label: 'Currículum', type: 'file', required: true },
    ];
    const snapshot = buildSubmissionNotificationSnapshot({
      submissionId: 'sub_stored_docs',
      target: sampleTarget,
      fields,
      payload: { ...samplePayload, titulo_grado: '', cv: 'upload-token-not-stored' },
      storedDocumentKeys: ['titulo_grado'],
      spreadsheetRowUrl: '',
      documentsFolderUrl: 'https://drive.google.com/drive/folders/folder-abc',
    });
    expect(snapshot.values['titulo_grado']?.value).toBe('Archivo adjunto');
    expect(snapshot.values['cv']?.value).toBe('-');
  });

  it('handles target without notification emails returning an empty list', () => {
    const targetWithoutEmail: AcademicTarget = {
      ...sampleTarget,
      notificationEmails: undefined,
    };

    const snapshot = buildSubmissionNotificationSnapshot({
      submissionId: 'sub_test_002',
      target: targetWithoutEmail,
      fields: sampleFields,
      payload: samplePayload,
      spreadsheetRowUrl: 'https://docs.google.com/spreadsheets/d/sheet-123/edit#gid=0&range=6:6',
      documentsFolderUrl: 'https://drive.google.com/drive/folders/folder-abc',
    });

    expect(snapshot.notificationEmails).toEqual([]);
  });
});

describe('offerType del snapshot (R1)', () => {
  const target: AcademicTarget = {
    id: 'maestria-x',
    kind: 'academic_offer',
    title: 'Maestría X',
    offerType: 'maestria',
    registrationOpen: true,
    configRevision: 'rev-1',
    orientations: [],
    mentions: [],
  };
  const base = { submissionId: 'sub_1', payload: { email: 'a@example.com' }, spreadsheetRowUrl: '', documentsFolderUrl: '' };

  it('toma offerType explícito, o el del target si no se indica', () => {
    expect(buildSubmissionNotificationSnapshot({ ...base, target, offerType: 'diploma' }).offerType).toBe('diploma');
    expect(buildSubmissionNotificationSnapshot({ ...base, target }).offerType).toBe('maestria');
  });

  it('deja offerType indefinido cuando no hay dato', () => {
    const { offerType: _omit, ...sinTipo } = target;
    expect(buildSubmissionNotificationSnapshot({ ...base, target: sinTipo }).offerType).toBeUndefined();
  });
});

describe('Exclusión de apoyosAccesibilidad en snapshot (R3)', () => {
  const target: AcademicTarget = {
    id: 'diploma-r3',
    kind: 'academic_offer',
    title: 'Diploma R3',
    offerType: 'diploma',
    registrationOpen: true,
    configRevision: 'rev-r3',
    orientations: [],
    mentions: [],
  };

  it('excluye apoyosAccesibilidad de values y orderedFieldKeys aunque venga en formDefinition y payload', () => {
    const composed = getCanonicalFormDefinition(target);
    expect(composed.ok).toBe(true);
    if (!composed.ok) return;

    const snapshot = buildSubmissionNotificationSnapshot({
      submissionId: 'sub_r3_snap',
      target,
      formDefinition: composed.value,
      payload: {
        nombre1: 'Lucía',
        email: 'lucia@example.com',
        apoyosAccesibilidad: 'Necesito subtítulos en vivo',
      },
      spreadsheetRowUrl: 'https://docs.google.com/spreadsheets/d/x/edit',
      documentsFolderUrl: 'https://drive.google.com/drive/folders/x',
    });

    expect(snapshot.values.apoyosAccesibilidad).toBeUndefined();
    expect(snapshot.orderedFieldKeys).not.toContain('apoyosAccesibilidad');
  });

  it('excluye apoyosAccesibilidad aunque venga en fields explícitos o solo como campo extra en payload', () => {
    const snapshot = buildSubmissionNotificationSnapshot({
      submissionId: 'sub_r3_extra',
      target,
      fields: [
        { key: 'email', label: 'Correo', type: 'email', required: true },
        { key: 'apoyosAccesibilidad', label: 'Apoyos de accesibilidad', type: 'textarea', required: false },
      ],
      payload: {
        email: 'lucia@example.com',
        apoyosAccesibilidad: 'Texto sensible de salud',
      },
      spreadsheetRowUrl: '',
      documentsFolderUrl: '',
    });

    expect(snapshot.values.apoyosAccesibilidad).toBeUndefined();
    expect(snapshot.orderedFieldKeys).not.toContain('apoyosAccesibilidad');

    const extraOnly = buildSubmissionNotificationSnapshot({
      submissionId: 'sub_r3_extra_only',
      target,
      fields: [{ key: 'email', label: 'Correo', type: 'email', required: true }],
      payload: {
        email: 'lucia@example.com',
        apoyosAccesibilidad: 'Texto sensible extra',
      },
      spreadsheetRowUrl: '',
      documentsFolderUrl: '',
    });

    expect(extraOnly.values.apoyosAccesibilidad).toBeUndefined();
    expect(extraOnly.orderedFieldKeys).not.toContain('apoyosAccesibilidad');
  });
});

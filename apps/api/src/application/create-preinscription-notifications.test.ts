import { describe, expect, it } from 'vitest';
import type { AcademicTarget, FormDefinition } from '@flacso/contracts';
import {
  buildNotificationRecipients,
  createPreinscriptionNotifications,
} from './create-preinscription-notifications.js';
import { InMemoryEmailNotificationRepository } from '../infrastructure/database/in-memory-email-notification-repository.js';
import { TEST_ADMIN_EMAIL } from '../infrastructure/fixtures/test-emails.js';

describe('createPreinscriptionNotifications & buildNotificationRecipients', () => {
  describe('buildNotificationRecipients', () => {
    it('creates applicant, target, and master recipients and deduplicates shared addresses', () => {
      const applicant = '  Postulante@Example.com ';
      const targets = ['coordinacion@example.test', ' Secretaria@example.test ', 'COORDINACION@example.test'];
      const masters = [
        'coordinacion@example.test', // Duplicate of target!
        TEST_ADMIN_EMAIL,
        TEST_ADMIN_EMAIL.toUpperCase(), // Duplicate of admin!
        'not-an-email',
      ];

      const recipients = buildNotificationRecipients(applicant, targets, masters);

      expect(recipients).toEqual([
        { audience: 'applicant', email: 'postulante@example.com' },
        { audience: 'target', email: 'coordinacion@example.test' },
        { audience: 'target', email: 'secretaria@example.test' },
        { audience: 'master', email: TEST_ADMIN_EMAIL },
      ]);
    });

    it('handles target without notification emails and empty masters list', () => {
      const recipients = buildNotificationRecipients('postulante@example.com', [], []);
      expect(recipients).toEqual([
        { audience: 'applicant', email: 'postulante@example.com' },
      ]);
    });
  });

  describe('createPreinscriptionNotifications', () => {
    const mockTarget: AcademicTarget = {
      id: 'diplomado-edutec',
      kind: 'academic_offer',
      title: 'Diploma Superior en Educación y Tecnología',
      registrationOpen: true,
      notificationEmails: ['edutec@example.test'],
      configRevision: 'v1',
      orientations: [],
      mentions: [],
    };

    const mockForm = {
      targetId: 'diplomado-edutec',
      kind: 'academic_offer',
      title: 'Diploma Superior en Educación y Tecnología',
      effectiveRevision: 'v1',
      inputs: [
        { key: 'email', label: 'Correo Electrónico', type: 'email', required: true },
        { key: 'nombre', label: 'Nombre', type: 'text', required: true },
      ],
      documents: [],
    } as unknown as FormDefinition;

    it.each(['academic_offer', 'seminar'] as const)('enqueues a coordination notice for a %s', async (kind) => {
      const repository = new InMemoryEmailNotificationRepository();
      const target = { ...mockTarget, kind, notificationEmails: ['coord@example.com'] };
      const jobs = await createPreinscriptionNotifications(repository, {
        submissionId: `sub-${kind}`, target, form: mockForm,
        values: { email: 'postulante@example.com' }, spreadsheetRowUrl: '', documentsFolderUrl: '', masterRecipients: [],
      });
      expect(jobs.filter(job => job.audience === 'target').map(job => job.recipientEmail)).toEqual(['coord@example.com']);
    });

    it('creates snapshot and enqueues jobs in the notification repository', async () => {
      const repository = new InMemoryEmailNotificationRepository();

      const jobs = await createPreinscriptionNotifications(repository, {
        submissionId: 'sub_test_enqueue_001',
        target: mockTarget,
        form: mockForm,
        values: {
          email: 'postulante@example.com',
          nombre: 'María',
        },
        spreadsheetRowUrl: 'https://docs.google.com/spreadsheets/d/sheet-123/edit#gid=0&range=A5:E5',
        documentsFolderUrl: 'https://drive.google.com/drive/folders/folder-abc',
        masterRecipients: [TEST_ADMIN_EMAIL],
      });

      expect(jobs).toHaveLength(3);
      expect(jobs.map((j: { audience: string }) => j.audience)).toEqual(['applicant', 'target', 'master']);
      expect(jobs[0]?.payload.targetTitle).toBe('Diploma Superior en Educación y Tecnología');
      expect(jobs[0]?.payload.spreadsheetRowUrl).toBe(
        'https://docs.google.com/spreadsheets/d/sheet-123/edit#gid=0&range=A5:E5'
      );
      expect(jobs[0]?.status).toBe('pending');
    });

    it('guarda el nombre del convenio en las notificaciones', async () => {
      const repository = new InMemoryEmailNotificationRepository();
      const form = {
        ...mockForm,
        inputs: [
          ...mockForm.inputs,
          { key: 'tieneConvenio', label: '¿Te corresponde algún convenio?', type: 'text' },
          { key: 'convenioWordpressId', label: '¿Cuál convenio te corresponde?', type: 'text' },
        ],
        agreements: [{ id: '27120', label: 'Convenio FLACSO - Udelar' }],
      } as FormDefinition;
      const jobs = await createPreinscriptionNotifications(repository, {
        submissionId: 'sub_convenio', target: mockTarget, form,
        values: { email: 'postulante@example.com', tieneConvenio: 'Si', convenioWordpressId: '27120' },
        spreadsheetRowUrl: '', documentsFolderUrl: '', masterRecipients: [],
      });

      expect(jobs[0]?.payload.values.convenioWordpressId?.value).toBe('Convenio FLACSO - Udelar');
    });
  });
});

describe('createPreinscriptionNotifications offerType (R1)', () => {
  it('guarda el offerType del formulario en el snapshot', async () => {
    const repository = new InMemoryEmailNotificationRepository();
    const target: AcademicTarget = {
      id: 'maestria-x',
      kind: 'academic_offer',
      title: 'Maestría X',
      registrationOpen: true,
      configRevision: 'v1',
      orientations: [],
      mentions: [],
    };
    const form = {
      targetId: 'maestria-x',
      kind: 'academic_offer',
      title: 'Maestría X',
      offerType: 'maestria',
      effectiveRevision: 'v1',
      inputs: [{ key: 'email', label: 'Correo', type: 'email', required: true }],
      documents: [],
    } as unknown as FormDefinition;
    const records = await createPreinscriptionNotifications(repository, {
      submissionId: 'sub_offer',
      target,
      form,
      values: { email: 'postulante@example.com' },
      storedDocumentKeys: [],
      spreadsheetRowUrl: '',
      documentsFolderUrl: '',
      masterRecipients: [],
    });
    expect(records[0]?.payload.offerType).toBe('maestria');
  });
});

describe('createPreinscriptionNotifications exclusión de accesibilidad (R3)', () => {
  it('excluye apoyosAccesibilidad del snapshot encolado aunque esté en form.inputs y values', async () => {
    const repository = new InMemoryEmailNotificationRepository();
    const target: AcademicTarget = {
      id: 'diploma-r3',
      kind: 'academic_offer',
      title: 'Diploma R3',
      offerType: 'diploma',
      registrationOpen: true,
      notificationEmails: ['coord@example.test'],
      configRevision: 'v1',
      orientations: [],
      mentions: [],
    };
    const form = {
      targetId: 'diploma-r3',
      kind: 'academic_offer',
      title: 'Diploma R3',
      offerType: 'diploma',
      effectiveRevision: 'v1',
      inputs: [
        { key: 'email', label: 'Correo', type: 'email', required: true },
        { key: 'apoyosAccesibilidad', label: '¿Necesitás algún apoyo de accesibilidad para la entrevista o la cursada? (opcional)', type: 'textarea', required: false },
      ],
      documents: [],
    } as unknown as FormDefinition;

    const records = await createPreinscriptionNotifications(repository, {
      submissionId: 'sub_r3_notif',
      target,
      form,
      values: {
        email: 'postulante@example.com',
        apoyosAccesibilidad: 'Material en formato accesible',
      },
      storedDocumentKeys: [],
      spreadsheetRowUrl: '',
      documentsFolderUrl: '',
      masterRecipients: [TEST_ADMIN_EMAIL],
    });

    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(record.payload.values.apoyosAccesibilidad).toBeUndefined();
      expect(record.payload.orderedFieldKeys).not.toContain('apoyosAccesibilidad');
    }
  });
});

import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import { createUploadRoutes } from './upload-routes.js';
import { TemporaryFileStorage } from '../../infrastructure/files/temporary-file-storage.js';
import type { AcademicCatalog } from '../../ports/academic-catalog.js';
import type { AcademicTarget } from '@flacso/contracts';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CACHED_CATALOG_MAX_AGE_MS } from '../../application/submit-preinscription.js';

// El servidor verifica la firma real del archivo, no sólo el tipo declarado.
const pdfBytes = (text: string) => Buffer.from(`%PDF-1.4
${text}`);
const pngBytes = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('datos')]);

describe('Upload HTTP Routes', () => {
  const openDiploma: AcademicTarget = {
    id: 'diploma-davia',
    kind: 'academic_offer',
    offerType: 'diploma',
    title: 'Diploma DAVIA',
    registrationOpen: true,
    configRevision: 'rev-1',
    orientations: [],
    mentions: [],
  };

  const openSeminar: AcademicTarget = {
    id: 'seminar-ia',
    kind: 'seminar',
    title: 'Seminario IA',
    registrationOpen: true,
    configRevision: 'rev-sem',
    orientations: [],
    mentions: [],
  };

  const closedTarget: AcademicTarget = {
    id: 'target-closed',
    kind: 'academic_offer',
    offerType: 'diploma',
    title: 'Diploma Cerrado',
    registrationOpen: false,
    configRevision: 'rev-closed',
    orientations: [],
    mentions: [],
  };

  const mockCatalog: AcademicCatalog = {
    listTargets: async () => [openDiploma, openSeminar, closedTarget],
    getTarget: async (id) => {
      if (id === 'diploma-davia') return openDiploma;
      if (id === 'seminar-ia') return openSeminar;
      if (id === 'target-closed') return closedTarget;
      return null;
    },
    revalidateTarget: async (id) => {
      if (id === 'diploma-davia') return openDiploma;
      if (id === 'seminar-ia') return openSeminar;
      if (id === 'target-closed') return closedTarget;
      return null;
    },
    revalidateTargets: async () => [openDiploma, openSeminar, closedTarget],
  };

  async function setupApp(storageOptions?: {
    maxBytes?: number;
    maxTotalBytes?: number;
    maxTotalResumableBytes?: number;
    catalog?: AcademicCatalog;
  }) {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-test-'));
    const storage = new TemporaryFileStorage({
      rootDir: root,
      maxBytes: storageOptions?.maxBytes ?? 10 * 1024 * 1024,
      maxTotalResumableBytes: storageOptions?.maxTotalResumableBytes,
      allowedMimeTypes: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'],
    });
    const app = express();
    app.use(express.json());
    app.use('/api/uploads', createUploadRoutes(storage, storageOptions?.catalog ?? mockCatalog));
    const server = app.listen(0);
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('server address missing');
    const baseUrl = `http://127.0.0.1:${address.port}/api/uploads`;
    return {
      storage,
      baseUrl,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it('stores a valid file immediately and returns a private token', async () => {
    const { baseUrl, storage, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('pdf data')], { type: 'application/pdf' }), 'curriculum.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: form,
      });

      expect(response.status).toBe(201);
      const payload = (await response.json()) as { token: string; fieldKey: string; originalName: string };
      expect(payload.token).toMatch(/^[a-f0-9]{32}$/);
      expect(payload.fieldKey).toBe('cv');
      expect(payload.originalName).toBe('curriculum.pdf');
      await expect(storage.open(payload.token, 'session-alpha')).resolves.toMatchObject({
        originalName: 'curriculum.pdf',
      });
    } finally {
      await close();
    }
  });

  it('reports the confirmed resumable offset and completes the same upload', async () => {
    const { baseUrl, storage, close } = await setupApp();
    try {
      const bytes = pdfBytes('por partes');
      const started = await fetch(`${baseUrl}/resumable`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-resume' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: bytes.length }),
      });
      const { uploadId } = await started.json() as { uploadId: string };
      const first = bytes.subarray(0, 5);
      expect((await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH', headers: { 'content-type': 'application/octet-stream', 'content-range': `bytes 0-4/${bytes.length}`, 'x-preinscription-session': 'session-resume' }, body: first,
      })).status).toBe(204);
      const status = await fetch(`${baseUrl}/resumable/${uploadId}`, { method: 'HEAD', headers: { 'x-preinscription-session': 'session-resume' } });
      expect(status.headers.get('upload-offset')).toBe('5');
      expect((await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH', headers: { 'content-type': 'application/octet-stream', 'content-range': `bytes 5-${bytes.length - 1}/${bytes.length}`, 'x-preinscription-session': 'session-resume' }, body: bytes.subarray(5),
      })).status).toBe(204);
      const completed = await fetch(`${baseUrl}/resumable/${uploadId}/complete`, { method: 'POST', headers: { 'x-preinscription-session': 'session-resume' } });
      expect(completed.status).toBe(201);
      const token = ((await completed.json()) as { token: string }).token;
      expect((await storage.open(token, 'session-resume')).data).toEqual(bytes);
    } finally { await close(); }
  });

  it('re-checks maxFiles at complete when several resumable uploads were started in parallel', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const headers = { 'content-type': 'application/json', 'x-preinscription-session': 'session-parallel' };
      const bytes = pdfBytes('paralelo');
      // El campo "cv" admite 2 archivos: se empiezan 3 cargas antes de terminar ninguna.
      const ids: string[] = [];
      for (let i = 0; i < 3; i += 1) {
        const started = await fetch(`${baseUrl}/resumable`, {
          method: 'POST', headers,
          body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: `cv${i}.pdf`, mimeType: 'application/pdf', size: bytes.length }),
        });
        expect(started.status).toBe(201);
        ids.push(((await started.json()) as { uploadId: string }).uploadId);
      }
      for (const id of ids) {
        await fetch(`${baseUrl}/resumable/${id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/octet-stream', 'content-range': `bytes 0-${bytes.length - 1}/${bytes.length}`, 'x-preinscription-session': 'session-parallel' },
          body: bytes,
        });
      }
      const complete = (id: string) => fetch(`${baseUrl}/resumable/${id}/complete`, { method: 'POST', headers: { 'x-preinscription-session': 'session-parallel' } });
      expect((await complete(ids[0]!)).status).toBe(201);
      expect((await complete(ids[1]!)).status).toBe(201);
      const third = await complete(ids[2]!);
      expect(third.status).toBe(400);
      expect(((await third.json()) as { error: { code: string } }).error.code).toBe('MAX_FILES_EXCEEDED');
      // La carga rechazada se descartó y una sesión ajena recibe el mismo 404 que un id inexistente.
      expect((await fetch(`${baseUrl}/resumable/${ids[2]!}`, { method: 'HEAD', headers: { 'x-preinscription-session': 'session-parallel' } })).status).toBe(404);
      expect((await fetch(`${baseUrl}/resumable/${ids[0]!}`, { method: 'HEAD', headers: { 'x-preinscription-session': 'otra' } })).status).toBe(404);
    } finally { await close(); }
  });

  it('rejects malformed resumable start bodies with INVALID_REQUEST', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const start = (body: unknown) => fetch(`${baseUrl}/resumable`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-preinscription-session': 's' }, body: JSON.stringify(body),
      });
      const ok = { targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 };
      for (const bad of [{ ...ok, size: '10' }, { ...ok, size: 0 }, { ...ok, size: 1.5 }, { ...ok, targetId: { $ne: 1 } }, { ...ok, originalName: 'x'.repeat(256) }]) {
        const res = await start(bad);
        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
      }
    } finally { await close(); }
  });

  it('returns FILE_TOO_LARGE when a resumable upload exceeds the global 10 MiB limit', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const response = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-large-file' },
        body: JSON.stringify({
          targetId: 'diploma-davia',
          fieldKey: 'cv',
          originalName: 'cv.pdf',
          mimeType: 'application/pdf',
          size: 10 * 1024 * 1024 + 1,
        }),
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');
    } finally {
      await close();
    }
  });

  it('rejects a file whose content does not match the declared type', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      // Un ejecutable de Windows declarado como PDF.
      form.append('file', new Blob([Buffer.from('MZ\x90\x00 programa.exe')], { type: 'application/pdf' }), 'cv.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: form,
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('INVALID_FILE_CONTENT');
    } finally {
      await close();
    }
  });

  it('rejects an upload that omits the target, which would skip the field rules', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: form,
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
    } finally {
      await close();
    }
  });

  it('rejects upload when session header is missing', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        body: form,
      });

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error.message).toMatch(/sesión.*obligatoria/i);
    } finally {
      await close();
    }
  });

  it('rejects upload for closed target or non-existent target', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      // Closed target
      const formClosed = new FormData();
      formClosed.append('targetId', 'target-closed');
      formClosed.append('fieldKey', 'cv');
      formClosed.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');

      const resClosed = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: formClosed,
      });
      expect(resClosed.status).toBe(400);

      // Unknown target
      const formUnknown = new FormData();
      formUnknown.append('targetId', 'unknown-target');
      formUnknown.append('fieldKey', 'cv');
      formUnknown.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');

      const resUnknown = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: formUnknown,
      });
      expect(resUnknown.status).toBe(404);
    } finally {
      await close();
    }
  });

  it('rejects unsupported field for target (e.g. motivation or recommendations on seminar)', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'seminar-ia');
      form.append('fieldKey', 'cartaMotivacion'); // Seminars do not accept motivation letter
      form.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'carta.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: form,
      });

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error.message).toMatch(/no corresponde/i);
    } finally {
      await close();
    }
  });

  it('accepts an image (photo or scan) in a field that used to accept only PDF, such as the CV', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pngBytes()], { type: 'image/png' }), 'cv.png');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: form,
      });

      expect(response.status).toBe(201);
    } finally {
      await close();
    }
  });

  it('accepts PNG and WhatsApp images with a generic content type after checking their signatures', async () => {
    const { baseUrl, storage, close } = await setupApp();
    try {
      for (const [name, bytes, expected] of [
        ['foto.png', pngBytes(), 'image/png'],
        ['foto.wspimage', Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg'],
      ] as const) {
        const form = new FormData();
        form.append('targetId', 'diploma-davia');
        form.append('fieldKey', 'identidad');
        form.append('file', new Blob([bytes], { type: 'application/octet-stream' }), name);
        const response = await fetch(baseUrl, { method: 'POST', headers: { 'x-preinscription-session': 'generic-images' }, body: form });
        expect(response.status).toBe(201);
        const result = await response.json() as { token: string; mimeType: string };
        expect(result.mimeType).toBe(expected);
        expect((await storage.open(result.token, 'generic-images')).mimeType).toBe(expected);
      }
    } finally {
      await close();
    }
  });

  it('rejects an unaccepted MIME type for any field (e.g. GIF)', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([Buffer.from('GIF89a')], { type: 'image/gif' }), 'cv.gif');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-alpha' },
        body: form,
      });

      expect(response.status).toBe(400);
      const data = await response.json();
      expect(data.error.message).toMatch(/no permitido|no coincide/i);
    } finally {
      await close();
    }
  });

  it('rejects file exceeding max files per requirement (e.g. third CV, since each field admits up to 2)', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const upload = async (name: string) => {
        const form = new FormData();
        form.append('targetId', 'diploma-davia');
        form.append('fieldKey', 'cv');
        form.append('file', new Blob([pdfBytes(name)], { type: 'application/pdf' }), `${name}.pdf`);
        return fetch(baseUrl, { method: 'POST', headers: { 'x-preinscription-session': 'session-beta' }, body: form });
      };

      expect((await upload('cv 1')).status).toBe(201);
      expect((await upload('cv 2')).status).toBe(201);

      // 3rd CV upload for the same session: fails
      const res3 = await upload('cv 3');
      expect(res3.status).toBe(400);
      const data = await res3.json();
      expect(data.error.message).toMatch(/máximo de archivos/i);
    } finally {
      await close();
    }
  });

  it('DELETE /api/uploads/:token removes only owned token and rejects foreign token', async () => {
    const { baseUrl, storage, close } = await setupApp();
    try {
      // Upload as session-1
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('cv content')], { type: 'application/pdf' }), 'cv.pdf');

      const uploadRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-1' },
        body: form,
      });
      const { token } = (await uploadRes.json()) as { token: string };

      // Attempt delete from foreign session: rejected (404/403)
      const foreignDelete = await fetch(`${baseUrl}/${token}`, {
        method: 'DELETE',
        headers: { 'x-preinscription-session': 'session-other' },
      });
      expect([403, 404]).toContain(foreignDelete.status);

      // Attempt delete from owner session: succeeds
      const ownerDelete = await fetch(`${baseUrl}/${token}`, {
        method: 'DELETE',
        headers: { 'x-preinscription-session': 'session-1' },
      });
      expect([200, 204]).toContain(ownerDelete.status);

      // Storage should no longer have the file
      await expect(storage.open(token, 'session-1')).rejects.toThrow();
    } finally {
      await close();
    }
  });

  it('DELETE /api/uploads/:token answers 409 and keeps the file once a submission pinned it', async () => {
    const { baseUrl, storage, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('cv content')], { type: 'application/pdf' }), 'cv.pdf');
      const uploadRes = await fetch(baseUrl, { method: 'POST', headers: { 'x-preinscription-session': 'session-1' }, body: form });
      const { token } = (await uploadRes.json()) as { token: string };

      await (storage as TemporaryFileStorage).pinFiles([token], 'session-1', 'client-1');

      const late = await fetch(`${baseUrl}/${token}`, { method: 'DELETE', headers: { 'x-preinscription-session': 'session-1' } });
      expect(late.status).toBe(409);
      expect(((await late.json()) as { error: { code: string } }).error.code).toBe('FILE_ALREADY_SUBMITTED');
      expect((await storage.open(token, 'session-1')).data.length).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });
  it('logs resumable rejections with a pseudonymized session and safe upload metadata', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { baseUrl, close } = await setupApp();
    try {
      const response = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-private-value' },
        body: JSON.stringify({
          targetId: 'seminar-ia',
          fieldKey: 'campo-inexistente',
          originalName: 'documento-personal.pdf',
          mimeType: 'application/pdf',
          size: 123,
        }),
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('INVALID_FIELD');
      expect(warning).toHaveBeenCalledWith('[UploadDiagnostic]', expect.any(String));
      const diagnostic = JSON.parse(String(warning.mock.calls[0]?.[1])) as Record<string, unknown>;
      expect(diagnostic).toMatchObject({
        event: 'resumable.start',
        stage: 'start',
        targetId: 'seminar-ia',
        fieldKey: 'campo-inexistente',
        mimeType: 'application/pdf',
        sizeBytes: 123,
        status: 400,
        code: 'INVALID_FIELD',
      });
      expect(diagnostic.sessionRef).toMatch(/^[a-f0-9]{16}$/);
      expect(JSON.stringify(diagnostic)).not.toContain('session-private-value');
      expect(JSON.stringify(diagnostic)).not.toContain('documento-personal.pdf');
    } finally {
      warning.mockRestore();
      await close();
    }
  });

  it('rejects PATCH for missing or foreign uploadId with 404 before calling appendResumable', async () => {
    const { baseUrl, storage, close } = await setupApp();
    const appendSpy = vi.spyOn(storage, 'appendResumable');
    try {
      const started = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-owner' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 }),
      });
      const { uploadId } = (await started.json()) as { uploadId: string };

      const missing = await fetch(`${baseUrl}/resumable/${'c'.repeat(32)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-4/10', 'x-preinscription-session': 'session-owner' },
        body: Buffer.from('12345'),
      });
      expect(missing.status).toBe(404);

      const foreign = await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-4/10', 'x-preinscription-session': 'session-foreign' },
        body: Buffer.from('12345'),
      });
      expect(foreign.status).toBe(404);
      expect(appendSpy).not.toHaveBeenCalled();
    } finally {
      appendSpy.mockRestore();
      await close();
    }
  });

  it('rejects PATCH with invalid or out-of-range Content-Range with 400', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const started = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-range' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 }),
      });
      const { uploadId } = (await started.json()) as { uploadId: string };

      for (const badRange of ['bytes 5-2/10', 'bytes 0-10/10', 'bytes 0-0/0', 'invalid', 'bytes 0-4/9']) {
        const res = await fetch(`${baseUrl}/resumable/${uploadId}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/octet-stream', 'content-range': badRange, 'x-preinscription-session': 'session-range' },
          body: Buffer.from('12345'),
        });
        expect(res.status).toBe(400);
      }
    } finally {
      await close();
    }
  });

  it('responds 409 OFFSET_MISMATCH with Upload-Offset when PATCH start differs from server offset', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const started = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-offset' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 }),
      });
      const { uploadId } = (await started.json()) as { uploadId: string };

      await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-3/10', 'x-preinscription-session': 'session-offset' },
        body: Buffer.from('1234'),
      });

      const mismatch = await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/octet-stream', 'content-range': 'bytes 0-3/10', 'x-preinscription-session': 'session-offset' },
        body: Buffer.from('1234'),
      });
      expect(mismatch.status).toBe(409);
      expect(mismatch.headers.get('upload-offset')).toBe('4');
      expect(((await mismatch.json()) as { error: { code: string } }).error.code).toBe('OFFSET_MISMATCH');
    } finally {
      await close();
    }
  });

  it('responds 413 FILE_TOO_LARGE cleanly for oversized ranges, totals, or chunked streams without Content-Length', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const started = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-413' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 }),
      });
      const { uploadId } = (await started.json()) as { uploadId: string };

      const overMax = await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': `bytes 0-4/${10 * 1024 * 1024 + 1}`,
          'x-preinscription-session': 'session-413',
        },
        body: Buffer.from('12345'),
      });
      expect(overMax.status).toBe(413);
      expect(((await overMax.json()) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');

      const overDeclared = await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-10/11',
          'x-preinscription-session': 'session-413',
        },
        body: Buffer.alloc(11),
      });
      expect(overDeclared.status).toBe(413);
      expect(((await overDeclared.json()) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');

      // Stream chunked sin Content-Length que envía más bytes que los declarados en Content-Range (bytes 0-4/10 -> expected 5).
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3, 4]));
          controller.enqueue(new Uint8Array([5, 6, 7, 8]));
          controller.enqueue(new Uint8Array([9, 10]));
          controller.close();
        },
      });
      const chunkedRes = await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/octet-stream',
          'content-range': 'bytes 0-4/10',
          'x-preinscription-session': 'session-413',
        },
        body: stream,
        duplex: 'half',
      } as RequestInit);
      expect(chunkedRes.status).toBe(413);
      expect(((await chunkedRes.json()) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');

      // Verifica que el servidor siga atendiendo limpio tras drenar el stream excedido.
      const headAfter = await fetch(`${baseUrl}/resumable/${uploadId}`, {
        method: 'HEAD',
        headers: { 'x-preinscription-session': 'session-413' },
      });
      expect(headAfter.status).toBe(204);
      expect(headAfter.headers.get('upload-offset')).toBe('0');

      // Verifica content-length declarado inválido, mayor a expected (413) y distinto a expected (400).
      const sendRawPatch = (headers: Record<string, string>, body: Buffer) =>
        new Promise<{ status: number; body: string }>((resolve, reject) => {
          const url = new URL(`${baseUrl}/resumable/${uploadId}`);
          const req = http.request(url, { method: 'PATCH', headers }, (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
          });
          req.on('error', reject);
          req.end(body);
        });

      const clOver = await sendRawPatch({
        'content-type': 'application/octet-stream',
        'content-range': 'bytes 0-4/10',
        'content-length': '6',
        'x-preinscription-session': 'session-413',
      }, Buffer.alloc(6));
      expect(clOver.status).toBe(413);
      expect((JSON.parse(clOver.body) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');

      const clMismatch = await sendRawPatch({
        'content-type': 'application/octet-stream',
        'content-range': 'bytes 0-4/10',
        'content-length': '3',
        'x-preinscription-session': 'session-413',
      }, Buffer.alloc(3));
      expect(clMismatch.status).toBe(400);
    } finally {
      await close();
    }
  });

  it('returns 503 STORAGE_LIMIT_EXCEEDED on POST /resumable when maxTotalResumableBytes is exceeded', async () => {
    const { baseUrl, close } = await setupApp({ maxTotalResumableBytes: 15 });
    try {
      const first = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-limit-1' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv1.pdf', mimeType: 'application/pdf', size: 10 }),
      });
      expect(first.status).toBe(201);

      const second = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-limit-2' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'cv2.pdf', mimeType: 'application/pdf', size: 10 }),
      });
      expect(second.status).toBe(503);
      expect(((await second.json()) as { error: { code: string } }).error.code).toBe('STORAGE_LIMIT_EXCEEDED');
    } finally {
      await close();
    }
  });

  it('rejects POST / with 400 INVALID_REQUEST when Busboy fields limit is exceeded', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      for (let i = 0; i < 10; i += 1) {
        form.append(`extra_${i}`, `val_${i}`);
      }
      form.append('file', new Blob([pdfBytes('pdf data')], { type: 'application/pdf' }), 'curriculum.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-fields-limit' },
        body: form,
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
    } finally {
      await close();
    }
  });

  it('rejects POST / with 400 FILE_TOO_LARGE and drains oversized multipart file without hanging', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([Buffer.alloc(10 * 1024 * 1024 + 1024, 0x41)], { type: 'application/pdf' }), 'huge.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-huge-multipart' },
        body: form,
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');
    } finally {
      await close();
    }
  });

  it('rejects POST / with 400 INVALID_REQUEST when more than one file is sent (filesLimit)', async () => {
    const { baseUrl, close } = await setupApp();
    try {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('uno')], { type: 'application/pdf' }), 'uno.pdf');
      form.append('file', new Blob([pdfBytes('dos')], { type: 'application/pdf' }), 'dos.pdf');

      const response = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-files-limit' },
        body: form,
      });

      expect(response.status).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('INVALID_REQUEST');
    } finally {
      await close();
    }
  });

  it('drains large (>128 KiB) PATCH bodies cleanly on early 409/413 rejections over a keep-alive agent', async () => {
    const { baseUrl, close } = await setupApp();
    const agent = new http.Agent({ keepAlive: true });
    const sendKeepAlive = (method: string, path: string, headers: Record<string, string>, body?: Buffer) =>
      new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
        const url = new URL(`${baseUrl}${path}`);
        const req = http.request(url, { method, headers, agent }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          }));
        });
        req.on('error', reject);
        req.end(body);
      });

    try {
      const totalSize = 300 * 1024;
      const body200k = Buffer.alloc(200 * 1024, 0x42);
      const started = await fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-keepalive' },
        body: JSON.stringify({ targetId: 'diploma-davia', fieldKey: 'cv', originalName: 'big.pdf', mimeType: 'application/pdf', size: totalSize }),
      });
      const { uploadId } = (await started.json()) as { uploadId: string };

      const res409 = await sendKeepAlive('PATCH', `/resumable/${uploadId}`, {
        'content-type': 'application/octet-stream',
        'content-range': `bytes 10-${10 + body200k.byteLength - 1}/${totalSize}`,
        'content-length': String(body200k.byteLength),
        'x-preinscription-session': 'session-keepalive',
      }, body200k);
      expect(res409.status).toBe(409);
      expect((JSON.parse(res409.body) as { error: { code: string } }).error.code).toBe('OFFSET_MISMATCH');

      const res413 = await sendKeepAlive('PATCH', `/resumable/${uploadId}`, {
        'content-type': 'application/octet-stream',
        'content-range': `bytes 0-${body200k.byteLength - 1}/${totalSize + 1024}`,
        'content-length': String(body200k.byteLength),
        'x-preinscription-session': 'session-keepalive',
      }, body200k);
      expect(res413.status).toBe(413);
      expect((JSON.parse(res413.body) as { error: { code: string } }).error.code).toBe('FILE_TOO_LARGE');

      const headOk = await sendKeepAlive('HEAD', `/resumable/${uploadId}`, {
        'x-preinscription-session': 'session-keepalive',
      });
      expect(headOk.status).toBe(204);
      expect(headOk.headers['upload-offset']).toBe('0');
    } finally {
      agent.destroy();
      await close();
    }
  });

  it('skips revalidateTarget for unknown targetId when listCachedTargets(15_000) is fresh and calls it when expired', async () => {
    const revalidateTarget = vi.fn(async () => null);
    const listCachedTargets = vi.fn(async () => [openDiploma]);
    const freshCatalog: AcademicCatalog = {
      ...mockCatalog,
      getTarget: async () => null,
      listCachedTargets,
      revalidateTarget,
    };

    const freshApp = await setupApp({ catalog: freshCatalog });
    try {
      const resumableRes = await fetch(`${freshApp.baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-cache-hit' },
        body: JSON.stringify({
          targetId: 'inexistente',
          fieldKey: 'cv',
          originalName: 'cv.pdf',
          mimeType: 'application/pdf',
          size: 100,
        }),
      });
      expect(resumableRes.status).toBe(404);

      const form = new FormData();
      form.append('targetId', 'inexistente');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');
      const multipartRes = await fetch(freshApp.baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-cache-hit' },
        body: form,
      });
      expect(multipartRes.status).toBe(404);

      expect(listCachedTargets).toHaveBeenCalledTimes(2);
      expect(listCachedTargets).toHaveBeenNthCalledWith(1, 15_000);
      expect(listCachedTargets).toHaveBeenNthCalledWith(2, 15_000);
      expect(revalidateTarget).not.toHaveBeenCalled();
    } finally {
      await freshApp.close();
    }

    const revalidateExpired = vi.fn(async () => null);
    const listCachedExpired = vi.fn(async () => null);
    const expiredCatalog: AcademicCatalog = {
      ...mockCatalog,
      getTarget: async () => null,
      listCachedTargets: listCachedExpired,
      revalidateTarget: revalidateExpired,
    };

    const expiredApp = await setupApp({ catalog: expiredCatalog });
    try {
      const resumableRes = await fetch(`${expiredApp.baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': 'session-cache-miss' },
        body: JSON.stringify({
          targetId: 'inexistente',
          fieldKey: 'cv',
          originalName: 'cv.pdf',
          mimeType: 'application/pdf',
          size: 100,
        }),
      });
      expect(resumableRes.status).toBe(404);

      const form = new FormData();
      form.append('targetId', 'inexistente');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');
      const multipartRes = await fetch(expiredApp.baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': 'session-cache-miss' },
        body: form,
      });
      expect(multipartRes.status).toBe(404);

      expect(listCachedExpired).toHaveBeenCalledTimes(2);
      expect(listCachedExpired).toHaveBeenNthCalledWith(1, 15_000);
      expect(listCachedExpired).toHaveBeenNthCalledWith(2, 15_000);
      expect(revalidateExpired).toHaveBeenCalledTimes(2);
      expect(revalidateExpired).toHaveBeenNthCalledWith(1, 'inexistente');
      expect(revalidateExpired).toHaveBeenNthCalledWith(2, 'inexistente');
    } finally {
      await expiredApp.close();
    }
  });

  it('uses listCachedTargets as primary source for existing targets without calling getTarget and handles fallbacks/503', async () => {
    const startResumable = (baseUrl: string, session: string) =>
      fetch(`${baseUrl}/resumable`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-preinscription-session': session },
        body: JSON.stringify({
          targetId: 'diploma-davia',
          fieldKey: 'cv',
          originalName: 'cv.pdf',
          mimeType: 'application/pdf',
          size: 100,
        }),
      });
    const uploadMultipart = (baseUrl: string, session: string) => {
      const form = new FormData();
      form.append('targetId', 'diploma-davia');
      form.append('fieldKey', 'cv');
      form.append('file', new Blob([pdfBytes('pdf')], { type: 'application/pdf' }), 'cv.pdf');
      return fetch(baseUrl, {
        method: 'POST',
        headers: { 'x-preinscription-session': session },
        body: form,
      });
    };

    // 1) Caché <= 15s vigente: no consulta getTarget (ni aunque tenga un estado cerrado/viejo) ni revalidateTarget.
    const getTargetSpy = vi.fn(async () => ({ ...openDiploma, registrationOpen: false }));
    const revalidateFreshSpy = vi.fn(async () => openDiploma);
    const listCachedFresh = vi.fn(async () => [openDiploma]);
    const freshApp = await setupApp({
      catalog: {
        ...mockCatalog,
        getTarget: getTargetSpy,
        listCachedTargets: listCachedFresh,
        revalidateTarget: revalidateFreshSpy,
      },
    });
    try {
      expect((await startResumable(freshApp.baseUrl, 's-fresh-1')).status).toBe(201);
      expect((await uploadMultipart(freshApp.baseUrl, 's-fresh-2')).status).toBe(201);
      expect(getTargetSpy).not.toHaveBeenCalled();
      expect(revalidateFreshSpy).not.toHaveBeenCalled();
      expect(listCachedFresh).toHaveBeenNthCalledWith(1, 15_000);
      expect(listCachedFresh).toHaveBeenNthCalledWith(2, 15_000);
    } finally {
      await freshApp.close();
    }

    // 2) Caché > 15s: listCachedTargets(15_000) devuelve null y revalida en vivo sin leer getTarget.
    const revalidateLiveSpy = vi.fn(async () => openDiploma);
    const listCachedStale15s = vi.fn(async () => null);
    const liveApp = await setupApp({
      catalog: {
        ...mockCatalog,
        getTarget: getTargetSpy,
        listCachedTargets: listCachedStale15s,
        revalidateTarget: revalidateLiveSpy,
      },
    });
    try {
      expect((await startResumable(liveApp.baseUrl, 's-live-1')).status).toBe(201);
      expect((await uploadMultipart(liveApp.baseUrl, 's-live-2')).status).toBe(201);
      expect(getTargetSpy).not.toHaveBeenCalled();
      expect(revalidateLiveSpy).toHaveBeenCalledTimes(2);
    } finally {
      await liveApp.close();
    }

    // 3) WordPress caído con respaldo < 6h: usa listCachedTargets(CACHED_CATALOG_MAX_AGE_MS).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const listCached6h = vi.fn(async (maxAgeMs: number) =>
        maxAgeMs === CACHED_CATALOG_MAX_AGE_MS ? [openDiploma] : null,
      );
      const fallbackApp = await setupApp({
        catalog: {
          ...mockCatalog,
          getTarget: getTargetSpy,
          listCachedTargets: listCached6h,
          revalidateTarget: async () => {
            throw new Error('WordPress timeout');
          },
        },
      });
      try {
        expect((await startResumable(fallbackApp.baseUrl, 's-6h-1')).status).toBe(201);
        expect((await uploadMultipart(fallbackApp.baseUrl, 's-6h-2')).status).toBe(201);
        expect(getTargetSpy).not.toHaveBeenCalled();
        expect(listCached6h).toHaveBeenNthCalledWith(1, 15_000);
        expect(listCached6h).toHaveBeenNthCalledWith(2, CACHED_CATALOG_MAX_AGE_MS);
      } finally {
        await fallbackApp.close();
      }

      // 4) WordPress caído y sin respaldo <= 6h: responde 503 CATALOG_UNAVAILABLE en ambos endpoints.
      const listCachedNone = vi.fn(async () => null);
      const unavailableApp = await setupApp({
        catalog: {
          ...mockCatalog,
          getTarget: getTargetSpy,
          listCachedTargets: listCachedNone,
          revalidateTarget: async () => {
            throw new Error('WordPress down');
          },
        },
      });
      try {
        const res503Resumable = await startResumable(unavailableApp.baseUrl, 's-503-1');
        expect(res503Resumable.status).toBe(503);
        expect(((await res503Resumable.json()) as { error: { code: string } }).error.code).toBe('CATALOG_UNAVAILABLE');

        const res503Multipart = await uploadMultipart(unavailableApp.baseUrl, 's-503-2');
        expect(res503Multipart.status).toBe(503);
        expect(((await res503Multipart.json()) as { error: { code: string } }).error.code).toBe('CATALOG_UNAVAILABLE');
        expect(getTargetSpy).not.toHaveBeenCalled();
      } finally {
        await unavailableApp.close();
      }
    } finally {
      warn.mockRestore();
    }
  });

});

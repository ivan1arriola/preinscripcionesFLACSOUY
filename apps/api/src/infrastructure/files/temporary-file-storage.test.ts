import { describe, expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileStorageError, TemporaryFileStorage } from './temporary-file-storage.js';

describe('TemporaryFileStorage', () => {
  it('continues a partial upload only from its confirmed offset and finalizes it as a normal file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'] });

    const partial = await storage.beginResumable('session-a', 'cv', {
      originalName: 'cv.pdf', mimeType: 'application/pdf', size: 12,
    });
    expect(await storage.getResumableOffset(partial.uploadId, 'session-a')).toBe(0);
    await storage.appendResumable(partial.uploadId, 'session-a', 0, Buffer.from('%PDF-'));
    expect(await storage.getResumableOffset(partial.uploadId, 'session-a')).toBe(5);
    await expect(storage.appendResumable(partial.uploadId, 'session-a', 0, Buffer.from('duplicado'))).rejects.toThrow(/offset/i);
    await storage.appendResumable(partial.uploadId, 'session-a', 5, Buffer.from('datos!!'));

    const saved = await storage.finishResumable(partial.uploadId, 'session-a');
    expect((await storage.open(saved.token, 'session-a')).data.toString()).toBe('%PDF-datos!!');

    const abandoned = await storage.beginResumable('session-a', 'cv', { originalName: 'otro.pdf', mimeType: 'application/pdf', size: 10 });
    await storage.cleanup(Date.now() + 60 * 60 * 1000);
    await expect(storage.getResumableOffset(abandoned.uploadId, 'session-a')).rejects.toThrow();
  });
  it('does not duplicate bytes when two PATCHes arrive at the same offset', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'] });
    const { uploadId } = await storage.beginResumable('session-a', 'cv', { originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 });
    const chunk = Buffer.from('%PDF-datos');

    // El segundo puede fallar por offset si llega tarde; lo que importa es que el payload quede con el fragmento una sola vez.
    await Promise.allSettled([
      storage.appendResumable(uploadId, 'session-a', 0, chunk),
      storage.appendResumable(uploadId, 'session-a', 0, chunk),
    ]);

    expect(await readFile(join(root, 'resumable', uploadId, 'payload'))).toEqual(chunk);
  });

  it('cleans every stale resumable upload even when one has unreadable metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'] });
    const corrupt = 'a'.repeat(32);
    await mkdir(join(root, 'resumable', corrupt), { recursive: true });
    await writeFile(join(root, 'resumable', corrupt, 'metadata.json'), '{no es json');
    const { uploadId } = await storage.beginResumable('session-a', 'cv', { originalName: 'cv.pdf', mimeType: 'application/pdf', size: 10 });

    await storage.cleanup(Date.now() + 60 * 60 * 1000);

    await expect(stat(join(root, 'resumable', corrupt))).rejects.toThrow();
    await expect(stat(join(root, 'resumable', uploadId))).rejects.toThrow();
  });

  it('stores a private file and opens it only for its owner', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'], ttlMs: 0 });

    const saved = await storage.save('session-a', 'cv', {
      originalName: 'cv.pdf', mimeType: 'application/pdf', data: Buffer.from('contenido'),
    });

    expect(saved.token).toMatch(/^[a-f0-9]{32}$/);
    expect((await storage.open(saved.token, 'session-a')).data.toString()).toBe('contenido');
    await expect(storage.open(saved.token, 'session-b')).rejects.toThrow('no autorizado');
    const fileInfo = await stat(join(root, saved.token, 'payload'));
    // POSIX mode bits are not reported consistently by Windows filesystems.
    if (process.platform !== 'win32') expect(fileInfo.mode & 0o077).toBe(0);
  });

  it('opens a file without a session for administrative recovery', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'], ttlMs: 60_000 });

    const saved = await storage.save('session-a', 'cv', {
      originalName: 'cv.pdf', mimeType: 'application/pdf', data: Buffer.from('contenido'),
    });

    // El reintento administrativo no conoce la sesión del postulante.
    expect((await storage.open(saved.token)).data.toString()).toBe('contenido');
    await expect(storage.open(saved.token, 'session-b')).rejects.toThrow('no autorizado');
  });

  it('rejects disallowed type or size and removes expired files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 4, allowedMimeTypes: ['application/pdf'], ttlMs: 0 });
    await expect(storage.save('session-a', 'cv', { originalName: 'cv.txt', mimeType: 'text/plain', data: Buffer.from('ok') })).rejects.toThrow('tipo');
    await expect(storage.save('session-a', 'cv', { originalName: 'cv.pdf', mimeType: 'application/pdf', data: Buffer.from('too long') })).rejects.toThrow('tamaño');

    const saved = await storage.save('session-a', 'cv', { originalName: 'cv.pdf', mimeType: 'application/pdf', data: Buffer.from('ok') });
    await storage.cleanup(Date.now() + 60_000);
    await expect(readFile(join(root, saved.token, 'payload'))).rejects.toThrow();
  });

  it('retains files attached to a failed submission for 7 days while abandoned uploads expire normally', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-'));
    const storage = new TemporaryFileStorage({
      rootDir: root,
      maxBytes: 1024,
      allowedMimeTypes: ['application/pdf'],
      ttlMs: 30 * 60 * 1000, // 30 mins
    });

    // 1. Upload abandoned file
    const abandoned = await storage.save('session-abandoned', 'cv', {
      originalName: 'abandoned.pdf',
      mimeType: 'application/pdf',
      data: Buffer.from('abandoned'),
    });

    // 2. Upload file for failed submission
    const failedSubmissionFile = await storage.save('session-failed', 'cv', {
      originalName: 'failed.pdf',
      mimeType: 'application/pdf',
      data: Buffer.from('failed-submission-cv'),
    });

    // 3. Failed submission extends retention to 7 days
    const now = Date.now();
    const sevenDaysLater = new Date(now + 7 * 24 * 60 * 60 * 1000);
    await storage.extendRetention(failedSubmissionFile.token, sevenDaysLater);

    // 4. After 1 hour (abandoned form expired at 30 min, but failed file still within 7 days)
    const oneHourLater = now + 60 * 60 * 1000;
    const cleaned = await storage.cleanup(oneHourLater);
    expect(cleaned).toBe(1);

    // Abandoned payload should be gone
    await expect(readFile(join(root, abandoned.token, 'payload'))).rejects.toThrow();

    // Failed submission payload should still exist!
    const retainedContent = await readFile(join(root, failedSubmissionFile.token, 'payload'));
    expect(retainedContent.toString()).toBe('failed-submission-cv');

    // 5. After 8 days (now failed submission is also expired)
    const eightDaysLater = now + 8 * 24 * 60 * 60 * 1000;
    const secondCleaned = await storage.cleanup(eightDaysLater);
    expect(secondCleaned).toBe(1);
    await expect(readFile(join(root, failedSubmissionFile.token, 'payload'))).rejects.toThrow();
  });

  it('uses the in-memory resumable index in countResumable without re-reading metadata.json from disk', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-index-'));
    const preExistingId = 'b'.repeat(32);
    await mkdir(join(root, 'resumable', preExistingId), { recursive: true });
    await writeFile(
      join(root, 'resumable', preExistingId, 'metadata.json'),
      JSON.stringify({
        sessionId: 'session-idx',
        fieldKey: 'cv',
        originalName: 'pre.pdf',
        mimeType: 'application/pdf',
        size: 100,
        createdAt: new Date().toISOString(),
      }),
    );

    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'] });
    expect(await storage.countResumable('session-idx', 'cv')).toBe(1);

    // Si volviera a escanear metadata.json desde disco, el conteo caería a 0 tras borrarlo externamente.
    await rm(join(root, 'resumable', preExistingId, 'metadata.json'));
    expect(await storage.countResumable('session-idx', 'cv')).toBe(1);
  });

  it('enforces maxTotalResumableBytes on beginResumable and frees quota on finishResumable or cleanup', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-quota-'));
    const storage = new TemporaryFileStorage({
      rootDir: root,
      maxBytes: 20,
      maxTotalResumableBytes: 20,
      allowedMimeTypes: ['application/pdf'],
    });

    const first = await storage.beginResumable('session-q', 'cv', {
      originalName: 'uno.pdf', mimeType: 'application/pdf', size: 12,
    });

    await expect(storage.beginResumable('session-q2', 'cv', {
      originalName: 'dos.pdf', mimeType: 'application/pdf', size: 10,
    })).rejects.toMatchObject({ code: 'STORAGE_LIMIT_EXCEEDED' });

    // Completa la primera carga y verifica que se libere el cupo.
    await storage.appendResumable(first.uploadId, 'session-q', 0, Buffer.from('%PDF-1234567'));
    await storage.finishResumable(first.uploadId, 'session-q');

    const concurrent = await Promise.allSettled([
      storage.beginResumable('session-c1', 'cv', { originalName: 'c1.pdf', mimeType: 'application/pdf', size: 12 }),
      storage.beginResumable('session-c2', 'cv', { originalName: 'c2.pdf', mimeType: 'application/pdf', size: 12 }),
    ]);
    const fulfilled = concurrent.filter((r): r is PromiseFulfilledResult<{ uploadId: string; offset: number }> => r.status === 'fulfilled');
    const rejected = concurrent.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(FileStorageError);
    expect((rejected[0]!.reason as FileStorageError).code).toBe('STORAGE_LIMIT_EXCEEDED');

    // Descarta por check fallido en finishResumable y libera el cupo.
    const winnerId = fulfilled[0]!.value.uploadId;
    const ownerSession = await storage.getResumableState(winnerId, 'session-c1').then(() => 'session-c1').catch(() => 'session-c2');
    await storage.appendResumable(winnerId, ownerSession, 0, Buffer.from('%PDF-1234567'));
    await expect(storage.finishResumable(winnerId, ownerSession, async () => {
      throw new Error('rechazado');
    })).rejects.toThrow('rechazado');

    const third = await storage.beginResumable('session-q3', 'cv', {
      originalName: 'tres.pdf', mimeType: 'application/pdf', size: 12,
    });
    expect(await storage.countResumable('session-q3', 'cv')).toBe(1);

    // Cleanup vencido libera el cupo en el índice hidratado.
    await storage.cleanup(Date.now() + 60 * 60 * 1000);
    expect(await storage.countResumable('session-q3', 'cv')).toBe(0);
    await expect(storage.beginResumable('session-q4', 'cv', {
      originalName: 'cuatro.pdf', mimeType: 'application/pdf', size: 12,
    })).resolves.toMatchObject({ offset: 0 });
    void third;
  });

  it('returns updated { offset, size } in getResumableState and throws NOT_FOUND for missing or foreign uploads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-state-'));
    const storage = new TemporaryFileStorage({ rootDir: root, maxBytes: 1024, allowedMimeTypes: ['application/pdf'] });

    const { uploadId } = await storage.beginResumable('session-owner', 'cv', {
      originalName: 'cv.pdf', mimeType: 'application/pdf', size: 15,
    });
    expect(await storage.getResumableState(uploadId, 'session-owner')).toEqual({ offset: 0, size: 15 });

    await storage.appendResumable(uploadId, 'session-owner', 0, Buffer.from('%PDF-'));
    expect(await storage.getResumableState(uploadId, 'session-owner')).toEqual({ offset: 5, size: 15 });

    await expect(storage.getResumableState(uploadId, 'session-other')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storage.getResumableState('a'.repeat(32), 'session-owner')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storage.getResumableState('invalid-id', 'session-owner')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rolls back the resumable quota reservation if beginResumable fails on disk', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-rollback-'));
    const storage = new TemporaryFileStorage({
      rootDir: root,
      maxBytes: 20,
      maxTotalResumableBytes: 20,
      allowedMimeTypes: ['application/pdf'],
    });
    // Hidrata el índice y bloquea la creación de `resumable/` con un archivo regular para forzar error de disco.
    expect(await storage.countResumable('session-rb', 'cv')).toBe(0);
    await writeFile(join(root, 'resumable'), 'not-a-directory');

    await expect(storage.beginResumable('session-rb', 'cv', {
      originalName: 'cv.pdf', mimeType: 'application/pdf', size: 20,
    })).rejects.toThrow();

    await rm(join(root, 'resumable'));
    await expect(storage.beginResumable('session-rb', 'cv', {
      originalName: 'cv.pdf', mimeType: 'application/pdf', size: 20,
    })).resolves.toMatchObject({ offset: 0 });
  });

  it('ignores malformed metadata sizes during index hydration and keeps cleanup consistent with concurrent index hydration', async () => {
    const root = await mkdtemp(join(tmpdir(), 'flacso-upload-race-'));
    const expiredId = 'c'.repeat(32);
    const malformedId = 'd'.repeat(32);
    await mkdir(join(root, 'resumable', expiredId), { recursive: true });
    await writeFile(
      join(root, 'resumable', expiredId, 'metadata.json'),
      JSON.stringify({
        sessionId: 'session-exp',
        fieldKey: 'cv',
        originalName: 'exp.pdf',
        mimeType: 'application/pdf',
        size: 18,
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
      }),
    );
    await mkdir(join(root, 'resumable', malformedId), { recursive: true });
    await writeFile(
      join(root, 'resumable', malformedId, 'metadata.json'),
      JSON.stringify({
        sessionId: 'session-bad',
        fieldKey: 'cv',
        size: 'NaN',
        createdAt: new Date().toISOString(),
      }),
    );

    const storage = new TemporaryFileStorage({
      rootDir: root,
      maxBytes: 20,
      maxTotalResumableBytes: 20,
      ttlMs: 30 * 60 * 1000,
      allowedMimeTypes: ['application/pdf'],
    });

    await Promise.all([
      storage.cleanup(Date.now()),
      storage.countResumable('session-exp', 'cv'),
    ]);

    expect(await storage.countResumable('session-exp', 'cv')).toBe(0);
    await expect(storage.beginResumable('session-fresh', 'cv', {
      originalName: 'fresh.pdf', mimeType: 'application/pdf', size: 20,
    })).resolves.toMatchObject({ offset: 0 });
  });
});

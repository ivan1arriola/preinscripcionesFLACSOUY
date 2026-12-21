import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKyselyDb, type KyselyDb } from '../infrastructure/database/kysely.js';
import { runMigrations } from '../infrastructure/database/migrate.js';
import { MAX_NOTIFY_ATTEMPTS, MauticEnrollmentNotifyDispatcher } from './mautic-enrollment-notify-dispatcher.js';

const dbUrl = process.env.PREINSCRIPTIONS_TEST_DATABASE_URL;
const integrationDescribe = dbUrl ? describe : describe.skip;

integrationDescribe('MauticEnrollmentNotifyDispatcher (Integración)', () => {
  let db: KyselyDb;
  const submissionId = `sub_enroll_${Date.now()}`;

  beforeAll(async () => {
    db = createKyselyDb(dbUrl);
    await runMigrations(db);
    await db.insertInto('targets')
      .values({ id: 'target-enroll-test', kind: 'course', title: 'Curso', config_revision: 'rev-1', updated_at: new Date() })
      .onConflict((oc) => oc.column('id').doNothing()).execute();
    await db.insertInto('submissions')
      .values({ id: submissionId, target_id: 'target-enroll-test', config_revision: 'rev-1', submitted_at: new Date() })
      .execute();
  }, 30000);

  afterAll(async () => {
    // Las dos colas se borran en cascada.
    await db?.deleteFrom('submissions').where('id', '=', submissionId).execute();
    await db?.destroy();
  });

  const past = new Date(Date.now() - 60_000);

  beforeEach(async () => {
    await db.deleteFrom('mautic_contact_sync').where('submission_id', '=', submissionId).execute();
    await db.deleteFrom('mautic_enrollment_notify').where('submission_id', '=', submissionId).execute();
  });

  async function enqueue(attemptCount = 0) {
    await db.insertInto('mautic_enrollment_notify').values({
      id: `evt-${submissionId}`, submission_id: submissionId,
      payload_json: JSON.stringify({ email: 'valeria@example.com', offerWpId: 24162 }),
      status: 'pending', attempt_count: attemptCount, available_at: past,
      locked_until: null, locked_by: null, last_error: null, notified_at: null,
    }).execute();
  }

  function dispatcher(httpStatus: number) {
    const send = vi.fn(async () => httpStatus);
    const onPermanentFailure = vi.fn(async () => {});
    return {
      send, onPermanentFailure,
      run: () => new MauticEnrollmentNotifyDispatcher(db, {
        getWebhook: async () => ({ url: 'https://envios.example.com', secret: 's'.repeat(32) }), send, onPermanentFailure,
      }).runBatch(),
    };
  }

  const row = () => db.selectFrom('mautic_enrollment_notify').selectAll()
    .where('submission_id', '=', submissionId).executeTakeFirstOrThrow();

  it.each(['pending', 'processing'] as const)('waits without spending attempts while the contact sync is %s', async (status) => {
    await enqueue();
    await db.insertInto('mautic_contact_sync').values({
      id: `mcs_${submissionId}`, submission_id: submissionId, payload_json: '{}', status, attempt_count: 1,
      available_at: past, locked_until: null, locked_by: null, last_error: null, mautic_contact_id: null, synced_at: null,
    }).execute();
    const { run } = dispatcher(200);

    await run();
    expect(await row()).toMatchObject({ status: 'pending', attempt_count: 0 });

    await db.updateTable('mautic_contact_sync').set({ status: 'synced' }).where('submission_id', '=', submissionId).execute();
    await run();
    expect((await row()).status).toBe('notified');
  });

  it.each([
    [409, 0],
    [502, 1],
  ])('after the last attempt, HTTP %i raises %i alerts', async (httpStatus, alerts) => {
    await enqueue(MAX_NOTIFY_ATTEMPTS - 1);
    const { run, onPermanentFailure } = dispatcher(httpStatus);
    await run();
    expect(await row()).toMatchObject({ status: 'failed', last_error: `mautic_http_${httpStatus}` });
    expect(onPermanentFailure).toHaveBeenCalledTimes(alerts);
  });

  it('alerts a final 409 when the contact sync succeeded', async () => {
    await enqueue(MAX_NOTIFY_ATTEMPTS - 1);
    await db.insertInto('mautic_contact_sync').values({
      id: `mcs_${submissionId}`, submission_id: submissionId, payload_json: '{}', status: 'synced', attempt_count: 1,
      available_at: past, locked_until: null, locked_by: null, last_error: null, mautic_contact_id: 7, synced_at: past,
    }).execute();
    const { run, onPermanentFailure } = dispatcher(409);
    await run();
    expect((await row()).status).toBe('failed');
    expect(onPermanentFailure).toHaveBeenCalledTimes(1);
  });
});

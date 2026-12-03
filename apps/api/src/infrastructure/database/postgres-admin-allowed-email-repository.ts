import type {
  AdminAllowedEmailRecord,
  AdminAllowedEmailRepository,
} from '../../ports/admin-allowed-email-repository.js';
import type { KyselyDb } from './kysely.js';

export class PostgresAdminAllowedEmailRepository implements AdminAllowedEmailRepository {
  constructor(private readonly db: KyselyDb) {}

  async list(): Promise<AdminAllowedEmailRecord[]> {
    const rows = await this.db
      .selectFrom('admin_allowed_emails')
      .selectAll()
      .orderBy('added_at', 'asc')
      .orderBy('email', 'asc')
      .execute();

    return rows.map((row) => ({
      email: row.email,
      addedBy: row.added_by,
      addedAt: new Date(row.added_at),
    }));
  }

  async has(email: string): Promise<boolean> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      return false;
    }

    const row = await this.db
      .selectFrom('admin_allowed_emails')
      .select('email')
      .where('email', '=', normalized)
      .executeTakeFirst();

    return Boolean(row);
  }

  async add(email: string, addedBy: string): Promise<AdminAllowedEmailRecord> {
    const normalized = email.trim().toLowerCase();
    const normalizedAddedBy = addedBy.trim().toLowerCase();
    if (!normalized || !normalizedAddedBy) {
      throw new Error('El correo y el actor son obligatorios.');
    }

    const row = await this.db
      .insertInto('admin_allowed_emails')
      .values({
        email: normalized,
        added_by: normalizedAddedBy,
      })
      .returningAll()
      .executeTakeFirstOrThrow();

    return {
      email: row.email,
      addedBy: row.added_by,
      addedAt: new Date(row.added_at),
    };
  }

  async removeAndRevokeSessions(email: string): Promise<{ removed: boolean; revokedSessions: number }> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      return { removed: false, revokedSessions: 0 };
    }

    return this.db.transaction().execute(async (trx) => {
      const deletedAllowed = await trx
        .deleteFrom('admin_allowed_emails')
        .where('email', '=', normalized)
        .execute();
      const deletedSessions = await trx
        .deleteFrom('admin_sessions')
        .where('email', '=', normalized)
        .execute();

      return {
        removed: Number(deletedAllowed[0]?.numDeletedRows ?? 0n) > 0,
        revokedSessions: Number(deletedSessions[0]?.numDeletedRows ?? 0n),
      };
    });
  }
}

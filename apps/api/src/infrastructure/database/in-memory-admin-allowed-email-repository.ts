import type { AdminSessionStore } from '../../application/admin-session.js';
import type {
  AdminAllowedEmailRecord,
  AdminAllowedEmailRepository,
} from '../../ports/admin-allowed-email-repository.js';

export class InMemoryAdminAllowedEmailRepository implements AdminAllowedEmailRepository {
  private readonly records = new Map<string, AdminAllowedEmailRecord>();

  constructor(private readonly sessionStore?: AdminSessionStore) {}

  async list(): Promise<AdminAllowedEmailRecord[]> {
    return [...this.records.values()]
      .sort((a, b) => a.addedAt.getTime() - b.addedAt.getTime() || a.email.localeCompare(b.email))
      .map((record) => ({
        email: record.email,
        addedBy: record.addedBy,
        addedAt: new Date(record.addedAt),
      }));
  }

  async has(email: string): Promise<boolean> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      return false;
    }
    return this.records.has(normalized);
  }

  async add(email: string, addedBy: string): Promise<AdminAllowedEmailRecord> {
    const normalized = email.trim().toLowerCase();
    const normalizedAddedBy = addedBy.trim().toLowerCase();
    if (!normalized || !normalizedAddedBy) {
      throw new Error('El correo y el actor son obligatorios.');
    }

    if (this.records.has(normalized)) {
      const error = new Error(`duplicate key value violates unique constraint (${normalized})`);
      (error as Error & { code?: string }).code = '23505';
      throw error;
    }

    const record: AdminAllowedEmailRecord = {
      email: normalized,
      addedBy: normalizedAddedBy,
      addedAt: new Date(),
    };
    this.records.set(normalized, record);

    return {
      email: record.email,
      addedBy: record.addedBy,
      addedAt: new Date(record.addedAt),
    };
  }

  async removeAndRevokeSessions(email: string): Promise<{ removed: boolean; revokedSessions: number }> {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      return { removed: false, revokedSessions: 0 };
    }

    const removed = this.records.delete(normalized);
    const revokedSessions = (await this.sessionStore?.deleteSessionsByEmail?.(normalized)) ?? 0;

    return { removed, revokedSessions };
  }
}

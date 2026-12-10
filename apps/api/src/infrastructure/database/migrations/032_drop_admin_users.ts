// @migration-contraction
import { Kysely, sql } from 'kysely';

/**
 * E5.4: Retiro definitivo de la tabla heredada `admin_users`.
 * La autorización usa entorno ∪ `admin_allowed_emails`; ningún módulo lee ni escribe `admin_users`.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS admin_users`.execute(db);
}

export async function down(): Promise<void> {
  // Contracción irreversible: la tabla heredada no se recrea.
}

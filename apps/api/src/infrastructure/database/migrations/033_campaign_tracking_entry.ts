import { Kysely, sql } from 'kysely';

/** Suma página de entrada, referente y fbc al seguimiento de campañas. */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE campaign_tracking ADD COLUMN IF NOT EXISTS landing_url text, ADD COLUMN IF NOT EXISTS referrer text, ADD COLUMN IF NOT EXISTS fbc text`.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE campaign_tracking DROP COLUMN IF EXISTS landing_url, DROP COLUMN IF EXISTS referrer, DROP COLUMN IF EXISTS fbc`.execute(db);
}

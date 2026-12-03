import { Kysely, sql } from 'kysely';

export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('admin_allowed_emails')
    .ifNotExists()
    .addColumn('email', 'varchar(255)', (col) => col.primaryKey())
    .addColumn('added_by', 'varchar(255)', (col) => col.notNull())
    .addColumn('added_at', 'timestamp', (col) => col.defaultTo(sql`CURRENT_TIMESTAMP`).notNull())
    .addCheckConstraint('chk_admin_allowed_emails_lowercase', sql`email = lower(email)`)
    .execute();

  await db.schema
    .createIndex('idx_admin_sessions_email')
    .on('admin_sessions')
    .column('email')
    .ifNotExists()
    .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropIndex('idx_admin_sessions_email').ifExists().execute();
  await db.schema.dropTable('admin_allowed_emails').ifExists().execute();
}

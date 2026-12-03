import { afterEach, describe, expect, it } from 'vitest';
import { Kysely } from 'kysely';
import { createKyselyDb } from './kysely.js';

describe('createKyselyDb', () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  afterEach(() => {
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  it('throws when neither connectionString nor DATABASE_URL is defined', () => {
    delete process.env.DATABASE_URL;
    expect(() => createKyselyDb()).toThrow('DATABASE_URL es obligatoria para conectar con PostgreSQL.');
  });

  it('throws when connectionString or DATABASE_URL is only whitespace', () => {
    delete process.env.DATABASE_URL;
    expect(() => createKyselyDb('   ')).toThrow('DATABASE_URL es obligatoria para conectar con PostgreSQL.');

    process.env.DATABASE_URL = '   \t\n  ';
    expect(() => createKyselyDb()).toThrow('DATABASE_URL es obligatoria para conectar con PostgreSQL.');
  });

  it('creates a Kysely instance from an explicit connectionString', async () => {
    delete process.env.DATABASE_URL;
    const db = createKyselyDb('postgres://user:pass@127.0.0.1:5432/db');
    try {
      expect(db).toBeInstanceOf(Kysely);
    } finally {
      await db.destroy();
    }
  });

  it('creates a Kysely instance from process.env.DATABASE_URL', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@127.0.0.1:5432/db';
    const db = createKyselyDb();
    try {
      expect(db).toBeInstanceOf(Kysely);
    } finally {
      await db.destroy();
    }
  });
});

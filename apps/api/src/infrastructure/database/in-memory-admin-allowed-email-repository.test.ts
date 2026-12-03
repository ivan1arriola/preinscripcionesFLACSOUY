import { describe, expect, it } from 'vitest';
import { InMemoryAdminAllowedEmailRepository } from './in-memory-admin-allowed-email-repository.js';
import { MemoryAdminSessionStore } from '../../application/admin-session.js';
import { TEST_ADMIN_EMAIL } from '../fixtures/test-emails.js';

describe('InMemoryAdminAllowedEmailRepository', () => {
  it('normalizes, lists ordered by addedAt then email, and rejects duplicates with code 23505', async () => {
    const repo = new InMemoryAdminAllowedEmailRepository();

    const first = await repo.add(` ${TEST_ADMIN_EMAIL.toUpperCase()} `, '  Bootstrap@Example.Test ');
    expect(first.email).toBe(TEST_ADMIN_EMAIL);
    expect(first.addedBy).toBe('bootstrap@example.test');
    expect(first.addedAt).toBeInstanceOf(Date);

    await repo.add('second@example.test', TEST_ADMIN_EMAIL);

    expect(await repo.has(` ${TEST_ADMIN_EMAIL.toUpperCase()} `)).toBe(true);
    expect(await repo.has('')).toBe(false);
    expect(await repo.has('missing@example.test')).toBe(false);

    const listed = await repo.list();
    expect(listed.map((r) => r.email)).toEqual([TEST_ADMIN_EMAIL, 'second@example.test']);

    await expect(repo.add(TEST_ADMIN_EMAIL.toUpperCase(), 'other@example.test')).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('removes allowed email and revokes only that email sessions via sessionStore', async () => {
    const store = new MemoryAdminSessionStore();
    const repo = new InMemoryAdminAllowedEmailRepository(store);
    await repo.add(TEST_ADMIN_EMAIL, 'owner@example.test');
    await repo.add('other@example.test', 'owner@example.test');

    const s1 = await store.createSession({
      id: 'a1',
      googleSubject: 'sub1',
      email: TEST_ADMIN_EMAIL,
      name: 'Admin 1',
      role: 'admin',
      createdAt: new Date(),
    });
    const s2 = await store.createSession({
      id: 'a2',
      googleSubject: 'sub2',
      email: 'other@example.test',
      name: 'Other',
      role: 'admin',
      createdAt: new Date(),
    });

    const result = await repo.removeAndRevokeSessions(` ${TEST_ADMIN_EMAIL.toUpperCase()} `);
    expect(result).toEqual({ removed: true, revokedSessions: 1 });
    expect(await repo.has(TEST_ADMIN_EMAIL)).toBe(false);
    expect(await store.getSession(s1.id)).toBeNull();
    expect(await store.getSession(s2.id)).not.toBeNull();
    expect(await repo.removeAndRevokeSessions('')).toEqual({ removed: false, revokedSessions: 0 });
  });

  it('rejects empty or whitespace-only email or addedBy before inserting', async () => {
    const repo = new InMemoryAdminAllowedEmailRepository();

    await expect(repo.add('', 'owner@example.test')).rejects.toThrow('El correo y el actor son obligatorios.');
    await expect(repo.add('   ', 'owner@example.test')).rejects.toThrow('El correo y el actor son obligatorios.');
    await expect(repo.add(TEST_ADMIN_EMAIL, '')).rejects.toThrow('El correo y el actor son obligatorios.');
    await expect(repo.add(TEST_ADMIN_EMAIL, '   ')).rejects.toThrow('El correo y el actor son obligatorios.');

    expect(await repo.list()).toEqual([]);
  });
});

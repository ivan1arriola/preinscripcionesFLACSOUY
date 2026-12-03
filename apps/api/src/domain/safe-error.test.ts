import { describe, it, expect } from 'vitest';
import { redactSecrets, sanitizeSafeError } from './safe-error.js';

describe('redactSecrets', () => {
  it('redacts query parameter and plaintext key-value secrets without altering keys', () => {
    const queryRaw =
      'GET https://api.example.test/hook?key=k1&token=t2&secret=s3&password=p4&access_token=at5&ok=1';
    expect(redactSecrets(queryRaw)).toBe(
      'GET https://api.example.test/hook?key=***&token=***&secret=***&password=***&access_token=***&ok=1',
    );
    expect(redactSecrets('Token mismatch secret=abc123')).toBe('Token mismatch secret=***');
    expect(redactSecrets('password=xyz;token=t1,key=k2')).toBe('password=***;token=***,key=***');
  });

  it('redacts Bearer tokens case-insensitively including Base64 characters', () => {
    expect(redactSecrets('Authorization: Bearer abc.DEF_123-xyz failed')).toBe(
      'Authorization: Bearer *** failed',
    );
    expect(redactSecrets('bearer token+999/abc==')).toBe('Bearer ***');
  });

  it('redacts Telegram /bot<id>:<token> paths', () => {
    expect(redactSecrets('POST https://api.telegram.org/bot123456:ABC_def-123/sendMessage')).toBe(
      'POST https://api.telegram.org/bot[REDACTED_TOKEN]/sendMessage',
    );
  });

  it('redacts literal extraTokens containing regex metacharacters without throwing SyntaxError', () => {
    const metacharToken = '123:a+b*(c)?[d]';
    const raw = `Error calling /bot${metacharToken}/getMe with ${metacharToken}`;
    expect(() => redactSecrets(raw, [metacharToken, ''])).not.toThrow();
    expect(redactSecrets(raw, [metacharToken, ''])).toBe(
      'Error calling /bot[REDACTED_TOKEN]/getMe with [REDACTED_TOKEN]',
    );
  });
});

describe('sanitizeSafeError', () => {
  it('normalizes newlines and tabs and redacts secrets', () => {
    const err = new Error('Falló\n\tAuthorization: Bearer secret.token-1\r\n?token=xyz');
    expect(sanitizeSafeError(err)).toBe('Falló Authorization: Bearer *** ?token=***');
  });

  it('truncates to default 500 chars and supports custom maxLength', () => {
    const longErr = new Error('x'.repeat(600));
    const defaultSanitized = sanitizeSafeError(longErr);
    expect(defaultSanitized).toHaveLength(500);
    expect(defaultSanitized.endsWith('...')).toBe(true);

    const customSanitized = sanitizeSafeError('abcdef123456', 'fallback', { maxLength: 8 });
    expect(customSanitized).toBe('abcde...');
  });

  it('returns fallback for empty errors, whitespace-only messages, or nullish values', () => {
    expect(sanitizeSafeError(null, 'Fallo genérico')).toBe('Fallo genérico');
    expect(sanitizeSafeError(undefined, 'Fallo genérico')).toBe('Fallo genérico');
    expect(sanitizeSafeError(new Error(''), 'Fallo genérico')).toBe('Fallo genérico');
    expect(sanitizeSafeError('  \n\t  ', 'Fallo genérico')).toBe('Fallo genérico');
  });
});

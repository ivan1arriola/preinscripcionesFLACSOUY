import { describe, it, expect } from 'vitest';
import { EMAIL_REGEX, isValidEmail } from './email-validation.js';

describe('email-validation', () => {
  it('accepts valid email addresses', () => {
    expect(isValidEmail('persona@example.test')).toBe(true);
    expect(isValidEmail('nombre.apellido+tag@sub.example.test')).toBe(true);
    expect(EMAIL_REGEX.test('admin@example.test')).toBe(true);
  });

  it('rejects invalid email addresses', () => {
    const invalid = [
      '',
      'sin-arroba',
      '@dominio.test',
      'persona@',
      'persona@dominio',
      'con espacio@example.test',
      'dos@@example.test',
    ];
    for (const value of invalid) {
      expect(isValidEmail(value)).toBe(false);
    }
  });
});

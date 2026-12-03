export interface SanitizeSafeErrorOptions {
  maxLength?: number;
  extraTokens?: string[];
}

export function redactSecrets(raw: string, extraTokens?: string[]): string {
  let sanitized = raw;

  // Reemplazo literal: los tokens pueden contener metacaracteres de RegExp.
  if (extraTokens) {
    for (const token of extraTokens) {
      if (token.length > 0) {
        sanitized = sanitized.split(token).join('[REDACTED_TOKEN]');
      }
    }
  }

  sanitized = sanitized
    .replace(/\/bot[0-9]+:[a-zA-Z0-9_\-]+/g, '/bot[REDACTED_TOKEN]')
    .replace(/(^|[\s?&;,])((?:key|token|secret|password|access_token)=)[^&\s;,]+/gi, '$1$2***')
    .replace(/Bearer\s+[a-zA-Z0-9_\-\.+/=]+/gi, 'Bearer ***');

  return sanitized;
}

export function sanitizeSafeError(
  err: unknown,
  fallback = 'Error de procesamiento técnico.',
  options?: SanitizeSafeErrorOptions,
): string {
  const rawMessage = err instanceof Error
    ? err.message
    : typeof err === 'string'
      ? err
      : err
        ? String(err)
        : '';

  if (!rawMessage) {
    return fallback;
  }

  const normalized = rawMessage.replace(/[\r\n\t]+/g, ' ');
  const clean = redactSecrets(normalized, options?.extraTokens).trim();
  if (!clean) {
    return fallback;
  }

  const maxLength = options?.maxLength ?? 500;
  if (clean.length <= maxLength) {
    return clean;
  }

  return maxLength > 3 ? `${clean.slice(0, maxLength - 3)}...` : clean.slice(0, maxLength);
}

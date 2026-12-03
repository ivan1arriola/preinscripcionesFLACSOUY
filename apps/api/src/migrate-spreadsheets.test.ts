import { describe, it, expect } from 'vitest';
import { parseSpreadsheetMigrationArgs } from './migrate-spreadsheets.js';

describe('parseSpreadsheetMigrationArgs', () => {
  it('returns default options when argv is empty', () => {
    expect(parseSpreadsheetMigrationArgs([])).toEqual({
      dryRun: false,
      targetId: undefined,
      throttleMs: 1500,
      help: false,
    });
  });

  it('parses long and short boolean flags, target, throttle and delay aliases', () => {
    expect(parseSpreadsheetMigrationArgs(['--dry-run', '--target=oferta-1', '--throttle=250'])).toEqual({
      dryRun: true,
      targetId: 'oferta-1',
      throttleMs: 250,
      help: false,
    });

    expect(parseSpreadsheetMigrationArgs(['-d', '-h', '--target', 'oferta-2', '--delay=500'])).toEqual({
      dryRun: true,
      targetId: 'oferta-2',
      throttleMs: 500,
      help: true,
    });
  });

  it('rejects unknown flags strictly', () => {
    expect(() => parseSpreadsheetMigrationArgs(['--unknown-flag'])).toThrow();
  });
});

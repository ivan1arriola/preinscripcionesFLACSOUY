import { describe, it, expect } from 'vitest';
import { parseSweepOnceArgs } from './sweep-once.js';

describe('parseSweepOnceArgs', () => {
  it('defaults dryRun to false when no flags are provided', () => {
    expect(parseSweepOnceArgs([])).toEqual({ dryRun: false });
  });

  it('parses --dry-run flag', () => {
    expect(parseSweepOnceArgs(['--dry-run'])).toEqual({ dryRun: true });
  });

  it('rejects unknown flags strictly', () => {
    expect(() => parseSweepOnceArgs(['--unexpected'])).toThrow();
  });
});

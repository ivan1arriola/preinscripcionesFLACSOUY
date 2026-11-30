import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findTestPolicyViolations } from './check-test-integrity.mjs';
import { inspectAddedLines } from './check-diff-policy.mjs';
import { inspectDependencyAudit } from './check-dependency-audit.mjs';

describe('check-test-integrity', () => {
  it('rejects focused tests and unconditional skips', () => {
    const source = [
      "test.only('focused', () => {});",
      "describe.skip('whole suite', () => {});",
      "it.skip('one test', () => {});",
      "fit('focused alias', () => {});",
      "test.todo('unfinished');",
      "describe.each([1]).only('focused matrix', () => {});",
    ].join('\n');

    const findings = findTestPolicyViolations(source);
    assert.equal(findings.length, 6);
    assert.ok(findings.every((finding) => finding.rule === 'focused-or-skipped-test'));
  });

  it('allows conditional skips with an explicit reason and platform guards', () => {
    const source = [
      "test.skip(!databaseUrl, 'Requiere PostgreSQL 16 disponible.');",
      "it.skipIf(process.platform === 'win32')('usa rename atómico en Linux', () => {});",
      "test.runIf(process.platform === 'linux')('flujo Linux', () => {});",
    ].join('\n');

    assert.deepEqual(findTestPolicyViolations(source), []);
  });

  it('rejects a constant-true conditional skip', () => {
    const findings = findTestPolicyViolations("it.skipIf(true)('never runs', () => {});");
    assert.equal(findings.length, 1);
    assert.equal(findings[0].rule, 'focused-or-skipped-test');
  });
});

describe('check-diff-policy', () => {
  it('rejects unsafe casts, type suppressions and unsafe runtime sinks in added lines', () => {
    const doubleCast = ['value as unknown', ' as Result'].join('');
    const tsIgnore = ['// @ts', 'ignore'].join('-');
    const dangerousHtml = ['dangerouslySet', 'InnerHTML'].join('');
    const dynamicConstructor = ['new', 'Function'].join(' ');
    const debugStatement = ['debug', 'ger;'].join('');
    const rawHtmlProperty = ['inner', 'HTML'].join('');
    const explicitAny = ['value as ', 'any'].join('');
    const tsNoCheck = ['// @ts', 'nocheck'].join('-');
    const lintDisable = ['// eslint', '-disable'].join('');
    const dynamicEval = ['eval', '('].join('');
    const documentWrite = ['document.write', '('].join('');
    const diff = [
      'diff --git a/apps/api/src/example.ts b/apps/api/src/example.ts',
      '--- a/apps/api/src/example.ts',
      '+++ b/apps/api/src/example.ts',
      '@@ -1,0 +1,11 @@',
      '+const value = ' + doubleCast + ';',
      '+' + tsIgnore,
      '+const run = ' + dynamicConstructor + '(source);',
      '+const node = { ' + dangerousHtml + ': value };',
      '+element.' + rawHtmlProperty + ' = html;',
      '+' + debugStatement,
      '+const unsafe = ' + explicitAny + ';',
      '+' + tsNoCheck,
      '+' + lintDisable,
      '+const result = ' + dynamicEval + 'source);',
      '+' + documentWrite + 'markup);',
    ].join('\n');

    const findings = inspectAddedLines(diff);
    assert.deepEqual(findings.map((finding) => finding.rule), [
      'unsafe-double-cast',
      'ts-ignore',
      'dynamic-function',
      'dangerous-html',
      'raw-html-sink',
      'debug-statement',
      'explicit-any',
      'ts-nocheck',
      'lint-disable',
      'dynamic-eval',
      'document-write',
    ]);
  });

  it('does not flag safe narrowing, unknown inputs or deleted legacy lines', () => {
    const diff = [
      'diff --git a/apps/api/src/example.ts b/apps/api/src/example.ts',
      '--- a/apps/api/src/example.ts',
      '+++ b/apps/api/src/example.ts',
      '@@ -1,2 +1,2 @@',
      '-const value = old as ' + 'any;',
      '+const value: unknown = input;',
      ' const narrowed = typeof value === "string" ? value : "";',
    ].join('\n');

    assert.deepEqual(inspectAddedLines(diff), []);
  });

  it('does not apply TypeScript rules to documentation', () => {
    const diff = [
      'diff --git a/docs/example.md b/docs/example.md',
      '--- a/docs/example.md',
      '+++ b/docs/example.md',
      '@@ -0,0 +1 @@',
      '+Avoid chained type assertions in application code.',
    ].join('\n');

    assert.deepEqual(inspectAddedLines(diff), []);
  });
});


describe('check-dependency-audit', () => {
  it('allows known advisories and blocks new moderate-or-higher advisories', () => {
    const baseline = {
      advisories: [{ id: 'GHSA-old-1234-abcd', package: 'kysely', severity: 'high' }],
    };
    const report = {
      advisories: {
        known: {
          github_advisory_id: 'GHSA-old-1234-abcd',
          module_name: 'kysely',
          severity: 'high',
        },
        introduced: {
          github_advisory_id: 'GHSA-new-1234-abcd',
          module_name: 'new-package',
          severity: 'moderate',
          title: 'New vulnerability',
        },
        low: {
          github_advisory_id: 'GHSA-low-1234-abcd',
          module_name: 'low-package',
          severity: 'low',
        },
      },
    };

    const result = inspectDependencyAudit(report, baseline);
    assert.equal(result.currentCount, 3);
    assert.deepEqual(result.counts, { low: 1, moderate: 1, high: 1, critical: 0 });
    assert.deepEqual(result.newFindings.map((finding) => finding.id), ['GHSA-new-1234-abcd']);
  });

  it('fails closed when the report or baseline is malformed', () => {
    assert.throws(() => inspectDependencyAudit({}, { advisories: [] }));
    assert.throws(() => inspectDependencyAudit({ advisories: {} }, {}));
  });

  it('blocks a severity escalation for an already known advisory', () => {
    const result = inspectDependencyAudit(
      {
        advisories: {
          known: {
            github_advisory_id: 'GHSA-old-1234-abcd',
            module_name: 'kysely',
            severity: 'critical',
          },
        },
      },
      { advisories: [{ id: 'GHSA-old-1234-abcd', package: 'kysely', severity: 'high' }] }
    );

    assert.equal(result.newFindings.length, 1);
    assert.equal(result.newFindings[0].reason, 'severity increased from high');
  });
});

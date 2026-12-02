import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect, cyclicEdges, regressions, violatesLayer } from './check-quality-ratchet.mjs';
import { validateVitest, validatePlaywright, validateCoverage } from './check-test-report.mjs';

test('detecta afirmaciones no nulas, aliases y acceso por índice', () => {
  const { metrics } = inspect('apps/api/src/example.test.ts', "import { it as spec } from 'vitest'; spec['skipIf'](flag)('caso', () => {}); const x = value!;");
  assert.equal(metrics.get('non-null-assertion'), 1);
  assert.equal(metrics.get('test-modifier:skipIf'), 1);
  assert.equal(inspect('apps/api/src/example.ts', 'const message = "value!";').metrics.has('non-null-assertion'), false);
});
test('la deuda puede disminuir pero no aumentar', () => {
  assert.deepEqual(regressions(new Map([['rule', 2]]), new Map([['rule', 1]])), []);
  assert.deepEqual(regressions(new Map([['rule', 2]]), new Map([['rule', 3]])), ['rule: 2 -> 3']);
});
test('controla capas y dependencias entre paquetes', () => {
  const from = 'apps/api/src/domain/example.ts', to = 'apps/api/src/infrastructure/database/example.ts';
  assert.equal(violatesLayer(from, to), true);
  assert.equal(violatesLayer(to, from), false);
  assert.equal(violatesLayer(from, 'apps/web/src/example.ts'), true);
  const result = inspect(from, "import { x } from '../infrastructure/database/example.js';", new Set([from, to]));
  assert.equal(result.metrics.get('layer:' + to), 1);
  assert.equal(result.imports.has(to), true);
});
test('detecta ciclos transitivos', () => {
  assert.equal(cyclicEdges(new Map([['a', new Set(['b'])], ['b', new Set(['c'])], ['c', new Set(['a'])]])).size, 3);
  assert.equal(cyclicEdges(new Map([['a', new Set(['b'])], ['b', new Set()]])).size, 0);
});
test('detecta funciones complejas y extensas', () => {
  const text = 'function example(x: boolean) {\n' + 'if (x) x = false;\n'.repeat(90) + '}';
  const { metrics } = inspect('apps/api/src/example.ts', text);
  assert.ok(metrics.get('complexity-over-15') > 0);
  assert.ok(metrics.get('function-lines-over-80') > 0);
});
const successful = () => ({
  numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0, success: true,
  testResults: [{ name: '/tmp/example.test.ts', assertionResults: [{ status: 'passed' }] }],
});
test('Vitest rechaza ejecuciones vacías, omitidas e inconsistentes', () => {
  assert.equal(validateVitest(successful(), ['example.test.ts']), 1);
  assert.throws(() => validateVitest({ ...successful(), numTotalTests: 0 }));
  assert.throws(() => validateVitest({ ...successful(), numPendingTests: 1 }));
  assert.throws(() => validateVitest({ ...successful(), numPassedTests: 2, numTotalTests: 2 }));
  assert.throws(() => validateVitest(successful(), ['missing.test.ts']));
});
test('Playwright rechaza omisiones, ejecuciones vacías e inestabilidad', () => {
  const stats = { expected: 2, unexpected: 0, skipped: 0, flaky: 0 };
  assert.equal(validatePlaywright({ stats, errors: [] }), 2);
  assert.throws(() => validatePlaywright({ stats: { ...stats, skipped: 1 } }));
  assert.throws(() => validatePlaywright({ stats: { ...stats, expected: 0 } }));
  assert.throws(() => validatePlaywright({ stats: { ...stats, flaky: 1 } }));
});
test('cobertura requiere métricas reales y conserva mínimos', () => {
  assert.doesNotThrow(() => validateCoverage({ total: { lines: { pct: 80, total: 10 } } }, { lines: 80 }));
  assert.throws(() => validateCoverage({ total: { lines: { pct: 79, total: 10 } } }, { lines: 80 }));
  assert.throws(() => validateCoverage({ total: { lines: { pct: 100, total: 0 } } }, { lines: 80 }));
  assert.throws(() => validateCoverage({}, { lines: 80 }));
});

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const integrationSuites = [
  'postgres-admin-session-store.test.ts',
  'postgres-drive-folder-repository.test.ts',
  'startup-reconcile.test.ts',
  '014_smtp_email_settings.test.ts',
  'sweep-abandoned-submissions.integration.test.ts',
  'postgres-sheets-attempt-store.test.ts',
  'google-drive-repository.integration.test.ts',
  'postgres-temporary-upload-repository.test.ts',
  'postgres-telegram-alert-repository.test.ts',
  'postgres-submission-repository.test.ts',
  'postgres-submission-recovery-repository.test.ts',
  'postgres-email-notification-repository.test.ts',
  'postgres-submission-processing-repository.test.ts',
];

export function validateVitest(report, required = []) {
  if (!Number.isInteger(report.numTotalTests) || report.numTotalTests <= 0 ||
      report.numPassedTests !== report.numTotalTests || report.numFailedTests !== 0 ||
      report.numPendingTests !== 0 || report.numTodoTests !== 0 || report.success !== true) {
    throw new Error('Vitest: ejecución vacía, omitida, fallida o incompleta.');
  }
  if (!Array.isArray(report.testResults)) throw new Error('Vitest: faltan resultados de suites.');
  let executed = 0;
  for (const suite of report.testResults) {
    if (!Array.isArray(suite.assertionResults) || suite.assertionResults.length === 0 ||
        suite.assertionResults.some((item) => item.status !== 'passed')) throw new Error('Vitest: suite sin pruebas aprobadas: ' + suite.name);
    executed += suite.assertionResults.length;
  }
  if (executed !== report.numPassedTests) throw new Error('Vitest: conteo inconsistente.');
  for (const name of required) if (!report.testResults.some((suite) => path.basename(suite.name) === name)) throw new Error('Falta suite PostgreSQL: ' + name);
  return executed;
}
export function validatePlaywright(report) {
  const stats = report.stats;
  if (!stats || !Number.isInteger(stats.expected) || stats.expected <= 0 ||
      stats.skipped !== 0 || stats.unexpected !== 0 || stats.flaky !== 0 ||
      (report.errors?.length ?? 0) !== 0) throw new Error('Playwright: ejecución vacía, omitida, inestable o fallida.');
  return stats.expected;
}
export function validateCoverage(report, floors) {
  for (const [metric, floor] of Object.entries(floors)) {
    const value = report.total?.[metric];
    if (!value || !Number.isFinite(value.pct) || value.total <= 0 || value.pct < floor) throw new Error('Cobertura insuficiente o ausente: ' + metric + ' (mínimo ' + floor + '%)');
  }
}
function main() {
  const [mode, reportFile, coverageFile] = process.argv.slice(2);
  const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const report = read(reportFile);
  if (mode === 'api' || mode === 'web') {
    if (mode === 'api' && !process.env.PREINSCRIPTIONS_TEST_DATABASE_URL) throw new Error('Falta PostgreSQL de integración.');
    const n = validateVitest(report, mode === 'api' ? integrationSuites : []);
    validateCoverage(read(coverageFile), mode === 'api'
      ? { lines: 78, statements: 78, functions: 87, branches: 79 }
      : { lines: 80, statements: 80, functions: 63, branches: 79 });
    console.log('[test-report] ' + mode + ': ' + n + ' pruebas aprobadas, sin omisiones; cobertura válida.');
  } else if (mode === 'e2e') {
    console.log('[test-report] E2E: ' + validatePlaywright(report) + ' pruebas aprobadas sin omisiones ni inestabilidad.');
  } else throw new Error('Modo esperado: api, web o e2e.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SEVERITY_RANK = { low: 1, moderate: 2, high: 3, critical: 4 };
const BLOCKING_SEVERITIES = new Set(['moderate', 'high', 'critical']);
const BASELINE_PATH = '.github/security/dependency-audit-baseline.json';

function advisoryKey(advisory) {
  const id = advisory.github_advisory_id ?? advisory.id ?? String(advisory.url ?? '').match(/GHSA-[a-z0-9-]+/i)?.[0];
  const packageName = advisory.module_name ?? advisory.package;
  if (!id || !packageName) {
    throw new Error('El informe contiene un advisory sin GHSA ID o nombre de paquete; no se puede validar de forma segura.');
  }
  return String(id).toUpperCase() + ':' + String(packageName);
}

export function inspectDependencyAudit(report, baseline) {
  if (!report || typeof report !== 'object' || !report.advisories || typeof report.advisories !== 'object' || Array.isArray(report.advisories)) {
    throw new Error('El JSON de pnpm audit no contiene el objeto advisories esperado.');
  }
  if (!baseline || !Array.isArray(baseline.advisories)) {
    throw new Error('La línea base de vulnerabilidades no es válida.');
  }

  const baselineLevels = new Map(baseline.advisories.map((advisory) => [advisoryKey(advisory), String(advisory.severity ?? 'unknown').toLowerCase()]));
  const current = Object.values(report.advisories);
  const counts = { low: 0, moderate: 0, high: 0, critical: 0 };
  const newFindings = [];

  for (const advisory of current) {
    const severity = String(advisory.severity ?? 'unknown').toLowerCase();
    if (Object.hasOwn(counts, severity)) counts[severity] += 1;

    const key = advisoryKey(advisory);
    const previousSeverity = baselineLevels.get(key);
    const isNew = previousSeverity === undefined;
    const severityEscalated = previousSeverity !== undefined && (SEVERITY_RANK[severity] ?? 0) > (SEVERITY_RANK[previousSeverity] ?? 0);
    if (BLOCKING_SEVERITIES.has(severity) && (isNew || severityEscalated)) {
      newFindings.push({
        id: advisory.github_advisory_id,
        package: advisory.module_name,
        severity,
        reason: isNew ? 'new advisory' : 'severity increased from ' + previousSeverity,
        title: advisory.title ?? 'Sin título',
        vulnerableVersions: advisory.vulnerable_versions ?? 'No especificado',
        patchedVersions: advisory.patched_versions ?? 'No especificado',
        url: advisory.url ?? '',
      });
    }
  }

  return { currentCount: current.length, counts, newFindings };
}

function main() {
  const reportPath = process.argv[2] ?? 'pnpm-audit.json';
  const baselinePath = process.argv[3] ?? BASELINE_PATH;

  if (!fs.existsSync(reportPath)) {
    throw new Error('No existe el informe de dependencias: ' + reportPath);
  }
  if (!fs.existsSync(baselinePath)) {
    throw new Error('No existe la línea base de dependencias: ' + baselinePath);
  }

  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const result = inspectDependencyAudit(report, baseline);

  console.log(
    '[dependency-audit] ' + result.currentCount + ' advisory entries; ' +
    'low=' + result.counts.low + ', moderate=' + result.counts.moderate +
    ', high=' + result.counts.high + ', critical=' + result.counts.critical + '.'
  );

  if (result.newFindings.length > 0) {
    console.error('[dependency-audit] Se introdujeron vulnerabilidades moderadas o superiores fuera de la línea base:');
    for (const finding of result.newFindings) {
      console.error(
        '- ' + finding.severity.toUpperCase() + ' ' + finding.id + ' (' + finding.package + '): ' +
        finding.title + '. Versiones vulnerables: ' + finding.vulnerableVersions +
        '. Corregidas desde: ' + finding.patchedVersions + '. ' + finding.url
      );
    }
    process.exitCode = 1;
    return;
  }

  console.log('[dependency-audit] OK: no se introdujeron nuevos advisories moderados, altos o críticos.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error('[dependency-audit] ' + (error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  }
}

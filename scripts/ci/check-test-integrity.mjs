import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const RUNNER_ROOTS = new Set(['test', 'it', 'describe', 'suite', 'specify', 'context']);
const FORBIDDEN_ALIASES = new Set([
  'fit', 'fdescribe', 'fsuite', 'fspecify', 'fcontext',
  'xit', 'xtest', 'xdescribe', 'xsuite', 'xspecify', 'xcontext',
]);

function rootIdentifier(expression) {
  let current = expression;
  while (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current) || ts.isCallExpression(current)) {
    current = current.expression;
  }
  return ts.isIdentifier(current) ? current.text : undefined;
}

function isTrueLiteral(expression) {
  return Boolean(expression && expression.kind === ts.SyntaxKind.TrueKeyword);
}

function isStringLiteral(expression) {
  return Boolean(expression && (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)));
}

function locationOf(sourceFile, node) {
  const position = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: position.line + 1, column: position.character + 1 };
}

export function findTestPolicyViolations(source, fileName = 'file.test.ts') {
  const scriptKind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : fileName.endsWith('.jsx') ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind);
  const findings = [];

  for (const diagnostic of sourceFile.parseDiagnostics) {
    const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    findings.push({
      rule: 'test-parse-error',
      line: position.line + 1,
      column: position.character + 1,
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '),
    });
  }

  const report = (node, rule, message) => {
    findings.push({ rule, ...locationOf(sourceFile, node), message });
  };

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && FORBIDDEN_ALIASES.has(node.expression.text)) {
        report(node, 'focused-or-skipped-test', 'No se permite el alias de prueba ' + node.expression.text + '.');
      }

      if (ts.isPropertyAccessExpression(node.expression)) {
        const property = node.expression.name.text;
        const runner = rootIdentifier(node.expression.expression);
        if (runner && RUNNER_ROOTS.has(runner)) {
          if (property === 'only') {
            report(node, 'focused-or-skipped-test', 'No se permite .only en pruebas versionadas.');
          } else if (property === 'todo') {
            report(node, 'focused-or-skipped-test', 'No se permiten pruebas TODO sin implementar.');
          } else if (property === 'skip') {
            const conditionalTestSkip =
              runner === 'test' &&
              node.arguments.length >= 2 &&
              !isStringLiteral(node.arguments[0]) &&
              !isTrueLiteral(node.arguments[0]) &&
              isStringLiteral(node.arguments[1]) &&
              node.arguments[1].text.trim().length >= 10;

            if (!conditionalTestSkip) {
              report(node, 'focused-or-skipped-test', 'No se permite omitir una prueba o suite incondicionalmente; usá skipIf con una condición verificable y documentada.');
            }
          } else if (property === 'skipIf' && isTrueLiteral(node.arguments[0])) {
            report(node, 'focused-or-skipped-test', 'No se permite skipIf(true): la omisión es incondicional.');
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return findings;
}

function trackedTestFiles() {
  const output = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  return output
    .split('\0')
    .filter(Boolean)
    .filter((file) => /\.(?:test|spec)\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/.test(file))
    .filter((file) => !file.split('/').includes('node_modules') && !file.split('/').includes('dist'));
}

export function inspectTrackedTestFiles(files = trackedTestFiles()) {
  const results = [];
  for (const file of files) {
    if (!fs.existsSync(file)) continue;
    const findings = findTestPolicyViolations(fs.readFileSync(file, 'utf8'), file);
    for (const finding of findings) results.push({ file, ...finding });
  }
  return results;
}

function main() {
  const findings = inspectTrackedTestFiles();
  if (findings.length > 0) {
    for (const finding of findings) {
      console.error('[check-test-integrity] ' + finding.file + ':' + finding.line + ':' + finding.column + ' [' + finding.rule + '] ' + finding.message);
    }
    process.exitCode = 1;
    return;
  }

  const files = trackedTestFiles();
  console.log('[check-test-integrity] OK: ' + files.length + ' archivos de prueba inspeccionados con TypeScript AST; sin .only, omisiones incondicionales ni TODOs.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}

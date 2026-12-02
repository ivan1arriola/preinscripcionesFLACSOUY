import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const roots = ['apps/api/src', 'apps/web/src', 'packages/contracts/src', 'tests/e2e'];
const sourceFile = (file) => /\.(?:ts|tsx)$/.test(file) && !file.endsWith('.d.ts');
const isTest = (file) => /\.(?:test|spec)\.tsx?$/.test(file) || file.startsWith('tests/e2e/');
const git = (args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const count = (text) => text.split(/\r?\n/).filter((line) => line.trim()).length;
const layer = (file) => /^apps\/api\/src\/(domain|ports|application|infrastructure|presentation)\//.exec(file)?.[1];
const workspace = (file) => /^(apps\/(?:api|web)|packages\/contracts)\//.exec(file)?.[1];

export function violatesLayer(from, to) {
  const a = layer(from), b = layer(to);
  return (['domain', 'ports'].includes(a) && ['application', 'infrastructure', 'presentation'].includes(b)) ||
    (a === 'application' && ['infrastructure', 'presentation'].includes(b)) ||
    (a === 'infrastructure' && b === 'presentation') ||
    (a === 'presentation' && to.startsWith('apps/api/src/infrastructure/database/')) ||
    Boolean(workspace(from) && workspace(to) && workspace(from) !== workspace(to));
}
function resolve(file, specifier, known) {
  if (!specifier.startsWith('.')) return undefined;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(/\.(?:m?js|jsx)$/, '');
  return [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find((f) => known.has(f));
}
function runnerRoot(node) {
  while (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) node = node.expression;
  return ts.isIdentifier(node) ? node.text : undefined;
}

export function inspect(file, source, known = new Set()) {
  const metrics = new Map(), imports = new Set();
  const add = (rule, n = 1) => metrics.set(rule, (metrics.get(rule) ?? 0) + n);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const test = isTest(file);
  const runners = new Set(['test', 'it', 'describe', 'suite', 'specify', 'context']);
  if (!test) add('file-lines-over-400', Math.max(0, count(source) - 400));
  for (const diagnostic of ast.parseDiagnostics) add('parse-error');
  for (const statement of ast.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteralLike(statement.moduleSpecifier) ||
        !['vitest', '@playwright/test', 'node:test'].includes(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) for (const item of bindings.elements) {
      if (runners.has((item.propertyName ?? item.name).text)) runners.add(item.name.text);
    }
  }
  function dependency(specifier, runtime) {
    const to = resolve(file, specifier, known);
    if (!to || test || isTest(to)) return;
    if (violatesLayer(file, to)) add('layer:' + to);
    if (runtime) imports.add(to);
  }
  function measure(node) {
    if (test || !node.body) return;
    add('function-lines-over-80', Math.max(0, count(node.body.getText(ast)) - 80));
    let complexity = 1;
    function walk(child) {
      if (child !== node.body && ts.isFunctionLike(child)) return;
      if (ts.isIfStatement(child) || ts.isConditionalExpression(child) || ts.isForStatement(child) ||
          ts.isForInStatement(child) || ts.isForOfStatement(child) || ts.isWhileStatement(child) ||
          ts.isDoStatement(child) || ts.isCaseClause(child) || ts.isCatchClause(child) ||
          (ts.isBinaryExpression(child) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(child.operatorToken.kind))) complexity++;
      ts.forEachChild(child, walk);
    }
    walk(node.body);
    add('complexity-over-15', Math.max(0, complexity - 15));
  }
  function visit(node) {
    if (ts.isNonNullExpression(node)) add('non-null-assertion');
    if (node.kind === ts.SyntaxKind.AnyKeyword) add('explicit-untyped');
    if (ts.isAsExpression(node) && ts.isAsExpression(node.expression) && node.expression.type.kind === ts.SyntaxKind.UnknownKeyword) add('double-cast');
    if (test && (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node))) {
      const prop = ts.isPropertyAccessExpression(node) ? node.name.text :
        node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
      if (runners.has(runnerRoot(node.expression)) && ['only', 'skip', 'skipIf', 'runIf', 'fixme', 'todo', 'fail'].includes(prop)) add('test-modifier:' + prop);
    }
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) dependency(node.moduleSpecifier.text, !node.importClause?.isTypeOnly);
    if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) dependency(node.moduleSpecifier.text, !node.isTypeOnly);
    if (ts.isCallExpression(node) && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) dependency(node.arguments[0].text, true);
    if (ts.isFunctionLike(node)) measure(node);
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return { metrics, imports };
}
export function cyclicEdges(graph) {
  const result = new Set();
  for (const [from, targets] of graph) for (const to of targets) {
    const seen = new Set(), pending = [to];
    while (pending.length) {
      const current = pending.pop();
      if (current === from) { result.add(from + ' -> ' + to); break; }
      if (seen.has(current)) continue;
      seen.add(current);
      for (const next of graph.get(current) ?? []) pending.push(next);
    }
  }
  return result;
}
export function regressions(before, after) {
  return [...after].filter(([rule, n]) => n > (before.get(rule) ?? 0)).map(([rule, n]) => rule + ': ' + (before.get(rule) ?? 0) + ' -> ' + n);
}
function snapshot(list, read) {
  const known = new Set(list), metrics = new Map(), graph = new Map();
  for (const file of list) {
    const result = inspect(file, read(file), known);
    metrics.set(file, result.metrics);
    if (!isTest(file)) graph.set(file, result.imports);
  }
  return { metrics, graph };
}
function main() {
  const configured = process.env.BASE_SHA?.trim();
  const base = configured && !/^0+$/.test(configured) ? git(['merge-base', configured, 'HEAD']).trim() : git(['rev-parse', 'HEAD^']).trim();
  if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('No se pudo resolver el commit base.');
  const list = (output) => output.split('\0').filter((file) => file && sourceFile(file));
  const prior = snapshot(list(git(['ls-tree', '-r', '--name-only', '-z', base, '--', ...roots])), (file) => git(['show', base + ':' + file]));
  const current = snapshot(list(git(['ls-files', '-z', '--', ...roots])), (file) => fs.readFileSync(file, 'utf8'));
  const errors = [];
  for (const [file, metrics] of current.metrics) for (const problem of regressions(prior.metrics.get(file) ?? new Map(), metrics)) errors.push(file + ' [' + problem + ']');
  const beforeCycles = cyclicEdges(prior.graph);
  for (const edge of cyclicEdges(current.graph)) if (!beforeCycles.has(edge)) errors.push('Nueva dependencia circular: ' + edge);
  for (const error of errors) console.error('[quality-ratchet] ' + error);
  console.log('[quality-ratchet] ' + current.metrics.size + ' archivos; ' + errors.length + ' regresiones.');
  if (errors.length) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();

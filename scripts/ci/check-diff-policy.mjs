import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|php|sh|ya?ml)$/i;
const RULES = [
  {
    name: 'unsafe-double-cast',
    pattern: new RegExp('\\bas\\s+unknown\\s+as\\b'),
    message: 'No agregues conversiones encadenadas entre unknown y otro tipo; modelá el tipo o validá el dato.',
  },
  {
    name: 'explicit-any',
    pattern: new RegExp('(?:\\bas\\s+any\\b|:\\s*any\\b|<\\s*any\\s*>)'),
    message: 'No agregues any; usá unknown, tipos concretos o genéricos.',
  },
  {
    name: 'ts-ignore',
    pattern: new RegExp(['@ts', 'ignore'].join('-') + '\\b'),
    message: 'No agregues supresiones de errores de TypeScript; corregí el tipo o justificá una excepción puntual.',
  },
  {
    name: 'ts-nocheck',
    pattern: new RegExp(['@ts', 'nocheck'].join('-') + '\\b'),
    message: 'No desactives el chequeo de TypeScript para un archivo completo.',
  },
  {
    name: 'lint-disable',
    pattern: new RegExp(['eslint', '-disable'].join('')),
    message: 'No agregues desactivaciones globales o locales de reglas de lint.',
  },
  {
    name: 'debug-statement',
    pattern: new RegExp('\\b' + ['debug', 'ger'].join('') + '\\s*;?'),
    message: 'No dejes instrucciones de depuración en código versionado.',
  },
  {
    name: 'dynamic-eval',
    pattern: new RegExp('\\beval\\s*\\('),
    message: 'No uses eval; preferí APIs explícitas y seguras.',
  },
  {
    name: 'dynamic-function',
    pattern: new RegExp('\\bnew\\s+Function\\s*\\('),
    message: 'No construyas funciones dinámicamente.',
  },
  {
    name: 'dangerous-html',
    pattern: new RegExp(['dangerouslySet', 'InnerHTML'].join('')),
    message: 'No inyectes HTML sin sanitización y revisión de seguridad.',
  },
  {
    name: 'document-write',
    pattern: new RegExp('\\bdocument\\.write\\s*\\('),
    message: 'No uses document.write.',
  },
  {
    name: 'raw-html-sink',
    pattern: new RegExp('\\b(?:innerHTML|outerHTML)\\s*='),
    message: 'No escribas HTML directamente en el DOM.',
  },
];

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 30 * 1024 * 1024 });
}

function resolveRange() {
  const base = process.env.BASE_SHA?.trim();
  if (base && !/^0+$/.test(base)) {
    try {
      git(['rev-parse', '--verify', base + '^{commit}']);
      return base + '...HEAD';
    } catch {
      // El fallback permite ejecutar el control en clones superficiales o locales.
    }
  }

  try {
    git(['rev-parse', '--verify', 'HEAD~1^{commit}']);
    return 'HEAD~1..HEAD';
  } catch {
    return null;
  }
}

export function inspectAddedLines(diff) {
  const findings = [];
  let currentFile = '(desconocido)';
  let currentLine = 0;

  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6);
      continue;
    }
    if (line.startsWith('@@')) {
      const match = /\+(\d+)/.exec(line);
      currentLine = match ? Number(match[1]) : 0;
      continue;
    }
    if (line.startsWith('---') || line.startsWith('\\')) continue;

    if (line.startsWith('+')) {
      const added = line.slice(1);
      if (SOURCE_FILE.test(currentFile)) {
        for (const rule of RULES) {
          if (rule.pattern.test(added)) {
            findings.push({
              file: currentFile,
              line: currentLine,
              rule: rule.name,
              message: rule.message,
            });
          }
        }
      }
      currentLine++;
    } else if (line.startsWith(' ')) {
      currentLine++;
    }
  }

  return findings;
}

export function checkCurrentDiff() {
  const range = resolveRange();
  if (!range) {
    console.error('[check-diff-policy] No se pudo determinar el rango base; se rechaza la validación para evitar un falso verde.');
    return {
      range: null,
      findings: [{ rule: 'missing-base', file: '', line: 0, message: 'No se pudo determinar el commit base.' }],
    };
  }

  const diff = git(['diff', '--no-color', '--unified=0', range, '--']);
  return { range, findings: inspectAddedLines(diff) };
}

function main() {
  const result = checkCurrentDiff();
  if (result.findings.length > 0) {
    for (const finding of result.findings) {
      console.error('[check-diff-policy] ' + finding.file + ':' + finding.line + ' [' + finding.rule + '] ' + finding.message);
    }
    process.exitCode = 1;
    return;
  }

  console.log('[check-diff-policy] OK: sin antipatrones bloqueados en el diff ' + result.range + '.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}

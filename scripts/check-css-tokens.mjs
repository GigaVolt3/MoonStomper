import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'dashboard', 'public');
const TOKENS_FILE = 'design-tokens.css';

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

export function findHardcodedColors(css) {
  const clean = stripComments(css);
  const patterns = [
    { kind: 'hex', re: /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g },
    { kind: 'function', re: /\b(?:rgb|rgba|hsl|hsla)\(\s*\d/gi },
  ];
  const findings = [];
  for (const { kind, re } of patterns) {
    let match;
    while ((match = re.exec(clean)) !== null) {
      const before = clean.slice(0, match.index);
      const line = before.split('\n').length;
      const column = match.index - before.lastIndexOf('\n');
      findings.push({ kind, line, column, value: match[0] });
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}

export function scanPublicCss(dir = PUBLIC_DIR) {
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.css') && name !== TOKENS_FILE)
    .flatMap((name) => findHardcodedColors(fs.readFileSync(path.join(dir, name), 'utf8'))
      .map((finding) => ({ file: name, ...finding })));
}

function main() {
  const findings = scanPublicCss();
  if (findings.length === 0) {
    console.log('CSS token check passed: no raw colours outside design-tokens.css.');
    return;
  }
  console.error(`CSS token check failed: ${findings.length} raw colour(s) outside ${TOKENS_FILE}.`);
  for (const f of findings.slice(0, 100)) {
    console.error(`  ${f.file}:${f.line}:${f.column}  ${f.value}`);
  }
  if (findings.length > 100) console.error(`  ...and ${findings.length - 100} more.`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

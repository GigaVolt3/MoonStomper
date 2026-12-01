import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'dashboard', 'public');
const TOKENS_FILE = 'design-tokens.css';
const INLINE_EXTENSIONS = new Set(['.js', '.html']);

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function lineAt(text, index) {
  const before = text.slice(0, index);
  return { line: before.split('\n').length, column: index - before.lastIndexOf('\n') };
}

// Raw colour tokens in CSS. design-tokens.css is the only file allowed to
// contain these values.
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
      const { line, column } = lineAt(clean, match.index);
      findings.push({ kind, line, column, value: match[0] });
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}

// Raw colour tokens in JS/HTML. HTML entities (&#10005;) are not colours and
// are skipped. A finding can be allowlisted on its line or the line above with
// `token-check-allow: <reason>`; a whole file can use
// `token-check-allow-file: <reason>` near the top.
export function findInlineColors(source) {
  const text = source.replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const fileAllowed = lines.slice(0, 12).some((line) => /token-check-allow-file:\s*\S/.test(line));
  const patterns = [
    { kind: 'hex', re: /(?<!&)#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-fA-F])/g },
    { kind: 'function', re: /\b(?:rgb|rgba|hsl|hsla)\(\s*\d/gi },
  ];
  const findings = [];
  for (const { kind, re } of patterns) {
    let match;
    while ((match = re.exec(text)) !== null) {
      const { line, column } = lineAt(text, match.index);
      const current = lines[line - 1] || '';
      const previous = lines[line - 2] || '';
      const allowed = fileAllowed
        || /token-check-allow:\s*\S/.test(current)
        || /token-check-allow:\s*\S/.test(previous);
      findings.push({ kind, line, column, value: match[0], allowed });
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'vendor' || entry.name === 'node_modules') continue;
      walk(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

export function scanPublicCss(dir = PUBLIC_DIR) {
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.css') && name !== TOKENS_FILE)
    .flatMap((name) => findHardcodedColors(fs.readFileSync(path.join(dir, name), 'utf8'))
      .map((finding) => ({ file: name, ...finding, allowed: false })));
}

export function scanPublicInlineColors(dir = PUBLIC_DIR) {
  return walk(dir)
    .filter((file) => INLINE_EXTENSIONS.has(path.extname(file)) && !file.endsWith('.test.js'))
    .flatMap((file) => findInlineColors(fs.readFileSync(file, 'utf8'))
      .filter((finding) => !finding.allowed)
      .map((finding) => ({ file: path.relative(dir, file).replace(/\\/g, '/'), ...finding })));
}

export function scanPublicColors(dir = PUBLIC_DIR) {
  return [...scanPublicCss(dir), ...scanPublicInlineColors(dir)];
}

function main() {
  const findings = scanPublicColors();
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

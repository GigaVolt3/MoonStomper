import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(PUBLIC_DIR, '..', 'server.js');




const INLINE_HANDLER = /\son[a-z]+\s*=\s*["']/;

const INLINE_SCRIPT = /<script(?![^>]*\bsrc\s*=)[^>]*>[\s\S]*?<\/script>/gi;

const ALLOWED_DATA_ATTRIBUTE = /data-on[a-z]+\s*=/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(html|js)$/.test(entry.name) && !entry.name.endsWith('.test.js')) {
      out.push(full);
    }
  }
  return out;
}

function stripAllowedDataAttributes(line) {
  return line.replace(ALLOWED_DATA_ATTRIBUTE, 'data-allowed=');
}

describe('CSP: no inline scripts or inline event handlers', () => {
  const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  const serverSrc = fs.readFileSync(SERVER_JS, 'utf8');

  it('index.html has no inline <script> with a body', () => {
    const matches = indexHtml.match(INLINE_SCRIPT) || [];
    expect(matches).toEqual([]);
  });

  it('no public html file contains an inline <script> with a body (CSP blocks them)', () => {
    const offenders = [];
    for (const file of walk(PUBLIC_DIR)) {
      if (!file.endsWith('.html')) continue;
      const source = fs.readFileSync(file, 'utf8');
      const matches = source.match(INLINE_SCRIPT) || [];
      const withBody = matches.filter(m => /<script(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/i.exec(m)?.[1]?.trim());
      if (withBody.length) offenders.push(path.relative(PUBLIC_DIR, file));
    }
    expect(offenders).toEqual([]);
  });

  it('index.html loads the synchronous boot script from a file', () => {
    expect(indexHtml).toMatch(/<script src="\/js\/boot\.js"><\/script>/);
  });

  it('no public html/js file contains an inline on* handler attribute', () => {
    const offenders = [];
    for (const file of walk(PUBLIC_DIR)) {
      const source = fs.readFileSync(file, 'utf8');
      source.split(/\r?\n/).forEach((line, i) => {
        const candidate = stripAllowedDataAttributes(line);
        if (INLINE_HANDLER.test(candidate)) {
          offenders.push(`${path.relative(PUBLIC_DIR, file)}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("server.js script-src does not contain 'unsafe-inline'", () => {
    const scriptSrc = /"script-src([^"]*)"/.exec(serverSrc);
    expect(scriptSrc).not.toBeNull();
    expect(scriptSrc[1]).not.toContain("'unsafe-inline'");
  });

  it('server.js generated pages contain no inline <script> body or on* handler', () => {
    expect(serverSrc.match(INLINE_SCRIPT) || []).toEqual([]);
    const offenders = [];
    serverSrc.split(/\r?\n/).forEach((line, i) => {
      const candidate = stripAllowedDataAttributes(line);
      if (INLINE_HANDLER.test(candidate)) offenders.push(`server.js:${i + 1}`);
    });
    expect(offenders).toEqual([]);
  });
});

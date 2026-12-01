import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC_DIR = path.dirname(fileURLToPath(import.meta.url));
const MODULES_DIR = path.join(PUBLIC_DIR, 'modules');
const INDEX_HTML = path.join(PUBLIC_DIR, 'index.html');



const MOUNT_MAIN_CONTENT = /['"]#?main-content['"]/;

function moduleFiles() {
  return fs.readdirSync(MODULES_DIR).filter((f) => f.endsWith('.js')).sort();
}

describe('dashboard mount contract', () => {
  const indexHtml = fs.readFileSync(INDEX_HTML, 'utf8');

  it('the shell has exactly one #main-content landmark wrapping #page-content', () => {
    expect(indexHtml.match(/id="main-content"/g) || []).toHaveLength(1);
    expect(indexHtml.match(/id="page-content"/g) || []).toHaveLength(1);

    const mainAt = indexHtml.indexOf('id="main-content"');
    const pageAt = indexHtml.indexOf('id="page-content"');
    const mainClose = indexHtml.indexOf('</main>', mainAt);

    expect(pageAt).toBeGreaterThan(mainAt);
    expect(mainClose).toBeGreaterThan(pageAt);
  });

  it('no route module mounts on or replaces #main-content', () => {
    const offenders = moduleFiles().filter((file) => {
      const src = fs.readFileSync(path.join(MODULES_DIR, file), 'utf8');
      return MOUNT_MAIN_CONTENT.test(src);
    });
    expect(offenders).toEqual([]);
  });

  it('every route renderer paints into #page-content', () => {
    const renderers = moduleFiles().filter((file) => {
      const src = fs.readFileSync(path.join(MODULES_DIR, file), 'utf8');
      return /export\s+(async\s+)?function\s+render/.test(src) || /export\s*\{[^}]*\brender/.test(src);
    });
    expect(renderers.length).toBeGreaterThan(10);

    const missing = renderers.filter((file) => {
      const src = fs.readFileSync(path.join(MODULES_DIR, file), 'utf8');
      return !src.includes('page-content');
    });
    expect(missing).toEqual([]);
  });

  it('the shell loader only targets #page-content, never the landmark', () => {
    const core = fs.readFileSync(path.join(PUBLIC_DIR, 'core.js'), 'utf8');


    const start = core.indexOf('function setLoading(');
    const setLoadingFn = core.slice(start, core.indexOf('\n}', start));
    expect(setLoadingFn).toContain("$('page-content')");
    expect(setLoadingFn).not.toMatch(MOUNT_MAIN_CONTENT);
  });
});

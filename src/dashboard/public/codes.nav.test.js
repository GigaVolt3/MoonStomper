import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('/codes native main-website integration', () => {
  const indexHtml = read('index.html');
  const appJs = read('app.js');
  const coreJs = read('core.js');
  const authAccountJs = read('auth-account.js');
  const serverJs = read('../server.js');
  const codesModuleJs = read('modules/codes.js');

  it('retires standalone codes.html/codes.js and serves /codes via main SPA shell', () => {
    expect(existsSync(join(__dirname, 'codes.html'))).toBe(false);
    expect(existsSync(join(__dirname, 'codes.js'))).toBe(false);
    expect(serverJs).toMatch(/app\.get\('\/codes',\s*\(req,\s*res\)\s*=>\s*\{\s*sendIndexHtml\(res,\s*req\);/s);
    expect(indexHtml).toContain('href="/codes.css"');
  });

  it('routes Redeem Codes natively in-app across roles without href reload', () => {
    const codesEntries = coreJs.match(/\{\s*id:\s*'codes'[^}]*\}/g) || [];
    expect(codesEntries.length).toBe(4);
    for (const entry of codesEntries) {
      expect(entry).not.toContain('href:');
    }
    expect(appJs).toContain("'codes':          () => import('./modules/codes.js').then(m => m.renderCodes())");
    expect(appJs).not.toContain("window.location.assign('/codes')");
  });

  it('wires native guest shell, browse-codes entry, and return-to-route login hooks', () => {
    expect(indexHtml).toContain('id="browse-codes-btn"');
    expect(indexHtml).toContain('id="login-return-btn"');
    expect(indexHtml).toContain('id="sidebar-signin-btn"');
    expect(authAccountJs).toContain('getPostLoginTarget()');
    expect(codesModuleJs).toContain('openLoginScreen');
  });

  it('ships the top quick-copy carousel for uncopied codes', () => {
    expect(codesModuleJs).toContain('id="codes-carousel-copy"');
    expect(codesModuleJs).toContain('id="codes-carousel-prev"');
    expect(codesModuleJs).toContain('id="codes-carousel-next"');
    expect(codesModuleJs).toContain('id="codes-carousel-report"');
    expect(codesModuleJs).toContain('copyCarouselCode');
  });
});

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
    const navEntries = coreJs.match(/\{\s*id:\s*'[^']+'[^}]*\}/g) || [];
    expect(navEntries.length).toBeGreaterThan(0);
    for (const entry of navEntries) {
      expect(entry).not.toContain('href:');
    }
    // Redeem Codes is one child page of the single Home destination.
    expect(coreJs).toContain("{ id: 'codes', label: 'Redeem Codes', icon: 'ticket', route: 'codes' }");
    expect(coreJs).toMatch(/id: 'home'[^}]*children: \[[\s\S]*?route: 'codes'/);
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

  it('C1: uses one card pattern with status, expiry and queued chips plus sort/filter control', () => {
    expect(codesModuleJs).toContain('function expiryChip');
    expect(codesModuleJs).toContain('chip chip-warning');
    expect(codesModuleJs).toContain('chip chip-danger');
    expect(codesModuleJs).toContain('Queued');
    for (const tab of ['all', 'new', 'unused', 'used', 'reported']) {
      expect(codesModuleJs).toContain(`data-tab="${tab}"`);
    }
    expect(codesModuleJs).toContain('Not used');
    expect(codesModuleJs).toContain('renderSortMarkup');
    expect(codesModuleJs).toContain('data-sort="${s.id}"');
    expect(codesModuleJs).toContain("id: 'newest'");
    expect(codesModuleJs).toContain("id: 'expiring'");
    expect(codesModuleJs).toContain("id: 'az'");
    expect(codesModuleJs).toContain('aria-pressed');
    expect(codesModuleJs).toContain('mergeLocalUsedOnLogin');
  });

  it('C1: keeps a last-known snapshot with a saved-time offline banner and a retry/next-step state', () => {
    expect(codesModuleJs).toContain('id="codes-offline-banner"');
    expect(codesModuleJs).toContain('id="codes-offline-text"');
    expect(codesModuleJs).toContain('Saved ');
    expect(codesModuleJs).toContain('cacheSnapshot');
    expect(codesModuleJs).toContain("title: 'No codes yet'");
    expect(codesModuleJs).toContain('Refresh codes');
    expect(codesModuleJs).toContain('id="codes-retry-btn"');
    expect(codesModuleJs).toContain('codes-wiki-link');
  });

  it('C3: reports open one sheet with reasons and a gold send action', () => {
    expect(codesModuleJs).toContain('const REPORT_REASONS');
    for (const reason of ['used', 'notwork', 'wrong', 'expired', 'spam']) {
      expect(codesModuleJs).toContain(`id: '${reason}'`);
    }
    expect(codesModuleJs).toContain('buildReportSheetHtml');
    expect(codesModuleJs).toContain('role="radiogroup"');
    expect(codesModuleJs).toContain("confirmLabel: 'Send report'");
    expect(codesModuleJs).toContain("variant: 'sheet'");
    expect(codesModuleJs).toContain('flushPendingReports');
    expect(codesModuleJs).toContain('openLoginScreen');
  });
});

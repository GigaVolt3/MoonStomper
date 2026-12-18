import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('L1 web login sheet', () => {
  const indexHtml = read('index.html');
  const authAccountJs = read('auth-account.js');
  const loginCss = read('login.css');

  it('keeps Discord as the only primary and puts password in a hidden sheet', () => {
    expect(indexHtml).toContain('id="auth-toggle-password"');
    expect(indexHtml).toContain('>Use password</button>');
    expect(indexHtml).toContain('id="password-sheet"');
    expect(indexHtml).toMatch(/id="password-sheet"[^>]*\bhidden\b/);
    expect(indexHtml).toContain('id="si-submit"');
    expect(indexHtml).toContain('id="si-forgot"');
    expect(indexHtml).toContain('id="otp-submit"');
    expect(authAccountJs).toContain('setPasswordSheetOpen(true)');
    expect(loginCss).toContain('.login-btn-discord');
    expect(loginCss).toContain('background: var(--accent)');
  });

  it('hides demo and dev sign-in in a collapsed details section', () => {
    expect(indexHtml).toContain('id="developer-demo-details"');
    expect(indexHtml).toContain('<summary>Developer demo</summary>');
    expect(indexHtml).toContain('id="demo-section"');
    expect(indexHtml).toContain('id="try-demo-btn"');
    expect(indexHtml).toContain('id="dev-login-section"');
    const detailsAt = indexHtml.indexOf('id="developer-demo-details"');
    const demoAt = indexHtml.indexOf('id="demo-section"');
    const devAt = indexHtml.indexOf('id="dev-login-section"');
    expect(detailsAt).toBeGreaterThan(-1);
    expect(demoAt).toBeGreaterThan(detailsAt);
    expect(devAt).toBeGreaterThan(detailsAt);
  });

  it('adds guest ghost links for codes/wiki and Get the app', () => {
    expect(indexHtml).toContain('id="browse-codes-btn"');
    expect(indexHtml).toContain('Browse codes and wiki');
    expect(indexHtml).toContain('id="login-get-app-link"');
    expect(indexHtml).toContain('href="/downloads"');
  });
});

describe('H1 guest entries and Get the app rehome (web)', () => {
  const appJs = read('app.js');
  const coreJs = read('core.js');
  const downloadsJs = read('modules/downloads.js');

  it('exposes Home/Codes/Wiki/Get the app to guests', () => {
    expect(appJs).toContain("new Set(['codes', 'home', 'wiki', 'downloads'])");
    expect(coreJs).toContain("{ id: 'downloads', label: 'Get the app', icon: 'download', route: 'downloads' }");
    // Home and Wiki are public destinations; guest model keeps them.
    expect(coreJs).toMatch(/id: 'home', destination: 'home', label: 'Home'[^}]*routes:/);
    expect(coreJs).toMatch(/id: 'wiki', destination: 'wiki', label: 'Wiki'[^}]*routes:/);
    expect(appJs).toContain('getNavModel(State.user?.role || null)');
  });

  it('renders Get the app with PC primary, APK secondary and install steps', () => {
    expect(downloadsJs).toContain('<h1>Get the app</h1>');
    expect(downloadsJs).toContain('>Download for Windows</a>');
    expect(downloadsJs).toContain('btn btn-secondary" href="${mobileHref}"');
    expect(downloadsJs).toContain('See install steps');
    expect(downloadsJs).not.toContain('/beta/shell.html');
    expect(downloadsJs).not.toContain('href="/messages"');
  });
});

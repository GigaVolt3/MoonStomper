import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAdsExcludedRoute, ADSENSE_SCRIPT_SRC, syncRouteAdsState } from './ads-guard.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, '..');
const readPublic = (rel) => readFileSync(join(PUBLIC_DIR, rel), 'utf8');

describe('ads-guard route exclusion rules', () => {
  it('excludes chat, admin, and mobile-editor routes while allowing public & content routes', () => {
    expect(isAdsExcludedRoute('user-chat')).toBe(true);
    expect(isAdsExcludedRoute('wiki-admin')).toBe(true);
    expect(isAdsExcludedRoute('owner-controls')).toBe(true);
    expect(isAdsExcludedRoute('owner-overview')).toBe(true);
    expect(isAdsExcludedRoute('guild-overview')).toBe(true);
    expect(isAdsExcludedRoute('manage')).toBe(true);
    expect(isAdsExcludedRoute('manage-overview')).toBe(true);
    expect(isAdsExcludedRoute('manage-events')).toBe(true);
    expect(isAdsExcludedRoute('messages')).toBe(true);
    expect(isAdsExcludedRoute('wiki-mobile')).toBe(true);

    expect(isAdsExcludedRoute('wiki')).toBe(false);
    expect(isAdsExcludedRoute('user-events')).toBe(false);
    expect(isAdsExcludedRoute('tournaments')).toBe(false);
    expect(isAdsExcludedRoute('player-search')).toBe(false);
    expect(isAdsExcludedRoute('downloads')).toBe(false);
    expect(isAdsExcludedRoute('user-profile')).toBe(false);
    expect(isAdsExcludedRoute('')).toBe(false);
  });

  it('handles missing DOM safely', () => {
    const result = syncRouteAdsState({ baseRoute: 'wiki', adsEnabled: false });
    expect(result.adsDisabled).toBe(true);
    expect(ADSENSE_SCRIPT_SRC).toBe('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-6333598799981403');
  });
});

describe('anti-clutter markup, CSS, and Bot Controls admin toggle contract', () => {
  it('marks non-content shell chrome with google-anno-skip', () => {
    const indexHtml = readPublic('index.html');
    expect(indexHtml).toContain('class="login-card google-anno-skip"');
    expect(indexHtml).toContain('class="sidebar google-anno-skip"');
    expect(indexHtml).toContain('class="topbar google-anno-skip"');
    expect(indexHtml).toContain('class="mobile-top-nav google-anno-skip"');
    expect(indexHtml).toContain('class="toast-container google-anno-skip"');

    const tournamentHtml = readPublic('tournament.html');
    expect(tournamentHtml).toContain('tournament-nav google-anno-skip');
    expect(tournamentHtml).toContain('bracket-controls-bar google-anno-skip');
    expect(tournamentHtml).toContain('bracket-viewport google-anno-skip');

    const rosterHtml = readPublic('roster.html');
    expect(rosterHtml).toContain('page-header google-anno-skip');

    const chatWidget = readPublic('chat-widget.js');
    expect(chatWidget).toContain("root.className = 'google-anno-skip'");

    const wikiIndex = readPublic('wiki/index.js');
    expect(wikiIndex).toContain('wiki-left-sidebar google-anno-skip');
    expect(wikiIndex).toContain('wiki-toc-sidebar google-anno-skip');
  });

  it('wires the whole-website ads toggle into Administration -> Bot Controls', () => {
    const ownerJs = readPublic('modules/ownerManagement.js');
    expect(ownerJs).toContain("'owner.toggle-ads'");
    expect(ownerJs).toContain('window.toggleWebsiteAds');
    expect(ownerJs).toContain('/api/bot/control/ads');
    expect(ownerJs).toContain('Website Ads (Google AdSense)');
    expect(ownerJs).toContain('ads-status-badge');
  });

  it('suppresses ads inside excluded/disabled/app-shell CSS scopes without raw colors', () => {
    const layoutCss = readPublic('layout.css');
    expect(layoutCss).toContain('body.ads-disabled .google-auto-placed');
    expect(layoutCss).toContain('body.ads-excluded .google-auto-placed');
    expect(layoutCss).toContain('body.in-app .google-auto-placed');
    expect(layoutCss).toContain('ins.adsbygoogle[data-ad-status="unfilled"]');

    const tourneyCss = readPublic('tournament-theme.css');
    expect(tourneyCss).toContain('.google-anno-skip .google-auto-placed');

    const rosterCss = readPublic('roster.css');
    expect(rosterCss).toContain('.google-anno-skip .google-auto-placed');
  });
});

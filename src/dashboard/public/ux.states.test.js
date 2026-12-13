import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveListResponse, listErrorHtml, EVENTS_LOAD_ERROR } from './js/list-state.js';
import { normalizeIgn, validateIgn, prefillIgn, IGN_MAX_LENGTH } from './js/ign.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

const PAYLOAD = '<img src=x onerror=alert(1)>';

describe('failed list load vs empty list', () => {
  it('treats a null/undefined response as a failure, never as an empty list', () => {
    for (const value of [null, undefined, {}, 'error', 0, false]) {
      const result = resolveListResponse(value);
      expect(result.failed).toBe(true);
      expect(result.items).toEqual([]);
    }
  });

  it('treats an array as success, including an empty one', () => {
    expect(resolveListResponse([])).toEqual({ failed: false, items: [] });
    expect(resolveListResponse([{ id: 'x' }])).toEqual({ failed: false, items: [{ id: 'x' }] });
  });

  it('builds an alert with a delegated retry action and no empty-state copy', () => {
    const html = listErrorHtml(EVENTS_LOAD_ERROR);
    expect(html).toContain('role="alert"');
    expect(html).toContain(`data-click="${EVENTS_LOAD_ERROR.retryAction}"`);
    expect(html).toContain(EVENTS_LOAD_ERROR.title);

    expect(html.toLowerCase()).not.toContain('no upcoming events');
    expect(html.toLowerCase()).not.toContain('no active events');

    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it('escapes caller-supplied copy', () => {
    const html = listErrorHtml({ title: PAYLOAD, detail: PAYLOAD, retryAction: 'x' });
    expect(html).not.toContain(PAYLOAD);
    expect(html).toContain('&lt;img');
  });

  it('renders the failure branch before the empty state in the events module', () => {
    const src = read('modules/userEvents.js');
    expect(src).toContain('resolveListResponse(response)');
    expect(src).toContain('eventsLoadFailed = failed');
    const failureIdx = src.indexOf('if (eventsLoadFailed)');
    const emptyCopyIdx = src.indexOf('No Upcoming Events');
    expect(failureIdx).toBeGreaterThan(-1);
    expect(emptyCopyIdx).toBeGreaterThan(-1);
    expect(failureIdx).toBeLessThan(emptyCopyIdx);
  });

  it('delegates the events retry to the loader', () => {
    const src = read('modules/userEvents.js');
    expect(src).toMatch(/'user\.events\.retry-load'\s*:\s*\(\s*\)\s*=>\s*renderUserEvents\(\)/);
  });
});

describe('in-game-name rules', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeIgn('  Sword \n Saint  ')).toBe('Sword Saint');
    expect(normalizeIgn(null)).toBe('');
  });

  it('requires a non-empty name', () => {
    expect(validateIgn('').ok).toBe(false);
    expect(validateIgn('   ').ok).toBe(false);
    expect(validateIgn(' \n\t ').ok).toBe(false);
  });

  it('accepts a name at the length limit and rejects one past it', () => {
    const atLimit = 'a'.repeat(IGN_MAX_LENGTH);
    expect(validateIgn(atLimit)).toEqual({ ok: true, value: atLimit });
    const pastLimit = 'a'.repeat(IGN_MAX_LENGTH + 1);
    expect(validateIgn(pastLimit).ok).toBe(false);
  });

  it('returns the normalized value so the caller saves what it validated', () => {
    expect(validateIgn('  Moon  Stomper ')).toEqual({ ok: true, value: 'Moon Stomper' });
  });

  it('rejects control characters', () => {
    expect(validateIgn('bad\u0000name').ok).toBe(false);
  });

  it('prefills from the Discord username without changing it', () => {
    expect(prefillIgn('  player.one ')).toBe('player.one');
    expect(prefillIgn(undefined)).toBe('');
  });
});

describe('first-run gate wiring', () => {
  it('has one labelled field and one submit call', () => {
    const src = read('modules/userProfile.js');
    expect(src).toContain('for="custom-ign-input"');
    expect(src.match(/id="custom-ign-input"/g)).toHaveLength(1);
    expect(src).toContain('validateIgn(');

    const gateSrc = src.slice(src.indexOf('async function saveIgn'), src.indexOf('async function renderUserProfile'));
    expect(gateSrc.match(/\/api\/user\/profile\/update/g)).toHaveLength(1);
    expect(src.match(/saveIgn\(/g)).toHaveLength(2);
  });

  it('no longer sends a dismissing user to another page', () => {
    const src = read('modules/userProfile.js');
    expect(src).not.toContain("navigate('user-chat')");
    expect(src).toContain('renderIgnGateCard()');
  });
});

describe('shell destination wiring (SH2)', () => {
  it('shows five destinations plus role entries and routes the rest through the menu sheet', () => {
    const src = read('app.js');
    expect(src).toContain('function getShellDestinations()');
    expect(src).toContain('function getShellEntries()');
    expect(src).toContain('node.dataset.destination = item.destination;');
    expect(src).toContain('node.dataset.entry = item.entry;');
    expect(src).toContain("menuBtn.id = 'mobile-menu-btn'");
    expect(src).toContain('openMobileNav');
    expect(src).not.toContain('getMobilePrimaryItems');

    expect(src).not.toContain("logoutBtn.href = '/auth/logout'");
  });
});

describe('sibling lists with the same failed-load coercion', () => {
  it('does not claim the user manages no servers when /api/my-guilds fails', () => {
    const src = read('modules/guildEvents.js');
    expect(src).toContain('const guildsResponse = await api(');
    expect(src).toContain('if (guildsResponse === null)');
    expect(src).toContain("retryAction: 'guild.events.retry-page'");

    expect(src).not.toContain("await api('/api/my-guilds') || []");

    const failureIdx = src.indexOf('if (guildsResponse === null)');
    const emptyCopyIdx = src.indexOf('No Managed Servers Found');
    expect(failureIdx).toBeGreaterThan(-1);
    expect(emptyCopyIdx).toBeGreaterThan(failureIdx);
  });

  it('renders a retry row instead of an empty table when the events fetch fails', () => {
    const src = read('modules/guildEvents.js');
    expect(src).toContain('if (!Array.isArray(eventsResponse))');
    expect(src).toContain('data-click="guild.events.retry-table"');
    expect(src).not.toContain("await api(`/api/guild/${guildId}/events`) || []");
    expect(src).toMatch(/'guild\.events\.retry-table':\s*\(\)\s*=>/);

    expect(src).not.toContain('allEventsData || []');
    expect(src).not.toContain('evData || []');
  });

  it('flags a failed downloads metadata request instead of showing blank sizes', () => {
    const src = read('modules/downloads.js');
    expect(src).toContain('const infoFailed = !info');
    expect(src).toContain('data-click="downloads.retry"');
    expect(src).not.toContain("await api('/api/downloads/info') || {}");
    expect(src).toMatch(/'downloads\.retry':\s*\(\)\s*=>\s*renderDownloads\(\)/);
  });

  it('binds the shared modal buttons to the modal it just built', () => {


    const src = read('core.js');
    expect(src).toContain("const cancelBtn = modal.querySelector('#modal-cancel-btn')");
    expect(src).toContain("const confirmBtn = modal.querySelector('#modal-confirm-btn')");
    expect(src).not.toContain("document.getElementById('modal-confirm-btn').addEventListener");
  });
});

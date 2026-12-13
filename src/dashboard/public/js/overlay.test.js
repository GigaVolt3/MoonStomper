import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { normalizeOverlayVariant, isTypedPhraseConfirmed } from './overlay.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('DS7 overlay variant normalization', () => {
  it('keeps sheet and fullscreen, defaults everything else to dialog', () => {
    expect(normalizeOverlayVariant('sheet')).toBe('sheet');
    expect(normalizeOverlayVariant('fullscreen')).toBe('fullscreen');
    expect(normalizeOverlayVariant('dialog')).toBe('dialog');
    expect(normalizeOverlayVariant(undefined)).toBe('dialog');
    expect(normalizeOverlayVariant('bogus')).toBe('dialog');
  });
});

describe('DS7 typed-confirm gate', () => {
  it('requires an exact, case-sensitive match', () => {
    expect(isTypedPhraseConfirmed('CLEAR', 'CLEAR')).toBe(true);
    expect(isTypedPhraseConfirmed('clear', 'CLEAR')).toBe(false);
    expect(isTypedPhraseConfirmed('CLEAR ', 'CLEAR')).toBe(false);
    expect(isTypedPhraseConfirmed(' CLEAR', 'CLEAR')).toBe(false);
    expect(isTypedPhraseConfirmed('CLEA', 'CLEAR')).toBe(false);
  });

  it('never confirms with an empty phrase or empty value', () => {
    expect(isTypedPhraseConfirmed('', '')).toBe(false);
    expect(isTypedPhraseConfirmed('x', '')).toBe(false);
    expect(isTypedPhraseConfirmed(null, 'CLEAR')).toBe(false);
    expect(isTypedPhraseConfirmed('CLEAR', null)).toBe(false);
    expect(isTypedPhraseConfirmed(undefined, undefined)).toBe(false);
  });
});

describe('DS7 overlay source contracts', () => {
  const src = read('./overlay.js');

  it('builds an aria-modal dialog with a labelled title and close button', () => {
    expect(src).toContain("panel.setAttribute('role', 'dialog');");
    expect(src).toContain("panel.setAttribute('aria-modal', 'true');");
    expect(src).toContain("panel.setAttribute('aria-labelledby', titleId);");
    expect(src).toContain("heading.id = titleId;");
    expect(src).toContain("closeBtn.setAttribute('aria-label', 'Close');");
  });

  it('traps focus, closes on Escape and backdrop click, and restores focus', () => {
    expect(src).toContain("if (_overlayStack[_overlayStack.length - 1] !== entry) return;");
    expect(src).toContain("if (e.key === 'Escape')");
    expect(src).toContain("if (e.target === backdrop) cancel();");
    expect(src).toContain('opener.focus({ preventScroll: true })');
    expect(src).toContain("e.key === 'Tab'");
  });

  it('settles exactly once and keeps the showModal onConfirm contract', () => {
    expect(src).toContain('if (settled) return;');
    expect(src).toContain('const shouldClose = onConfirm ? await onConfirm() : true;');
    expect(src).toContain('if (shouldClose !== false) settle(true);');
  });

  it('supports dialog, sheet and fullscreen variant classes', () => {
    expect(src).toContain('`ds-overlay ds-overlay--${panelVariant}');
    expect(src).toContain("variant === 'sheet' || variant === 'fullscreen'");
  });

  it('typed confirm disables the confirm button until the phrase matches', () => {
    expect(src).toContain('confirmBtn.disabled = !isTypedPhraseConfirmed(input.value, phrase);');
    expect(src).toContain("input.addEventListener('input', sync);");
    expect(src).toContain('export function showTypedConfirm({');
    expect(src).toContain("title = 'Confirm'");
    expect(src).toContain('phrase,');
  });

  it('destructive confirm names what is lost and uses the danger button', () => {
    expect(src).toContain('export function showDestructiveConfirm({');
    expect(src).toContain('danger: true');
    expect(src).toContain('You will lose:');
    expect(src).toContain('This cannot be undone.');
    expect(src).toContain("confirmBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';");
  });

  it('exports the public overlay API', () => {
    for (const name of ['openOverlay', 'closeOverlay', 'showOverlayConfirm', 'showDestructiveConfirm', 'showTypedConfirm', 'showOverlayPrompt', 'enhanceOverlay']) {
      expect(src).toContain(`export function ${name}`);
    }
  });

  it('escapes text bodies, losses and the typed phrase', () => {
    expect(src).toContain('p.textContent = String(bodyText ?? \'\');');
    expect(src).toContain('`<li>${escapeHtml(loss)}</li>`');
    expect(src).toContain('escapeHtml(phrase ?? \'\')');
    expect(src).toContain('escapeHtml(bodyText)');
  });
});

describe('DS7 wiring in core.js', () => {
  const src = read('../core.js');

  it('imports the overlay module and re-exports its helpers beside the legacy modals', () => {
    expect(src).toContain("from './js/overlay.js';");
    expect(src).toContain('openOverlay, closeOverlay, showOverlayConfirm, showDestructiveConfirm, showTypedConfirm');
    // Legacy modal API stays intact alongside the overlay.
    expect(src).toContain('showModal, showConfirmDialog, showPromptDialog, closeModal, enhanceModal');
  });
});

describe('DS7 + DS6 banner styles in modals.css', () => {
  const css = read('../modals.css');
  const section = css.slice(css.indexOf('DS6 offline banner'));

  it('styles banner, dialog, sheet and fullscreen variants', () => {
    expect(section).toContain('.ds-banner');
    expect(section).toContain('.ds-overlay-backdrop');
    expect(section).toContain('.ds-overlay--sheet');
    expect(section).toContain('.ds-overlay--fullscreen');
    expect(section).toContain('@media (min-width: 600px)');
    expect(section).toContain('var(--ds-z-overlay)');
    expect(section).toContain('var(--ds-z-toast)');
  });

  it('has no raw hex colours in the new section', () => {
    expect(section).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});

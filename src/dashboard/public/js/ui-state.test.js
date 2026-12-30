import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  emptyStateHtml, errorStateHtml, offlineBannerHtml, skeletonHtml, isOffline,
  OFFLINE_BANNER_DEFAULT,
} from './list-state.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');
const PAYLOAD = '<img src=x onerror=alert(1)>';

describe('DS6 empty state builder', () => {
  it('renders title, detail and a delegated next-step action', () => {
    const html = emptyStateHtml({
      title: 'No events yet', detail: 'Events you join will show here.',
      actionLabel: 'Browse tournaments', action: 'home.open-tournaments',
    });
    expect(html).toContain('class="empty-state"');
    expect(html).toContain('No events yet');
    expect(html).toContain('Events you join will show here.');
    expect(html).toContain('data-click="home.open-tournaments"');
    expect(html).toContain('Browse tournaments');
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it('omits the action button when no delegated action is given', () => {
    const html = emptyStateHtml({ title: 'Nothing here' });
    expect(html).not.toContain('<button');
    expect(html).not.toContain('empty-sub');
  });

  it('escapes caller-supplied copy', () => {
    const html = emptyStateHtml({ title: PAYLOAD, detail: PAYLOAD, actionLabel: PAYLOAD, action: 'x' });
    expect(html).not.toContain(PAYLOAD);
    expect(html).toContain('&lt;img');
  });
});

describe('DS6 error state builder', () => {
  it('renders an alert with a delegated Retry', () => {
    const html = errorStateHtml({
      title: 'Could not load', detail: 'The server did not respond.',
      retryAction: 'page.retry',
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain('Could not load');
    expect(html).toContain('data-click="page.retry"');
    expect(html).toContain('Retry');
    expect(html).not.toMatch(/\son[a-z]+=/i);
  });

  it('omits Retry when no retry action is given', () => {
    expect(errorStateHtml({ title: 'Failed' })).not.toContain('<button');
  });

  it('escapes caller-supplied copy', () => {
    const html = errorStateHtml({ title: PAYLOAD, detail: PAYLOAD, retryAction: 'x' });
    expect(html).not.toContain(PAYLOAD);
    expect(html).toContain('&lt;img');
  });
});

describe('DS6 offline banner builder', () => {
  it('announces offline without promising to send changes later, role=status', () => {
    const html = offlineBannerHtml();
    expect(html).toContain('class="ds-banner"');
    expect(html).toContain('role="status"');
    expect(html).toContain('You&#39;re offline');
    expect(html).toContain('Saved pages still open');
    // Only the code list queues changes; everything else asks to try again.
    expect(html).not.toMatch(/will send/i);
    expect(html).toBe(offlineBannerHtml({ message: OFFLINE_BANNER_DEFAULT }));
  });

  it('escapes a custom message', () => {
    const html = offlineBannerHtml({ message: PAYLOAD });
    expect(html).not.toContain(PAYLOAD);
    expect(html).toContain('&lt;img');
  });
});

describe('DS6 skeleton builder', () => {
  it('builds the requested number of skeleton blocks, hidden from AT', () => {
    const html = skeletonHtml({ lines: 4 });
    expect(html).toContain('class="skeleton-page"');
    expect(html).toContain('aria-hidden="true"');
    expect(html.match(/skeleton-block/g)).toHaveLength(4);
  });

  it('defaults to at least one block', () => {
    expect(skeletonHtml({ lines: 0 })).toContain('skeleton-block');
    expect(skeletonHtml()).toContain('skeleton-block');
  });
});

describe('DS6 isOffline', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  });

  it('is true only when navigator.onLine is exactly false', () => {
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    expect(isOffline()).toBe(true);
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
    expect(isOffline()).toBe(false);
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    expect(isOffline()).toBe(false);
  });
});

describe('DS6 toast + offline wiring in core.js', () => {
  const src = read('../core.js');

  it('toast lasts 5s with a status role (alert for errors)', () => {
    expect(src).toContain('const TOAST_DURATION_MS = 5000;');
    expect(src).toContain("type === 'error' ? 'alert' : 'status'");
  });

  it('toast pauses on hover and on focus, then resumes', () => {
    expect(src).toContain("t.addEventListener('mouseenter', pause);");
    expect(src).toContain("t.addEventListener('mouseleave', resume);");
    expect(src).toContain("t.addEventListener('focusin', pause);");
    expect(src).toContain("t.addEventListener('focusout',");
  });

  it('exposes an Undo toast helper and the offline banner helpers', () => {
    expect(src).toContain('function showUndoToast(message, onUndo)');
    expect(src).toContain("{ label: 'Undo', fn: onUndo }");
    expect(src).toContain('function showOfflineBanner(message)');
    expect(src).toContain('function hideOfflineBanner()');
    expect(src).toContain("window.addEventListener('offline'");
    expect(src).toContain("window.addEventListener('online', hideOfflineBanner);");
    expect(src).toContain('showUndoToast, showOfflineBanner, hideOfflineBanner');
  });

  it('setLoading reuses the shared skeleton builder', () => {
    expect(src).toContain("import { offlineBannerHtml, isOffline, skeletonHtml } from './js/list-state.js';");
    expect(src).toContain('html = skeletonHtml({ lines: 7 });');
  });
});

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('PRJ-46: a throwing renderer keeps the stuck-skeleton watchdog armed', () => {
  const app = read('app.js');
  const catchStart = app.indexOf('} catch (err) {');
  const catchBody = app.slice(catchStart, app.indexOf('};', catchStart));

  it('paints an error card with Retry when the renderer throws over the skeleton', () => {


    const skeletonCheck = catchBody.indexOf("querySelector('.skeleton-page')");
    const paint = catchBody.indexOf('setLoading(');
    const errorCard = catchBody.indexOf("ErrorState('Could not load this page'");
    const retryBtn = catchBody.indexOf('id="retry-page-btn"');
    const retryWiring = catchBody.indexOf('navigate(pageId, false)');
    expect(skeletonCheck).toBeGreaterThan(-1);
    expect(paint).toBeGreaterThan(skeletonCheck);
    expect(errorCard).toBeGreaterThan(paint);
    expect(retryBtn).toBeGreaterThan(errorCard);
    expect(retryWiring).toBeGreaterThan(retryBtn);
  });

  it('never disarms the watchdog in the catch', () => {




    expect(catchBody).not.toContain('disarmStuckSkeletonWatch');
    expect(catchBody).not.toContain('clearStuckSkeletonWatch');
  });

  it('marks the render failed so navigate() does not announce a page load', () => {
    expect(catchBody).toContain('renderFailed = true;');
    expect(app).toContain('if (rendered !== false) announceRoute(label);');
  });

  it('serializes page paints so a late render cannot overwrite a newer one', () => {



    expect(app).toContain('let _renderChain = Promise.resolve();');
    const wrapper = app.slice(app.indexOf('async function renderRoute('), app.indexOf('async function renderNow('));
    const wait = wrapper.indexOf('await previous;');
    const render = wrapper.indexOf('await renderNow(');
    expect(wait).toBeGreaterThan(-1);
    expect(render).toBeGreaterThan(wait);
    expect(wrapper).toContain('release();');
    const now = app.slice(app.indexOf('async function renderNow('));
    const afterWait = now.indexOf('if (isStale()) return false;');
    expect(afterWait).toBeGreaterThan(-1);
    expect(afterWait).toBeLessThan(now.indexOf('setLoading()'));
  });

  it('retries through navigate so a retry gets its own token', () => {
    expect(app).toContain('armStuckSkeletonWatch(() => navigate(pageId, false))');
    expect(app).not.toContain('armStuckSkeletonWatch(() => renderRoute(');
  });
});

describe('route change: title, focus and announcement', () => {
  const app = read('app.js');
  const html = read('index.html');

  it('sets document.title from the route label before pushState', () => {
    const title = app.indexOf('document.title = `${label} · MoonStomper`;');
    const push = app.indexOf('history.pushState({ pageId }, document.title,');
    expect(title).toBeGreaterThan(-1);
    expect(push).toBeGreaterThan(title);
    expect(app).toContain("history.pushState({ pageId }, document.title, '/' + pageId)");
  });

  it('moves focus to the main landmark after a completed navigation', () => {
    expect(app).toMatch(/function announceRoute\(label\)/);
    expect(app).toContain("main.setAttribute('tabindex', '-1')");
    expect(app).toContain('main.focus({ preventScroll: true })');
    const afterRender = app.indexOf('rendered = await renderRoute(fn, pageId, navId, navSignal);');
    const announce = app.indexOf('announceRoute(label);', afterRender);
    expect(announce).toBeGreaterThan(afterRender);
  });

  it('ships a polite visually hidden announcer and no inline handler', () => {
    const line = html.split('\n').find(l => l.includes('id="route-announcer"'));
    expect(line).toBeTruthy();
    expect(line).toContain('role="status"');
    expect(line).toContain('aria-live="polite"');
    expect(line).toContain('class="sr-only"');
    expect(line).not.toMatch(/\son[a-z]+=/i);
  });
});

describe('chat transcript live region', () => {
  const chat = read('modules/userChat.js');

  it('renders the message list as a polite additions log', () => {
    expect(chat).toMatch(/id="chat-messages"[^>]*class="chat-messages"[^>]*role="log"/);
    expect(chat).toMatch(/id="chat-messages"[^>]*aria-live="polite"/);
    expect(chat).toMatch(/id="chat-messages"[^>]*aria-relevant="additions"/);
    expect(chat).toMatch(/id="chat-messages"[^>]*aria-label="Chat transcript"/);
  });

  it('keeps a streaming bubble out of the live region', () => {
    expect(chat).toContain("div.setAttribute('aria-live', 'off');");
    expect(chat).toContain("div.setAttribute('aria-busy', 'true');");
  });

  it('announces the finished message with one write after clearing the opt-out', () => {
    const helper = chat.slice(chat.indexOf('function finalizeStreamBubble('));
    const clear = helper.indexOf("row.removeAttribute('aria-live')");
    const write = helper.indexOf('bodyEl.innerHTML = html');
    expect(clear).toBeGreaterThan(-1);
    expect(write).toBeGreaterThan(clear);

    const uses = chat.match(/finalizeStreamBubble\(/g) || [];
    expect(uses.length).toBeGreaterThanOrEqual(4);
  });

  it('hides the decorative typing indicator from assistive tech', () => {
    const typing = chat.slice(chat.indexOf('function appendTypingIndicator('));
    expect(typing).toContain("div.setAttribute('aria-hidden', 'true');");
  });

  it('stops an in-flight generation when the route changes', () => {
    expect(chat).toContain('getNavigationSignal()');
    expect(chat).toContain("navSignal.addEventListener('abort', abortOnNavigate, { once: true })");
    expect(chat).toContain("navSignal.removeEventListener('abort', abortOnNavigate)");
    // C4: the assistant may render into the Chat shell body, so the
    // transcript paint is `root.innerHTML` now; the abort bail must still
    // sit before it.
    const paint = chat.indexOf("root.innerHTML = `");
    const bail = chat.indexOf('if (navSignal?.aborted) return;', 0);
    expect(bail).toBeGreaterThan(-1);
    expect(bail).toBeLessThan(paint);
  });
});

describe('SH6 role decides what shows: no Server/Portal mode switch', () => {
  const app = read('app.js');
  const core = read('core.js');
  const html = read('index.html');

  it('has no mode switch or mode-toggle copy in the web shell', () => {
    for (const source of [app, core, html]) {
      expect(source).not.toMatch(/portal[-_ ]?mode/i);
      expect(source).not.toMatch(/server[-_ ]?mode/i);
      expect(source).not.toMatch(/mode[-_]?switch/i);
    }
  });

  it('shows Manage and Admin from the signed-in role only', () => {
    const core = read('core.js');
    expect(core).toContain("id: 'manage', destination: 'manage', entry: 'manage', label: 'Manage'");
    expect(core).toContain("roles: ['server_admin', 'owner']");
    expect(core).toContain("id: 'admin', destination: 'admin', entry: 'admin', label: 'Admin'");
    expect(core).toContain("roles: ['owner']");
    expect(core).toContain('function navItemAllowed(item, role, signedIn)');
    expect(app).toContain('getNavModel(State.user?.role || null)');
  });
});

describe('SH2 shell: five destinations, bottom bar / rail / sidebar', () => {
  const app = read('app.js');
  const core = read('core.js');
  const layout = read('layout.css');
  const html = read('index.html');

  it('defines Home, Events, Wiki, Chat and Me destinations', () => {
    const navStart = core.indexOf('const NAV_MODEL = [');
    const navEnd = core.indexOf('const ROUTE_EXTRA_LABELS', navStart);
    const navModel = core.slice(navStart, navEnd);
    const order = ["label: 'Home'", "label: 'Events'", "label: 'Wiki'", "label: 'Chat'", "label: 'Me'"];
    let last = -1;
    for (const marker of order) {
      const at = navModel.indexOf(marker);
      expect(at, marker).toBeGreaterThan(last);
      last = at;
    }
    for (const dest of ['home', 'events', 'wiki', 'chat', 'me']) {
      expect(navModel).toContain(`destination: '${dest}'`);
    }
  });

  it('adds Manage for server admins/owner and Admin for owner only', () => {
    expect(core).toContain("id: 'manage', destination: 'manage', entry: 'manage', label: 'Manage'");
    expect(core).toContain("roles: ['server_admin', 'owner']");
    expect(core).toContain("id: 'admin', destination: 'admin', entry: 'admin', label: 'Admin'");
    expect(core).toContain("roles: ['owner']");
  });

  it('marks destination and entry active with aria-current', () => {
    expect(app).toContain("b.dataset.destination === destId");
    expect(app).toContain("b.dataset.entry === entryId");
    expect(app).toContain("b.setAttribute('aria-current', 'page')");
  });

  it('uses a bottom bar under 600, a 72px rail at 600-1023, sidebar from 1024', () => {
    expect(layout).toContain('@media (max-width: 599px)');
    expect(layout).toContain('@media (min-width: 600px) and (max-width: 1023px)');
    expect(layout).toContain('@media (min-width: 1024px)');
    expect(layout).toContain('width: 72px;');
    expect(layout).toContain('margin-left: 72px !important;');
    expect(html).toContain('id="mobile-top-nav" aria-label="Primary navigation"');
  });

  it('renders only top-level sidebar links and keeps the whole-sidebar collapse', () => {
    expect(app).toContain("nav-destinations");
    expect(app).toContain('for (const item of destinations.filter((d) => d.id !== \'me\')) destGroup.appendChild(sidebarDestination(item));');
    expect(html).toContain('id="sidebar-user" data-click="app.navigate" data-page="me"');
    expect(html).toContain('id="topbar-account" data-click="app.navigate" data-page="me"');
    expect(app).toContain('for (const item of entries) sectionGroup.appendChild(sidebarDestination(item));');
    expect(app).not.toContain("el('div', 'nav-children')");
    expect(app).not.toContain('nav-section-toggle');
    expect(app).not.toContain('getNavSectionState');
    expect(app).not.toContain('moonstomper_nav_section_');
    expect(app).toContain('moonstomper_sidebar_collapsed');
  });
});

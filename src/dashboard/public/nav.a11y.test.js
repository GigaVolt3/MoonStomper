import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(__dirname, rel), 'utf8');

describe('navigate(): navigation token and abort', () => {
  const app = read('app.js');

  it('keeps a monotonic id and one AbortController per navigation', () => {
    expect(app).toContain('let _navSeq = 0;');
    expect(app).toContain('const navId = ++_navSeq;');
    expect(app).toContain('_navAbort.abort()');
    expect(app).toContain('_navAbort = new AbortController();');
    expect(app).toMatch(/export function getNavigationSignal\(\)/);
  });

  it('bails a stale render after the module await', () => {
    const runStart = app.indexOf('const run = async () => {');
    const awaitFn = app.indexOf('await fn();', runStart);
    const bail = app.indexOf('if (isStale()) return;', awaitFn);
    expect(runStart).toBeGreaterThan(-1);
    expect(awaitFn).toBeGreaterThan(runStart);
    expect(bail).toBeGreaterThan(awaitFn);

    expect(app).toMatch(/navId !== _navSeq/);
  });

  it('bails the fallback transition after its 140ms wait', () => {
    const wait = app.indexOf('await new Promise(r => setTimeout(r, 140));');
    const bail = app.indexOf('if (isStale()) return;', wait);
    const run = app.indexOf('await run();', wait);
    expect(wait).toBeGreaterThan(-1);
    expect(bail).toBeGreaterThan(wait);
    expect(run).toBeGreaterThan(bail);
  });

  it('bails a superseded render before the catch paints or toasts', () => {
    const catchStart = app.indexOf('} catch (err) {');
    const catchBody = app.slice(catchStart, app.indexOf('};', catchStart));
    const staleBail = catchBody.indexOf('if (isStale()) return;');
    const paint = catchBody.indexOf('setLoading(');
    expect(staleBail).toBeGreaterThan(-1);
    expect(staleBail).toBeLessThan(paint);
  });
});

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
    const push = app.indexOf('history.pushState({ pageId: baseRoute }, document.title,');
    expect(title).toBeGreaterThan(-1);
    expect(push).toBeGreaterThan(title);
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
    const paint = chat.indexOf("$('page-content').innerHTML = `");
    const bail = chat.indexOf('if (navSignal?.aborted) return;', 0);
    expect(bail).toBeGreaterThan(-1);
    expect(bail).toBeLessThan(paint);
  });
});

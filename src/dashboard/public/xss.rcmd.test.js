import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(__dirname, '..', 'public');

const RCMD_MARKER = '**Recommended wiki guide sections:**';






function decodeEntities(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escapeAttr(s) {
  return escapeText(s).replace(/"/g, '&quot;');
}

const VOID_TAGS = new Set(['br', 'img', 'input', 'hr', 'meta', 'link']);

class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.childNodes = [];
    this.nodeValue = '';
    this.tagName = '';
    this._attrs = new Map();
  }
  get attributes() { return this._attrs; }
  setAttribute(k, v) { this._attrs.set(String(k).toLowerCase(), String(v)); }
  getAttribute(k) { const v = this._attrs.get(String(k).toLowerCase()); return v === undefined ? null : v; }
  appendChild(c) { this.childNodes.push(c); return c; }
  get innerHTML() {
    return this.childNodes.map((c) => {
      if (c.nodeType === 3) return escapeText(c.nodeValue);
      if (c.nodeType === 8) return '';
      const tag = c.tagName.toLowerCase();
      const attrs = [...c._attrs.entries()].map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('');
      if (VOID_TAGS.has(tag)) return `<${tag}${attrs}>`;
      return `<${tag}${attrs}>${c.innerHTML}</${tag}>`;
    }).join('');
  }
}



function parseFragment(html) {
  const root = new FakeNode(1);
  const stack = [root];
  const src = String(html);
  const tagRe = /<\s*(\/?)\s*([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^>])*?)\/?>/g;
  let last = 0, m;
  const top = () => stack[stack.length - 1];
  while ((m = tagRe.exec(src)) !== null) {
    const [full, closing, rawName, rawAttrs = ''] = m;
    const text = src.slice(last, m.index);
    if (text) {

      top().appendChild(Object.assign(new FakeNode(3), { nodeValue: decodeEntities(text) }));
    }
    last = m.index + full.length;
    const name = rawName.toLowerCase();
    if (closing) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName.toLowerCase() === name) { stack.length = i; break; }
      }
      continue;
    }
    const el = new FakeNode(1);
    el.tagName = name.toUpperCase();
    const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*("([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
    let a;
    while ((a = attrRe.exec(rawAttrs)) !== null) {
      const val = a[3] ?? a[4] ?? a[5] ?? '';
      el.setAttribute(a[1], decodeEntities(val));
    }
    top().appendChild(el);
    if (!VOID_TAGS.has(name) && !/\/\s*$/.test(rawAttrs)) stack.push(el);
  }
  const tail = src.slice(last);
  if (tail) top().appendChild(Object.assign(new FakeNode(3), { nodeValue: decodeEntities(tail) }));
  return root;
}

class FakeElement extends FakeNode {
  constructor(tag = 'div') { super(1); this.tagName = String(tag).toUpperCase(); }
  set innerHTML(v) { this.childNodes = parseFragment(v).childNodes; }
  get innerHTML() { return super.innerHTML; }
  createElement(tag) { return new FakeElement(tag); }
  createTextNode(t) {
    return Object.assign(new FakeNode(3), { nodeValue: String(t) });
  }
}

let fakeDocument;
beforeAll(() => {



  fakeDocument = {
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (t) => Object.assign(new FakeNode(3), { nodeValue: String(t) }),
  };
  globalThis.document = fakeDocument;
});


function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}`);
  expect(start, `${name} not found`).toBeGreaterThan(-1);
  const bodyStart = src.indexOf('{', src.indexOf('(', start));
  let depth = 0, i = bodyStart;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}


function extractVar(src, name) {
  const start = src.indexOf(`var ${name}`);
  expect(start, `${name} not found`).toBeGreaterThan(-1);
  return src.slice(start, src.indexOf(';', start) + 1);
}


const ESC_HTML = `function escHtml(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}`;

const CANONICAL_ESCAPE = `function canonicalEscapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
var window = { escapeHtml: canonicalEscapeHtml };`;

function loadSanitizer(file) {
  const src = readFileSync(join(PUBLIC, file), 'utf8');
  const renderer = src.includes('function renderBotReply') ? 'renderBotReply' : 'renderAssistantContent';
  const rendererFn = renderer === 'renderBotReply'

    ? [extractFunction(src, 'renderBotReply'), extractFunction(src, 'renderMarkdown'),
       extractFunction(src, 'escapeHtml'), extractFunction(src, 'cleanMessageContent')].join('\n')
    : [extractFunction(src, 'renderAssistantContent'), extractFunction(src, 'formatChatContent'), ESC_HTML].join('\n');

  const body = [
    CANONICAL_ESCAPE,
    extractVar(src, 'RCMD_MARKER'),
    extractVar(src, 'RCMD_ALLOWED_TAGS'),
    extractVar(src, 'RCMD_ALLOWED_CLASS'),
    extractVar(src, 'RCMD_ALLOWED_DATA'),
    extractFunction(src, 'sanitizeRcmdCards'),
    rendererFn,
  ].join('\n');

  return (doc) => {
    const factory = new Function('document', `${body}\nreturn { sanitizeRcmdCards, render: ${renderer} };`);
    return factory(doc);
  };
}









const DANGEROUS_TAGS = new Set(['script', 'img', 'iframe', 'svg', 'object', 'embed', 'form', 'input', 'button', 'style', 'link', 'meta']);
const SAFE_TAGS = new Set(['div', 'span', 'p', 'strong', 'em', 'br', 'small', 'code', 'a', 'b', 'i']);

function findLiveMarkup(node, path = '') {
  for (const child of node.childNodes) {
    if (child.nodeType !== 1) continue;
    const tag = child.tagName.toLowerCase();
    if (DANGEROUS_TAGS.has(tag)) return `${path}/${tag}`;
    if (!SAFE_TAGS.has(tag)) return `${path}/${tag}(unexpected)`;
    for (const [attr, val] of child.attributes) {
      const name = attr.toLowerCase();
      if (name.startsWith('on')) return `${path}/${tag}[${name}]`;
      if (['href', 'src', 'xlink:href', 'action', 'formaction'].includes(name)) {
        if (!/^https?:\/\//i.test(val)) return `${path}/${tag}[${name}=${val}]`;
      }
      if (name === 'style') return `${path}/${tag}[style]`;
    }
    const nested = findLiveMarkup(child, `${path}/${tag}`);
    if (nested) return nested;
  }
  return null;
}

function hasLiveMarkup(html) {
  return findLiveMarkup(parseFragment(html)) !== null;
}

describe('recommendation-card XSS regression', () => {
  for (const file of ['modules/userChat.js']) {
    describe(file, () => {


      let mod;
      beforeAll(() => { mod = loadSanitizer(file)(fakeDocument); });

      it('keeps legitimate server-rendered card markup working', () => {
        const legit = '<div class="ms-chat-rcmd-card"><a href="https://wiki.example/x">Section</a></div>';
        const out = mod.sanitizeRcmdCards(legit);
        expect(out).toContain('ms-chat-rcmd-card');
        expect(out).toContain('href="https://wiki.example/x"');
        expect(out).toContain('Section');
      });

      it('keeps where a card leads, and no other data', () => {
        const out = mod.sanitizeRcmdCards('<button class="ms-rcmd-btn" data-slug="gear" data-section="s1" data-click="owner.navigate">Open</button>');
        expect(out).toContain('data-slug="gear"');
        expect(out).toContain('data-section="s1"');
        expect(out).not.toContain('data-click');
      });

      it('strips script tags', () => {
        const out = mod.sanitizeRcmdCards('<script>alert(1)</script><div class="c">ok</div>');

        expect(out.toLowerCase()).not.toContain('<script');
        expect(hasLiveMarkup(out)).toBe(false);
      });

      it('strips img onerror payloads', () => {
        const out = mod.sanitizeRcmdCards('<img src=x onerror="alert(1)">text');
        expect(hasLiveMarkup(out)).toBe(false);
      });

      it('strips inline event handlers on allowed tags', () => {
        const out = mod.sanitizeRcmdCards('<div class="c" onclick="alert(1)">x</div>');
        expect(out.toLowerCase()).not.toContain('onclick');
      });

      it('drops javascript: hrefs but keeps the element text', () => {
        const out = mod.sanitizeRcmdCards('<a href="javascript:alert(1)">click</a>');
        expect(hasLiveMarkup(out)).toBe(false);
        expect(out).toContain('click');
      });

      it('drops data:text/html hrefs', () => {
        const out = mod.sanitizeRcmdCards('<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>');
        expect(hasLiveMarkup(out)).toBe(false);
      });

      it('drops iframes, svgs and objects', () => {
        for (const payload of ['<iframe src="//evil"></iframe>', '<svg onload="alert(1)"></svg>', '<object data="x"></object>']) {
          const out = mod.sanitizeRcmdCards(payload);
          expect(hasLiveMarkup(out)).toBe(false);
        }
      });

      it('drops style attributes that could be used for UI redress', () => {
        const out = mod.sanitizeRcmdCards('<div class="c" style="position:fixed;inset:0">x</div>');
        expect(out.toLowerCase()).not.toContain('style=');
      });

      it('keeps http(s) links with safe rel', () => {
        const out = mod.sanitizeRcmdCards('<a href="https://ok.example/">x</a>');
        expect(out).toContain('href="https://ok.example/"');
        expect(out).toContain('rel="noopener noreferrer"');
      });

      it('a forged marker in model text cannot open an XSS sink', () => {



        const attack = `Sure!\n${RCMD_MARKER}<img src=x onerror="alert(1)">\n\n${RCMD_MARKER}<div class="ms-chat-rcmd-card"><a href="https://ok.example/">real</a></div>`;
        const html = mod.render(attack);
        expect(hasLiveMarkup(html)).toBe(false);
        expect(html).toContain('https://ok.example/');
      });

      it('does not escape the legitimate trailing card block', () => {
        const reply = `Answer text.\n\n${RCMD_MARKER}<div class="ms-chat-rcmd-card"><a href="https://ok.example/">Card</a></div>`;
        const html = mod.render(reply);
        expect(html).toContain('ms-chat-rcmd-card');
        expect(html).toContain('href="https://ok.example/"');
      });

      it('a payload with no marker at all stays escaped', () => {
        const html = mod.render('plain answer <img src=x onerror="alert(1)">');
        expect(hasLiveMarkup(html)).toBe(false);
      });
    });
  }
});
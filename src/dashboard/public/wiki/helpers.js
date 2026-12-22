import { escapeHtml } from '../js/render-safe.js';
import { enhanceOverlay } from '../js/overlay.js';

export function wikiInitIcons(root) {
  try {
    if (typeof window !== 'undefined' && window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons({ root: root || document.body });
    }
  } catch {}
}

export function wikiParseTags(tags) {
  if (Array.isArray(tags)) {
    return tags.map(function(t) { return String(t == null ? '' : t).trim(); }).filter(Boolean);
  }
  var raw = String(tags == null ? '' : tags).trim();
  if (!raw) return [];
  if (raw.charAt(0) === '[') {
    try {
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(function(t) { return String(t == null ? '' : t).trim(); }).filter(Boolean);
      }
    } catch {}
  }
  return raw.split(',').map(function(t) { return t.trim(); }).filter(Boolean);
}

export function wikiAttachOverlay(overlay, panel, onClose) {
  if (!overlay) return function() {};
  var target = panel || overlay.firstElementChild || overlay;
  var closed = false;
  var cleanup = function() {};
  function close() {
    if (closed) return;
    closed = true;
    cleanup();
    if (typeof onClose === 'function') onClose();
    if (overlay.isConnected) overlay.remove();
  }
  cleanup = enhanceOverlay(target, close);
  overlay._wikiClose = close;
  overlay.addEventListener('click', function(e) {
    if (e.target === overlay) close();
  });
  return close;
}

export function wikiCloseOverlay(idOrEl) {
  var el = typeof idOrEl === 'string' ? document.getElementById(idOrEl) : idOrEl;
  if (!el) return;
  if (typeof el._wikiClose === 'function') el._wikiClose();
  else el.remove();
}

export function wikiSlug(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
}

export const wikiEscape = escapeHtml;

export function ensureWikiV2Css() {
  if (document.querySelector('link[href*="wiki-v2.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/wiki-v2.css';
  document.head.appendChild(link);
}



var WIKI_SANITIZE_ALLOWED_TAGS = {
  A:1, ABBR:1, B:1, BLOCKQUOTE:1, BR:1, CODE:1, DD:1, DEL:1, DETAILS:1, DL:1, DT:1,
  EM:1, H1:1, H2:1, H3:1, H4:1, H5:1, H6:1, HR:1, I:1, IMG:1, INS:1, KBD:1, LI:1,
  MARK:1, OL:1, P:1, PRE:1, Q:1, S:1, SAMP:1, SMALL:1, SPAN:1, STRONG:1, SUB:1,
  SUMMARY:1, SUP:1, TABLE:1, TBODY:1, TD:1, TFOOT:1, TH:1, THEAD:1, TR:1, U:1, UL:1
};


var WIKI_SANITIZE_ALLOWED_ATTRS = {
  A: { href:1, title:1 },
  IMG: { src:1, alt:1, width:1, height:1, loading:1 },
  TD: { colspan:1, rowspan:1 }, TH: { colspan:1, rowspan:1 },
  OL: { start:1 }, LI: { value:1 }
};

function wikiSafeUrl(url) {
  var u = String(url || '').trim();
  if (!u || u.startsWith('#')) return u;
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (!/^[\w.-]+:/i.test(u)) return u;
  return null;
}






export function wikiSanitizeHtml(html) {
  if (typeof window === 'undefined' || !window.DOMParser) return '';
  var doc = new window.DOMParser().parseFromString(String(html || ''), 'text/html');
  var root = doc.body;

  function clean(node) {
    var children = Array.prototype.slice.call(node.childNodes);
    for (var i = 0; i < children.length; i++) {
      var child = children[i];
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1) { child.parentNode && child.parentNode.removeChild(child); continue; }
      var tag = child.tagName.toUpperCase();
      if (!WIKI_SANITIZE_ALLOWED_TAGS[tag] ||
          (tag === 'A' && child.getAttribute('href') !== null && wikiSafeUrl(child.getAttribute('href')) === null) ||
          (tag === 'IMG' && wikiSafeUrl(child.getAttribute('src')) === null)) {

        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED') {
          child.parentNode && child.parentNode.removeChild(child);
        } else {
          var frag = doc.createDocumentFragment();
          while (child.firstChild) frag.appendChild(child.firstChild);
          child.parentNode.replaceChild(frag, child);
        }
        continue;
      }
      var allowedAttrs = WIKI_SANITIZE_ALLOWED_ATTRS[tag] || {};
      Array.prototype.slice.call(child.attributes).forEach(function(attr) {
        var name = attr.name.toLowerCase();
        if (!allowedAttrs[name]) { child.removeAttribute(attr.name); return; }
        if (name === 'href' || name === 'src') {
          var safe = wikiSafeUrl(attr.value);
          if (safe === null) child.removeAttribute(attr.name);
          else child.setAttribute(name, safe);
        }
      });
      clean(child);
    }
  }
  clean(root);

  var holder = doc.createElement('div');
  while (root.firstChild) holder.appendChild(root.firstChild);
  return holder.innerHTML;
}

export function wikiDate(ts) {
  if (!ts) return 'Unknown';
  return new Date(ts).toLocaleDateString('en-US', { year:'numeric', month:'short', day:'numeric' });
}

export function wikiInlineText(text, columnName) {
  var out = wikiEscape(text).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  if (columnName) {
    var col = String(columnName).toLowerCase();
    var isRankCol = /tier|rating|rank|score|grade|pvp|pve|gvg/.test(col);
    if (isRankCol) {
      out = wikiApplyTierBadges(out);
    }
  }
  return out;
}

export function wikiRenderRichText(text) {
  if (!text) return '';
  if (typeof window !== 'undefined' && window.marked?.parse) {
    try {
      return wikiSanitizeHtml(window.marked.parse(text));
    } catch {  }
  }
  var paragraphs = String(text).split(/\n\n+/);
  return paragraphs.map(function(p) {
    var lines = p.split('\n').map(function(line) {
      return wikiInlineText(line);
    }).join('<br>');
    return '<p>' + lines + '</p>';
  }).join('');
}

export function wikiApplyTierBadges(text) {
  var S = '\x00';
  var t = text;
  t = t.replace(/\b(Rating|Rank|Tier|Grade|Score)\s*([:\-\u2013\u2014]\s*)(SS|S|A\+|A|B\+|B|C|D)\b/gi, function(m, label, sep, tier) {
    return label + sep + S + tier + S;
  });
  t = t.replace(/\b(PvE|PvP|GvG)\s*([:\-\u2013\u2014]\s*)(SS|S|A\+|A|B\+|B|C|D)\b/gi, function(m, ctx, sep, tier) {
    return ctx + sep + S + tier + S;
  });
  t = t.replace(/\b(SS|S|A\+|A|B\+|B|C|D)\s+in\s+(PvE|PvP|GvG)\b/gi, function(m, tier, ctx) {
    return S + tier + S + ' in ' + ctx;
  });
  t = t.replace(/\b(SS|S|A\+|A|B\+|B|C|D)\s+(tier|rank|rating)\b/gi, function(m, tier, kw) {
    return S + tier + S + ' ' + kw;
  });
  t = t.replace(/\x00(SS|S|A\+|A|B\+|B|C|D)\x00/gi, function(m, tier) {
    return wikiTierSpan(tier);
  });
  return t;
}

export function wikiTierSpan(tier) {
  var cls = tier.toUpperCase().replace('+', '').toLowerCase();
  if (cls === 'ss') cls = 'ss';
  else if (cls === 's') cls = 's';
  else if (cls === 'a+') cls = 'a';
  else if (cls === 'a') cls = 'a';
  else if (cls === 'b+') cls = 'b';
  else if (cls === 'b') cls = 'b';
  else if (cls === 'c') cls = 'c';
  else if (cls === 'd') cls = 'c';
  return '<span class="wiki-tier ' + cls + '">' + tier + '</span>';
}

export function wikiFormatName(text) {
  if (!text) return '';
  var t = String(text).trim();
  t = t.replace(/\s*[\u2013\u2014]\s*/g, ' \u2014 ');
  t = t.replace(/(\S)\s*-\s*(\S)/g, '$1 \u2014 $2');
  return t;
}

export function wikiJsArg(value) {
  return wikiEscape(JSON.stringify(String(value ?? '')));
}

export function wikiRelativeTime(ts) {
  if (!ts) return '';
  var diff = (Date.now() - new Date(ts).getTime()) / 1000;
  if (diff < 60)   return 'just now';
  if (diff < 3600) return Math.floor(diff / 60) + 'm ago';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h ago';
  if (diff < 604800) return Math.floor(diff / 86400) + 'd ago';
  return wikiDate(ts);
}

export function wikiAvatarColor(name) {
  var colors = ['var(--color-indigo-500)','var(--color-violet-500)','var(--color-cyan-500)','var(--color-green-500)','var(--color-gold-500)','var(--color-red-500)','var(--color-pink-600)','var(--color-blue-500)','var(--color-teal-500)','var(--color-orange-500)'];
  var hash = 0;
  for (var i = 0; i < (name || '').length; i++) hash = (name || '').charCodeAt(i) + ((hash << 5) - hash);
  return colors[Math.abs(hash) % colors.length];
}

export function wikiAvatarInitials(name) {
  var parts = (name || 'U').split(/[\s_-]/);
  return parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : (name || 'U').slice(0, 2).toUpperCase();
}

export function wikiSafeDecode(str) {
  if (!str || typeof str !== 'string') return str;
  try {
    if (/[\xc0-\xff][\x80-\xbf]/.test(str)) {
      return decodeURIComponent(escape(str));
    }
  } catch (e) {  }
  return str;
}

// True while the Wiki shell is still the mounted page. Delayed callbacks
// (undo toasts, awaits) use this before re-rendering so they never overwrite
// the page the user has since navigated to.
export function isWikiRouteActive() {
  try {
    if (typeof document === 'undefined') return false;
    if (!document.querySelector('.wiki-shell')) return false;
    if (typeof window !== 'undefined' && window.location) {
      var path = String(window.location.pathname || '').toLowerCase();
      var hash = String(window.location.hash || '').toLowerCase();
      if (path && path !== '/' && !path.startsWith('/index') && !/^\/wiki(?:\/|$)/i.test(path)) return false;
      if ((path === '/' || path.startsWith('/index')) && hash && !/^#\/?wiki(?:\b|[/?]|$)/.test(hash)) return false;
    }
    return true;
  } catch (e) {
    return false;
  }
}

export function wikiExtractTOC(blocks) {
  var toc = [];
  if (!Array.isArray(blocks)) return toc;
  blocks.forEach(function(block) {
    if (block.type === 'heading') {
      var data = block.data || {};
      toc.push({ id: wikiSlug(data.text || ''), text: data.text || '', level: data.level || 2 });
    }
  });
  return toc;
}

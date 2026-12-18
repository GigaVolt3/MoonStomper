import { wikiEscape, wikiRelativeTime, isWikiRouteActive } from './helpers.js';
import { delegate } from '../js/delegated.js';
import { getBookmarks, addBookmark, removeBookmark } from './bookmarks.js';
import { sortNewestFirst, parseDateMs } from '../modules/dateSort.js';

delegate('click', {
  'wiki.hub.filter-category': function (el) { window.wikiFilterCategory(el.dataset.category); },
  'wiki.hub.navigate': function (el) { window.wikiHubNavigate(el.dataset.slug); },
  'wiki.hub.search': function () { window.wikiShowSearch(); },
  'wiki.hub.remove-bookmark': function (el, event) {
    if (event) event.stopPropagation();
    var pageId = el.dataset.pageId;
    var title = el.dataset.title || '';
    var slug = el.dataset.slug || '';
    if (!pageId) return;
    removeBookmark(pageId);
    var row = el.closest('[data-bookmark-row]');
    if (row) row.remove();
    var list = document.getElementById('wiki-hub-bookmarks');
    if (list && !list.querySelector('[data-bookmark-row]')) {
      list.innerHTML = '<p class="wiki-muted">No bookmarks yet. Tap Bookmark on any guide to save it here.</p>';
    }
    var restore = function() {
      addBookmark({ id: pageId, title: title, slug: slug, savedAt: Date.now() });
      if (!isWikiRouteActive()) return;
      if (typeof window.renderWiki === 'function') window.renderWiki();
    };
    if (typeof window.undoToast === 'function') window.undoToast('Bookmark removed', restore);
  }
});

export function wikiCategoryIcon(name) {
  var n = (name || '').toLowerCase();
  if (/weapon|sword|spear|bow|lance/.test(n))  return '\u2694\ufe0f';
  if (/build|path|class|martial/.test(n))       return '\ud83c\udff9';
  if (/boss|enemy|monster/.test(n))             return '\ud83d\udc09';
  if (/gear|armor|equip|set/.test(n))           return '\ud83d\udee1\ufe0f';
  if (/skill|inner|way|ability/.test(n))        return '\u2728';
  if (/pvp|guild|war|gvg/.test(n))              return '\u26a1';
  if (/pve|quest|story|content/.test(n))        return '\ud83d\uddfa\ufe0f';
  if (/system|mechanic|stat|combat/.test(n))    return '\u2699\ufe0f';
  if (/progression|timeline|guide/.test(n))     return '\ud83d\udcc8';
  if (/lore|story|world/.test(n))               return '\ud83d\udcd6';
  return '\ud83d\udcda';
}

export function wikiRenderHub(pages, categories) {
  var totalEdits = pages.reduce(function(acc, p) { return acc + (p.revision_count || 0); }, 0);
  var contributors = pages.reduce(function(acc, p) { return acc + (p.contributor_count || 0); }, 0);

  var statsHtml = [
    { value: pages.length, label: 'Guides' },
    { value: categories.length, label: 'Categories' },
    { value: totalEdits, label: 'Edits' },
    { value: contributors, label: 'Contributors' }
  ].map(function(s) {
    return '<div class="wiki-hub-stat"><div class="wiki-hub-stat-value">' + s.value + '</div><div class="wiki-hub-stat-label">' + s.label + '</div></div>';
  }).join('');

  var catCards = (categories.length ? categories : []).map(function(cat) {
    var count = pages.filter(function(p) { return p.category === cat.name; }).length;
    var icon = wikiCategoryIcon(cat.name);
    return '<button class="wiki-category-card" data-click="wiki.hub.filter-category" data-category="' + wikiEscape(cat.name) + '">' +
      '<span class="wiki-category-card-icon">' + icon + '</span>' +
      '<span class="wiki-category-card-name">' + wikiEscape(cat.name) + '</span>' +
      '<span class="wiki-category-card-count">' + count + ' guide' + (count !== 1 ? 's' : '') + '</span>' +
      '</button>';
  }).join('');

  var sorted = sortNewestFirst(
    pages,
    function(p) { return parseDateMs(p && (p.updated_at ?? p.updatedAt ?? p.created_at ?? p.createdAt)) ?? 0; },
    function(p) { return String((p && (p.id ?? p.slug)) ?? ''); }
  );

  function makeGuideCard(p) {
    var tags = (p.tags || '').split(',').map(function(t) { return t.trim(); }).filter(Boolean).slice(0, 2);
    var tagHtml = tags.map(function(t) { return '<span class="wiki-guide-card-tag">' + wikiEscape(t) + '</span>'; }).join('');
    return '<button class="wiki-guide-card" data-click="wiki.hub.navigate" data-slug="' + wikiEscape(p.slug) + '">' +
      '<div class="wiki-guide-card-top"></div>' +
      '<div class="wiki-guide-card-body">' +
        '<div class="wiki-guide-card-category">' + wikiEscape(p.category || 'General') + '</div>' +
        '<div class="wiki-guide-card-title">' + wikiEscape(p.title) + '</div>' +
        (p.summary ? '<div class="wiki-guide-card-summary">' + wikiEscape(p.summary) + '</div>' : '') +
      '</div>' +
      '<div class="wiki-guide-card-footer">' +
        '<div class="wiki-guide-card-date"><svg width="11" height="11" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg>' + wikiRelativeTime(p.updated_at) + '</div>' +
        '<div class="wiki-guide-card-tags">' + tagHtml + '</div>' +
      '</div>' +
      '</button>';
  }

  var recentHtml = sorted.slice(0, 6).map(makeGuideCard).join('');

  var bookmarks = sortNewestFirst(
    getBookmarks(),
    function(b) { return parseDateMs(b && b.savedAt) ?? 0; },
    function(b) { return String((b && (b.pageId ?? b.slug)) ?? ''); }
  );
  var bookmarksHtml = bookmarks.length
    ? bookmarks.map(function(b) {
        return '<div data-bookmark-row style="display:flex;align-items:center;gap:6px;padding:8px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-card);">' +
          '<button class="btn btn-secondary btn-sm" data-click="wiki.hub.navigate" data-slug="' + wikiEscape(b.slug) + '">' + wikiEscape(b.title || b.slug) + '</button>' +
          '<button class="btn btn-secondary btn-sm" data-click="wiki.hub.remove-bookmark" data-page-id="' + wikiEscape(b.pageId) + '" data-title="' + wikiEscape(b.title || '') + '" data-slug="' + wikiEscape(b.slug || '') + '" aria-label="Remove bookmark" title="Remove bookmark">\u2715</button>' +
          '</div>';
      }).join('')
    : '<p class="wiki-muted">No bookmarks yet. Tap Bookmark on any guide to save it here.</p>';

  return '<div class="wiki-home">' +
    '<div class="wiki-hub-hero">' +
      '<div class="wiki-hub-hero-content">' +
        '<div class="wiki-hub-eyebrow"><span class="wiki-hub-eyebrow-badge">Community Wiki</span></div>' +
        '<div class="wiki-hub-title">Game Wiki</div>' +
        '<div class="wiki-hub-subtitle">The community-driven knowledge base. Find builds, guides, weapon stats, boss strategies, and more.</div>' +
        '<button class="wiki-hub-search" data-click="wiki.hub.search" style="background:none;border:1px solid rgba(var(--rgb-white), 0.12);display:flex;align-items:center;gap:10px;padding:10px 16px;max-width:520px;border-radius:12px;cursor:pointer;width:100%;transition:all 0.2s;">' +
          '<svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>' +
          '<span class="wiki-hub-search-label">Search the wiki...</span>' +
          '<span class="wiki-hub-search-kbd">\u2318K</span>' +
        '</button>' +
      '</div>' +
    '</div>' +
    '<div class="wiki-hub-stats">' + statsHtml + '</div>' +
    '<div class="wiki-hub-body">' +
      '<div>' +
        '<div class="wiki-hub-section-title"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg>Browse by Category</div>' +
        '<div class="wiki-hub-categories">' + (catCards || '<p class="wiki-muted">No categories yet.</p>') + '</div>' +
      '</div>' +
      '<div>' +
        '<div class="wiki-hub-section-title"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>Recently Updated</div>' +
        '<div class="wiki-hub-guide-grid">' + (recentHtml || '<p class="wiki-muted">No pages yet.</p>') + '</div>' +
      '</div>' +
      '<div>' +
        '<div class="wiki-hub-section-title"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-4-7 4V5z"/></svg>Your bookmarks</div>' +
        '<div class="wiki-hub-bookmarks" id="wiki-hub-bookmarks" style="display:flex;flex-wrap:wrap;gap:10px;">' + bookmarksHtml + '</div>' +
      '</div>' +
    '</div>' +
  '</div>';
}

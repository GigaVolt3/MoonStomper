import { wikiEscape, wikiRelativeTime, isWikiRouteActive, wikiParseTags } from './helpers.js';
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
  var icon = 'book-open';
  if (/pinned/.test(n)) icon = 'pin';
  else if (/weapon|sword|spear|bow|lance/.test(n)) icon = 'swords';
  else if (/build|path|class|martial/.test(n)) icon = 'compass';
  else if (/boss|enemy|monster/.test(n)) icon = 'skull';
  else if (/gear|armor|equip|set/.test(n)) icon = 'shield';
  else if (/skill|inner|way|ability/.test(n)) icon = 'sparkles';
  else if (/pvp|guild|war|gvg/.test(n)) icon = 'zap';
  else if (/pve|quest|story|content/.test(n)) icon = 'map';
  else if (/system|mechanic|stat|combat/.test(n)) icon = 'settings';
  else if (/progression|timeline|guide/.test(n)) icon = 'trending-up';
  else if (/lore|story|world/.test(n)) icon = 'book-text';
  return '<i data-lucide="' + icon + '" aria-hidden="true"></i>';
}

export function wikiRenderHub(pages, categories) {
  var totalEdits = pages.reduce(function(acc, p) { return acc + (p.revision_count || 0); }, 0);
  var contributors = pages.reduce(function(acc, p) { return acc + (p.contributor_count || 0); }, 0);

  var statItems = [
    { value: pages.length, singular: 'guide', plural: 'guides' },
    { value: categories.length, singular: 'category', plural: 'categories' },
    { value: totalEdits, singular: 'edit', plural: 'edits' },
    { value: contributors, singular: 'contributor', plural: 'contributors' }
  ].filter(function(s) { return s.value > 0; });

  var statsHtml = statItems.length
    ? '<p class="wiki-hub-stats">' + statItems.map(function(s) {
        return '<span class="wiki-hub-stat">' + s.value + ' ' + (s.value === 1 ? s.singular : s.plural) + '</span>';
      }).join('<span class="wiki-hub-stat-sep" aria-hidden="true"> &middot; </span>') + '</p>'
    : '';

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
    var tags = wikiParseTags(p.tags).slice(0, 2);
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
        return '<div data-bookmark-row style="display:flex;align-items:center;gap:6px;padding:8px 12px;border:1px solid var(--ds-border);border-radius:var(--ds-r-control);background:var(--ds-surface);">' +
          '<button class="btn btn-secondary btn-sm" data-click="wiki.hub.navigate" data-slug="' + wikiEscape(b.slug) + '">' + wikiEscape(b.title || b.slug) + '</button>' +
          '<button class="btn btn-secondary btn-sm" data-click="wiki.hub.remove-bookmark" data-page-id="' + wikiEscape(b.pageId) + '" data-title="' + wikiEscape(b.title || '') + '" data-slug="' + wikiEscape(b.slug || '') + '" aria-label="Remove bookmark" title="Remove bookmark">\u2715</button>' +
          '</div>';
      }).join('')
    : '<p class="wiki-muted">No bookmarks yet. Tap Bookmark on any guide to save it here.</p>';

  var isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
  var searchKbd = isMac ? '\u2318K' : 'Ctrl K';

  return '<div class="wiki-home">' +
    '<div class="wiki-hub-hero">' +
      '<div class="wiki-hub-hero-content">' +
        '<div class="wiki-hub-eyebrow"><span class="wiki-hub-eyebrow-badge">Community Wiki</span></div>' +
        '<div class="wiki-hub-title">Game Wiki</div>' +
        '<div class="wiki-hub-subtitle">The community-driven knowledge base. Find builds, guides, weapon stats, boss strategies, and more.</div>' +
        '<button type="button" class="wiki-hub-search" data-click="wiki.hub.search">' +
          '<i data-lucide="search" aria-hidden="true"></i>' +
          '<span class="wiki-hub-search-label">Search the wiki...</span>' +
          '<span class="wiki-hub-search-kbd">' + searchKbd + '</span>' +
        '</button>' +
      '</div>' +
    '</div>' +
    statsHtml +
    '<div class="wiki-hub-body">' +
      '<div>' +
        '<div class="wiki-hub-section-title"><i data-lucide="list" aria-hidden="true"></i>Browse by Category</div>' +
        '<div class="wiki-hub-categories">' + (catCards || '<p class="wiki-muted">No categories yet.</p>') + '</div>' +
      '</div>' +
      '<div>' +
        '<div class="wiki-hub-section-title"><i data-lucide="clock" aria-hidden="true"></i>Recently Updated</div>' +
        '<div class="wiki-hub-guide-grid">' + (recentHtml || '<p class="wiki-muted">No pages yet.</p>') + '</div>' +
      '</div>' +
      '<div>' +
        '<div class="wiki-hub-section-title"><i data-lucide="bookmark" aria-hidden="true"></i>Your bookmarks</div>' +
        '<div class="wiki-hub-bookmarks" id="wiki-hub-bookmarks">' + bookmarksHtml + '</div>' +
      '</div>' +
    '</div>' +
  '</div>';
}

import { initContext } from './context.js';
import { $ } from './context.js';
import { api, toast } from './context.js';
import { getState } from './context.js';
import { ensureWikiV2Css, wikiEscape, wikiInlineText, wikiDate, wikiRelativeTime, wikiJsArg, wikiAvatarColor, wikiAvatarInitials, isWikiRouteActive } from './helpers.js';
import { wikiNavItemHtml } from '../js/render-safe.js';
import { wikiCategoryIcon } from './hub.js';
import { toggleTheme, getTheme } from './theme.js';
import { getCachedCategories, setCachedCategories } from './state.js';
import { delegate } from '../js/delegated.js';
import { wikiFetchJson, wikiOfflineBannerHtml, wikiOfflineErrorHtml, clearWikiOfflineCache } from './offline-cache.js';
import { getHistory, clearHistory } from './bookmarks.js';
import { confirmAction } from '../js/ui-kit.js';

import './blocks/heading.js';
import './blocks/text.js';
import './blocks/markdown.js';
import './blocks/image.js';
import './blocks/video.js';
import './blocks/table.js';
import './blocks/skill-card.js';
import './blocks/build-card.js';
import './blocks/warning.js';
import './blocks/patch-note.js';
import './blocks/tabs.js';
import './blocks/accordion.js';
import './blocks/quote.js';
import './blocks/divider.js';
import './blocks/gallery.js';
import './blocks/progress.js';
import './blocks/stat-card.js';
import './blocks/gear-card.js';
import './blocks/pros-cons.js';
import './blocks/columns.js';
import './blocks/callout.js';
import './blocks/code-block.js';
import './blocks/checklist.js';
import './blocks/list.js';
import './blocks/container.js';
import './blocks/card.js';
import './blocks/spacer.js';
import './blocks/button.js';
import './blocks/embed.js';
import './blocks/spoiler.js';
import './blocks/timeline.js';
import './blocks/hero.js';

import { wikiRenderBlocks } from './render.js';
import { registry } from './blocks/registry.js';
import { wikiGetTemplate } from './templates.js';
import { wikiRenderHub } from './hub.js';

import './media-library.js';
import './editor.js';
import './comments.js';
import './reactions.js';
import './create.js';
import './save.js';
import './history.js';
import './lock.js';
import './search.js';
import './theme.js';
import './bookmarks.js';
import './related.js';
import './content-sync.js';
import './migrate-content.js';
import './version-timeline.js';
import { wikiLoadPageContent, wikiLoadNavPage, wikiNavigateAndHighlight } from './page-loader.js';

delegate('click', {
  'wiki.index.create-page': function () { window.wikiShowCreateForm(); },
  'wiki.index.search': function () { window.wikiShowSearch(); },
  'wiki.index.toggle-theme': function () { window.wikiToggleTheme(); },
  'wiki.index.offline-saved': function () { window.wikiShowOfflineSaved(); },
  'wiki.index.close-offline-saved': function () { document.getElementById('wiki-offline-saved-overlay')?.remove(); },
  'wiki.index.clear-history': async function () {
    var ok = await confirmAction({
      title: 'Clear reading history?',
      body: 'Remove your saved reading history on this device? This cannot be undone.',
      confirmLabel: 'Clear history',
      danger: true
    });
    if (!ok) return;
    clearHistory();
    toast('Reading history cleared.', 'success');
    window.wikiShowOfflineSaved();
  },
  'wiki.index.clear-offline-cache': async function () {
    var ok = await confirmAction({
      title: 'Clear offline cache?',
      body: 'Remove saved wiki pages from this device? You will need a connection to read them again.',
      confirmLabel: 'Clear cache',
      danger: true
    });
    if (!ok) return;
    clearWikiOfflineCache();
    toast('Offline cache cleared.', 'success');
    window.wikiShowOfflineSaved();
  }
});

export async function renderWiki() {
  ensureWikiV2Css();
  const container = $('page-content');
  container.innerHTML = '<div class="wiki-shell"><aside class="wiki-left-sidebar google-anno-skip" id="wiki-left-sidebar"><div class="wiki-search-wrap"><svg class="search-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg><input type="text" id="wiki-search" placeholder="Filter pages..." aria-label="Filter wiki pages in navigation" role="searchbox" autocomplete="off"></div><div class="wiki-nav-actions">' + (getState().user ? '<button class="btn btn-primary btn-sm wiki-create-btn" data-click="wiki.index.create-page">+ New Page</button>' : '') + '<button class="btn btn-secondary btn-sm" data-click="wiki.index.search"><svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>Search</button><button class="wiki-theme-toggle" id="wiki-theme-toggle" data-click="wiki.index.toggle-theme" title="Toggle theme" aria-label="Toggle theme" style="padding:4px 8px;font-size:0.75rem;"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/></svg> <span id="wiki-theme-label" data-wiki-theme-label>' + (getTheme() === 'light' ? 'Dark Mode' : 'Light Mode') + '</span></button></div><div class="wiki-nav-scroll" id="wiki-nav"><div class="wiki-loading"><div class="loading-spinner"></div>Loading...</div></div><div style="padding:8px 12px;border-top:1px solid var(--border-color,var(--color-neutral-700));margin-top:8px;"><button class="wiki-theme-toggle" id="wiki-offline-saved-btn" data-click="wiki.index.offline-saved" title="Offline &amp; saved pages" aria-label="Offline &amp; saved pages"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-4-7 4V5z"/></svg> <span>Offline &amp; saved pages</span></button></div></aside><div class="wiki-nav-overlay" id="wiki-nav-overlay"></div><main class="wiki-content-area"><div class="wiki-mobile-bar"><button class="wiki-mobile-bar-btn" id="wiki-nav-toggle"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg> Wiki</button><button class="wiki-mobile-bar-btn" id="wiki-mobile-theme-toggle" data-click="wiki.index.toggle-theme" aria-label="Toggle theme" title="Toggle theme"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/></svg> <span data-wiki-theme-label>' + (getTheme() === 'light' ? 'Dark Mode' : 'Light Mode') + '</span></button></div><div class="wiki-content-scroll" id="wiki-content"><div class="wiki-loading"><div class="loading-spinner"></div>Loading wiki...</div></div></main><aside class="wiki-toc-sidebar google-anno-skip" id="wiki-toc"><div class="wiki-toc-header"><span class="wiki-toc-header-label">On This Page</span><button class="wiki-toc-toggle" id="wiki-toc-toggle" type="button" title="Hide table of contents" aria-label="Hide table of contents" aria-expanded="true" style="width:auto;padding:0 6px;gap:4px;"><svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg><span class="wiki-toc-toggle-label" style="font-size:11px;line-height:1;white-space:nowrap;">Hide</span></button></div><div class="wiki-toc-list" id="wiki-toc-list"><p style="padding:8px;font-size:0.78rem;color:var(--text-muted);">Select a page.</p></div></aside></div>';


  var tocSidebar = $('wiki-toc');
  var tocToggle = $('wiki-toc-toggle');
  if (tocSidebar && tocToggle) {
    var tocKey = 'wiki-toc-collapsed';
    var tocLabel = tocToggle.querySelector('.wiki-toc-toggle-label');
    var syncTocToggle = function(collapsed) {
      tocToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      tocToggle.title = collapsed ? 'Show table of contents' : 'Hide table of contents';
      tocToggle.setAttribute('aria-label', collapsed ? 'Show table of contents' : 'Hide table of contents');
      if (tocLabel) {
        tocLabel.textContent = collapsed ? 'Show' : 'Hide';
        tocLabel.style.display = collapsed ? 'none' : '';
      }
    };
    try {
      if (localStorage.getItem(tocKey) === '1') {
        tocSidebar.classList.add('collapsed');
        syncTocToggle(true);
      }
    } catch (e) {}
    tocToggle.addEventListener('click', function() {
      var collapsed = tocSidebar.classList.toggle('collapsed');
      syncTocToggle(collapsed);
      try { localStorage.setItem(tocKey, collapsed ? '1' : '0'); } catch (e) {}
    });
  }

  var pagesResult = await wikiFetchJson('/api/wiki/pages');
  if (!isWikiRouteActive() || !$('wiki-content')) return;
  var pages = pagesResult.data;
  var contentScroll = $('wiki-content');
  if (!pages) {
    contentScroll.innerHTML = wikiOfflineErrorHtml();
    var wikiRetryBtn = $('wiki-load-retry');
    if (wikiRetryBtn) wikiRetryBtn.addEventListener('click', function () { renderWiki(); });
    return;
  }

  var cachedCategories = getCachedCategories();
  var categories = cachedCategories || await api('/api/wiki/categories');
  if (!isWikiRouteActive() || !$('wiki-content')) return;
  if (categories) setCachedCategories(categories);

  contentScroll.dataset.offline = pagesResult.offline ? '1' : '0';
  contentScroll.innerHTML = (pagesResult.offline ? wikiOfflineBannerHtml(pagesResult.cachedAt) : '') + wikiRenderHub(pages, categories || []);
  var wikiHomeReconnect = contentScroll.querySelector('#wiki-offline-reconnect');
  if (wikiHomeReconnect) wikiHomeReconnect.addEventListener('click', function () { renderWiki(); });

  var progressBar = document.createElement('div');
  progressBar.id = 'wiki-reading-progress-bar';
  progressBar.style.cssText = 'position:absolute;top:0;left:0;height:2px;width:0;background:var(--accent,var(--color-indigo-400));z-index:50;transition:width 0.1s linear;';
  contentScroll.style.position = 'relative';
  contentScroll.appendChild(progressBar);
  contentScroll.addEventListener('scroll', function() {
    var max = contentScroll.scrollHeight - contentScroll.clientHeight;
    progressBar.style.width = (max > 0 ? Math.min(contentScroll.scrollTop / max * 100, 100) : 0) + '%';
  });

  const nav = $('wiki-nav');
  nav.innerHTML = '';
  nav.setAttribute('role', 'tree');
  nav.setAttribute('aria-label', 'Wiki pages navigation');

  var allNavItems = [];




  var navTargetSlug = (new URLSearchParams(window.location.search || (window.location.hash.split('?')[1] || ''))).get('page');

  function buildNavItems(catName, catPages) {
    var icon = wikiCategoryIcon(catName);




    var catEl = document.createElement('div');
    catEl.className = 'wiki-nav-category';
    catEl.dataset.category = catName;
    catEl.setAttribute('role', 'treeitem');
    catEl.setAttribute('aria-label', catName + ' category');
    var catHeader = document.createElement('div');
    catHeader.className = 'wiki-nav-category-header';
    catHeader.innerHTML = '<span class="wiki-nav-category-icon">' + icon + '</span>' + wikiEscape(catName) + '<span class="wiki-nav-collapse-icon">\u25bc</span>';
    catEl.appendChild(catHeader);

    var holdsTarget = navTargetSlug && catPages.some(function(p) { return p.slug === navTargetSlug; });
    if (!holdsTarget) catEl.classList.add('collapsed');
    catHeader.setAttribute('role', 'button');
    catHeader.setAttribute('tabindex', '0');
    catHeader.setAttribute('aria-expanded', holdsTarget ? 'true' : 'false');
    var toggleCat = function() {
      var collapsed = catEl.classList.toggle('collapsed');
      catHeader.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    };
    catHeader.addEventListener('click', toggleCat);
    catHeader.addEventListener('keydown', function(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCat(); } });
    nav.appendChild(catEl);
    catPages.forEach(function(p) {
      var btn = document.createElement('button');
      btn.className = 'wiki-nav-item';
      btn.dataset.slug = p.slug;
      btn.dataset.title = p.title;
      btn.dataset.type = p.page_type || 'standard';
      btn.setAttribute('role', 'treeitem');
      btn.setAttribute('aria-label', p.title + (p.status === 'draft' ? ' (draft)' : '') + (p.needs_update ? ' (needs update)' : '') + (p.locked ? ' (locked)' : ''));
      btn.innerHTML = wikiNavItemHtml(p);
      if (p.needs_update) btn.classList.add('needs-update');
      if (p.locked) btn.classList.add('locked');
      if (p.status === 'draft') btn.style.opacity = '0.6';
      btn.title = p.title + (p.status === 'draft' ? ' \u2014 Draft' : '') + (p.needs_update ? ' \u2014 Needs Update' : '') + (p.locked ? ' \u2014 Locked' : '');
      btn.onclick = function() { wikiLoadNavPage(p, btn); };
      catEl.appendChild(btn);
      allNavItems.push({ el: btn, title: p.title.toLowerCase(), slug: p.slug });
    });
  }

  var pinnedPages = pages.filter(function(p) { return p.is_pinned; });
  if (pinnedPages.length > 0) {
    buildNavItems('\uD83D\uDCCC Pinned', pinnedPages);
  }

  var unpinnedPages = pages.filter(function(p) { return !p.is_pinned; });

  if (categories && categories.length) {
    categories.forEach(function(cat) {
      var catPages = unpinnedPages.filter(function(p) { return p.category === cat.name; });
      if (!catPages.length) return;
      buildNavItems(cat.name, catPages);
    });
  } else {
    var seenCats = {};
    unpinnedPages.forEach(function(p) {
      var cat = p.category || 'General';
      if (!seenCats[cat]) seenCats[cat] = [];
      seenCats[cat].push(p);
    });
    Object.keys(seenCats).forEach(function(cat) {
      buildNavItems(cat, seenCats[cat]);
    });
  }

  var wikiSearchTimer;
  const searchInput = $('wiki-search');
  if (searchInput) {
    try {
      const savedQ = sessionStorage.getItem('ms_wiki_search') || '';
      if (savedQ) {
        searchInput.value = savedQ;
        const low = savedQ.toLowerCase();
        allNavItems.forEach(function(item) {
          item.el.style.display = item.title.indexOf(low) >= 0 ? '' : 'none';
        });
      }
    } catch (e) {}

    searchInput.addEventListener('input', function(e) {
      clearTimeout(wikiSearchTimer);
      const val = e.target.value;
      try { sessionStorage.setItem('ms_wiki_search', val); } catch (err) {}
      wikiSearchTimer = setTimeout(function() {
        var q = val.toLowerCase();
        allNavItems.forEach(function(item) {
          item.el.style.display = item.title.indexOf(q) >= 0 ? '' : 'none';
        });
      }, 150);
    });
  }

  const wikiSidebar = document.getElementById('wiki-left-sidebar');
  const wikiOverlay = document.getElementById('wiki-nav-overlay');
  const wikiNavToggle = document.getElementById('wiki-nav-toggle');
  const isNavOpen = function() { return wikiSidebar && wikiSidebar.classList.contains('wiki-nav-open'); };
  const openWikiNav  = function() { wikiSidebar.classList.add('wiki-nav-open'); wikiOverlay.style.display = 'block'; };
  const closeWikiNav = function() { wikiSidebar.classList.remove('wiki-nav-open'); wikiOverlay.style.display = 'none'; };
  const toggleWikiNav = function() { if (isNavOpen()) closeWikiNav(); else openWikiNav(); };
  if (wikiNavToggle) wikiNavToggle.addEventListener('click', toggleWikiNav);
  if (wikiOverlay) wikiOverlay.addEventListener('click', closeWikiNav);
  allNavItems.forEach(function(item) {
    item.el.addEventListener('click', function() { if (window.innerWidth <= 768) closeWikiNav(); });
  });

  if (pages.length > 0) {
    const queryParams = new URLSearchParams(window.location.search || (window.location.hash.split('?')[1] || ''));
    const targetSlug = navTargetSlug;
    let targetBtn = null;
    if (targetSlug) {
      targetBtn = Array.from(nav.querySelectorAll('.wiki-nav-item')).find(function(item) { return item.dataset.slug === targetSlug; });
    }
    if (targetBtn) {
      targetBtn.click();
    } else if (window.innerWidth <= 768) {
      // Phones: show the page list first; desktop stays on the hub.
      openWikiNav();
    }
  }

  if (!window._wikiKeyHandlerBound) {
    window._wikiKeyHandlerBound = true;
    document.addEventListener('keydown', function(e) {
      if (!document.querySelector('.wiki-shell')) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof window.wikiShowSearch === 'function') window.wikiShowSearch();
        return;
      }
      if (e.key === 'Escape') {
        var overlays = Array.from(document.querySelectorAll('.modal-overlay')).filter(function(el) {
          return el.id && el.id.indexOf('wiki-') === 0;
        });
        var top = overlays[overlays.length - 1];
        if (top) { top.remove(); }
      }
    }, true);
  }

  window.removeEventListener('popstate', wikiPopState);
  window.addEventListener('popstate', wikiPopState);
}

window.wikiFilterCategory = function(catName) {
  if (!catName) return;
  var groups = Array.from(document.querySelectorAll('.wiki-nav-category'));
  var catBtn = groups.find(function(item) { return item.dataset.category === catName; });
  if (!catBtn) {
    document.querySelectorAll('.wiki-nav-item').forEach(function(item) { item.style.display = ''; });
    return;
  }
  groups.forEach(function(group) {
    var match = group === catBtn;
    group.style.display = match ? '' : 'none';
    if (match) {
      group.classList.remove('collapsed');
      var header = group.querySelector('.wiki-nav-category-header');
      if (header) header.setAttribute('aria-expanded', 'true');
    }
  });
  var sidebar = document.getElementById('wiki-left-sidebar');
  var overlay = document.getElementById('wiki-nav-overlay');
  if (window.innerWidth <= 768 && sidebar) {
    sidebar.classList.add('wiki-nav-open');
    if (overlay) overlay.style.display = 'block';
  }
  catBtn.scrollIntoView({ behavior: 'smooth' });
};

window.wikiHubNavigate = function(slug) {
  var navItem = Array.from(document.querySelectorAll('.wiki-nav-item')).find(function(item) { return item.dataset.slug === slug; });
  if (navItem) navItem.click();
};

window.renderWiki = renderWiki;

function wikiPopState(e) {
  const urlParams = window.location.search || (window.location.hash.split('?')[1] || '');
  const queryParams = new URLSearchParams(urlParams);
  const targetSlug = queryParams.get('page');
  if (targetSlug) {
    const targetBtn = Array.from(document.querySelectorAll('.wiki-nav-item')).find(function(item) { return item.dataset.slug === targetSlug; });
    if (targetBtn) targetBtn.click();
  } else {
    wikiGoHome();
  }
}

window.wikiGoHome = function() {
  try {
    var loc = window.location;
    var search = loc.search || '';
    var hash = loc.hash || '';
    var nextUrl = null;
    if (hash) {
      var hashBody = hash.slice(1);
      var qi = hashBody.indexOf('?');
      var hashBase = qi >= 0 ? hashBody.slice(0, qi) : hashBody;
      var hashParams = new URLSearchParams(qi >= 0 ? hashBody.slice(qi + 1) : '');
      hashParams.delete('page');
      var hashQuery = hashParams.toString();
      var searchParams = new URLSearchParams(search);
      searchParams.delete('page');
      var cleanSearch = searchParams.toString();
      nextUrl = loc.pathname + (cleanSearch ? '?' + cleanSearch : '') + '#' + hashBase + (hashQuery ? '?' + hashQuery : '');
    } else if (search) {
      var params = new URLSearchParams(search);
      params.delete('page');
      var qs = params.toString();
      nextUrl = loc.pathname + (qs ? '?' + qs : '');
    }
    if (nextUrl && nextUrl !== (loc.pathname + search + hash)) {
      history.replaceState(history.state, '', nextUrl);
    }
  } catch (e) {}
  var groups = document.querySelectorAll('.wiki-nav-category');
  if (groups.length) {
    groups.forEach(function(group) { group.style.display = ''; });
    document.querySelectorAll('.wiki-nav-item').forEach(function(item) { item.style.display = ''; });
    renderWiki();
    return;
  }
  renderWiki();
};

window.wikiToggleTheme = function() {
  var next = toggleTheme();
  var text = next === 'light' ? 'Dark Mode' : 'Light Mode';
  document.querySelectorAll('#wiki-theme-label, [data-wiki-theme-label]').forEach(function(label) {
    label.textContent = text;
  });
};

window.wikiShowOfflineSaved = function() {
  var existing = document.getElementById('wiki-offline-saved-overlay');
  if (existing) existing.remove();
  var history = getHistory();
  var historyHtml = history.length
    ? history.map(function(h) {
        return '<button type="button" class="btn btn-secondary btn-sm" style="width:100%;justify-content:flex-start;" data-click="wiki.hub.navigate" data-slug="' + wikiEscape(h.slug || '') + '">' + wikiEscape(h.title || h.slug || '') + '</button>';
      }).join('')
    : '<p class="wiki-muted" style="font-size:0.8rem;">No reading history yet.</p>';
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-offline-saved-overlay';
  overlay.innerHTML = '<div class="wiki-edit-block-modal" style="max-width:480px;">' +
    '<div class="wiki-edit-modal-header"><h3>Offline &amp; saved pages</h3><button class="btn btn-secondary btn-sm" data-click="wiki.index.close-offline-saved" aria-label="Close">\u2715</button></div>' +
    '<div class="wiki-edit-modal-body" style="padding:16px;display:flex;flex-direction:column;gap:14px;">' +
      '<div><div style="font-weight:600;margin-bottom:6px;">Reading history</div>' +
        '<div style="display:flex;flex-direction:column;gap:6px;max-height:180px;overflow-y:auto;">' + historyHtml + '</div>' +
        (history.length ? '<button type="button" class="btn btn-danger btn-sm" data-click="wiki.index.clear-history" style="margin-top:8px;">Clear reading history</button>' : '') +
      '</div>' +
      '<div style="border-top:1px solid var(--border);padding-top:12px;">' +
        '<div style="font-weight:600;margin-bottom:6px;">Offline cache</div>' +
        '<p class="wiki-muted" style="font-size:0.8rem;margin-bottom:8px;">Saved wiki pages kept on this device for offline reading.</p>' +
        '<button type="button" class="btn btn-danger btn-sm" data-click="wiki.index.clear-offline-cache">Clear offline cache</button>' +
      '</div>' +
    '</div>' +
  '</div>';
  document.body.appendChild(overlay);
};

export { renderWikiAdmin } from './admin.js';
export { wikiNavigateAndHighlight };

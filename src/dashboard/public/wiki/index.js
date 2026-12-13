import { initContext } from './context.js';
import { $ } from './context.js';
import { api, toast } from './context.js';
import { getState } from './context.js';
import { ensureWikiV2Css, wikiEscape, wikiInlineText, wikiDate, wikiRelativeTime, wikiJsArg, wikiAvatarColor, wikiAvatarInitials } from './helpers.js';
import { wikiNavItemHtml } from '../js/render-safe.js';
import { wikiCategoryIcon } from './hub.js';
import { toggleTheme, getTheme } from './theme.js';
import { getCachedCategories, setCachedCategories } from './state.js';
import { delegate } from '../js/delegated.js';
import { wikiFetchJson, wikiOfflineBannerHtml, wikiOfflineErrorHtml } from './offline-cache.js';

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
  'wiki.index.toggle-theme': function () { window.wikiToggleTheme(); }
});

export async function renderWiki() {
  ensureWikiV2Css();
  const container = $('page-content');
  container.innerHTML = '<div class="wiki-shell"><aside class="wiki-left-sidebar google-anno-skip" id="wiki-left-sidebar"><div class="wiki-search-wrap"><svg class="search-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg><input type="text" id="wiki-search" placeholder="Search guides..." aria-label="Search wiki pages" role="searchbox" autocomplete="off"></div><div class="wiki-nav-actions">' + (getState().user ? '<button class="btn btn-primary btn-sm wiki-create-btn" data-click="wiki.index.create-page">+ New Page</button>' : '') + '<button class="btn btn-secondary btn-sm" data-click="wiki.index.search"><svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg>Search</button></div><div class="wiki-nav-scroll" id="wiki-nav"><div class="wiki-loading"><div class="loading-spinner"></div>Loading...</div></div><div style="padding:8px 12px;border-top:1px solid var(--border-color,var(--color-neutral-700));margin-top:8px;"><button class="wiki-theme-toggle" id="wiki-theme-toggle" data-click="wiki.index.toggle-theme"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z"/></svg> <span id="wiki-theme-label">' + (getTheme() === 'light' ? 'Dark Mode' : 'Light Mode') + '</span></button></div></aside><div class="wiki-nav-overlay" id="wiki-nav-overlay"></div><main class="wiki-content-area"><div class="wiki-mobile-bar"><button class="wiki-mobile-bar-btn" id="wiki-nav-toggle"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6h16M4 12h16M4 18h16"/></svg> Wiki</button></div><div class="wiki-content-scroll" id="wiki-content"><div class="wiki-loading"><div class="loading-spinner"></div>Loading wiki...</div></div></main><aside class="wiki-toc-sidebar google-anno-skip" id="wiki-toc"><div class="wiki-toc-header"><span class="wiki-toc-header-label">On This Page</span><button class="wiki-toc-toggle" id="wiki-toc-toggle" type="button" title="Hide table of contents" aria-label="Toggle table of contents" aria-expanded="true"><svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7"/></svg></button></div><div class="wiki-toc-list" id="wiki-toc-list"><p style="padding:8px;font-size:0.78rem;color:var(--text-muted);">Select a page.</p></div></aside></div>';


  var tocSidebar = $('wiki-toc');
  var tocToggle = $('wiki-toc-toggle');
  if (tocSidebar && tocToggle) {
    var tocKey = 'wiki-toc-collapsed';
    try {
      if (localStorage.getItem(tocKey) === '1') {
        tocSidebar.classList.add('collapsed');
        tocToggle.setAttribute('aria-expanded', 'false');
        tocToggle.title = 'Show table of contents';
      }
    } catch (e) {}
    tocToggle.addEventListener('click', function() {
      var collapsed = tocSidebar.classList.toggle('collapsed');
      tocToggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      tocToggle.title = collapsed ? 'Show table of contents' : 'Hide table of contents';
      try { localStorage.setItem(tocKey, collapsed ? '1' : '0'); } catch (e) {}
    });
  }

  var pagesResult = await wikiFetchJson('/api/wiki/pages');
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
    catHeader.addEventListener('click', function(e) { if (window.innerWidth <= 768) return; catEl.classList.toggle('collapsed'); });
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
    } else {
      if (window.innerWidth <= 768) {
        // Phones: show the page list first instead of a random article.
        openWikiNav();
      } else {
        const firstBtn = nav.querySelector('.wiki-nav-item');
        if (firstBtn) firstBtn.click();
      }
    }
  }

  window.removeEventListener('popstate', wikiPopState);
  window.addEventListener('popstate', wikiPopState);
}

window.wikiFilterCategory = function(catName) {
  document.querySelectorAll('.wiki-nav-item').forEach(function(item) {
    item.style.display = '';
  });
  var catBtn = Array.from(document.querySelectorAll('.wiki-nav-category')).find(function(item) { return item.dataset.category === catName; });
  if (catBtn) catBtn.scrollIntoView({ behavior: 'smooth' });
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
  renderWiki();
};

window.wikiToggleTheme = function() {
  var next = toggleTheme();
  var label = document.getElementById('wiki-theme-label');
  if (label) label.textContent = next === 'light' ? 'Dark Mode' : 'Light Mode';
};

export { renderWikiAdmin } from './admin.js';
export { wikiNavigateAndHighlight };

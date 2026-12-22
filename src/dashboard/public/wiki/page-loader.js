import { getActiveWikiPage, setActiveWikiPage, getActiveWikiBlocks, setActiveWikiBlocks, getWikiUserRole, setWikiUserRole } from './state.js';
import { $, api, toast, getState, showConfirmDialog } from './context.js';
import { wikiEscape, wikiInlineText, wikiDate, wikiRelativeTime, wikiAvatarColor, wikiAvatarInitials, isWikiRouteActive, wikiParseTags, wikiInitIcons } from './helpers.js';
import { delegate } from '../js/delegated.js';
import { wikiGetTemplate } from './templates.js';
import { wikiRenderBlocks, wikiInitLazyBlocks } from './render.js';
import { wikiExtractTOC } from './helpers.js';
import { registry } from './blocks/registry.js';
import { migrateBlocks } from './blocks/schema.js';
import { recordVisit, addBookmark, removeBookmark, isBookmarked } from './bookmarks.js';
import { renderRelatedPages } from './related.js';
import { renderReactions } from './reactions.js';
import { wikiFetchJson, wikiOfflineBannerHtml, isWikiOffline } from './offline-cache.js';
import { moreMenu, confirmAction } from '../js/ui-kit.js';
import { sortNewestFirst, sortSoonestFirst, firstDateMs } from '../modules/dateSort.js';

// A moderator approved a new value; the text itself still has to be edited.
function approvedFactText(page) {
  try {
    const meta = typeof page.metadata === 'string' ? JSON.parse(page.metadata) : page.metadata;
    const fact = meta && meta.approvedProposal;
    if (fact && fact.field && fact.value) return 'Approved change to add: ' + wikiEscape(fact.field) + ' = ' + wikiEscape(fact.value);
  } catch (e) { /* no readable metadata */ }
  return 'This information may be outdated.';
}



var wikiTocObserver = null;

export async function wikiLoadPageContent(page, offlineInfo) {
  var offline = !!(offlineInfo && offlineInfo.offline) || isWikiOffline();
  var cachedAt = (offlineInfo && offlineInfo.cachedAt) || null;
  setActiveWikiPage(page);
  recordVisit(page);
  try {
  var currentUser = getState() && getState().user;
  const [roleRes, comments, reactions] = await Promise.all([
    currentUser ? api('/api/wiki/users/role') : Promise.resolve(null),
    api('/api/wiki/pages/' + page.id + '/comments'),
    api('/api/wiki/pages/' + page.id + '/reactions').catch(function() { return null; })
  ]);
  setWikiUserRole(currentUser ? (roleRes?.role || 'viewer') : '');
  var wikiUserRole = getWikiUserRole();
  var commentTimeMs = function(c) { return firstDateMs(c, ['created_at', 'createdAt', 'timestamp']); };
  var commentId = function(c) { return String((c && c.id) ?? ''); };
  var safeComments = sortNewestFirst(comments || [], commentTimeMs, commentId);
  var chronologicalComments = sortSoonestFirst(comments || [], commentTimeMs, commentId);
  var safeReactions = reactions || { counts: [], userReactions: [] };

  const contentArea = $('wiki-content');
  if (!contentArea || contentArea.isConnected === false) return;

  // W2: canEdit (enter the block editor locally) differs from canPublish
  // (trusted roles publish directly; contributors submit for review) and
  // from canSuggest (read-only viewers can still suggest a text change).
  const canPublish = Boolean(currentUser) && ['trusted_editor', 'moderator', 'admin'].indexOf(wikiUserRole) >= 0 && !page.locked;
  const canEdit = Boolean(currentUser) && ['contributor', 'trusted_editor', 'moderator', 'admin'].indexOf(wikiUserRole) >= 0 && !page.locked;
  const canSuggest = Boolean(currentUser) && wikiUserRole === 'viewer' && !page.locked;
  const canModerate = Boolean(currentUser) && ['moderator', 'admin'].indexOf(wikiUserRole) >= 0;
  const canDelete = Boolean(currentUser) && (wikiUserRole === 'admin' || wikiUserRole === 'owner' || currentUser.userId === page.author_id);
  const isDraft = page.status === 'draft';
  const canRequestApproval = Boolean(currentUser) && isDraft && currentUser.userId === page.author_id;

  var blocks = [];
  if (page.content_blocks && Array.isArray(page.content_blocks)) {
    blocks = page.content_blocks;
  } else if (page.content_blocks && typeof page.content_blocks === 'string') {
    try { blocks = JSON.parse(page.content_blocks); } catch(e) { blocks = []; }
  }

  blocks = migrateBlocks(blocks);
  setActiveWikiBlocks(blocks);

  var blocksToRender = blocks;
  if (blocks.length > 0 && blocks[0].type === 'heading') {
    var firstHeadingNorm = String((blocks[0].data && blocks[0].data.text) || '').replace(/\s+/g, ' ').trim().toLowerCase();
    var pageTitleNorm = String(page.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (firstHeadingNorm && firstHeadingNorm === pageTitleNorm) {
      blocksToRender = blocks.slice(1);
    }
  }

  var toc = wikiExtractTOC(blocksToRender);
  var renderedBlocks = wikiRenderBlocks(blocksToRender, true);

  const isLocked = page.locked;
  const needsUpdate = page.needs_update;
  const isOutdated = page.patch_version && page.last_verified_at && (Date.now() - new Date(page.last_verified_at).getTime()) > 30 * 24 * 60 * 60 * 1000;

  const lastUpdated = wikiDate(page.updated_at);
  const createdDate = wikiDate(page.created_at);

  var commentHtml = '';
  if (safeComments.length) {
    var currentUserId = getState().user ? getState().user.userId : null;
    var topLevel = safeComments.filter(function(c) { return !c.parent_id; });
    commentHtml = topLevel.map(function(c) {
      var replies = chronologicalComments.filter(function(r) { return r.parent_id === c.id; });
      var deleteBtn = (currentUserId && c.user_id === currentUserId) ? '<button class="btn btn-sm btn-secondary wiki-delete-comment-btn" data-click="wiki.loader.delete-comment" data-comment-id="' + wikiEscape(c.id) + '" data-page-id="' + wikiEscape(page.id) + '">Delete</button>' : '';
      return '<div class="wiki-comment" id="comment-' + wikiEscape(c.id) + '"><div class="wiki-comment-head"><strong>' + wikiEscape(c.username) + '</strong><span>' + wikiDate(c.created_at) + '</span></div><p>' + wikiInlineText(c.content) + '</p>' + replies.map(function(r) { var rDeleteBtn = (currentUserId && r.user_id === currentUserId) ? '<button class="btn btn-sm btn-secondary wiki-delete-comment-btn" data-click="wiki.loader.delete-comment" data-comment-id="' + wikiEscape(r.id) + '" data-page-id="' + wikiEscape(page.id) + '">Delete</button>' : ''; return '<div class="wiki-comment wiki-comment-reply"><div class="wiki-comment-head"><strong>' + wikiEscape(r.username) + '</strong><span>' + wikiDate(r.created_at) + '</span></div><p>' + wikiInlineText(r.content) + '</p><div class="wiki-comment-actions"><button class="btn btn-sm btn-secondary wiki-reply-btn" data-click="wiki.loader.reply" data-page-id="' + wikiEscape(page.id) + '" data-comment-id="' + wikiEscape(r.id) + '">Reply</button>' + rDeleteBtn + '</div></div>'; }).join('') + '<div class="wiki-comment-actions"><button class="btn btn-sm btn-secondary wiki-reply-btn" data-click="wiki.loader.reply" data-page-id="' + wikiEscape(page.id) + '" data-comment-id="' + wikiEscape(c.id) + '">Reply</button>' + deleteBtn + '</div></div>';
    }).join('');
  }

  var breadcrumbHtml = '<nav class="wiki-breadcrumb" aria-label="Breadcrumb"><button type="button" data-click="wiki.loader.go-home">Wiki</button><span class="wiki-breadcrumb-sep" aria-hidden="true">/</span>';
  if (page.category) {
    breadcrumbHtml += '<button type="button" data-click="wiki.loader.filter-category" data-category="' + wikiEscape(page.category) + '">' + wikiEscape(page.category) + '</button><span class="wiki-breadcrumb-sep" aria-hidden="true">/</span>';
  }
  breadcrumbHtml += '<span>' + wikiInlineText(page.title) + '</span></nav>';

  var bookmarkFlag = isBookmarked(page.id);
  var toolbarHtml = '';
  if (offline && (canEdit || canSuggest)) {
    toolbarHtml += '<button type="button" class="btn btn-secondary btn-sm" disabled aria-disabled="true" title="Editing is paused while offline">Editing paused offline</button>';
  } else if (!offline) {
    if (canEdit) toolbarHtml += '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.loader.check-draft"><i data-lucide="pencil" aria-hidden="true"></i> Edit</button>';
    if (canSuggest && !canEdit) toolbarHtml += '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.loader.open-suggest">Suggest Edit</button>';
  }
  toolbarHtml += '<button type="button" class="btn btn-secondary btn-sm wiki-bookmark-btn' + (bookmarkFlag ? ' bookmarked' : '') + '" data-click="wiki.loader.toggle-bookmark" data-page-id="' + wikiEscape(page.id) + '"><i data-lucide="bookmark" aria-hidden="true"></i><span>' + (bookmarkFlag ? 'Bookmarked' : 'Bookmark') + '</span></button>';
  toolbarHtml += '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.loader.show-history" data-page-id="' + wikiEscape(page.id) + '"><i data-lucide="history" aria-hidden="true"></i> History</button>';
  if (canModerate || canDelete || canRequestApproval) {
    toolbarHtml += '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.loader.page-more" data-page-id="' + wikiEscape(page.id) + '" data-page-title="' + wikiEscape(page.title) + '" data-can-moderate="' + (canModerate ? '1' : '0') + '" data-can-delete="' + (canDelete ? '1' : '0') + '" data-can-request-approval="' + (canRequestApproval ? '1' : '0') + '" data-is-draft="' + (isDraft ? '1' : '0') + '" data-is-pinned="' + (page.is_pinned ? '1' : '0') + '" data-is-locked="' + (isLocked ? '1' : '0') + '" data-needs-update="' + (needsUpdate ? '1' : '0') + '" aria-label="More page actions" aria-haspopup="menu" aria-expanded="false"><i data-lucide="more-horizontal" aria-hidden="true"></i> More</button>';
  }
  var toolbarHtmlWrap = '<div class="wiki-edit-bar wiki-readonly wiki-page-toolbar" data-can-publish="' + (canPublish ? '1' : '0') + '">' + toolbarHtml + '</div>';
  var discussionHtml = '<div class="wiki-comments-section wiki-readonly"><h3 class="wiki-section-title">Discussion (' + safeComments.length + ')</h3>' + (!offline && currentUser ? '<div class="wiki-comment-form"><textarea id="wiki-comment-input" class="wiki-input wiki-textarea" placeholder="Add a comment..." rows="2"></textarea><button type="button" class="btn btn-secondary btn-sm" data-click="wiki.loader.post-comment" data-page-id="' + wikiEscape(page.id) + '">Post Comment</button></div>' : (!currentUser ? '<p class="wiki-muted">Log in to join the discussion.</p>' : '')) + '<div class="wiki-comments-list">' + (commentHtml || '<p class="wiki-muted">No comments yet. Be the first to start a discussion!</p>') + '</div></div>';
  var pageTags = wikiParseTags(page.tags);
  contentArea.innerHTML = (offline ? wikiOfflineBannerHtml(cachedAt) : '') + (needsUpdate ? '<div class="wiki-warning-banner"><i data-lucide="alert-triangle" aria-hidden="true"></i><span>' + approvedFactText(page) + '</span>' + (currentUser ? ' <button type="button" class="btn btn-sm btn-secondary" data-click="wiki.loader.dismiss-update" data-page-id="' + wikiEscape(page.id) + '">Dismiss</button>' : '') + '</div>' : '') + (isOutdated ? '<div class="wiki-warning-banner wiki-warning-info"><i data-lucide="info" aria-hidden="true"></i><span>This information was last verified for patch ' + wikiEscape(page.patch_version) + ' and may be outdated.</span></div>' : '') + (isLocked ? '<div class="wiki-warning-banner wiki-warning-locked"><i data-lucide="lock" aria-hidden="true"></i><span>This page is locked.</span></div>' : '') + (isDraft ? '<div class="wiki-warning-banner wiki-warning-draft"><i data-lucide="file-edit" aria-hidden="true"></i><span>This page is currently a draft and is pending admin approval.</span></div>' : '') + '<div class="wiki-hero ' + (wikiGetTemplate(page.page_type).heroClass || '') + '" role="banner">' + breadcrumbHtml + '<div class="wiki-hero-eyebrow"><span class="wiki-hero-badge wiki-badge-' + wikiEscape(page.page_type || 'standard') + '">' + wikiEscape(page.page_type || 'standard') + '</span><span class="wiki-hero-version">v' + (page.version || 1) + '</span>' + (page.patch_version ? '<span class="wiki-hero-badge wiki-badge-patch">Patch ' + wikiEscape(page.patch_version) + '</span>' : '') + '</div><h1 class="wiki-hero-title">' + wikiInlineText(page.title) + '</h1><div class="wiki-hero-meta"><span><i data-lucide="calendar" aria-hidden="true"></i> Updated ' + wikiRelativeTime(page.updated_at) + '</span><span><i data-lucide="tag" aria-hidden="true"></i> ' + wikiEscape(page.category || 'General') + '</span><div class="wiki-reactions-section" id="wiki-reactions-section"></div></div>' + (pageTags.length ? '<div class="wiki-hero-tags">' + pageTags.map(function(t) { return '<span class="wiki-hero-tag">' + wikiEscape(t) + '</span>'; }).join('') + '</div>' : '') + '</div>' + toolbarHtmlWrap + '<div class="wiki-body wiki-readonly" id="wiki-body-read">' + renderedBlocks + '</div><div class="wiki-page-meta wiki-readonly"><div class="wiki-meta-section"><span>Created by ' + wikiEscape(page.created_by_name || 'Unknown') + ' on ' + createdDate + '</span><span>Last updated by ' + wikiEscape(page.created_by_name || 'Unknown') + ' on ' + lastUpdated + ' (' + (page.revision_count || 0) + ' revisions)</span></div></div><div class="wiki-related-pages wiki-readonly" id="wiki-related-pages"></div>' + discussionHtml;

  var readBodyCheck = contentArea.querySelector('#wiki-body-read');
  if (readBodyCheck) {
    var firstHeading = readBodyCheck.querySelector('h1, h2');
    var firstBlockEl = readBodyCheck.firstElementChild;
    if (firstHeading && firstBlockEl && firstBlockEl.contains(firstHeading)) {
      var hText = String(firstHeading.textContent || '').replace(/\u00a7/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
      var pText = String(page.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (hText && hText === pText && firstBlockEl.textContent.replace(/\u00a7/g, '').replace(/\s+/g, ' ').trim().toLowerCase() === pText) {
        firstHeading.hidden = true;
        toc = toc.filter(function(item) { return String(item.text || '').replace(/\s+/g, ' ').trim().toLowerCase() !== pText; });
      }
    }
  }

  wikiInitIcons(contentArea);

  contentArea.dataset.offline = offline ? '1' : '0';
  var offlineReconnect = contentArea.querySelector('#wiki-offline-reconnect');
  if (offlineReconnect) offlineReconnect.addEventListener('click', function () { window.wikiGoHome(); });

  var tocSidebarEl = $('wiki-toc');
  if (tocSidebarEl) {
    tocSidebarEl.hidden = false;
    var tocHeaderEl = tocSidebarEl.querySelector('.wiki-toc-header');
    if (tocHeaderEl) tocHeaderEl.hidden = !toc.length;
  }

  var tocList = $('wiki-toc-list');
  if (tocList) {
    tocList.setAttribute('role', 'navigation');
    tocList.setAttribute('aria-label', 'Table of contents');
    var tocHtml = '';
    if (toc.length) {
      tocHtml = toc.map(function(item) {
        return '<button class="wiki-toc-link ' + (item.level === 3 ? 'toc-h3' : '') + '" data-toc-id="' + wikiEscape(item.id) + '" role="link" aria-label="Jump to section: ' + wikiEscape(item.text) + '" data-click="wiki.loader.toc-jump">' + wikiEscape(item.text) + '</button>';
      }).join('');
    }

    var pageInfoHtml =
      (toc.length ? '<div class="wiki-toc-divider"></div>' : '') +
      '<div class="wiki-toc-page-info">' +
        '<div class="wiki-toc-page-info-title">Page Info</div>' +
        (page.created_by_name ? '<div class="wiki-toc-info-row"><i data-lucide="user" aria-hidden="true"></i><span>Author</span><strong>' + wikiEscape(page.created_by_name) + '</strong></div>' : '') +
        '<div class="wiki-toc-info-row"><i data-lucide="calendar" aria-hidden="true"></i><span>Updated</span><strong>' + wikiRelativeTime(page.updated_at) + '</strong></div>' +
        '<div class="wiki-toc-info-row"><i data-lucide="tag" aria-hidden="true"></i><span>Version</span><strong>v' + (page.version || 1) + ' &middot; ' + (page.revision_count || 0) + ' revisions</strong></div>' +
        (page.patch_version ? '<div class="wiki-toc-info-row"><i data-lucide="file-text" aria-hidden="true"></i><span>Patch</span><strong>' + wikiEscape(page.patch_version) + '</strong></div>' : '') +
      '</div>' +
      '<button type="button" class="wiki-toc-back" data-click="wiki.loader.go-home"><i data-lucide="arrow-left" aria-hidden="true"></i>Back to Wiki Home</button>';

    tocList.innerHTML = tocHtml + pageInfoHtml;
    wikiInitIcons(tocList);


    wikiInitLazyBlocks(contentArea);

    if (toc.length && window.IntersectionObserver) {
      var tocLinks = tocList.querySelectorAll('[data-toc-id]');
      var contentScroll = document.getElementById('wiki-content');
      if (contentScroll) {
        var scrollSpyTimer = null;
        var headings = toc.map(function(item) { return document.getElementById(item.id); }).filter(Boolean);
        var observer = new IntersectionObserver(function(entries) {
          if (scrollSpyTimer) return;
          scrollSpyTimer = setTimeout(function() {
            scrollSpyTimer = null;
            entries.forEach(function(entry) {
              if (entry.isIntersecting) {
                var id = entry.target.id;
                tocLinks.forEach(function(link) {
                  link.classList.toggle('active', link.dataset.tocId === id);
                });
              }
            });
          }, 100);
        }, { root: contentScroll, rootMargin: '-10% 0px -80% 0px' });
        headings.forEach(function(h) { observer.observe(h); });





        if (wikiTocObserver) {
          try { wikiTocObserver.disconnect(); } catch (e) {}
        }
        wikiTocObserver = observer;
      }
    }
  }

  setTimeout(function() {
    if (contentArea.isConnected === false || !isWikiRouteActive()) return;
    var readBody = document.getElementById('wiki-body-read');
    if (readBody) {
      wikiStampTableLabels(readBody);
      wikiInitTableSearch(readBody);
      wikiInitTableSort(readBody);
    }
    try {
      const allPages = window.wikiPages || [];
      if (allPages && allPages.length >= 2) {
        var wikiBody = contentArea.querySelector('.wiki-body');
        if (wikiBody) {
          var relatedHtml = renderRelatedPages(page, allPages);
          if (relatedHtml) {
            var temp = document.createElement('div');
            temp.innerHTML = relatedHtml;
            wikiBody.appendChild(temp.firstChild);
          }
        }
      }
    } catch {}

    var reactionsContainer = document.getElementById('wiki-reactions-section');
    if (reactionsContainer) renderReactions(page.id, safeReactions, reactionsContainer);
  }, 60);

  } catch (err) {
    console.error('[Wiki] Failed to load page:', err);
    var contentArea = $('wiki-content');
    if (contentArea) {
      contentArea.innerHTML = '<div class="wiki-loading" style="gap:16px;"><svg width="40" height="40" fill="none" stroke="var(--ds-danger)" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"/></svg><h3 style="color:var(--ds-text);font-family:var(--font-heading);">Failed to Load Page</h3><p style="color:var(--ds-text-muted);font-size:14px;">An error occurred while rendering this page.</p><button class="btn btn-secondary" id="wiki-retry-btn">Retry</button></div>';
      var wikiRetryBtn = contentArea.querySelector('#wiki-retry-btn');
      if (wikiRetryBtn) wikiRetryBtn.addEventListener('click', function() { wikiLoadPageContent(getActiveWikiPage()); });
    }
  }
}




function wikiStampTableLabels(container) {
  if (!container) return;
  container.querySelectorAll('.wiki-table').forEach(function(table) {
    var ths = table.querySelectorAll('thead th');
    if (!ths.length) return;
    var labels = Array.prototype.map.call(ths, function(th) { return th.textContent.trim(); });
    table.querySelectorAll('tbody tr').forEach(function(row) {
      var tds = row.querySelectorAll('td');
      tds.forEach(function(td, i) {
        if (!td.hasAttribute('data-label')) {
          td.setAttribute('data-label', labels[i] || '');
        }
      });
    });
  });
}

function wikiInitTableSearch(container) {
  if (!container) return;
  var tables = container.querySelectorAll('.wiki-table-container');
  tables.forEach(function(wrapper) {
    var table = wrapper.querySelector('.wiki-table');
    if (!table) return;
    var rows = table.querySelectorAll('tbody tr');
    if (wrapper.previousElementSibling && wrapper.previousElementSibling.classList.contains('wiki-table-search-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'wiki-table-search-bar';
    bar.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg><input type="text" placeholder="Search table..." class="wiki-table-search-input" aria-label="Search table" spellcheck="false"><span class="wiki-table-search-count"></span>';
    wrapper.parentNode.insertBefore(bar, wrapper);
    var input = bar.querySelector('input');
    var countEl = bar.querySelector('.wiki-table-search-count');
    var debounce = null;
    input.addEventListener('input', function() {
      clearTimeout(debounce);
      debounce = setTimeout(function() {
        var q = input.value.toLowerCase().trim();
        var visible = 0;
        rows.forEach(function(row) {
          var text = row.textContent.toLowerCase();
          var show = !q || text.indexOf(q) >= 0;
          row.style.display = show ? '' : 'none';
          if (show) visible++;
        });
        if (q) {
          countEl.textContent = visible + ' of ' + rows.length;
          countEl.style.display = '';
        } else {
          countEl.style.display = 'none';
        }
      }, 180);
    });
  });
}



function wikiSortTableByColumn(table, colIndex, dir) {
  var tbody = table.querySelector('tbody');
  if (!tbody) return;
  var rows = Array.from(tbody.querySelectorAll('tr'));
  rows.sort(function(a, b) {
    var aText = (a.cells[colIndex] || {}).textContent || '';
    var bText = (b.cells[colIndex] || {}).textContent || '';
    var aNum = parseFloat(aText.replace(/[^0-9.\-]/g, ''));
    var bNum = parseFloat(bText.replace(/[^0-9.\-]/g, ''));
    if (!isNaN(aNum) && !isNaN(bNum)) {
      return dir === 'ascending' ? aNum - bNum : bNum - aNum;
    }
    aText = aText.toLowerCase();
    bText = bText.toLowerCase();
    if (aText < bText) return dir === 'ascending' ? -1 : 1;
    if (aText > bText) return dir === 'ascending' ? 1 : -1;
    return 0;
  });
  rows.forEach(function(row) { tbody.appendChild(row); });
}

function wikiInitTableSort(container) {
  if (!container) return;
  container.querySelectorAll('.wiki-table').forEach(function(table) {
    var headers = table.querySelectorAll('thead th');
    headers.forEach(function(th, colIndex) {
      th.style.cursor = 'pointer';
      th.setAttribute('role', 'columnheader');
      th.setAttribute('aria-sort', 'none');
      th.classList.add('wiki-sortable');
      th.title = 'Click to sort';
      var arrow = document.createElement('span');
      arrow.className = 'wiki-sort-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = ' \u2195';
      th.appendChild(arrow);
      th.addEventListener('click', function() {
        var currentDir = th.getAttribute('aria-sort');
        var newDir = currentDir === 'ascending' ? 'descending' : 'ascending';
        headers.forEach(function(h) {
          h.setAttribute('aria-sort', 'none');
          h.classList.remove('sort-asc', 'sort-desc');
          var a = h.querySelector('.wiki-sort-arrow');
          if (a) a.textContent = ' \u2195';
        });
        th.setAttribute('aria-sort', newDir);
        th.classList.add(newDir === 'ascending' ? 'sort-asc' : 'sort-desc');
        arrow.textContent = newDir === 'ascending' ? ' \u25B2' : ' \u25BC';
        wikiSortTableByColumn(table, colIndex, newDir);
      });
    });
  });
}

function wikiInitCopyButtons(root) {
  var pres = root.querySelectorAll('pre');
  pres.forEach(function(pre) {
    if (pre.parentElement.classList.contains('wiki-code-wrap')) return;
    var wrap = document.createElement('div');
    wrap.className = 'wiki-code-wrap';
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    var btn = document.createElement('button');
    btn.className = 'wiki-copy-btn';
    btn.textContent = 'Copy';
    btn.addEventListener('click', function() {
      var text = pre.textContent;
      navigator.clipboard.writeText(text).then(function() {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        setTimeout(function() { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1500);
      }).catch(function() {});
    });
    wrap.appendChild(btn);
  });
}

export async function wikiLoadNavPage(page, btn) {
  const urlParams = window.location.search || (window.location.hash.split('?')[1] || '');
  const queryParams = new URLSearchParams(urlParams);
  if (queryParams.get('page') !== page.slug) {
    var nextUrl = '/wiki/?page=' + encodeURIComponent(page.slug);
    try {
      if (new URLSearchParams(window.location.search).get('app') === '1') nextUrl += '&app=1';
      if (window.location.hash && /^#\/?wiki/i.test(window.location.hash)) {
        var hp = new URLSearchParams(window.location.hash.split('?')[1] || '');
        hp.set('page', page.slug);
        nextUrl = window.location.pathname + window.location.search + '#' + window.location.hash.slice(1).split('?')[0] + '?' + hp.toString();
      }
    } catch (e) {}
    history.pushState({ slug: page.slug, pageId: 'wiki' }, '', nextUrl);
  }



  const parentCat = btn.closest('.wiki-nav-category');
  if (parentCat && parentCat.classList.contains('collapsed')) {
    parentCat.classList.remove('collapsed');
  }

  document.querySelectorAll('.wiki-nav-item').forEach(function(b) { b.classList.remove('active'); });
  btn.classList.add('active');
  const contentArea = $('wiki-content');
  contentArea.innerHTML = '<div class="wiki-loading"><div class="loading-spinner"></div>Loading ' + wikiEscape(page.title) + '...</div>';

  const pageResult = await wikiFetchJson('/api/wiki/pages/' + encodeURIComponent(page.slug));
  const fullPage = pageResult.data;
  if (!fullPage) {
    contentArea.innerHTML = '<div class="empty-state"><div class="empty-icon"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg></div><div class="empty-title">Page not found</div><p class="empty-desc">This page may have been deleted or you may not have access.</p></div>';
    btn.remove();
    return;
  }

  wikiLoadPageContent(fullPage, pageResult);
}

window.wikiDeletePage = async function(pageId, pageTitle) {
  const confirmed = await confirmAction({
    title: 'Delete page?',
    body: 'Permanently delete "' + pageTitle + '"? All versions, history, and comments will be removed. This cannot be undone.',
    confirmLabel: 'Delete page',
    danger: true
  });
  if (!confirmed) return;
  const res = await api('/api/wiki/pages/' + pageId, { method: 'DELETE' });
  if (res?.success) {
    toast('Page "' + pageTitle + '" deleted.', 'success');
    if (isWikiRouteActive()) window.renderWiki();
  } else {
    toast(res?.error || 'Failed to delete page', 'error');
  }
};

window.wikiRequestApproval = async function(pageId) {
  if (!(await showConfirmDialog('Send an approval request to the admin?'))) return;
  const res = await api('/api/wiki/pages/' + pageId + '/request-approval', { method: 'POST' });
  if (res?.success) {
    toast('Approval request sent to admin', 'success');
  } else {
    toast(res?.error || 'Failed to send request', 'error');
  }
};






export async function wikiNavigateAndHighlight(pageSlug, sectionId, blockId, searchText) {
  if (!pageSlug) return false;


  const contentArea = document.getElementById('wiki-content');
  if (!contentArea && typeof window.renderWiki === 'function') {
    await window.renderWiki();
  }


  const activePage = getActiveWikiPage();
  const isAlreadyOnPage = activePage && (activePage.slug === pageSlug || activePage.id === pageSlug);

  if (!isAlreadyOnPage && pageSlug !== 'wiki') {

    const navBtn = Array.from(document.querySelectorAll('.wiki-nav-item')).find(function(b) {
      return b.dataset.slug === pageSlug;
    });
    if (navBtn) {

      const parentCat = navBtn.closest('.wiki-nav-category');
      if (parentCat && parentCat.classList.contains('collapsed')) {
        parentCat.classList.remove('collapsed');
      }
      await wikiLoadNavPage({ slug: pageSlug, title: navBtn.dataset.title || pageSlug }, navBtn);
    } else {

      try {
        const directResult = await wikiFetchJson('/api/wiki/pages/' + encodeURIComponent(pageSlug));
        if (directResult.data) {
          await wikiLoadPageContent(directResult.data, directResult);
        }
      } catch (err) {
        console.warn('[Wiki] Failed to load page for navigation:', err);
      }
    }
  }


  await new Promise(function(r) { setTimeout(r, 80); });


  let targetEl = null;


  if (sectionId) {
    targetEl = document.getElementById(sectionId);
  }


  if (!targetEl && blockId) {
    targetEl = document.querySelector('[data-block-id="' + blockId + '"]');
  }


  if (!targetEl && blockId) {
    targetEl = document.getElementById(blockId);
  }


  if (!targetEl && (searchText || sectionId)) {
    const term = (searchText || sectionId).toLowerCase().trim();
    const headingsAndBlocks = Array.from(document.querySelectorAll('#wiki-content h1, #wiki-content h2, #wiki-content h3, #wiki-content h4, #wiki-content .wiki-block, #wiki-content .wiki-hero-title'));


    targetEl = headingsAndBlocks.find(function(el) {
      return el.textContent.trim().toLowerCase() === term;
    });


    if (!targetEl) {
      targetEl = headingsAndBlocks.find(function(el) {
        return el.textContent.toLowerCase().includes(term);
      });
    }
  }


  if (!targetEl) {
    targetEl = document.querySelector('#wiki-body-read .wiki-block') || document.querySelector('.wiki-hero') || document.getElementById('wiki-content');
  }

  if (!targetEl) return false;


  const tabPanel = targetEl.closest('.wiki-tab-panel');
  if (tabPanel && !tabPanel.classList.contains('active')) {
    const tabsContainer = tabPanel.closest('.wiki-tabs');
    if (tabsContainer) {
      const allPanels = Array.from(tabsContainer.querySelectorAll('.wiki-tab-panel'));
      const tabIdx = allPanels.indexOf(tabPanel);
      const tabBtns = tabsContainer.querySelectorAll('.wiki-tab-btn');
      if (tabIdx >= 0 && tabBtns[tabIdx]) {
        tabBtns[tabIdx].click();
      }
    }
  }


  const accBody = targetEl.closest('.wiki-accordion-body');
  if (accBody && (accBody.style.display === 'none' || !accBody.classList.contains('active'))) {
    const accItem = accBody.closest('.wiki-accordion-item');
    const accHeader = accItem ? accItem.querySelector('.wiki-accordion-header') : null;
    if (accHeader) {
      accHeader.click();
    }
  }


  try {
    targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (e) {
    targetEl.scrollIntoView(true);
  }



  document.querySelectorAll('.wiki-target-highlight').forEach(function(el) {
    el.classList.remove('wiki-target-highlight');
  });


  targetEl.classList.add('wiki-target-highlight');


  setTimeout(function() {
    if (targetEl) {
      targetEl.classList.remove('wiki-target-highlight');
    }
  }, 2000);

  return true;
}

window.wikiNavigateAndHighlight = wikiNavigateAndHighlight;


window.wikiToggleBookmark = function(el) {
  var page = getActiveWikiPage();
  if (!page) return;
  var id = (el && el.dataset && el.dataset.pageId) || page.id;
  if (isBookmarked(id)) {
    removeBookmark(id);
    if (el) { el.classList.remove('bookmarked'); el.innerHTML = '<i data-lucide="bookmark" aria-hidden="true"></i><span>Bookmark</span>'; wikiInitIcons(el); }
  } else {
    addBookmark({ id: page.id, title: page.title, slug: page.slug, savedAt: Date.now() });
    if (el) { el.classList.add('bookmarked'); el.innerHTML = '<i data-lucide="bookmark" aria-hidden="true"></i><span>Bookmarked</span>'; wikiInitIcons(el); }
  }
};

window.wikiOpenPageMoreMenu = function(btn) {
  if (!btn) return;
  var items = [];
  var pageId = btn.dataset.pageId;
  if (btn.dataset.canRequestApproval === '1') {
    items.push({
      label: 'Request Approval',
      onSelect: function() { window.wikiRequestApproval(pageId); }
    });
  }
  if (btn.dataset.canModerate === '1') {
    var isDraft = btn.dataset.isDraft === '1';
    items.push({
      label: isDraft ? 'Publish Page' : 'Unpublish (To Draft)',
      onSelect: function() { window.wikiTogglePublish(pageId, isDraft ? 'published' : 'draft'); }
    });
    var pinned = btn.dataset.isPinned === '1';
    items.push({
      label: pinned ? 'Unpin' : 'Pin to Top',
      onSelect: function() { window.wikiTogglePin(pageId, !pinned); }
    });
    var locked = btn.dataset.isLocked === '1';
    items.push({
      label: locked ? 'Unlock' : 'Lock',
      onSelect: function() { window.wikiToggleLock(pageId, !locked); }
    });
    if (btn.dataset.needsUpdate !== '1') {
      items.push({ label: 'Mark Outdated', onSelect: function() { window.wikiToggleNeedsUpdate(pageId); } });
    }
  }
  if (btn.dataset.canDelete === '1') {
    items.push({
      label: 'Delete Page',
      danger: true,
      onSelect: function() { window.wikiDeletePage(pageId, btn.dataset.pageTitle); }
    });
  }
  if (!items.length) return;
  moreMenu(btn, items);
};

delegate('click', {
  'wiki.loader.delete-comment': function(el) { window.wikiDeleteComment(el.dataset.commentId, el.dataset.pageId); },
  'wiki.loader.reply': function(el) { window.wikiReplyTo(el.dataset.pageId, el.dataset.commentId, el); },
  'wiki.loader.add-block': function(el) { window.wikiAddBlock(el.dataset.blockType); },
  'wiki.loader.toggle-block-menu': function(el) { el.nextElementSibling.classList.toggle('wiki-dropdown-open'); },
  'wiki.loader.go-home': function() { window.wikiGoHome(); },
  'wiki.loader.filter-category': function(el) { window.wikiFilterCategory(el.dataset.category); },
  'wiki.loader.toggle-bookmark': function(el) { window.wikiToggleBookmark(el); },
  'wiki.loader.page-more': function(el) { window.wikiOpenPageMoreMenu(el); },
  'wiki.loader.toc-jump': function(el) { document.getElementById(el.dataset.tocId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  'wiki.loader.dismiss-update': function(el) { window.wikiDismissNeedsUpdate(el.dataset.pageId); },
  'wiki.loader.check-draft': function() { window.wikiCheckDraftAndEdit(); },
  'wiki.loader.delete-page': function(el) { window.wikiDeletePage(el.dataset.pageId, el.dataset.pageTitle); },
  'wiki.loader.request-approval': function(el) { window.wikiRequestApproval(el.dataset.pageId); },
  'wiki.loader.open-suggest': function() { window.wikiOpenSuggestEdit(); },
  'wiki.loader.toggle-publish': function(el) { window.wikiTogglePublish(el.dataset.pageId, el.dataset.mode); },
  'wiki.loader.show-history': function(el) { window.wikiShowHistory(el.dataset.pageId); },
  'wiki.loader.toggle-pin': function(el) { window.wikiTogglePin(el.dataset.pageId, el.dataset.pinned === 'true'); },
  'wiki.loader.toggle-lock': function(el) { window.wikiToggleLock(el.dataset.pageId, el.dataset.lock === 'true'); },
  'wiki.loader.toggle-needs-update': function(el) { window.wikiToggleNeedsUpdate(el.dataset.pageId); },
  'wiki.loader.post-comment': function(el) { window.wikiPostComment(el.dataset.pageId); },
});

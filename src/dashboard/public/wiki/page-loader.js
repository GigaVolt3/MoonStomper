import { getActiveWikiPage, setActiveWikiPage, getActiveWikiBlocks, setActiveWikiBlocks, getWikiUserRole, setWikiUserRole } from './state.js';
import { $, api, toast, getState, showConfirmDialog } from './context.js';
import { wikiEscape, wikiInlineText, wikiDate, wikiRelativeTime, wikiJsArg, wikiAvatarColor, wikiAvatarInitials } from './helpers.js';
import { wikiGetTemplate } from './templates.js';
import { wikiRenderBlocks } from './render.js';
import { wikiExtractTOC } from './helpers.js';
import { registry } from './blocks/registry.js';
import { migrateBlocks } from './blocks/schema.js';
import { recordVisit, addBookmark, removeBookmark, isBookmarked } from './bookmarks.js';
import { renderRelatedPages } from './related.js';
import { renderReactions } from './reactions.js';

export async function wikiLoadPageContent(page) {
  setActiveWikiPage(page);
  recordVisit(page);
  try {
  const [roleRes, comments, reactions] = await Promise.all([
    api('/api/wiki/users/role'),
    api('/api/wiki/pages/' + page.id + '/comments'),
    api('/api/wiki/pages/' + page.id + '/reactions').catch(function() { return null; })
  ]);
  setWikiUserRole(roleRes?.role || 'viewer');
  var wikiUserRole = getWikiUserRole();
  var safeComments = comments || [];
  var safeReactions = reactions || { counts: [], userReactions: [] };

  const contentArea = $('wiki-content');
  if (!contentArea) return;

  const canEdit = ['contributor', 'trusted_editor', 'moderator', 'admin'].indexOf(wikiUserRole) >= 0 && !page.locked;
  const canSuggest = ['contributor', 'trusted_editor', 'moderator', 'admin'].indexOf(wikiUserRole) >= 0 && !page.locked;
  const canModerate = ['moderator', 'admin'].indexOf(wikiUserRole) >= 0;
  const canDelete = wikiUserRole === 'admin' || wikiUserRole === 'owner' || (getState().user && getState().user.userId === page.author_id);
  const isDraft = page.status === 'draft';
  const canRequestApproval = isDraft && (getState().user && getState().user.userId === page.author_id);

  var blocks = [];
  if (page.content_blocks && Array.isArray(page.content_blocks)) {
    blocks = page.content_blocks;
  } else if (page.content_blocks && typeof page.content_blocks === 'string') {
    try { blocks = JSON.parse(page.content_blocks); } catch(e) { blocks = []; }
  }
  // Migrate old blocks to new schema (assigns IDs, normalizes fields)
  blocks = migrateBlocks(blocks);
  setActiveWikiBlocks(blocks);

  var toc = wikiExtractTOC(blocks);
  var renderedBlocks = wikiRenderBlocks(blocks, true);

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
      var replies = safeComments.filter(function(r) { return r.parent_id === c.id; });
      var deleteBtn = (currentUserId && c.user_id === currentUserId) ? '<button class="btn btn-sm btn-secondary wiki-delete-comment-btn" onclick="wikiDeleteComment(\'' + c.id + '\',\'' + page.id + '\')">Delete</button>' : '';
      return '<div class="wiki-comment" id="comment-' + c.id + '"><div class="wiki-comment-head"><strong>' + wikiEscape(c.username) + '</strong><span>' + wikiDate(c.created_at) + '</span></div><p>' + wikiInlineText(c.content) + '</p>' + replies.map(function(r) { var rDeleteBtn = (currentUserId && r.user_id === currentUserId) ? '<button class="btn btn-sm btn-secondary wiki-delete-comment-btn" onclick="wikiDeleteComment(\'' + r.id + '\',\'' + page.id + '\')">Delete</button>' : ''; return '<div class="wiki-comment wiki-comment-reply"><div class="wiki-comment-head"><strong>' + wikiEscape(r.username) + '</strong><span>' + wikiDate(r.created_at) + '</span></div><p>' + wikiInlineText(r.content) + '</p><div class="wiki-comment-actions"><button class="btn btn-sm btn-secondary wiki-reply-btn" onclick="wikiReplyTo(\'' + page.id + '\',\'' + r.id + '\',this)">Reply</button>' + rDeleteBtn + '</div></div>'; }).join('') + '<div class="wiki-comment-actions"><button class="btn btn-sm btn-secondary wiki-reply-btn" onclick="wikiReplyTo(\'' + page.id + '\',\'' + c.id + '\',this)">Reply</button>' + deleteBtn + '</div></div>';
    }).join('');
  }

  var blockTypes = registry.types();
  var addBlockOptions = blockTypes.map(function(t) { return '<button class="wiki-dropdown-item" onclick="wikiAddBlock(\'' + t + '\')">' + t.replace(/_/g,' ') + '</button>'; }).join('');

  var breadcrumbHtml = '<nav class="wiki-breadcrumb"><button onclick="wikiGoHome()">Wiki</button><span class="wiki-breadcrumb-sep">/</span>';
  if (page.category) {
    breadcrumbHtml += '<button onclick="wikiGoHome()">' + wikiEscape(page.category) + '</button><span class="wiki-breadcrumb-sep">/</span>';
  }
  breadcrumbHtml += '<span>' + wikiInlineText(page.title) + '</span></nav>';

  contentArea.innerHTML = (needsUpdate ? '<div class="wiki-warning-banner"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"/></svg> This information may be outdated. <button class="btn btn-sm btn-secondary" onclick="wikiDismissNeedsUpdate(\'' + page.id + '\')">Dismiss</button></div>' : '') + (isOutdated ? '<div class="wiki-warning-banner wiki-warning-info"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg> This information was last verified for patch ' + wikiEscape(page.patch_version) + ' and may be outdated.</div>' : '') + (isLocked ? '<div class="wiki-warning-banner wiki-warning-locked"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg> This page is locked.</div>' : '') + (isDraft ? '<div class="wiki-warning-banner" style="background:var(--bg-lighter);color:var(--text-primary);border-left:4px solid var(--text-muted);"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg> \u26A0\uFE0F This page is currently a draft and is pending admin approval.</div>' : '') + '<div class="wiki-hero ' + (wikiGetTemplate(page.page_type).heroClass || '') + '" role="banner"><div class="wiki-hero-eyebrow"><span class="wiki-hero-badge wiki-badge-' + wikiEscape(page.page_type || 'standard') + '">' + wikiEscape(page.page_type || 'standard') + '</span><span class="wiki-hero-version">v' + (page.version || 1) + '</span>' + (page.patch_version ? '<span class="wiki-hero-badge wiki-badge-patch">Patch ' + wikiEscape(page.patch_version) + '</span>' : '') + '</div><h1 class="wiki-hero-title">' + wikiInlineText(page.title) + '</h1><div class="wiki-hero-meta"><span><svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="13" height="13"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg> Updated ' + wikiRelativeTime(page.updated_at) + '</span><span><svg fill="none" stroke="currentColor" viewBox="0 0 24 24" width="13" height="13"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"/></svg> ' + wikiEscape(page.category || 'General') + '</span></div>' + (page.tags ? '<div class="wiki-hero-tags">' + page.tags.split(',').map(function(t) { return '<span class="wiki-hero-tag">' + wikiEscape(t.trim()) + '</span>'; }).join('') + '</div>' : '') + '</div>' + breadcrumbHtml + (canEdit ? '<div class="wiki-edit-bar wiki-readonly"><button class="btn btn-primary btn-sm" onclick="wikiCheckDraftAndEdit()"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/></svg> Edit Page</button><div class="wiki-dropdown" id="wiki-read-add-block-dropdown"><button class="btn btn-secondary btn-sm" onclick="this.nextElementSibling.classList.toggle(\'wiki-dropdown-open\')">+ Add Block</button><div class="wiki-dropdown-menu">' + addBlockOptions + '</div></div>' + (canDelete ? '<button class="btn btn-danger btn-sm" onclick="wikiDeletePage(\'' + page.id + '\',\'' + wikiEscape(page.title).replace(/'/g, "\\'") + '\')" title="Delete this page"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>Delete</button>' : '') + (canRequestApproval ? '<button class="btn btn-primary btn-sm" onclick="wikiRequestApproval(\'' + page.id + '\')" title="Request admin approval for this draft"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>Request Approval</button>' : '') + '</div>' : (canSuggest ? '<div class="wiki-edit-bar wiki-readonly"><button class="btn btn-secondary btn-sm" onclick="wikiOpenSuggestEdit()">Suggest Edit</button>' + (canDelete ? '<button class="btn btn-danger btn-sm" onclick="wikiDeletePage(\'' + page.id + '\',\'' + wikiEscape(page.title).replace(/'/g, "\\'") + '\')" title="Delete this page"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>Delete</button>' : '') + (canRequestApproval ? '<button class="btn btn-primary btn-sm" onclick="wikiRequestApproval(\'' + page.id + '\')" title="Request admin approval for this draft"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style="display:inline;vertical-align:middle;margin-right:3px;"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>Request Approval</button>' : '') + '</div>' : '')) + '<div class="wiki-body wiki-readonly" id="wiki-body-read">' + renderedBlocks + '</div><div class="wiki-page-meta wiki-readonly"><div class="wiki-meta-section"><span>Created by ' + wikiEscape(page.created_by_name || 'Unknown') + ' on ' + createdDate + '</span><span>Last updated by ' + wikiEscape(page.created_by_name || 'Unknown') + ' on ' + lastUpdated + ' (' + (page.revision_count || 0) + ' revisions)</span></div>' + (canModerate ? '<div class="wiki-moderation-bar">' + (isDraft ? '<button class="btn btn-primary btn-sm" onclick="wikiTogglePublish(\'' + page.id + '\', \'published\')">Publish Page</button>' : '<button class="btn btn-secondary btn-sm" onclick="wikiTogglePublish(\'' + page.id + '\', \'draft\')">Unpublish (To Draft)</button>') + '<button class="btn btn-secondary btn-sm" onclick="wikiShowHistory(\'' + page.id + '\')">History</button>' + (page.is_pinned ? '<button class="btn btn-secondary btn-sm" onclick="wikiTogglePin(\'' + page.id + '\', false)">Unpin</button>' : '<button class="btn btn-secondary btn-sm" onclick="wikiTogglePin(\'' + page.id + '\', true)">Pin to Top</button>') + '<button class="btn btn-secondary btn-sm" onclick="wikiToggleLock(\'' + page.id + '\',' + (isLocked ? 'false' : 'true') + ')">' + (isLocked ? 'Unlock' : 'Lock') + '</button>' + (needsUpdate ? '' : '<button class="btn btn-secondary btn-sm" onclick="wikiToggleNeedsUpdate(\'' + page.id + '\')">Mark Outdated</button>') + (canDelete ? '<button class="btn btn-danger btn-sm" onclick="wikiDeletePage(\'' + page.id + '\',\'' + wikiEscape(page.title) + '\')" style="margin-left:auto;">Delete Page</button>' : '') + '</div>' : '<div class="wiki-moderation-bar"><button class="btn btn-secondary btn-sm" onclick="wikiShowHistory(\'' + page.id + '\')">History</button>' + (canDelete ? '<button class="btn btn-danger btn-sm" onclick="wikiDeletePage(\'' + page.id + '\',\'' + wikiEscape(page.title) + '\')" style="margin-left:auto;">Delete Page</button>' : '') + '</div>') + '</div><div class="wiki-related-pages wiki-readonly" id="wiki-related-pages"></div>' + '<div class="wiki-reactions-section" id="wiki-reactions-section"></div>' + (safeComments.length || getState().user ? '<div class="wiki-comments-section wiki-readonly"><h3 class="wiki-section-title">Discussion (' + safeComments.length + ')</h3>' + (getState().user ? '<div class="wiki-comment-form"><textarea id="wiki-comment-input" class="wiki-input wiki-textarea" placeholder="Add a comment..." rows="2"></textarea><button class="btn btn-primary btn-sm" onclick="wikiPostComment(\'' + page.id + '\')">Post Comment</button></div>' : '') + '<div class="wiki-comments-list">' + (commentHtml || '<p class="wiki-muted">No comments yet. Be the first to start a discussion!</p>') + '</div></div>' : '') + '</div>';

  var tocList = $('wiki-toc-list');
  if (tocList) {
    tocList.setAttribute('role', 'navigation');
    tocList.setAttribute('aria-label', 'Table of contents');
    var tocHtml = '';
    if (!toc.length) {
      tocHtml = '<p style="padding:8px;font-size:0.78rem;color:var(--text-muted);">No sections.</p>';
    } else {
      tocHtml = toc.map(function(item) {
        return '<button class="wiki-toc-link ' + (item.level === 3 ? 'toc-h3' : '') + '" data-toc-id="' + wikiEscape(item.id) + '" role="link" aria-label="Jump to section: ' + wikiEscape(item.text) + '" onclick="document.getElementById(' + wikiJsArg(item.id) + ')?.scrollIntoView({behavior:\'smooth\',block:\'start\'})">' + wikiEscape(item.text) + '</button>';
      }).join('');
    }

    var pageInfoHtml =
      '<div class="wiki-toc-divider"></div>' +
      '<div class="wiki-toc-page-info">' +
        '<div class="wiki-toc-page-info-title">Page Info</div>' +
        (page.created_by_name ? '<div class="wiki-toc-info-row"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z"/></svg><span>Author</span><strong>' + wikiEscape(page.created_by_name) + '</strong></div>' : '') +
        '<div class="wiki-toc-info-row"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"/></svg><span>Updated</span><strong>' + wikiRelativeTime(page.updated_at) + '</strong></div>' +
        '<div class="wiki-toc-info-row"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"/></svg><span>Version</span><strong>v' + (page.version || 1) + ' &middot; ' + (page.revision_count || 0) + ' revisions</strong></div>' +
        (page.patch_version ? '<div class="wiki-toc-info-row"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg><span>Patch</span><strong>' + wikiEscape(page.patch_version) + '</strong></div>' : '') +
      '</div>' +
      '<button class="wiki-toc-back" onclick="wikiGoHome()"><svg fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 19l-7-7m0 0l7-7m-7 7h18"/></svg>Back to Wiki Home</button>';

    tocList.innerHTML = tocHtml + pageInfoHtml;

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
      }
    }
  }

  setTimeout(function() {
    var readBody = document.getElementById('wiki-body-read');
    if (readBody) {
      wikiInitTableSearch(readBody);
      wikiInitTableSort(readBody);
    }
    var hero = contentArea.querySelector('.wiki-hero');
    if (hero) {
      var bookmarked = isBookmarked(page.id);
      var bmBtn = document.createElement('button');
      bmBtn.className = 'wiki-bookmark-btn' + (bookmarked ? ' bookmarked' : '');
      bmBtn.innerHTML = (bookmarked ? '\u2605' : '\u2606') + ' Bookmark';
      bmBtn.onclick = function() {
        if (isBookmarked(page.id)) {
          removeBookmark(page.id);
          bmBtn.classList.remove('bookmarked');
          bmBtn.innerHTML = '\u2606 Bookmark';
        } else {
          addBookmark({ id: page.id, title: page.title, slug: page.slug, savedAt: Date.now() });
          bmBtn.classList.add('bookmarked');
          bmBtn.innerHTML = '\u2605 Bookmarked';
        }
      };
      var meta = hero.querySelector('.wiki-hero-meta');
      if (meta) meta.appendChild(bmBtn);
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
    } catch (e) {}

    var reactionsContainer = document.getElementById('wiki-reactions-section');
    if (reactionsContainer) renderReactions(page.id, safeReactions, reactionsContainer);
  }, 60);

  } catch (err) {
    console.error('[Wiki] Failed to load page:', err);
    var contentArea = $('wiki-content');
    if (contentArea) {
      contentArea.innerHTML = '<div class="wiki-loading" style="gap:16px;"><svg width="40" height="40" fill="none" stroke="var(--red)" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z"/></svg><h3 style="color:var(--text-primary);font-family:var(--font-cinzel);">Failed to Load Page</h3><p style="color:var(--text-muted);font-size:0.85rem;">An error occurred while rendering this page.</p><button class="btn btn-secondary" onclick="wikiLoadPageContent(activeWikiPage)">Retry</button></div>';
    }
  }
}

function wikiInitTableSearch(container) {
  if (!container) return;
  var tables = container.querySelectorAll('.wiki-table-container');
  tables.forEach(function(wrapper) {
    var table = wrapper.querySelector('.wiki-table');
    if (!table) return;
    var rows = table.querySelectorAll('tbody tr');
    if (rows.length < 8) return;
    if (wrapper.previousElementSibling && wrapper.previousElementSibling.classList.contains('wiki-table-search-bar')) return;
    var bar = document.createElement('div');
    bar.className = 'wiki-table-search-bar';
    bar.innerHTML = '<svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/></svg><input type="text" placeholder="Search table..." class="wiki-table-search-input" spellcheck="false"><span class="wiki-table-search-count"></span>';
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
      th.addEventListener('click', function() {
        var tbody = table.querySelector('tbody');
        if (!tbody) return;
        var rows = Array.from(tbody.querySelectorAll('tr'));
        var currentDir = th.getAttribute('aria-sort');
        var newDir = currentDir === 'ascending' ? 'descending' : 'ascending';
        headers.forEach(function(h) { h.setAttribute('aria-sort', 'none'); h.classList.remove('sort-asc', 'sort-desc'); });
        th.setAttribute('aria-sort', newDir);
        th.classList.add(newDir === 'ascending' ? 'sort-asc' : 'sort-desc');
        rows.sort(function(a, b) {
          var aText = (a.cells[colIndex] || {}).textContent || '';
          var bText = (b.cells[colIndex] || {}).textContent || '';
          var aNum = parseFloat(aText.replace(/[^0-9.\-]/g, ''));
          var bNum = parseFloat(bText.replace(/[^0-9.\-]/g, ''));
          if (!isNaN(aNum) && !isNaN(bNum)) {
            return newDir === 'ascending' ? aNum - bNum : bNum - aNum;
          }
          aText = aText.toLowerCase();
          bText = bText.toLowerCase();
          if (aText < bText) return newDir === 'ascending' ? -1 : 1;
          if (aText > bText) return newDir === 'ascending' ? 1 : -1;
          return 0;
        });
        rows.forEach(function(row) { tbody.appendChild(row); });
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
    history.pushState({ slug: page.slug, pageId: 'wiki' }, '', '/wiki?page=' + encodeURIComponent(page.slug));
  }

  document.querySelectorAll('.wiki-nav-item').forEach(function(b) { b.classList.remove('active'); });
  btn.classList.add('active');
  const contentArea = $('wiki-content');
  contentArea.innerHTML = '<div class="wiki-loading"><div class="loading-spinner"></div>Loading ' + wikiEscape(page.title) + '...</div>';

  const fullPage = await api('/api/wiki/pages/' + encodeURIComponent(page.slug), { timeout: 20000 });
  if (!fullPage) {
    contentArea.innerHTML = '<div class="empty-state"><div class="empty-icon">🔍</div><div class="empty-title">Page not found</div><p class="empty-desc">This page may have been deleted or you may not have access.</p></div>';
    btn.remove();
    return;
  }

  wikiLoadPageContent(fullPage);
}

window.wikiDeletePage = async function(pageId, pageTitle) {
  if (!(await showConfirmDialog('Permanently delete "' + pageTitle + '"? This cannot be undone.'))) return;
  if (!(await showConfirmDialog('Are you absolutely sure? All versions, history, and comments will be removed.'))) return;
  const res = await api('/api/wiki/pages/' + pageId, { method: 'DELETE' });
  if (res?.success) {
    toast('Page "' + pageTitle + '" deleted.', 'success');
    window.renderWiki();
  } else {
    toast(res?.error || 'Failed to delete page', 'error');
  }
};

window.wikiRequestApproval = async function(pageId) {
  if (!(await showConfirmDialog('Send an approval request to the admin?'))) return;
  const res = await api('/api/wiki/pages/' + pageId + '/request-approval', { method: 'POST' });
  if (res?.success) {
    toast('Approval request sent to admin!', 'success');
  } else {
    toast(res?.error || 'Failed to send request', 'error');
  }
};

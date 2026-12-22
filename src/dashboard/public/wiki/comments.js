import { getActiveWikiPage } from './state.js';
import { api, toast, showConfirmDialog } from './context.js';
import { wikiLoadPageContent } from './page-loader.js';
import { wikiEscape, isWikiRouteActive, wikiAttachOverlay, wikiCloseOverlay } from './helpers.js';
import { delegate } from '../js/delegated.js';
import { isWikiOffline } from './offline-cache.js';
import { sortNewestFirst, sortSoonestFirst, firstDateMs } from '../modules/dateSort.js';

window.wikiDeleteComment = async function(commentId, pageId) {
  if (!(await showConfirmDialog('Delete this comment?'))) return;
  const res = await api('/api/wiki/comments/' + commentId, { method: 'DELETE' });
  if (res?.success) {
    if (isWikiRouteActive() && getActiveWikiPage()) wikiLoadPageContent(getActiveWikiPage());
    toast('Comment deleted.', 'success');
  } else {
    toast(res?.error || 'Failed to delete comment', 'error');
  }
};

window.wikiPostComment = async function(pageId) {
  const input = document.getElementById('wiki-comment-input');
  if (!input || !input.value.trim()) { toast('Comment cannot be empty.', 'error'); return; }
  const res = await api('/api/wiki/pages/' + pageId + '/comments', {
    method: 'POST',
    body: JSON.stringify({ content: input.value.trim() })
  });
  if (res?.success) {
    input.value = '';
    if (isWikiRouteActive() && getActiveWikiPage()) wikiLoadPageContent(getActiveWikiPage());
    toast('Comment posted', 'success');
  } else {
    toast(res?.error || 'Failed to post comment', 'error');
  }
};

window.wikiReplyTo = function(pageId, parentId, btn) {
  const existing = btn.parentElement.querySelector('.wiki-inline-reply');
  if (existing) { existing.remove(); return; }
  const form = document.createElement('div');
  form.className = 'wiki-inline-reply';
  form.innerHTML = '<textarea class="wiki-input wiki-textarea" placeholder="Write a reply..." rows="2" style="width:100%;margin:8px 0;"></textarea><div style="display:flex;gap:6px;"><button class="btn btn-primary btn-sm" data-click="wiki.comments.submit-reply" data-page-id="' + wikiEscape(pageId) + '" data-parent-id="' + wikiEscape(parentId) + '">Reply</button><button class="btn btn-secondary btn-sm" data-click="wiki.comments.cancel-reply">Cancel</button></div>';
  btn.parentElement.appendChild(form);
};

window.wikiSubmitReply = async function(pageId, parentId, btn) {
  const input = btn.parentElement.querySelector('textarea');
  if (!input || !input.value.trim()) { toast('Reply cannot be empty.', 'error'); return; }
  const res = await api('/api/wiki/pages/' + pageId + '/comments', {
    method: 'POST',
    body: JSON.stringify({ content: input.value.trim(), parent_id: parentId })
  });
  if (res?.success) {
    if (isWikiRouteActive() && getActiveWikiPage()) wikiLoadPageContent(getActiveWikiPage());
    toast('Reply posted', 'success');
  } else {
    toast(res?.error || 'Failed to post reply', 'error');
  }
};

window.wikiRenderComments = function(comments, container) {
  if (!comments || !comments.length) { container.innerHTML = '<p class="wiki-empty">No comments yet. Be the first to comment!</p>'; return; }
  var currentUserId = window.getState ? (window.getState().user ? window.getState().user.userId : null) : null;
  const commentTime = c => firstDateMs(c, ['created_at', 'createdAt', 'timestamp']);
  const commentId = c => String(c?.id ?? '');
  const sorted = sortNewestFirst(comments, commentTime, commentId);
  const chronological = sortSoonestFirst(comments, commentTime, commentId);
  const topLevel = sorted.filter(c => !c.parent_id);
  const childMap = {};
  chronological.forEach(c => { if (c.parent_id) { (childMap[c.parent_id] = childMap[c.parent_id] || []).push(c); } });

  function renderComment(comment, depth) {
    const div = document.createElement('div');
    div.className = 'wiki-comment' + (depth > 0 ? ' wiki-comment-reply' : '');
    div.style.marginLeft = depth > 0 ? (Math.min(depth, 4) * 24) + 'px' : '';
    div.dataset.commentId = comment.id;
    const time = comment.created_at ? new Date(comment.created_at).toLocaleString() : '';
    var deleteBtn = (currentUserId && comment.user_id === currentUserId) ? '<button class="btn btn-sm btn-secondary wiki-delete-comment-btn" data-click="wiki.comments.delete-comment" data-comment-id="' + wikiEscape(comment.id) + '" data-page-id="' + wikiEscape(comment.page_id) + '">Delete</button>' : '';




    div.innerHTML = '<div class="wiki-comment-header"><strong class="wiki-comment-author">' + wikiEscape(comment.username || 'Anonymous') + '</strong><span class="wiki-comment-time">' + wikiEscape(time) + '</span></div><div class="wiki-comment-body">' + wikiEscape(comment.content || '') + '</div><div class="wiki-comment-actions"><button class="btn btn-sm btn-secondary wiki-reply-btn" data-click="wiki.comments.reply" data-page-id="' + wikiEscape(comment.page_id) + '" data-comment-id="' + wikiEscape(comment.id) + '">Reply</button>' + deleteBtn + '</div>';
    container.appendChild(div);
    const children = childMap[comment.id] || [];
    children.forEach(child => renderComment(child, depth + 1));
  }

  topLevel.forEach(c => renderComment(c, 0));
};

window.wikiOpenSuggestEdit = function() {
  if (isWikiOffline()) {
    toast('Editing is paused while offline. Your draft is kept on this device.', 'warning');
    return;
  }
  const page = getActiveWikiPage();
  if (!page) return;
  if (document.getElementById('wiki-suggest-overlay')) wikiCloseOverlay('wiki-suggest-overlay');
  const overlay = document.createElement('div');
  overlay.id = 'wiki-suggest-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.innerHTML = '<div class="wiki-edit-modal"><div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Suggest Edit &mdash; ' + wikiEscape(page.title) + '</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.comments.close-suggest-overlay" aria-label="Close">\u2715</button></div><div class="wiki-edit-modal-body"><label>Describe your change *<textarea id="wiki-suggest-content" class="wiki-input wiki-textarea" rows="6" placeholder="Describe what should change and why..."></textarea></label><label>Reason *<input id="wiki-suggest-reason" class="wiki-input" placeholder="e.g. Patch 1.3 changed the scaling"></label><label>Sources (optional)<textarea id="wiki-suggest-sources" class="wiki-input wiki-textarea" rows="3" placeholder="Links or references"></textarea></label></div><div class="wiki-edit-modal-footer"><button type="button" class="btn btn-secondary" data-click="wiki.comments.close-suggest-overlay">Cancel</button><button type="button" class="btn btn-primary" data-click="wiki.comments.submit-suggest">Submit Suggestion</button></div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

window.wikiSubmitSuggest = async function() {
  const content = document.getElementById('wiki-suggest-content')?.value?.trim();
  var reason = document.getElementById('wiki-suggest-reason')?.value?.trim();
  if (!content) { toast('Please describe your change.', 'error'); return; }
  if (!reason) { toast('Please provide a reason.', 'error'); return; }
  var sources = document.getElementById('wiki-suggest-sources')?.value;
  if (sources) reason += '\nSources: ' + sources;

  const page = getActiveWikiPage();
  const res = await api('/api/wiki/pages/' + page.id + '/edit-request', {
    method: 'POST',
    body: JSON.stringify({ new_content: content || '', new_content_blocks: null, reason: reason, base_version: page.version })
  });
  if (res?.success) {
    wikiCloseOverlay('wiki-suggest-overlay');
    toast('Suggestion submitted for review', 'success');
  } else {
    toast(res?.error || 'Failed to submit', 'error');
  }
};

delegate('click', {
  'wiki.comments.delete-comment': function(el) { window.wikiDeleteComment(el.dataset.commentId, el.dataset.pageId); },
  'wiki.comments.reply': function(el) { window.wikiReplyTo(el.dataset.pageId, el.dataset.commentId, el); },
  'wiki.comments.submit-reply': function(el) { window.wikiSubmitReply(el.dataset.pageId, el.dataset.parentId, el); },
  'wiki.comments.cancel-reply': function(el) { el.closest('.wiki-inline-reply')?.remove(); },
  'wiki.comments.close-suggest-overlay': function() { wikiCloseOverlay('wiki-suggest-overlay'); },
  'wiki.comments.submit-suggest': function() { window.wikiSubmitSuggest(); },
});

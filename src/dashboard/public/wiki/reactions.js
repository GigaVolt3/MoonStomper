import { api, toast, getState } from './context.js';
import { getActiveWikiPage } from './state.js';
import { wikiEscape, wikiInitIcons } from './helpers.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.reactions.toggle': function (el) {
    window.wikiToggleReaction(el.dataset.pageId, el.dataset.reaction, el);
  }
});

const REACTIONS = [
  { key: 'like', label: 'Like', icon: 'thumbs-up' },
  { key: 'dislike', label: 'Dislike', icon: 'thumbs-down' },
  { key: 'heart', label: 'Heart', icon: 'heart' }
];

export function renderReactions(pageId, data, container) {
  if (!container) return;
  var state = typeof getState === 'function' ? getState() : null;
  if (!state || !state.user) {
    container.innerHTML = '<div class="wiki-reactions wiki-reactions-guest"><span class="wiki-muted">Log in to react</span></div>';
    return;
  }
  var counts = (data && data.counts) || [];
  var userReactions = (data && data.userReactions) || [];
  var countMap = {};
  counts.forEach(function(c) { countMap[c.reaction] = c.count; });

  var html = '<div class="wiki-reactions">';
  REACTIONS.forEach(function(r) {
    var isActive = userReactions.indexOf(r.key) >= 0;
    var active = isActive ? ' active' : '';
    var count = countMap[r.key] || 0;
    html += '<button type="button" class="wiki-reaction-btn' + active + '" data-reaction="' + r.key + '" data-page-id="' + wikiEscape(pageId) + '" data-click="wiki.reactions.toggle" aria-pressed="' + (isActive ? 'true' : 'false') + '" title="' + r.label + '" aria-label="' + r.label + '"><span class="wiki-reaction-icon"><i data-lucide="' + r.icon + '" aria-hidden="true"></i></span><span class="wiki-reaction-label">' + r.label + '</span><span class="wiki-reaction-count">' + (count || '') + '</span></button>';
  });
  html += '</div>';
  container.innerHTML = html;
  wikiInitIcons(container);
}

window.wikiToggleReaction = async function(pageId, reaction, btn) {
  var state = typeof getState === 'function' ? getState() : null;
  if (!state || !state.user) { return; }
  var nowActive = btn.classList.toggle('active');
  btn.setAttribute('aria-pressed', nowActive ? 'true' : 'false');
  var countEl = btn.querySelector('.wiki-reaction-count');
  var current = parseInt(countEl.textContent) || 0;
  countEl.textContent = nowActive ? (current + 1) : (current > 1 ? current - 1 : '');

  const res = await api('/api/wiki/pages/' + pageId + '/reactions', {
    method: 'POST',
    body: JSON.stringify({ reaction: reaction })
  });
  if (!res || !res.success) {
    var reverted = btn.classList.toggle('active');
    btn.setAttribute('aria-pressed', reverted ? 'true' : 'false');
    countEl.textContent = current || '';
    toast(res?.error || 'Failed to react', 'error');
  }
};

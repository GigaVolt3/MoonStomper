import { api, toast, getState } from './context.js';
import { getActiveWikiPage } from './state.js';
import { wikiEscape } from './helpers.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.reactions.toggle': function (el) {
    window.wikiToggleReaction(el.dataset.pageId, el.dataset.reaction, el);
  }
});

const REACTIONS = [
  { key: 'like', label: 'Like', icon: '\uD83D\uDC4D' },
  { key: 'dislike', label: 'Dislike', icon: '\uD83D\uDC4E' },
  { key: 'heart', label: 'Heart', icon: '\u2764\uFE0F' }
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
    var active = userReactions.indexOf(r.key) >= 0 ? ' active' : '';
    var count = countMap[r.key] || 0;
    html += '<button class="wiki-reaction-btn' + active + '" data-reaction="' + r.key + '" data-page-id="' + wikiEscape(pageId) + '" data-click="wiki.reactions.toggle" title="' + r.label + '" aria-label="' + r.label + '"><span class="wiki-reaction-icon">' + r.icon + '</span><span class="wiki-reaction-count">' + (count || '') + '</span></button>';
  });
  html += '</div>';
  container.innerHTML = html;
}

window.wikiToggleReaction = async function(pageId, reaction, btn) {
  var state = typeof getState === 'function' ? getState() : null;
  if (!state || !state.user) { return; }
  btn.classList.toggle('active');
  var countEl = btn.querySelector('.wiki-reaction-count');
  var current = parseInt(countEl.textContent) || 0;
  countEl.textContent = btn.classList.contains('active') ? (current + 1) : (current > 1 ? current - 1 : '');

  const res = await api('/api/wiki/pages/' + pageId + '/reactions', {
    method: 'POST',
    body: JSON.stringify({ reaction: reaction })
  });
  if (!res || !res.success) {
    btn.classList.toggle('active');
    countEl.textContent = current || '';
    toast(res?.error || 'Failed to react', 'error');
  }
};

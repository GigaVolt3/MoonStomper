import { api, toast, getState } from './context.js';
import { getActiveWikiPage } from './state.js';

const REACTIONS = [
  { key: 'like', label: 'Like', icon: '\uD83D\uDC4D' },
  { key: 'dislike', label: 'Dislike', icon: '\uD83D\uDC4E' },
  { key: 'heart', label: 'Heart', icon: '\u2764\uFE0F' }
];

export function renderReactions(pageId, data, container) {
  if (!container) return;
  var counts = (data && data.counts) || [];
  var userReactions = (data && data.userReactions) || [];
  var countMap = {};
  counts.forEach(function(c) { countMap[c.reaction] = c.count; });

  var html = '<div class="wiki-reactions">';
  REACTIONS.forEach(function(r) {
    var active = userReactions.indexOf(r.key) >= 0 ? ' active' : '';
    var count = countMap[r.key] || 0;
    html += '<button class="wiki-reaction-btn' + active + '" data-reaction="' + r.key + '" onclick="wikiToggleReaction(\'' + pageId + '\',\'' + r.key + '\',this)" title="' + r.label + '"><span class="wiki-reaction-icon">' + r.icon + '</span><span class="wiki-reaction-count">' + (count || '') + '</span></button>';
  });
  html += '</div>';
  container.innerHTML = html;
}

window.wikiToggleReaction = async function(pageId, reaction, btn) {
  if (!getState().user) { toast('Please log in to react.', 'error'); return; }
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

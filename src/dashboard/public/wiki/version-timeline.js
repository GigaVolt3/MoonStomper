import { escapeHtml } from '../js/render-safe.js';
import { sortNewestFirst, parseDateMs } from '../modules/dateSort.js';

function formatTimestamp(ts) {
  if (!ts) return '';
  var d = new Date(ts);
  var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  var month = months[d.getMonth()];
  var day = d.getDate();
  var year = d.getFullYear();
  var hours = d.getHours();
  var minutes = d.getMinutes();
  var ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  var minStr = minutes < 10 ? '0' + minutes : '' + minutes;
  return month + ' ' + day + ', ' + year + ' ' + hours + ':' + minStr + ' ' + ampm;
}

function countBlocksChanged(version) {
  if (!version.snapshot_blocks) return 0;
  try {
    var blocks = typeof version.snapshot_blocks === 'string'
      ? JSON.parse(version.snapshot_blocks)
      : version.snapshot_blocks;
    return Array.isArray(blocks) ? blocks.length : 0;
  } catch (e) {
    return 0;
  }
}


var timelineVersionData = [];

export function renderVersionTimeline(versions, opts) {
  if (!versions || !versions.length) return '<p class="wiki-muted">No version history available.</p>';
  versions = sortNewestFirst(
    versions,
    function(v) { return parseDateMs(v && (v.created_at ?? v.createdAt)) ?? 0; },
    function(v) { return String((v && v.id) ?? ''); }
  );

  opts = opts || {};
  var canRestore = opts.canRestore || false;
  var pageId = opts.pageId || '';

  timelineVersionData = versions;
  var html = '<div class="version-timeline" id="version-timeline-root">';
  for (var i = 0; i < versions.length; i++) {
    var v = versions[i];
    var isFirst = i === 0;
    var blockCount = countBlocksChanged(v);
    html += '<div class="vt-item' + (isFirst ? ' vt-current' : '') + '">' +
      '<div class="vt-line">' +
      '<div class="vt-dot"></div>' +
      (i < versions.length - 1 ? '<div class="vt-connector"></div>' : '') +
      '</div>' +
      '<div class="vt-content">' +
      '<div class="vt-header">' +
      '<span class="vt-version">v' + v.version + '</span>' +
      '<span class="vt-author">' + escapeHtml(v.changed_by || 'Unknown') + '</span>' +
      '<span class="vt-time">' + formatTimestamp(v.created_at) + '</span>' +
      '</div>' +
      (v.reason ? '<div class="vt-reason">' + escapeHtml(v.reason) + '</div>' : '') +
      '<div class="vt-actions">' +
      '<button class="btn btn-sm btn-secondary" data-vt-action="view" data-vt-id="' + escapeHtml(v.id) + '">View</button>' +
      '<button class="btn btn-sm btn-secondary" data-vt-action="changes" data-vt-index="' + i + '" data-vt-id="' + escapeHtml(v.id) + '" data-vt-prev-id="' + escapeHtml(versions[i + 1] ? versions[i + 1].id : '') + '">Changes</button>' +
      (canRestore && !isFirst ? '<button class="btn btn-sm btn-warning" data-vt-action="restore" data-vt-page="' + pageId + '" data-vt-version="' + v.version + '">Restore v' + v.version + '</button>' : '') +
      '</div>' +
      '<div class="vt-diff" data-vt-diff="' + i + '"></div>' +
      '</div>' +
      '</div>';
  }
  html += '</div>';

  setTimeout(function() {
    var root = document.getElementById('version-timeline-root');
    if (!root) return;
    root.addEventListener('click', function(e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      var action = btn.dataset.vtAction;
      if (action === 'view') {
        var vid = btn.dataset.vtId;
        if (window.wikiViewVersion) window.wikiViewVersion(vid);
      } else if (action === 'changes') {
        var prevId = btn.dataset.vtPrevId;
        var versionId = btn.dataset.vtId;
        if (prevId && versionId && window.wikiCompareVersions) {
          window.wikiCompareVersions(prevId, versionId);
          return;
        }
        var idx = parseInt(btn.dataset.vtIndex);
        var diffEl = root.querySelector('[data-vt-diff="' + idx + '"]');
        if (!diffEl) return;
        if (diffEl.innerHTML.trim()) {
          diffEl.innerHTML = '';
          return;
        }
        var ver = timelineVersionData[idx];
        if (!ver) return;
        var bc = countBlocksChanged(ver);
        diffEl.innerHTML = '<div class="vt-diff-summary">' +
          '<span class="vt-diff-stat">' + bc + ' block' + (bc !== 1 ? 's' : '') + ' in snapshot</span>' +
          (ver.reason ? '<span class="vt-diff-reason">' + escapeHtml(ver.reason) + '</span>' : '') +
          '</div>';
      } else if (action === 'restore') {
        var rPageId = btn.dataset.vtPage;
        var rVersion = parseInt(btn.dataset.vtVersion);
        if (window.wikiRollback) window.wikiRollback(rPageId, rVersion);
      }
    });
  }, 0);

  return html;
}

import { getActiveWikiPage, getWikiUserRole, getActiveWikiBlocks } from './state.js';
import { api, toast } from './context.js';
import { wikiEscape, wikiDate, isWikiRouteActive, wikiAttachOverlay, wikiCloseOverlay } from './helpers.js';
import { wikiLoadPageContent } from './page-loader.js';
import { renderVersionTimeline } from './version-timeline.js';
import { wikiRenderBlocks, wikiInitLazyBlocks } from './render.js';
import { showDestructiveConfirm } from '../js/overlay.js';
import { diffWikiBlocks, hasBlockSnapshot, summarizeBlockDiff } from './block-diff.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.history.close-overlay': function (el) {
    wikiCloseOverlay(el.dataset.overlayId);
  }
});

window.wikiShowHistory = async function(pageId) {
  const versions = await api('/api/wiki/pages/' + pageId + '/versions');
  if (!versions || !versions.length) { toast('No version history available.', 'info'); return; }

  var wikiUserRole = getWikiUserRole();
  var canRestore = ['moderator','admin'].indexOf(wikiUserRole) >= 0;
  var timelineHtml = renderVersionTimeline(versions, { canRestore: canRestore, pageId: pageId });
  if (document.getElementById('wiki-history-overlay')) wikiCloseOverlay('wiki-history-overlay');
  const overlay = document.createElement('div');
  overlay.id = 'wiki-history-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.innerHTML = '<div class="wiki-history-modal"><div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Revision History</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.history.close-overlay" data-overlay-id="wiki-history-overlay" aria-label="Close">\u2715</button></div><div class="wiki-history-list" id="wiki-history-list">' + timelineHtml + '</div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

window.wikiViewVersion = async function(versionId) {
  const version = await api('/api/wiki/versions/' + versionId);
  if (!version) { toast('Version not found.', 'error'); return; }
  var blocks = [];
  if (version.snapshot_blocks) {
    try { blocks = typeof version.snapshot_blocks === 'string' ? JSON.parse(version.snapshot_blocks) : version.snapshot_blocks; } catch {}
  }
  if (document.getElementById('wiki-version-overlay')) wikiCloseOverlay('wiki-version-overlay');
  const overlay = document.createElement('div');
  overlay.id = 'wiki-version-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  var content = version.snapshot || '';
  if (blocks.length) {
    try {
      content = wikiRenderBlocks(blocks, true);
    } catch(e) { content = wikiEscape(version.snapshot || 'No content'); }
  }
  overlay.innerHTML = '<div class="wiki-version-modal"><div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Version ' + wikiEscape(version.version) + '</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.history.close-overlay" data-overlay-id="wiki-version-overlay" aria-label="Close">\u2715</button></div><div class="wiki-version-content">' + content + '</div></div>';
  document.body.appendChild(overlay);
  wikiInitLazyBlocks(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

function wikiBlockDiffHtml(entries) {
  const summary = summarizeBlockDiff(entries);
  let html = '<div class="wiki-block-diff-summary">' +
    summary.added + ' added, ' + summary.removed + ' removed, ' + summary.changed + ' changed' +
    (summary.unchanged ? ', ' + summary.unchanged + ' unchanged' : '') +
    '</div>';
  const changed = entries.filter(function (entry) { return entry.status !== 'unchanged'; });
  if (!changed.length) {
    html += '<p class="wiki-muted">No block changes between these versions.</p>';
    return html;
  }
  html += changed.map(function (entry) {
    const symbol = entry.status === 'added' ? '+' : entry.status === 'removed' ? '\u2212' : '~';
    const detail = entry.changedKeys && entry.changedKeys.length
      ? ' <span class="wiki-block-diff-fields">(' + wikiEscape(entry.changedKeys.join(', ')) + ')</span>'
      : '';
    return '<div class="wiki-diff-line wiki-block-diff-line ' + entry.status + '">' +
      '<span class="wiki-diff-prefix">' + symbol + '</span>' +
      '<span class="wiki-block-diff-type">' + wikiEscape(entry.type || 'block') + '</span> ' +
      wikiEscape(entry.label || '') + detail +
      '</div>';
  }).join('');
  return html;
}

function wikiTextDiffHtml(oldText, newText) {
  if (!window.Diff) return '<p>Diff library not loaded.</p>';
  const parts = Diff.diffLines(oldText || '', newText || '');
  let html = '';
  parts.forEach(function (part) {
    const lines = part.value.split('\n');
    lines.forEach(function (line, i) {
      if (i === lines.length - 1 && line === '') return;
      html += '<div class="wiki-diff-line ' + (part.added ? 'added' : part.removed ? 'removed' : 'unchanged') + '">' +
        '<span class="wiki-diff-prefix">' + (part.added ? '+' : part.removed ? '-' : ' ') + '</span>' +
        wikiEscape(line) + '</div>';
    });
  });
  return html;
}

window.wikiCompareVersions = async function(v1Id, v2Id) {
  const [v1, v2] = await Promise.all([
    api('/api/wiki/versions/' + v1Id),
    api('/api/wiki/versions/' + v2Id)
  ]);
  if (!v1 || !v2) { toast('Failed to load versions.', 'error'); return; }
  if (document.getElementById('wiki-diff-overlay')) wikiCloseOverlay('wiki-diff-overlay');
  const overlay = document.createElement('div');
  overlay.id = 'wiki-diff-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  var diffHtml = '<div class="wiki-diff-header">Comparing v' + v1.version + ' \u2192 v' + v2.version + '</div>';
  // W5: per-block diff when both snapshots carry blocks; legacy text-only
  // snapshots keep the line diff.
  if (hasBlockSnapshot(v1.snapshot_blocks) && hasBlockSnapshot(v2.snapshot_blocks)) {
    diffHtml += wikiBlockDiffHtml(diffWikiBlocks(v1.snapshot_blocks, v2.snapshot_blocks));
  } else {
    const olderHasBlocks = hasBlockSnapshot(v1.snapshot_blocks);
    const newerHasBlocks = hasBlockSnapshot(v2.snapshot_blocks);
    if (olderHasBlocks !== newerHasBlocks) {
      diffHtml += '<p class="wiki-muted">One version has no block snapshot, so the comparison uses the saved text.</p>';
    }
    diffHtml += wikiTextDiffHtml(v1.snapshot || '', v2.snapshot || '');
  }
  overlay.innerHTML = '<div class="wiki-diff-modal"><div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">Version Diff</h3><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.history.close-overlay" data-overlay-id="wiki-diff-overlay" aria-label="Close">\u2715</button></div><div class="wiki-diff-viewer">' + diffHtml + '</div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

function wikiLiveExcerpt() {
  const blocks = getActiveWikiBlocks();
  if (Array.isArray(blocks)) {
    for (const block of blocks) {
      const data = (block && block.data) || {};
      const value = data.text || data.name || data.title || data.label || data.content;
      const text = value == null ? '' : String(value).replace(/\s+/g, ' ').trim();
      if (text) return text.length > 90 ? text.slice(0, 87) + '...' : text;
    }
  }
  const page = getActiveWikiPage();
  const text = page && typeof page.content === 'string'
    ? page.content.replace(/\s+/g, ' ').trim()
    : '';
  return text.length > 90 ? text.slice(0, 87) + '...' : text;
}

window.wikiRollback = async function(pageId, targetVersion) {
  const page = getActiveWikiPage();
  const liveText = wikiLiveExcerpt();
  const title = page && page.title ? page.title : 'this page';
  const lost = liveText ? '"' + wikiEscape(liveText) + '"' : 'the current live text';
  const confirmed = await showDestructiveConfirm({
    title: 'Roll back this page?',
    body: '<p>This replaces the live text on ' + wikiEscape(title) + ' with v' + wikiEscape(targetVersion) + '.</p>' +
      '<p>What is lost from the live page: ' + lost + '.</p>' +
      '<p>It stays in History, so you can restore it later.</p>',
    confirmLabel: 'Confirm roll back to v' + targetVersion,
  });
  if (!confirmed) return;
  const res = await api('/api/wiki/pages/' + pageId + '/rollback', {
    method: 'POST',
    body: JSON.stringify({ target_version: targetVersion })
  });
  if (res?.success) {
    toast('Rolled back. The page now shows v' + targetVersion + '.', 'success');
    wikiCloseOverlay('wiki-history-overlay');
    const fresh = await api('/api/wiki/pages/' + (page ? page.slug : pageId));
    if (fresh && isWikiRouteActive()) wikiLoadPageContent(fresh);
  } else {
    toast(res?.error || 'Failed to rollback', 'error');
  }
};

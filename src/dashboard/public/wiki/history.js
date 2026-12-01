import { getActiveWikiPage, getWikiUserRole } from './state.js';
import { api, toast, showConfirmDialog } from './context.js';
import { wikiEscape, wikiDate } from './helpers.js';
import { wikiLoadPageContent } from './page-loader.js';
import { renderVersionTimeline } from './version-timeline.js';
import { wikiRenderBlocks, wikiInitLazyBlocks } from './render.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.history.close-overlay': function (el) {
    document.getElementById(el.dataset.overlayId)?.remove();
  }
});

window.wikiShowHistory = async function(pageId) {
  const versions = await api('/api/wiki/pages/' + pageId + '/versions');
  if (!versions || !versions.length) { toast('No version history available.', 'info'); return; }

  var wikiUserRole = getWikiUserRole();
  var canRestore = ['moderator','admin'].indexOf(wikiUserRole) >= 0;
  var timelineHtml = renderVersionTimeline(versions, { canRestore: canRestore, pageId: pageId });
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'wiki-history-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.innerHTML = '<div class="wiki-history-modal" role="dialog" aria-label="Version history"><div class="wiki-edit-modal-header"><h3>Revision History</h3><button class="btn btn-secondary btn-sm" data-click="wiki.history.close-overlay" data-overlay-id="wiki-history-overlay">\u2715</button></div><div class="wiki-history-list" id="wiki-history-list">' + timelineHtml + '</div></div>';
  document.body.appendChild(overlay);
};

window.wikiViewVersion = async function(versionId) {
  const version = await api('/api/wiki/versions/' + versionId);
  if (!version) { toast('Version not found.', 'error'); return; }
  var blocks = [];
  if (version.snapshot_blocks) {
    try { blocks = typeof version.snapshot_blocks === 'string' ? JSON.parse(version.snapshot_blocks) : version.snapshot_blocks; } catch {}
  }
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'wiki-version-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  var content = version.snapshot || '';
  if (blocks.length) {
    try {
      content = wikiRenderBlocks(blocks, true);
    } catch(e) { content = wikiEscape(version.snapshot || 'No content'); }
  }
  overlay.innerHTML = '<div class="wiki-version-modal" role="dialog" aria-label="Version view"><div class="wiki-edit-modal-header"><h3>Version ' + version.version + '</h3><button class="btn btn-secondary btn-sm" data-click="wiki.history.close-overlay" data-overlay-id="wiki-version-overlay">\u2715</button></div><div class="wiki-version-content">' + content + '</div></div>';
  document.body.appendChild(overlay);
  wikiInitLazyBlocks(overlay);
};

window.wikiCompareVersions = async function(v1Id, v2Id) {
  const [v1, v2] = await Promise.all([
    api('/api/wiki/versions/' + v1Id),
    api('/api/wiki/versions/' + v2Id)
  ]);
  if (!v1 || !v2) { toast('Failed to load versions.', 'error'); return; }
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'wiki-diff-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  var diffHtml = '<div class="wiki-diff-header">Comparing v' + v1.version + ' \u2192 v' + v2.version + '</div>';
  if (window.Diff) {
    var parts = Diff.diffLines(v1.snapshot || '', v2.snapshot || '');
    parts.forEach(function(part) {
      var lines = part.value.split('\n');
      lines.forEach(function(line, i) {
        if (i === lines.length - 1 && line === '') return;
        var div = document.createElement('div');
        div.className = 'wiki-diff-line ' + (part.added ? 'added' : part.removed ? 'removed' : 'unchanged');
        div.innerHTML = '<span class="wiki-diff-prefix">' + (part.added ? '+' : part.removed ? '-' : ' ') + '</span>' + wikiEscape(line);
        diffHtml += div.outerHTML;
      });
    });
  } else {
    diffHtml += '<p>Diff library not loaded.</p>';
  }
  overlay.innerHTML = '<div class="wiki-diff-modal" role="dialog" aria-label="Version diff"><div class="wiki-edit-modal-header"><h3>Version Diff</h3><button class="btn btn-secondary btn-sm" data-click="wiki.history.close-overlay" data-overlay-id="wiki-diff-overlay">\u2715</button></div><div class="wiki-diff-viewer">' + diffHtml + '</div></div>';
  document.body.appendChild(overlay);
};

window.wikiRollback = async function(pageId, targetVersion) {
  if (!(await showConfirmDialog('Restore to version ' + targetVersion + '? This will create a new version with the old content.'))) return;
  const res = await api('/api/wiki/pages/' + pageId + '/rollback', {
    method: 'POST',
    body: JSON.stringify({ target_version: targetVersion })
  });
  if (res?.success) {
    toast('Restored to v' + targetVersion + '!', 'success');
    document.getElementById('wiki-history-overlay')?.remove();
    const page = await api('/api/wiki/pages/' + getActiveWikiPage().slug);
    if (page) wikiLoadPageContent(page);
  } else {
    toast(res?.error || 'Failed to rollback', 'error');
  }
};

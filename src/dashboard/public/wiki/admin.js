import { $, api, toast, getState, showConfirmDialog, showPromptDialog } from './context.js';
import { ensureWikiV2Css, wikiEscape, wikiDate } from './helpers.js';
import { delegate } from '../js/delegated.js';
import { moreMenu } from '../js/ui-kit.js';
import { sortNewestFirst, firstDateMs } from '../modules/dateSort.js';
import { parseVersionBlocks } from './block-diff.js';

function adminFieldLabel(key) {
  const labels = {
    content: 'Text', text: 'Text', title: 'Title', label: 'Label', name: 'Name',
    code: 'Code', items: 'Items', src: 'Image URL', alt: 'Alt text', caption: 'Caption',
    language: 'Language', level: 'Heading level', url: 'Link URL', variant: 'Style',
    checked: 'Checked', columns: 'Columns', tabs: 'Tabs', rows: 'Rows', headers: 'Headers',
    tabSize: 'Tab size', textSize: 'Text size', width: 'Width', height: 'Height',
    attribution: 'Attribution', why: 'Why', pros: 'Pros', cons: 'Cons', events: 'Events',
    value: 'Value', max: 'Max', symbol: 'Symbol', path: 'Path', icon: 'Icon',
  };
  if (labels[key]) return labels[key];
  const spaced = String(key || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return spaced ? spaced.charAt(0).toUpperCase() + spaced.slice(1) : 'Field';
}

function adminBlockTypeLabel(type) {
  const text = String(type || 'block').replace(/[_-]+/g, ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Block';
}

function adminReadableValue(value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (item && typeof item === 'object' && item.type && item.data) return adminBlockSummary(item);
      if (item && typeof item === 'object') {
        return Object.keys(item).map((k) => `${adminFieldLabel(k)}: ${adminReadableValue(item[k])}`).join(' · ');
      }
      return adminReadableValue(item);
    }).filter(Boolean).join('\n');
  }
  if (typeof value === 'object') {
    return Object.keys(value).map((k) => `${adminFieldLabel(k)}: ${adminReadableValue(value[k])}`).filter((line) => !line.endsWith(': ')).join('\n');
  }
  return String(value);
}

function adminBlockSummary(block) {
  const data = (block && block.data) || {};
  const preferred = ['content', 'text', 'title', 'label', 'name', 'caption', 'code', 'src', 'url'];
  for (const key of preferred) {
    const value = adminReadableValue(data[key]);
    if (value) return `${adminBlockTypeLabel(block.type)}: ${value.length > 90 ? value.slice(0, 87) + '...' : value}`;
  }
  return adminBlockTypeLabel(block && block.type);
}

function adminBlockValueHtml(value) {
  const text = adminReadableValue(value);
  if (!text) return '<span class="wiki-muted">Empty</span>';
  return wikiEscape(text).replace(/\n/g, '<br>');
}

function adminBlockKey(block, index) {
  return block && block.id != null && String(block.id) ? 'id:' + String(block.id) : 'index:' + index;
}

function adminReadableBlocksHtml(oldBlocks, newBlocks) {
  const oldMap = new Map();
  (oldBlocks || []).forEach((block, i) => oldMap.set(adminBlockKey(block, i), block));
  const seen = new Set();
  const parts = [];
  (newBlocks || []).forEach((block, i) => {
    const key = adminBlockKey(block, i);
    seen.add(key);
    const before = oldMap.get(key);
    const afterData = (block && block.data) || {};
    if (!before) {
      const fields = Object.keys(afterData).filter((k) => adminReadableValue(afterData[k])).map((k) => `
        <div class="wiki-change-field"><div class="wiki-change-label">${wikiEscape(adminFieldLabel(k))}</div><div class="wiki-change-after">${adminBlockValueHtml(afterData[k])}</div></div>`).join('');
      parts.push(`<div class="wiki-change-block wiki-change-added"><div class="wiki-change-block-head"><span class="badge">Added</span> ${wikiEscape(adminBlockTypeLabel(block.type))}</div>${fields}</div>`);
      return;
    }
    const beforeData = (before && before.data) || {};
    const keys = new Set([...Object.keys(beforeData), ...Object.keys(afterData)]);
    const changed = [];
    keys.forEach((k) => {
      if (JSON.stringify(beforeData[k]) !== JSON.stringify(afterData[k])) changed.push(k);
    });
    if (before.type !== block.type) {
      changed.unshift('block type');
    }
    if (!changed.length) return;
    const rows = changed.map((k) => {
      if (k === 'block type') {
        return `<div class="wiki-change-field"><div class="wiki-change-label">Block type</div><div class="wiki-change-before">${wikiEscape(adminBlockTypeLabel(before.type))}</div><div class="wiki-change-after">${wikiEscape(adminBlockTypeLabel(block.type))}</div></div>`;
      }
      return `<div class="wiki-change-field"><div class="wiki-change-label">${wikiEscape(adminFieldLabel(k))}</div><div class="wiki-change-before">${adminBlockValueHtml(beforeData[k])}</div><div class="wiki-change-after">${adminBlockValueHtml(afterData[k])}</div></div>`;
    }).join('');
    parts.push(`<div class="wiki-change-block wiki-change-changed"><div class="wiki-change-block-head"><span class="badge">Changed</span> ${wikiEscape(adminBlockTypeLabel(block.type))}</div>${rows}</div>`);
  });
  (oldBlocks || []).forEach((block, i) => {
    const key = adminBlockKey(block, i);
    if (seen.has(key)) return;
    const data = (block && block.data) || {};
    const fields = Object.keys(data).filter((k) => adminReadableValue(data[k])).map((k) => `
      <div class="wiki-change-field"><div class="wiki-change-label">${wikiEscape(adminFieldLabel(k))}</div><div class="wiki-change-before">${adminBlockValueHtml(data[k])}</div></div>`).join('');
    parts.push(`<div class="wiki-change-block wiki-change-removed"><div class="wiki-change-block-head"><span class="badge">Removed</span> ${wikiEscape(adminBlockTypeLabel(block.type))}</div>${fields}</div>`);
  });
  return parts.join('') || '<p class="wiki-muted">No block changes.</p>';
}

function adminChangeFieldHtml(c) {
  const fields = [
    ['new_title', 'Title'],
    ['new_category', 'Category'],
    ['new_game_version', 'Game version'],
    ['new_summary', 'Summary'],
    ['new_tags', 'Tags'],
  ];
  const rows = [];
  fields.forEach(([key, label]) => {
    const value = c[key];
    const readable = adminReadableValue(value);
    if (!readable) return;
    rows.push(`<div class="wiki-change-field"><div class="wiki-change-label">${wikiEscape(label)}</div><div class="wiki-change-after">${wikiEscape(readable)}</div></div>`);
  });
  return rows.join('');
}

function adminRawChangeHtml(c) {
  const rawOld = parseVersionBlocks(c.old_content_blocks) || c.old_content || '';
  const rawNew = parseVersionBlocks(c.new_content_blocks) || c.new_content || '';
  const format = (value) => {
    if (typeof value === 'string') {
      try { return JSON.stringify(JSON.parse(value), null, 2); } catch { return value; }
    }
    try { return JSON.stringify(value, null, 2); } catch { return String(value ?? ''); }
  };
  return `<details class="wiki-tech-details"><summary>Show technical details</summary><pre class="wiki-tech-json">Before:\n${wikiEscape(format(rawOld))}\n\nAfter:\n${wikiEscape(format(rawNew))}</pre></details>`;
}

function wikiReadableChangeHtml(c) {
  const oldBlocks = parseVersionBlocks(c.old_content_blocks);
  const newBlocks = parseVersionBlocks(c.new_content_blocks);
  let blocksHtml = '';
  if (newBlocks) {
    blocksHtml = adminReadableBlocksHtml(oldBlocks || [], newBlocks);
  } else {
    const oldText = c.old_content || '';
    const newText = c.new_content || '';
    if (oldText || newText) {
      blocksHtml = `<div class="wiki-change-block wiki-change-changed"><div class="wiki-change-block-head"><span class="badge">Changed</span> Page text</div>
        <div class="wiki-change-field"><div class="wiki-change-label">Before</div><div class="wiki-change-before">${adminBlockValueHtml(oldText)}</div></div>
        <div class="wiki-change-field"><div class="wiki-change-label">After</div><div class="wiki-change-after">${adminBlockValueHtml(newText)}</div></div></div>`;
    }
  }
  return adminChangeFieldHtml(c) + blocksHtml + adminRawChangeHtml(c);
}

export async function renderWikiAdmin() {
  ensureWikiV2Css();
  const container = $('page-content');
  // Managing a server does not include the wiki: the bot owner decides who
  // moderates it. Without this check the lists look empty instead of locked.
  container.innerHTML = '<div class="wiki-loading"><div class="loading-spinner"></div>Loading...</div>';
  const access = await api('/api/wiki/users/role');
  const page = getState()?.currentPage;
  if (page && page !== 'wiki-admin') return;
  if (!['moderator', 'admin'].includes(access?.role)) {
    container.innerHTML = access?.role
      ? '<div class="empty-state"><div class="empty-title">Only wiki moderators can open this</div><div class="empty-sub">Managing a server does not include the wiki. Ask the bot owner if you want to help review guides.</div></div>'
      : '<div class="empty-state" role="alert"><div class="empty-title">Wiki moderation could not be loaded</div><div class="empty-sub">Check your connection and try again.</div><button type="button" class="btn btn-secondary btn-sm mt-2">Try again</button></div>';
    container.querySelector('button')?.addEventListener('click', () => renderWikiAdmin());
    return;
  }
  container.innerHTML = '<div class="wiki-admin-dashboard"><div class="wiki-admin-hero"><h2 class="sr-only">Wiki moderation</h2><p>Manage pages, review edits, and monitor community contributions.</p><div class="wiki-admin-tabs"><button class="btn btn-sm btn-primary" data-click="wiki.admin.tab" data-tab="changes">Pending Edits</button><button class="btn btn-sm btn-secondary" data-click="wiki.admin.tab" data-tab="overview">Overview</button><button class="btn btn-sm btn-secondary" data-click="wiki.admin.tab" data-tab="ai-knowledge">AI Knowledge</button><button class="btn btn-sm btn-secondary" data-click="wiki.admin.tab" data-tab="categories">Categories</button><button class="btn btn-sm btn-secondary" data-click="wiki.admin.tab" data-tab="pages">All Pages</button></div></div><div id="wiki-admin-content"><div class="wiki-loading"><div class="loading-spinner"></div>Loading...</div></div></div>';
  wikiAdminTab('changes');
}
window.wikiAdminTab = wikiAdminTab;
async function wikiAdminTab(tab, btn) {
  if (btn) {
    document.querySelectorAll('.wiki-admin-tabs .btn').forEach(function(b) { b.className = 'btn btn-sm btn-secondary'; });
    btn.className = 'btn btn-sm btn-primary';
  }
  const content = $('wiki-admin-content');
  content.innerHTML = '<div class="wiki-loading"><div class="loading-spinner"></div>Loading...</div>';

  switch (tab) {
    case 'ai-knowledge': {
      const [stats, proposalsData] = await Promise.all([
        api('/api/wiki/ai/stats'),
        api('/api/wiki/ai/proposals')
      ]);

      if (!stats) { content.innerHTML = '<p class="wiki-muted">Failed to load AI Knowledge Center.</p>'; return; }

      const proposals = sortNewestFirst(
        proposalsData?.proposals || [],
        function(p) { return firstDateMs(p, ['created_at', 'createdAt', 'timestamp', 'updated_at', 'updatedAt']); },
        function(p) { return String(p?.id ?? ''); }
      );

      let html = '<div class="wiki-admin-stats" style="margin-bottom:20px;grid-template-columns:repeat(auto-fill,minmax(150px,220px));">';
      html += '<div class="wiki-stat-card"><span>Pending Proposals</span><strong style="color:var(--warning);">' + (stats.pendingProposals || 0) + '</strong></div>';
      html += '</div>';
      html += '<div class="wiki-admin-breakdown"><div class="wiki-breakdown-item"><span>Indexed Entities</span><strong>' + (stats.totalEntities || 0) + '</strong></div><div class="wiki-breakdown-item"><span>Observed Facts</span><strong>' + (stats.totalObservations || 0) + '</strong></div><div class="wiki-breakdown-item"><span>Approved AI Edits</span><strong>' + (stats.approvedProposals || 0) + '</strong></div></div>';

      html += '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">';
      html += '<h3 style="margin:0;">Pending AI Knowledge Proposals (' + proposals.length + ')</h3>';
      html += '<button class="btn btn-sm btn-secondary" data-click="wiki.admin.reindex">Reindex Knowledge Base</button>';
      html += '</div>';

      if (!proposals.length) {
        html += '<div class="wiki-empty-changes"><h3>All Knowledge Synchronized!</h3><p>No pending AI update proposals. The bot is continuously observing chat and screenshots for new discoveries.</p></div>';
      } else {
        html += '<div class="wiki-proposals-list" style="display:flex;flex-direction:column;gap:14px;">';
        proposals.forEach(p => {
          let payload = {};
          try { payload = JSON.parse(p.evidence_payload || '{}'); } catch {}

          html += '<div class="wiki-change-card" style="border:1px solid rgba(var(--rgb-gold-500), 0.3);background:rgba(var(--rgb-gold-500), 0.02);">';
          html += '<div class="wiki-change-header">';
          html += '<div>';
          html += '<h3 style="color:var(--color-gold-500);">' + wikiEscape(p.guide_title || 'Unknown Guide') + ' &rarr; ' + wikiEscape(p.field_target) + '</h3>';
          html += '<div class="wiki-change-meta">Proposed by <strong>MoonStomper AI</strong> from <strong>@' + wikiEscape(payload.username || 'Wanderer') + '</strong> &middot; Confidence: <strong>' + Math.round((p.ai_confidence || 0.9) * 100) + '%</strong></div>';
          html += '</div>';
          html += '<div class="wiki-change-actions">';
          html += '<button class="btn btn-primary btn-sm" style="background:var(--color-green-500);" data-click="wiki.admin.approve-proposal" data-proposal-id="' + wikiEscape(p.id) + '">Approve & Bump</button>';
          html += '<button class="btn btn-secondary btn-sm" data-click="wiki.admin.proposal-menu" data-proposal-id="' + wikiEscape(p.id) + '" aria-label="More proposal actions" aria-haspopup="menu">\u22ef More</button>';
          html += '</div>';
          html += '</div>';

          html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin:12px 0;background:rgba(var(--rgb-black), 0.2);padding:12px;border-radius:8px;">';
          html += '<div><span class="wiki-muted" style="font-size:var(--fs-80);">Current Wiki:</span><div style="font-weight:600;">' + wikiEscape(p.current_value) + '</div></div>';
          html += '<div><span class="wiki-muted" style="font-size:var(--fs-80);color:var(--color-green-500);">Proposed Discovery:</span><div style="font-weight:700;color:var(--color-green-500);">' + wikiEscape(p.proposed_value) + '</div></div>';
          html += '</div>';

          html += '<div class="wiki-change-reason"><strong>AI Analysis:</strong> ' + wikiEscape(p.reason || 'Screenshot extracted new stat roll ceiling.') + '</div>';
          html += '</div>';
        });
        html += '</div>';
      }

      content.innerHTML = html;
      break;
    }

    case 'overview': {
      const stats = await api('/api/wiki/admin/stats');
      if (!stats) { content.innerHTML = '<p class="wiki-muted">Failed to load stats.</p>'; return; }
      content.innerHTML = '<div class="wiki-admin-stats" style="grid-template-columns:repeat(auto-fill,minmax(150px,220px));"><div class="wiki-stat-card"><span>Pending Edits</span><strong>' + stats.pendingEdits + '</strong></div></div><div class="wiki-admin-breakdown"><div class="wiki-breakdown-item"><span>Total Pages</span><strong>' + stats.totalPages + '</strong></div><div class="wiki-breakdown-item"><span>Outdated Pages</span><strong>' + stats.outdatedPages + '</strong></div><div class="wiki-breakdown-item"><span>Active Contributors</span><strong>' + stats.activeContributors + '</strong></div><div class="wiki-breakdown-item"><span>Total Contributors</span><strong>' + stats.totalContributors + '</strong></div><div class="wiki-breakdown-item"><span>Total Edits</span><strong>' + stats.totalEdits + '</strong></div><div class="wiki-breakdown-item"><span>Locked Pages</span><strong>' + stats.lockedPages + '</strong></div><div class="wiki-breakdown-item"><span>Categories</span><strong>' + stats.categories + '</strong></div></div>' + (stats.pageBreakdown?.length ? '<h3 style="margin:24px 0 12px;">Pages by Category</h3><div class="wiki-admin-breakdown">' + stats.pageBreakdown.map(function(b) { return '<div class="wiki-breakdown-item"><span>' + wikiEscape(b.category) + '</span><strong>' + b.count + '</strong></div>'; }).join('') + '</div>' : '');
      break;
    }

    case 'changes': {
      const changes = sortNewestFirst(
        (await api('/api/wiki/changes')) || [],
        function(c) { return firstDateMs(c, ['created_at', 'createdAt', 'timestamp', 'updated_at', 'updatedAt']); },
        function(c) { return String(c?.id ?? ''); }
      );
      if (!changes) { content.innerHTML = '<p class="wiki-muted">Failed to load changes.</p>'; return; }
      if (!changes.length) { content.innerHTML = '<div class="wiki-empty-changes"><h3>All Caught Up!</h3><p>No pending edit requests.</p></div>'; return; }
      content.innerHTML = '<p style="margin-bottom:16px;color:var(--text-muted);">' + changes.length + ' pending request' + (changes.length > 1 ? 's' : '') + '.</p>';
      changes.forEach(function(c) {
        const card = document.createElement('div');
        card.className = 'wiki-change-card';
        card.dataset.changeId = c.id;
        card.innerHTML = '<div class="wiki-change-header"><div><h3>' + wikiEscape(c.guide_title) + '</h3><div class="wiki-change-meta">by <strong>' + wikiEscape(c.username) + '</strong> &middot; ' + wikiDate(c.created_at) + '</div></div><div class="wiki-change-actions"><button class="btn btn-primary btn-sm" data-click="wiki.admin.approve-change" data-change-id="' + wikiEscape(c.id) + '">Approve</button><button class="btn btn-secondary btn-sm" data-click="wiki.admin.change-menu" data-change-id="' + wikiEscape(c.id) + '" aria-label="More edit actions" aria-haspopup="menu">\u22ef More</button></div></div><div class="wiki-change-reason"><strong>Reason:</strong> ' + wikiEscape(c.change_reason || 'No reason') + '</div><div class="wiki-diff-viewer wiki-readable-change" id="admin-diff-' + wikiEscape(c.id) + '">' + wikiReadableChangeHtml(c) + '</div>';
        content.appendChild(card);
      });
      break;
    }

    case 'categories': {
      const cats = await api('/api/wiki/categories');
      window.adminWikiCats = cats || [];
      content.innerHTML = '<div style="margin-bottom:16px;"><button class="btn btn-primary btn-sm" data-click="wiki.admin.add-category">+ Add Category</button></div><div class="wiki-admin-table-wrap"><table class="wiki-table"><thead><tr><th>Name</th><th>Description</th><th>Sort</th><th>Actions</th></tr></thead><tbody>' + window.adminWikiCats.map(function(c, i) { return '<tr draggable="true" data-drag-index="' + i + '" data-drag-type="category" style="cursor:grab;"><td data-label="Name"><strong>' + wikiEscape(c.name) + '</strong></td><td data-label="Description">' + wikiEscape(c.description || '') + '</td><td data-label="Sort">' + (c.sort_order || 0) + '</td><td data-label="Actions"><span class="wiki-muted" style="font-size:0.8em;padding:4px;">\u2630 Drag to sort</span><button class="btn btn-sm btn-secondary" data-click="wiki.admin.row-menu" data-row-type="category" data-row-index="' + i + '" data-category-id="' + wikiEscape(c.id) + '" aria-label="More actions for ' + wikiEscape(c.name) + '" aria-haspopup="menu">\u22ef More</button></td></tr>'; }).join('') + '</tbody></table></div>';
      wikiWireDragReorder(content);
      break;
    }

    case 'pages': {
      const allPages = await api('/api/wiki/pages');
      const pageSize = 20;
      window.adminWikiPagesList = allPages || [];
      var pagesPage = 0;
      var pagesSearch = '';
      function renderPagesTable(pageIdx) {
        window.wikiAdminPagesCurrentPage = pageIdx;
        var filtered = window.adminWikiPagesList.filter(function(p) {
          return !pagesSearch || String(p.title || '').toLowerCase().indexOf(pagesSearch) >= 0;
        });
        var start = pageIdx * pageSize;
        var slice = filtered.slice(start, start + pageSize);
        var totalPages = Math.ceil(filtered.length / pageSize);
        var paginationHtml = totalPages > 1 ? '<div class="pagination" style="margin-top:16px;">' + Array.from({length: totalPages}, function(_, i) {
          return '<button class="page-btn' + (i === pageIdx ? ' active' : '') + '" data-click="wiki.admin.pages-nav" data-page="' + i + '">' + (i + 1) + '</button>';
        }).join('') + '</div>' : '';
        var showingFrom = filtered.length ? start + 1 : 0;
        return '<p style="margin-bottom:12px;color:var(--text-muted);">' + filtered.length + ' total pages. Showing ' + showingFrom + '-' + Math.min(start + pageSize, filtered.length) + '.</p><div class="wiki-admin-table-wrap"><table class="wiki-table"><thead><tr><th>Title</th><th>Category</th><th>Sort</th><th>Status</th><th>Actions</th></tr></thead><tbody>' + slice.map(function(p) { const globalIdx = window.adminWikiPagesList.indexOf(p); return '<tr draggable="true" data-drag-index="' + globalIdx + '" data-drag-type="page" style="cursor:grab;"><td data-label="Title"><strong>' + wikiEscape(p.title) + '</strong></td><td data-label="Category">' + wikiEscape(p.category) + '</td><td data-label="Sort">' + (p.sort_order || 0) + '</td><td data-label="Status">' + (p.locked ? '<span style="color:var(--warning)">Locked</span>' : p.needs_update ? '<span style="color:var(--danger)">Outdated</span>' : '<span style="color:var(--success)">Up to date</span>') + '</td><td data-label="Actions"><span class="wiki-muted" style="font-size:0.8em;padding:4px;">\u2630 Drag to sort</span><button class="btn btn-sm btn-secondary" data-click="wiki.admin.search-navigate" data-slug="' + wikiEscape(p.slug) + '">View</button>' + (p.locked ? '<button class="btn btn-sm btn-warning" data-click="wiki.admin.toggle-lock" data-page-id="' + wikiEscape(p.id) + '">Unlock</button>' : '') + '<button class="btn btn-sm btn-secondary" data-click="wiki.admin.row-menu" data-row-type="page" data-row-index="' + globalIdx + '" data-page-id="' + wikiEscape(p.id) + '" data-page-title="' + wikiEscape(p.title) + '" aria-label="More actions for ' + wikiEscape(p.title) + '" aria-haspopup="menu">\u22ef More</button></td></tr>'; }).join('') + '</tbody></table></div>' + paginationHtml;
      }
      content.innerHTML = '<div style="display:flex;gap:8px;align-items:center;margin-bottom:12px;"><input type="text" id="wiki-admin-page-search" class="wiki-input" placeholder="Search pages..." aria-label="Search pages" style="max-width:280px;"></div><div id="wiki-admin-pages-host">' + renderPagesTable(0) + '</div>';
      wikiWireDragReorder(content);
      var pageSearchInput = content.querySelector('#wiki-admin-page-search');
      if (pageSearchInput) {
        pageSearchInput.addEventListener('input', function() {
          pagesSearch = this.value.trim().toLowerCase();
          pagesPage = 0;
          var host = content.querySelector('#wiki-admin-pages-host');
          if (host) { host.innerHTML = renderPagesTable(0); wikiWireDragReorder(host); }
        });
      }
      window.wikiAdminPagesNav = function(idx) {
        pagesPage = idx;
        var host = content.querySelector('#wiki-admin-pages-host');
        if (host) { host.innerHTML = renderPagesTable(idx); wikiWireDragReorder(host); }
        else { content.innerHTML = renderPagesTable(idx); wikiWireDragReorder(content); }
      };
      break;
    }
  }
}

window.wikiAdminDragStart = function(e, idx, type) {
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', JSON.stringify({ idx, type }));
};

window.wikiAdminDrop = function(e, toIdx, type) {
  e.preventDefault();
  try {
    const data = JSON.parse(e.dataTransfer.getData('text/plain'));
    if (data.type !== type || data.idx === toIdx) return;

    if (type === 'category') {
      const movedItem = window.adminWikiCats.splice(data.idx, 1)[0];
      window.adminWikiCats.splice(toIdx, 0, movedItem);
      wikiAdminSaveCategoryOrder();
    } else if (type === 'page') {
      const movedItem = window.adminWikiPagesList.splice(data.idx, 1)[0];
      window.adminWikiPagesList.splice(toIdx, 0, movedItem);
      wikiAdminSavePageOrder();
    }
  } catch {}
};

window.wikiAdminAddCategory = function() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-cat-overlay';
  overlay.innerHTML = '<div class="wiki-create-modal" style="max-width:400px;"><div class="wiki-create-header"><h2>Add Category</h2><button class="btn btn-secondary btn-sm" data-click="wiki.admin.close-category-overlay">\u2715</button></div><div class="wiki-create-body"><label>Name *<input id="wiki-cat-name" class="wiki-input" placeholder="Category name"></label><label>Description<textarea id="wiki-cat-desc" class="wiki-input wiki-textarea" rows="2" placeholder="Optional description"></textarea></label></div><div class="wiki-create-footer"><button class="btn btn-secondary" data-click="wiki.admin.close-category-overlay">Cancel</button><button class="btn btn-primary" data-click="wiki.admin.save-category">Create</button></div></div>';
  document.body.appendChild(overlay);
};

window.wikiAdminSaveCategory = async function() {
  const name = document.getElementById('wiki-cat-name')?.value?.trim();
  if (!name) { toast('Name is required.', 'error'); return; }
  const res = await api('/api/wiki/categories', { method: 'POST', body: JSON.stringify({ name: name, description: document.getElementById('wiki-cat-desc')?.value?.trim() || '' }) });
  if (res?.success) {
    document.getElementById('wiki-cat-overlay')?.remove();
    toast('Category created', 'success');
    if (wikiAdminActive()) wikiAdminTab('categories', document.querySelector('.wiki-admin-tabs [data-tab="categories"]'));
  } else {
    toast(res?.error || 'Failed to create category', 'error');
  }
};

window.wikiAdminDeleteCategory = async function(id) {
  if (!(await showConfirmDialog('Delete this category? Pages will not be deleted but will lose their category grouping.'))) return;
  const res = await api('/api/wiki/categories/' + id, { method: 'DELETE' });
  if (res?.success) {
    toast('Category deleted.', 'info');
    if (wikiAdminActive()) wikiAdminTab('categories', document.querySelector('.wiki-admin-tabs [data-tab="categories"]'));
  }
};

function wikiAdminActive() {
  return !!document.querySelector('.wiki-admin-dashboard');
}

window.wikiApproveChange = async function(id) {
  if (!(await showConfirmDialog('Approve this edit and publish to the live wiki?'))) return;
  const res = await api('/api/wiki/changes/' + id + '/approve', { method: 'POST' });
  if (res?.success) { toast('Change approved! \u2713', 'success'); if (wikiAdminActive()) renderWikiAdmin(); }
  else { toast(res?.error || 'Failed to approve', 'error'); }
};

window.wikiRejectChange = async function(id, btn) {
  const notes = await showPromptDialog('Optional rejection reason:');
  const res = await api('/api/wiki/changes/' + id + '/reject', { method: 'POST', body: JSON.stringify({ notes: notes || '' }) });
  if (res?.success) {
    toast('Change rejected.', 'info');
    var card = btn ? btn.closest('.wiki-change-card') : document.querySelector('.wiki-change-card[data-change-id="' + id + '"]');
    if (card) card.remove();
  }
  else { toast(res?.error || 'Failed to reject', 'error'); }
};

window.approveChange = window.wikiApproveChange;
window.rejectChange = window.wikiRejectChange;

window.wikiAdminApproveProposal = async function(id) {
  if (!(await showConfirmDialog('Approve this AI discovery and publish update to wiki? A new version snapshot will be created.'))) return;
  const res = await api('/api/wiki/ai/proposals/' + id + '/approve', { method: 'POST' });
  if (res?.success) {
    toast('Proposal approved. The page is marked "needs update": add the value there.', 'success');
    if (wikiAdminActive()) wikiAdminTab('ai-knowledge');
  } else {
    toast(res?.error || 'Failed to approve AI proposal', 'error');
  }
};

window.wikiAdminRejectProposal = async function(id) {
  const notes = await showPromptDialog('Rejection reason (optional):');
  const res = await api('/api/wiki/ai/proposals/' + id + '/reject', { method: 'POST', body: JSON.stringify({ notes: notes || '' }) });
  if (res?.success) {
    toast('AI Proposal rejected and logged.', 'info');
    if (wikiAdminActive()) wikiAdminTab('ai-knowledge');
  } else {
    toast(res?.error || 'Failed to reject AI proposal', 'error');
  }
};

window.wikiAdminTriggerReindex = async function(btn) {
  if (btn) { btn.disabled = true; btn.innerText = 'Indexing...'; }
  const res = await api('/api/wiki/ai/reindex', { method: 'POST' });
  if (res?.totalIndexed !== undefined) {
    toast('Indexed ' + res.totalIndexed + ' entities across wiki pages', 'success');
    if (wikiAdminActive()) wikiAdminTab('ai-knowledge');
  } else {
    toast(res?.error || 'Reindexing failed', 'error');
    if (btn) { btn.disabled = false; btn.innerText = 'Reindex knowledge base'; }
  }
};

window.wikiAdminMoveCategory = function(index, delta) {
  if (!window.adminWikiCats) return;
  var target = index + delta;
  if (index < 0 || index >= window.adminWikiCats.length || target < 0 || target >= window.adminWikiCats.length) return;
  var item = window.adminWikiCats.splice(index, 1)[0];
  window.adminWikiCats.splice(target, 0, item);
  window.wikiAdminSaveCategoryOrder();
};

window.wikiAdminMovePage = function(index, delta) {
  if (!window.adminWikiPagesList) return;
  var target = index + delta;
  if (index < 0 || index >= window.adminWikiPagesList.length || target < 0 || target >= window.adminWikiPagesList.length) return;
  var item = window.adminWikiPagesList.splice(index, 1)[0];
  window.adminWikiPagesList.splice(target, 0, item);
  window.wikiAdminSavePageOrder();
};

window.wikiAdminSaveCategoryOrder = async function() {
  if (!window.adminWikiCats) return;
  window.adminWikiCats.forEach((c, i) => c.sort_order = i);
  if (!wikiAdminActive()) return;
  var activeBtn = document.querySelector('.wiki-admin-tabs [data-tab="categories"]');
  wikiAdminTab('categories', activeBtn);
  const updates = window.adminWikiCats.map(c => ({ id: c.id, sort_order: c.sort_order }));
  const res = await api('/api/wiki/categories/bulk/reorder', { method: 'PUT', body: JSON.stringify({ updates }) });
  if (!res?.success) toast(res?.error || 'Failed to save category order', 'error');
};

window.wikiAdminSavePageOrder = async function() {
  if (!window.adminWikiPagesList) return;
  window.adminWikiPagesList.forEach((p, i) => p.sort_order = i);
  if (!wikiAdminActive()) return;
  window.wikiAdminPagesNav(window.wikiAdminPagesCurrentPage || 0);
  const updates = window.adminWikiPagesList.map(p => ({ id: p.id, sort_order: p.sort_order }));


  const extendedUpdates = window.adminWikiPagesList.map(p => ({ id: p.id, sort_order: p.sort_order, category: p.category }));
  const res = await api('/api/wiki/pages/bulk/reorder', { method: 'PUT', body: JSON.stringify({ updates: extendedUpdates }) });
  if (!res?.success) toast(res?.error || 'Failed to save page order', 'error');
};




function wikiWireDragReorder(container) {
  container.querySelectorAll('tr[data-drag-index]').forEach(function(row) {
    var idx = Number(row.dataset.dragIndex);
    var type = row.dataset.dragType;
    row.addEventListener('dragstart', function(e) { window.wikiAdminDragStart(e, idx, type); });
    row.addEventListener('dragover', function(e) { e.preventDefault(); });
    row.addEventListener('drop', function(e) { window.wikiAdminDrop(e, idx, type); });
  });
}

delegate('click', {
  'wiki.admin.tab': function(el) { wikiAdminTab(el.dataset.tab, el); },
  'wiki.admin.reindex': function(el) { window.wikiAdminTriggerReindex(el); },
  'wiki.admin.reject-proposal': function(el) { window.wikiAdminRejectProposal(el.dataset.proposalId); },
  'wiki.admin.approve-proposal': function(el) { window.wikiAdminApproveProposal(el.dataset.proposalId); },
  'wiki.admin.reject-change': function(el) { window.wikiRejectChange(el.dataset.changeId, el); },
  'wiki.admin.approve-change': function(el) { window.wikiApproveChange(el.dataset.changeId); },
  'wiki.admin.add-category': function() { window.wikiAdminAddCategory(); },
  'wiki.admin.save-category': function() { window.wikiAdminSaveCategory(); },
  'wiki.admin.delete-category': function(el) { window.wikiAdminDeleteCategory(el.dataset.categoryId); },
  'wiki.admin.pages-nav': function(el) { window.wikiAdminPagesNav(Number(el.dataset.page)); },
  'wiki.admin.search-navigate': function(el) { window.wikiSearchNavigate(el.dataset.slug); },
  'wiki.admin.toggle-lock': function(el) { window.wikiToggleLock(el.dataset.pageId, false); },
  'wiki.admin.delete-page': function(el) { window.wikiDeletePage(el.dataset.pageId, el.dataset.pageTitle); },
  'wiki.admin.close-category-overlay': function() { document.getElementById('wiki-cat-overlay')?.remove(); },
  'wiki.admin.proposal-menu': function(el) {
    moreMenu(el, [
      { label: 'Reject', danger: true, onSelect: function() { window.wikiAdminRejectProposal(el.dataset.proposalId); } }
    ]);
  },
  'wiki.admin.change-menu': function(el) {
    moreMenu(el, [
      { label: 'Reject', danger: true, onSelect: function() { window.wikiRejectChange(el.dataset.changeId); } }
    ]);
  },
  'wiki.admin.row-menu': function(el) {
    var type = el.dataset.rowType;
    var idx = Number(el.dataset.rowIndex);
    if (type === 'category') {
      moreMenu(el, [
        { label: 'Move up', disabled: idx <= 0, onSelect: function() { window.wikiAdminMoveCategory(idx, -1); } },
        { label: 'Move down', onSelect: function() { window.wikiAdminMoveCategory(idx, 1); } },
        { label: 'Delete', danger: true, onSelect: function() { window.wikiAdminDeleteCategory(el.dataset.categoryId); } }
      ]);
    } else if (type === 'page') {
      moreMenu(el, [
        { label: 'Move up', disabled: idx <= 0, onSelect: function() { window.wikiAdminMovePage(idx, -1); } },
        { label: 'Move down', onSelect: function() { window.wikiAdminMovePage(idx, 1); } },
        { label: 'Delete', danger: true, onSelect: function() { window.wikiDeletePage(el.dataset.pageId, el.dataset.pageTitle); } }
      ]);
    }
  },
});

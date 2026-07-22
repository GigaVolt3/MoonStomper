import { $, api, toast, showConfirmDialog, showPromptDialog } from './context.js';
import { wikiEscape, wikiDate } from './helpers.js';

export async function renderWikiAdmin() {
  const container = $('page-content');
  container.innerHTML = '<div class="wiki-admin-dashboard"><div class="wiki-admin-hero"><h2>Wiki Admin Dashboard</h2><p>Manage pages, review edits, and monitor community contributions.</p><div class="wiki-admin-tabs"><button class="btn btn-sm btn-primary" onclick="wikiAdminTab(\'overview\', this)">Overview</button><button class="btn btn-sm btn-secondary" onclick="wikiAdminTab(\'changes\', this)">Pending Edits</button><button class="btn btn-sm btn-secondary" onclick="wikiAdminTab(\'categories\', this)">Categories</button><button class="btn btn-sm btn-secondary" onclick="wikiAdminTab(\'pages\', this)">All Pages</button></div></div><div id="wiki-admin-content"><div class="wiki-loading"><div class="loading-spinner"></div>Loading...</div></div></div>';
  wikiAdminTab('overview');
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
    case 'overview':
      const stats = await api('/api/wiki/admin/stats');
      if (!stats) { content.innerHTML = '<p class="wiki-muted">Failed to load stats.</p>'; return; }
      content.innerHTML = '<div class="wiki-admin-stats"><div class="wiki-stat-card"><span>Total Pages</span><strong>' + stats.totalPages + '</strong></div><div class="wiki-stat-card"><span>Pending Edits</span><strong>' + stats.pendingEdits + '</strong></div><div class="wiki-stat-card"><span>Outdated Pages</span><strong>' + stats.outdatedPages + '</strong></div><div class="wiki-stat-card"><span>Active Contributors</span><strong>' + stats.activeContributors + '</strong></div><div class="wiki-stat-card"><span>Total Contributors</span><strong>' + stats.totalContributors + '</strong></div><div class="wiki-stat-card"><span>Total Edits</span><strong>' + stats.totalEdits + '</strong></div><div class="wiki-stat-card"><span>Locked Pages</span><strong>' + stats.lockedPages + '</strong></div><div class="wiki-stat-card"><span>Categories</span><strong>' + stats.categories + '</strong></div></div>' + (stats.pageBreakdown?.length ? '<h3 style="margin:24px 0 12px;">Pages by Category</h3><div class="wiki-admin-breakdown">' + stats.pageBreakdown.map(function(b) { return '<div class="wiki-breakdown-item"><span>' + wikiEscape(b.category) + '</span><strong>' + b.count + '</strong></div>'; }).join('') + '</div>' : '');
      break;

    case 'changes':
      const changes = await api('/api/wiki/changes');
      if (!changes) { content.innerHTML = '<p class="wiki-muted">Failed to load changes.</p>'; return; }
      if (!changes.length) { content.innerHTML = '<div class="wiki-empty-changes"><h3>All Caught Up!</h3><p>No pending edit requests.</p></div>'; return; }
      content.innerHTML = '<p style="margin-bottom:16px;color:var(--text-muted);">' + changes.length + ' pending request' + (changes.length > 1 ? 's' : '') + '.</p>';
      changes.forEach(function(c) {
        const card = document.createElement('div');
        card.className = 'wiki-change-card';
        card.innerHTML = '<div class="wiki-change-header"><div><h3>' + wikiEscape(c.guide_title) + '</h3><div class="wiki-change-meta">by <strong>' + wikiEscape(c.username) + '</strong> &middot; ' + wikiDate(c.created_at) + '</div></div><div class="wiki-change-actions"><button class="btn btn-secondary btn-sm" onclick="wikiRejectChange(\'' + c.id + '\', this)">Reject</button><button class="btn btn-primary btn-sm" onclick="wikiApproveChange(\'' + c.id + '\')">Approve</button></div></div><div class="wiki-change-reason"><strong>Reason:</strong> ' + wikiEscape(c.change_reason || 'No reason') + '</div><div class="wiki-diff-viewer" id="admin-diff-' + c.id + '"></div>';
        content.appendChild(card);
        if (window.Diff) {
          const diffEl = card.querySelector('#admin-diff-' + c.id);
          let oldStr = c.new_content_blocks ? (c.old_content_blocks || '[]') : (c.old_content || '');
          let newStr = c.new_content_blocks ? c.new_content_blocks : (c.new_content || '');
          try { oldStr = JSON.stringify(JSON.parse(oldStr), null, 2); } catch(e){}
          try { newStr = JSON.stringify(JSON.parse(newStr), null, 2); } catch(e){}
          const parts = Diff.diffLines(oldStr, newStr);
          parts.forEach(function(part) {
            const lines = part.value.split('\n');
            lines.forEach(function(line, i) {
              if (i === lines.length - 1 && line === '') return;
              const div = document.createElement('div');
              div.className = 'wiki-diff-line ' + (part.added ? 'added' : part.removed ? 'removed' : 'unchanged');
              div.innerHTML = '<span class="wiki-diff-prefix">' + (part.added ? '+' : part.removed ? '-' : ' ') + '</span>' + wikiEscape(line);
              diffEl.appendChild(div);
            });
          });
        }
      });
      break;

    case 'categories':
      const cats = await api('/api/wiki/categories');
      window.adminWikiCats = cats || [];
      content.innerHTML = '<div style="margin-bottom:16px;"><button class="btn btn-primary btn-sm" onclick="wikiAdminAddCategory()">+ Add Category</button></div><div class="wiki-admin-table-wrap"><table class="wiki-table"><thead><tr><th>Name</th><th>Description</th><th>Sort</th><th>Actions</th></tr></thead><tbody>' + window.adminWikiCats.map(function(c, i) { return '<tr draggable="true" ondragstart="wikiAdminDragStart(event, ' + i + ', \'category\')" ondragover="event.preventDefault()" ondrop="wikiAdminDrop(event, ' + i + ', \'category\')" style="cursor:grab;"><td><strong>' + wikiEscape(c.name) + '</strong></td><td>' + wikiEscape(c.description || '') + '</td><td>' + (c.sort_order || 0) + '</td><td style="display:flex;gap:4px;"><span class="wiki-muted" style="font-size:0.8em;padding:4px;">\u2630 Drag to sort</span><button class="btn btn-sm btn-danger" onclick="wikiAdminDeleteCategory(\'' + c.id + '\')">Delete</button></td></tr>'; }).join('') + '</tbody></table></div>';
      break;

    case 'pages':
      const allPages = await api('/api/wiki/pages');
      const pageSize = 20;
      window.adminWikiPagesList = allPages || [];
      var pagesPage = 0;
      function renderPagesTable(pageIdx) {
        window.wikiAdminPagesCurrentPage = pageIdx;
        var start = pageIdx * pageSize;
        var slice = window.adminWikiPagesList.slice(start, start + pageSize);
        var totalPages = Math.ceil(window.adminWikiPagesList.length / pageSize);
        var paginationHtml = totalPages > 1 ? '<div class="pagination" style="margin-top:16px;">' + Array.from({length: totalPages}, function(_, i) {
          return '<button class="page-btn' + (i === pageIdx ? ' active' : '') + '" onclick="wikiAdminPagesNav(' + i + ')">' + (i + 1) + '</button>';
        }).join('') + '</div>' : '';
        return '<p style="margin-bottom:12px;color:var(--text-muted);">' + window.adminWikiPagesList.length + ' total pages. Showing ' + (start + 1) + '-' + Math.min(start + pageSize, window.adminWikiPagesList.length) + '.</p><div class="wiki-admin-table-wrap"><table class="wiki-table"><thead><tr><th>Title</th><th>Category</th><th>Sort</th><th>Status</th><th>Actions</th></tr></thead><tbody>' + slice.map(function(p, idxWithinSlice) { const globalIdx = start + idxWithinSlice; return '<tr draggable="true" ondragstart="wikiAdminDragStart(event, ' + globalIdx + ', \'page\')" ondragover="event.preventDefault()" ondrop="wikiAdminDrop(event, ' + globalIdx + ', \'page\')" style="cursor:grab;"><td><strong>' + wikiEscape(p.title) + '</strong></td><td>' + wikiEscape(p.category) + '</td><td>' + (p.sort_order || 0) + '</td><td>' + (p.locked ? '<span style="color:var(--warning)">Locked</span>' : p.needs_update ? '<span style="color:var(--danger)">Outdated</span>' : '<span style="color:var(--success)">OK</span>') + '</td><td style="display:flex;gap:4px;"><span class="wiki-muted" style="font-size:0.8em;padding:4px;">\u2630 Drag to sort</span><button class="btn btn-sm btn-secondary" onclick="wikiSearchNavigate(\'' + p.slug + '\')">View</button>' + (p.locked ? '<button class="btn btn-sm btn-warning" onclick="wikiToggleLock(\'' + p.id + '\',false)">Unlock</button>' : '') + '<button class="btn btn-sm btn-danger" onclick="wikiDeletePage(\'' + p.id + '\',\'' + wikiEscape(p.title) + '\')">Delete</button></td></tr>'; }).join('') + '</tbody></table></div>' + paginationHtml;
      }
      content.innerHTML = renderPagesTable(0);
      window.wikiAdminPagesNav = function(idx) { pagesPage = idx; content.innerHTML = renderPagesTable(idx); };
      break;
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
      // Note: moving pages across categories via DnD will just insert them there, but reorder logic only looks at category groups.
      // So let's force the category of the moved item to match the target if it changed.
      const targetCat = window.adminWikiPagesList[toIdx]?.category || movedItem.category;
      movedItem.category = targetCat;
      window.adminWikiPagesList.splice(toIdx, 0, movedItem);
      wikiAdminSavePageOrder();
    }
  } catch(err) {}
};

window.wikiAdminAddCategory = function() {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-cat-overlay';
  overlay.innerHTML = '<div class="wiki-create-modal" style="max-width:400px;"><div class="wiki-create-header"><h2>Add Category</h2><button class="btn btn-secondary btn-sm" onclick="document.getElementById(\'wiki-cat-overlay\').remove()">\u2715</button></div><div class="wiki-create-body"><label>Name *<input id="wiki-cat-name" class="wiki-input" placeholder="Category name"></label><label>Description<textarea id="wiki-cat-desc" class="wiki-input wiki-textarea" rows="2" placeholder="Optional description"></textarea></label></div><div class="wiki-create-footer"><button class="btn btn-secondary" onclick="document.getElementById(\'wiki-cat-overlay\').remove()">Cancel</button><button class="btn btn-primary" onclick="wikiAdminSaveCategory()">Create</button></div></div>';
  document.body.appendChild(overlay);
};

window.wikiAdminSaveCategory = async function() {
  const name = document.getElementById('wiki-cat-name')?.value?.trim();
  if (!name) { toast('Name is required.', 'error'); return; }
  const res = await api('/api/wiki/categories', { method: 'POST', body: JSON.stringify({ name: name, description: document.getElementById('wiki-cat-desc')?.value?.trim() || '' }) });
  if (res?.success) {
    document.getElementById('wiki-cat-overlay')?.remove();
    toast('Category created!', 'success');
    wikiAdminTab('categories', document.querySelector('.wiki-admin-tabs button:nth-child(3)'));
  } else {
    toast(res?.error || 'Failed to create category', 'error');
  }
};

window.wikiAdminDeleteCategory = async function(id) {
  if (!(await showConfirmDialog('Delete this category? Pages will not be deleted but will lose their category grouping.'))) return;
  const res = await api('/api/wiki/categories/' + id, { method: 'DELETE' });
  if (res?.success) {
    toast('Category deleted.', 'info');
    wikiAdminTab('categories', document.querySelector('.wiki-admin-tabs button:nth-child(3)'));
  }
};

window.wikiApproveChange = async function(id) {
  if (!(await showConfirmDialog('Approve this edit and publish to the live wiki?'))) return;
  const res = await api('/api/wiki/changes/' + id + '/approve', { method: 'POST' });
  if (res?.success) { toast('Change approved! \u2713', 'success'); renderWikiAdmin(); }
  else { toast(res?.error || 'Failed to approve', 'error'); }
};

window.wikiRejectChange = async function(id, btn) {
  const notes = await showPromptDialog('Optional rejection reason:');
  const res = await api('/api/wiki/changes/' + id + '/reject', { method: 'POST', body: JSON.stringify({ notes: notes || '' }) });
  if (res?.success) { toast('Change rejected.', 'info'); btn.closest('.wiki-change-card')?.remove(); }
  else { toast(res?.error || 'Failed to reject', 'error'); }
};

window.approveChange = window.wikiApproveChange;
window.rejectChange = window.wikiRejectChange;


window.wikiAdminSaveCategoryOrder = async function() {
  if (!window.adminWikiCats) return;
  window.adminWikiCats.forEach((c, i) => c.sort_order = i);
  wikiAdminTab('categories');
  const updates = window.adminWikiCats.map(c => ({ id: c.id, sort_order: c.sort_order }));
  const res = await api('/api/wiki/categories/bulk/reorder', { method: 'PUT', body: JSON.stringify({ updates }) });
  if (!res?.success) toast(res?.error || 'Failed to save category order', 'error');
};

window.wikiAdminSavePageOrder = async function() {
  if (!window.adminWikiPagesList) return;
  window.adminWikiPagesList.forEach((p, i) => p.sort_order = i);
  window.wikiAdminPagesNav(window.wikiAdminPagesCurrentPage || 0);
  const updates = window.adminWikiPagesList.map(p => ({ id: p.id, sort_order: p.sort_order }));
  // If we allow category changing via DnD, we also need to send the category string to the backend to update it. 
  // Let's augment the /bulk/reorder payload to include category.
  const extendedUpdates = window.adminWikiPagesList.map(p => ({ id: p.id, sort_order: p.sort_order, category: p.category }));
  const res = await api('/api/wiki/pages/bulk/reorder', { method: 'PUT', body: JSON.stringify({ updates: extendedUpdates }) });
  if (!res?.success) toast(res?.error || 'Failed to save page order', 'error');
};

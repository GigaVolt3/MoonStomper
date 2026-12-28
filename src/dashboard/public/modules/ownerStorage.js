import { State, $, fmt, ago, fmtBytes, showOverlayConfirm, showDestructiveConfirm, toast, api, setLoading, badge, initIcons } from '../core.js';
import { escHtml } from '../app.js';
import { moreMenu } from '../js/ui-kit.js';

let currentFolder = '';
let currentSearch = '';
let currentPage = 0;
let currentSortBy = 'created_at';
let currentSortOrder = 'desc';
let currentViewMode = 'grid';
let selectedFileIds = new Set();

function isOnStorageRoute() {
  const raw = String(State.currentPage || '').split('?')[0].toLowerCase();
  if (!raw) return true;
  return raw === 'admin-storage' || raw === 'owner-storage';
}

export async function renderOwnerStorage() {
  setLoading();

  const overview = await api('/api/owner/storage/overview');
  if (!overview) {
    $('page-content').innerHTML = `
      <div class="card">
        <p class="text-secondary">Failed to load storage overview. Check server logs and credentials.</p>
        <div class="mt-2"><button class="btn btn-secondary" id="btn-retry-storage-overview">Retry</button></div>
      </div>
    `;
    $('btn-retry-storage-overview')?.addEventListener('click', () => renderOwnerStorage());
    initIcons?.();
    return;
  }

  const quota = overview.quota || {
    usedBytes: 0,
    maxBytes: 8000000000,
    availableBytes: 8000000000,
    percentUsed: 0,
    tier: 'NORMAL'
  };

  const tierColors = {
    NORMAL: 'var(--success, var(--color-green-500))',
    WARNING_70: 'var(--warning, var(--color-gold-500))',
    CRITICAL_85: 'var(--color-orange-500)',
    EMERGENCY_95: 'var(--danger, var(--color-red-500))',
    EXHAUSTED_100: 'var(--color-red-800)'
  };
  const barColor = tierColors[quota.tier] || 'var(--color-green-500)';

  $('page-content').innerHTML = `
    <div class="page-header mb-4">
      <div class="page-header-main"><h2 class="page-header-title sr-only">Storage</h2></div>
      <div class="page-header-actions" style="display: flex; gap: 0.5rem; align-items: center;">
        <button id="btn-reconcile-storage" class="btn btn-secondary">
          <i data-lucide="refresh-cw"></i> Reconcile with GitHub
        </button>
        <button id="btn-refresh-storage" class="btn btn-secondary">
          <i data-lucide="rotate-cw"></i> Refresh
        </button>
      </div>
    </div>

    <!-- 8 GB Global Quota Meter -->
    <div class="card mb-4" style="border-left: 4px solid ${barColor};">
      <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.75rem;">
        <div>
          <div style="font-weight: 600; font-size: 1.1rem; display: flex; align-items: center; gap: 0.5rem;">
            Global Storage Quota (8 GB Cap)
            ${badge(escHtml(quota.tier), quota.tier === 'NORMAL' ? 'green' : quota.tier.includes('WARNING') ? 'yellow' : 'red')}
          </div>
          <div class="text-secondary" style="font-size:var(--fs-85); margin-top: 0.25rem;">
            Used: <strong>${fmtBytes(quota.usedBytes)}</strong> / 8.00 GB (${quota.percentUsed}% consumed) &middot; Available: <strong>${fmtBytes(quota.availableBytes)}</strong> &middot; ${fmt(overview.totalFiles || 0)} files stored
          </div>
        </div>
      </div>
      <div style="height: 12px; background: rgba(var(--rgb-white), 0.08); border-radius: 6px; overflow: hidden;">
        <div style="width: ${Math.min(100, quota.percentUsed)}%; height: 100%; background: ${barColor}; transition: width 0.3s ease;"></div>
      </div>
    </div>

    <!-- Storage Provider Inventory Breakdown -->
    <div class="card mb-4">
      <div class="card-title mb-2">Storage Providers</div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary">GitHub Media Store</span>
        <span style="text-align:right">
          <strong>${fmtBytes(overview.providers?.githubMedia?.usedBytes || 0)}</strong>
          <div class="text-secondary" style="font-size:var(--fs-75);">${escHtml(overview.providers?.githubMedia?.repository || 'GigaVolt3/MoonStomper-Media')}</div>
        </span>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary">App Installer Releases</span>
        <span style="text-align:right">
          <strong>${fmtBytes(overview.providers?.installerReleases?.estimatedBytes || 0)}</strong>
          <div class="text-secondary" style="font-size:var(--fs-75);">${escHtml(overview.providers?.installerReleases?.repository || 'GigaVolt3/MoonStomper')} (${overview.providers?.installerReleases?.retainedReleases || 2} retained)</div>
        </span>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary">Database Repository</span>
        <span style="text-align:right">
          <strong>${fmtBytes(overview.providers?.databaseRepository?.estimatedBytes || 0)}</strong>
          <div class="text-secondary" style="font-size:var(--fs-75);">${escHtml(overview.providers?.databaseRepository?.repository || 'sujoykar0308-sys/MoonStomper-Database')}</div>
        </span>
      </div>
      <div class="row-divider" style="font-size:var(--fs-85)">
        <span class="text-secondary">Local Server Cache</span>
        <span style="text-align:right">
          <strong>${fmtBytes(overview.providers?.localServerStorage?.tempBytes || 0)}</strong>
          <div class="text-secondary" style="font-size:var(--fs-75);">Ephemeral Render temp</div>
        </span>
      </div>
    </div>

    <!-- Filter & Folder Toolbar -->
    <div class="card mb-3">
      <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 1rem; align-items: center;" id="storage-folder-chips">
        <!-- populated dynamically -->
      </div>
      <div style="display: flex; flex-wrap: wrap; gap: 0.75rem; align-items: center; justify-content: space-between;">
        <div style="display: flex; gap: 0.5rem; flex: 1; max-width: 400px;">
          <input type="text" id="storage-search-input" class="form-input" aria-label="Search file names" placeholder="Search filenames..." value="${escHtml(currentSearch)}" />
        </div>
        <div style="display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center;">
          <select id="storage-sort-select" class="form-control" aria-label="Sort files" style="padding: 0.4rem 0.6rem; width: auto; min-width: 9rem;">
            <option value="created_at_desc" ${currentSortBy === 'created_at' && currentSortOrder === 'desc' ? 'selected' : ''}>Newest First</option>
            <option value="created_at_asc" ${currentSortBy === 'created_at' && currentSortOrder === 'asc' ? 'selected' : ''}>Oldest First</option>
            <option value="file_size_desc" ${currentSortBy === 'file_size' && currentSortOrder === 'desc' ? 'selected' : ''}>Largest Size</option>
            <option value="file_size_asc" ${currentSortBy === 'file_size' && currentSortOrder === 'asc' ? 'selected' : ''}>Smallest Size</option>
            <option value="original_filename_asc" ${currentSortBy === 'original_filename' && currentSortOrder === 'asc' ? 'selected' : ''}>Name A-Z</option>
          </select>
          <button id="btn-toggle-view" class="btn btn-secondary" title="Switch between grid and list view" aria-label="${currentViewMode === 'grid' ? 'Switch to list view' : 'Switch to grid view'}">
            <i data-lucide="${currentViewMode === 'grid' ? 'list' : 'grid'}"></i> ${currentViewMode === 'grid' ? 'List view' : 'Grid view'}
          </button>
          <button id="btn-bulk-delete" class="btn btn-danger" disabled>
            <i data-lucide="trash-2"></i> Delete Selected (<span id="bulk-selected-count">0</span>)
          </button>
        </div>
      </div>
    </div>

    <!-- File Inventory Container -->
    <div id="storage-files-container">
      <div style="text-align: center; padding: 2rem;" class="text-secondary">Loading media files...</div>
    </div>

    <!-- Pagination -->
    <div id="storage-pagination" style="display: flex; justify-content: center; gap: 0.5rem; margin-top: 1.5rem;"></div>
  `;

  initIcons?.();
  renderFolderChips(overview.folders || []);
  bindEvents();
  await loadFiles();
}

function renderFolderChips(folders) {
  const container = $('storage-folder-chips');
  if (!container) return;

  const defaultFolders = [
    { name: '', label: 'All Files' },
    { name: 'Images/Guild Images', label: 'Guild Images' },
    { name: 'Images/Wiki Images', label: 'Wiki Images' },
    { name: 'Images/User Uploads', label: 'User Uploads' },
    { name: 'Videos/Shared Videos', label: 'Shared Videos' },
    { name: 'Videos/User Videos', label: 'User Videos' },
    { name: 'Audio', label: 'Audio' },
    { name: 'Other', label: 'Other' },
  ];

  container.innerHTML = defaultFolders.map(f => {
    const isSelected = currentFolder === f.name;
    return `
      <button class="btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}" data-folder="${escHtml(f.name)}">
        ${escHtml(f.label)}
      </button>
    `;
  }).join('');

  container.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      currentFolder = btn.dataset.folder;
      currentPage = 0;
      selectedFileIds.clear();
      renderFolderChips(folders);
      loadFiles();
    });
  });
}

function bindEvents() {
  const searchInput = $('storage-search-input');
  if (searchInput) {
    let debounce;
    searchInput.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        currentSearch = searchInput.value.trim();
        currentPage = 0;
        selectedFileIds.clear();
        loadFiles();
      }, 300);
    });
  }

  const sortSelect = $('storage-sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      // Values are "<column>_<direction>" and the column has underscores itself.
      const split = sortSelect.value.lastIndexOf('_');
      currentSortBy = sortSelect.value.slice(0, split);
      currentSortOrder = sortSelect.value.slice(split + 1);
      currentPage = 0;
      loadFiles();
    });
  }

  const toggleViewBtn = $('btn-toggle-view');
  if (toggleViewBtn) {
    toggleViewBtn.addEventListener('click', () => {
      currentViewMode = currentViewMode === 'grid' ? 'list' : 'grid';
      renderOwnerStorage();
    });
  }

  const refreshBtn = $('btn-refresh-storage');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      renderOwnerStorage();
    });
  }

  const reconcileBtn = $('btn-reconcile-storage');
  if (reconcileBtn) {
    reconcileBtn.addEventListener('click', async () => {
      if (!(await showOverlayConfirm({
        title: 'Reconcile storage?',
        bodyText: 'Storage is compared with the database. Orphaned and missing files are listed for review. Reconcile itself deletes nothing.',
        confirmLabel: 'Start reconcile',
      }))) return;
      reconcileBtn.disabled = true;
      reconcileBtn.innerHTML = '<i data-lucide="loader" class="spin"></i> Reconciling...';
      try {
        const res = await api('/api/owner/storage/reconcile', { method: 'POST' });
        if (res && res.success) {
          toast(`Reconciliation complete! Scanned ${res.scannedAssets} assets, verified ${fmtBytes(res.syncedTotalBytes)} storage.`, 'success');
        } else {
          toast(res?.error || 'Reconciliation failed', 'error');
        }
      } catch (err) {
        toast('Failed to reconcile storage', 'error');
      }
      if (isOnStorageRoute()) renderOwnerStorage();
    });
  }

  const bulkDeleteBtn = $('btn-bulk-delete');
  if (bulkDeleteBtn) {
    bulkDeleteBtn.addEventListener('click', async () => {
      const ids = Array.from(selectedFileIds);
      if (ids.length === 0) return;
      if (!(await showDestructiveConfirm({
        title: `Delete ${ids.length} file${ids.length === 1 ? '' : 's'}?`,
        bodyText: 'The selected media assets are deleted from GitHub storage for everyone, including any Wiki images among them.',
        losses: ['The selected files stop loading for members', 'Database rows pointing at them are flagged by the next reconcile'],
        confirmLabel: 'Delete files permanently',
      }))) return;

      try {
        const res = await api('/api/owner/storage/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ ids, assetIds: ids, confirm: true })
        });
        if (res && res.success) {
          toast(`Deleted ${res.deletedCount} assets and reclaimed ${fmtBytes(res.reclaimedBytes || 0)}`, 'success');
          selectedFileIds.clear();
          if (isOnStorageRoute()) renderOwnerStorage();
        } else {
          toast(res?.error || 'Bulk delete failed', 'error');
        }
      } catch {
        toast('Error deleting assets', 'error');
      }
    });
  }
}

async function loadFiles() {
  const container = $('storage-files-container');
  if (!container) return;

  const params = new URLSearchParams({
    page: String(currentPage),
    limit: '20',
    sortBy: currentSortBy,
    sortOrder: currentSortOrder
  });
  if (currentFolder) params.set('folder', currentFolder);
  if (currentSearch) params.set('search', currentSearch);

  const res = await api(`/api/owner/storage/files?${params.toString()}`);
  if (!container.isConnected || !isOnStorageRoute()) return;
  if (!res || !Array.isArray(res.items)) {
    container.innerHTML = `<div class="card text-secondary" style="text-align: center; padding: 2rem;"><div>Failed to load media files. Check server logs and credentials.</div><div class="mt-2"><button class="btn btn-secondary" id="btn-retry-storage-files">Retry</button></div></div>`;
    $('btn-retry-storage-files')?.addEventListener('click', () => loadFiles());
    initIcons?.();
    return;
  }

  const files = res.items;
  const total = res.total || 0;
  const totalPages = Math.ceil(total / 20);

  updateBulkButton();

  if (files.length === 0) {
    container.innerHTML = `
      <div class="card" style="text-align: center; padding: 3rem;">
        <i data-lucide="file-question" style="width: 48px; height: 48px; stroke: var(--text-muted); margin-bottom: 1rem;"></i>
        <div style="font-weight: 600; font-size: 1.1rem;">No media assets found</div>
        <div class="text-secondary" style="font-size:var(--fs-90); margin-top: 0.25rem;">Try adjusting your folder filter or search term.</div>
        <div class="mt-2"><button class="btn btn-secondary" id="btn-clear-storage-filters">Clear search and filters</button></div>
      </div>
    `;
    $('btn-clear-storage-filters')?.addEventListener('click', () => {
      currentFolder = '';
      currentSearch = '';
      currentPage = 0;
      selectedFileIds.clear();
      renderOwnerStorage();
    });
    initIcons?.();
    renderPagination(totalPages);
    return;
  }

  if (currentViewMode === 'grid') {
    const allSelected = files.every(f => selectedFileIds.has(f.id));
    container.innerHTML = `
      <div class="flex items-center gap-2 mb-2">
        <input type="checkbox" id="storage-select-all" ${allSelected ? 'checked' : ''} aria-label="Select all files on this page" />
        <label for="storage-select-all" class="text-secondary" style="font-size:var(--fs-85);cursor:pointer">Select all on this page</label>
      </div>
      <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 1rem;">
        ${files.map(f => renderFileGridCard(f)).join('')}
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="card" style="padding: 0; overflow-x: auto;">
        <table class="data-table" style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="border-bottom: 1px solid rgba(var(--rgb-white), 0.08); text-align: left;">
              <th style="padding: 0.75rem 1rem; width: 56px;">
                <input type="checkbox" id="storage-select-all" aria-label="Select all files on this page" title="Select all files on this page" />
              </th>
              <th style="padding: 0.75rem 1rem;">Name</th>
              <th style="padding: 0.75rem 1rem;">Folder</th>
              <th style="padding: 0.75rem 1rem;">Size</th>
              <th style="padding: 0.75rem 1rem;">Uploaded</th>
              <th style="padding: 0.75rem 1rem; text-align: right;">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${files.map(f => renderFileListRow(f)).join('')}
          </tbody>
        </table>
      </div>
    `;

  }

  const selectAll = $('storage-select-all');
  if (selectAll) {
    selectAll.addEventListener('change', () => {
      files.forEach(f => {
        if (selectAll.checked) selectedFileIds.add(f.id);
        else selectedFileIds.delete(f.id);
      });
      loadFiles();
    });
  }

  files.forEach(f => {
    const checkEl = $(`check-file-${f.id}`);
    if (checkEl) {
      checkEl.addEventListener('change', () => {
        if (checkEl.checked) selectedFileIds.add(f.id);
        else selectedFileIds.delete(f.id);
        updateBulkButton();
      });
    }

    const copyBtn = $(`btn-copy-url-${f.id}`);
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        navigator.clipboard.writeText(f.serving_url || f.url || window.location.origin + '/v1/media/' + f.id);
        toast('Gateway media URL copied to clipboard', 'info');
      });
    }

    const moreBtn = $(`btn-more-actions-${f.id}`);
    if (moreBtn) {
      moreBtn.addEventListener('click', () => {
        moreMenu(moreBtn, [
          {
            label: 'Delete from GitHub',
            danger: true,
            onSelect: () => deleteFileAsset(f),
          },
        ]);
      });
    }
  });

  initIcons?.();
  renderPagination(totalPages);
}

async function deleteFileAsset(f) {
  if (!(await showDestructiveConfirm({
    title: `Delete "${f.original_filename}"?`,
    bodyText: 'The file is removed from GitHub Media storage for everyone.',
    losses: ['Anyone with the link loses the file', 'The quota is reclaimed but the file cannot be restored from here'],
    confirmLabel: 'Delete file',
  }))) return;
  try {
    const dRes = await api(`/api/owner/storage/files/${f.id}`, { method: 'DELETE' });
    if (dRes && dRes.success) {
      toast('Asset deleted and quota reclaimed', 'success');
      selectedFileIds.delete(f.id);
      if (isOnStorageRoute()) renderOwnerStorage();
    } else {
      toast(dRes?.error || 'Failed to delete asset', 'error');
    }
  } catch {
    toast('Error deleting asset', 'error');
  }
}

function renderFileGridCard(f) {
  const isSelected = selectedFileIds.has(f.id);
  const isImage = f.mime_type && f.mime_type.startsWith('image/');
  const isVideo = f.mime_type && f.mime_type.startsWith('video/');
  const mediaUrl = f.serving_url || f.url || `/v1/media/${f.id}`;

  return `
    <div class="card" style="padding: 0.75rem; display: flex; flex-direction: column; justify-content: space-between; position: relative; border: 1px solid ${isSelected ? 'var(--primary, var(--color-indigo-500))' : 'rgba(var(--rgb-white), 0.08)'};">
      <div style="position: absolute; top: 0.75rem; left: 0.75rem; z-index: 2; display:flex; align-items:center; gap:.25rem;">
        <input type="checkbox" id="check-file-${escHtml(f.id)}" ${isSelected ? 'checked' : ''} aria-label="Select ${escHtml(f.original_filename)}" />
        <label for="check-file-${escHtml(f.id)}" class="text-secondary" style="font-size:var(--fs-70);cursor:pointer;background:var(--ds-surface,var(--card-bg));padding:0 4px;border-radius:4px;">Select</label>
      </div>

      <div style="height: 120px; border-radius: 6px; overflow: hidden; background: rgba(var(--rgb-black), 0.25); display: flex; align-items: center; justify-content: center; margin-bottom: 0.5rem;">
        ${isImage ? `
          <img src="${escHtml(mediaUrl)}" alt="${escHtml(f.original_filename)}" style="max-height: 100%; max-width: 100%; object-fit: contain;" loading="lazy" />
        ` : isVideo ? `
          <i data-lucide="video" style="width: 40px; height: 40px; stroke: var(--text-muted);"></i>
        ` : `
          <i data-lucide="file" style="width: 40px; height: 40px; stroke: var(--text-muted);"></i>
        `}
      </div>

      <div>
        <div style="font-weight: 600; font-size:var(--fs-85); white-space: normal; word-break: break-word;" title="${escHtml(f.original_filename)}">
          ${escHtml(f.original_filename)}
        </div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 0.35rem; font-size:var(--fs-75);" class="text-secondary">
          <span>${fmtBytes(f.file_size)}</span>
          <span>${ago(f.created_at)}</span>
        </div>
        <div style="margin-top: 0.25rem;">
          ${badge(escHtml(f.logical_folder || 'Other'), 'blue')}
        </div>
      </div>

      <div style="display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 0.25rem; margin-top: 0.75rem; border-top: 1px solid rgba(var(--rgb-white), 0.06); padding-top: 0.5rem;">
        <button id="btn-copy-url-${escHtml(f.id)}" class="btn btn-sm btn-secondary" title="Copy link to this file" aria-label="Copy link for ${escHtml(f.original_filename)}">
          <i data-lucide="copy"></i> Copy link
        </button>
        <a href="${escHtml(mediaUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary" title="Open media in a new tab" aria-label="Open ${escHtml(f.original_filename)}">
          <i data-lucide="external-link"></i> Open
        </a>
        <button id="btn-more-actions-${escHtml(f.id)}" class="btn btn-sm btn-secondary" title="More actions" aria-label="More actions for ${escHtml(f.original_filename)}" aria-haspopup="menu" aria-expanded="false">
          <i data-lucide="more-horizontal"></i> More
        </button>
      </div>
    </div>
  `;
}

function renderFileListRow(f) {
  const isSelected = selectedFileIds.has(f.id);
  const mediaUrl = f.serving_url || f.url || `/v1/media/${f.id}`;

  return `
    <tr style="border-bottom: 1px solid rgba(var(--rgb-white), 0.04);">
      <td style="padding: 0.75rem 1rem;">
        <input type="checkbox" id="check-file-${escHtml(f.id)}" ${isSelected ? 'checked' : ''} aria-label="Select ${escHtml(f.original_filename)}" />
      </td>
      <td style="padding: 0.75rem 1rem;">
        <div style="font-weight: 600; font-size:var(--fs-90);">${escHtml(f.original_filename)}</div>
        <div class="text-secondary" style="font-size:var(--fs-75);">${escHtml(f.mime_type)} &middot; Release ${escHtml(f.release_tag || 'media-v1')}</div>
      </td>
      <td style="padding: 0.75rem 1rem;">
        ${badge(escHtml(f.logical_folder || 'Other'), 'blue')}
      </td>
      <td style="padding: 0.75rem 1rem; font-size:var(--fs-85);">
        ${fmtBytes(f.file_size)}
      </td>
      <td style="padding: 0.75rem 1rem; font-size:var(--fs-85);" class="text-secondary">
        ${ago(f.created_at)}
      </td>
      <td style="padding: 0.75rem 1rem; text-align: right;">
        <div style="display: inline-flex; gap: 0.25rem;">
          <button id="btn-copy-url-${escHtml(f.id)}" class="btn btn-sm btn-secondary" title="Copy link to this file" aria-label="Copy link for ${escHtml(f.original_filename)}">
            <i data-lucide="copy"></i> Copy link
          </button>
          <a href="${escHtml(mediaUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-secondary" title="Open media in a new tab" aria-label="Open ${escHtml(f.original_filename)}">
            <i data-lucide="external-link"></i> Open
          </a>
          <button id="btn-more-actions-${escHtml(f.id)}" class="btn btn-sm btn-secondary" title="More actions" aria-label="More actions for ${escHtml(f.original_filename)}" aria-haspopup="menu" aria-expanded="false">
            <i data-lucide="more-horizontal"></i> More
          </button>
        </div>
      </td>
    </tr>
  `;
}

function updateBulkButton() {
  const bulkBtn = $('btn-bulk-delete');
  const countEl = $('bulk-selected-count');
  if (!bulkBtn || !countEl) return;

  const count = selectedFileIds.size;
  countEl.textContent = String(count);
  bulkBtn.disabled = count === 0;
  bulkBtn.style.display = 'inline-flex';
}

function renderPagination(totalPages) {
  const container = $('storage-pagination');
  if (!container || totalPages <= 1) {
    if (container) container.innerHTML = '';
    return;
  }

  let html = '';
  html += `
    <button class="btn btn-sm btn-secondary" id="storage-page-prev" ${currentPage === 0 ? 'disabled' : ''}>
      &laquo; Previous
    </button>
  `;
  html += `
    <span style="display: inline-flex; align-items: center; padding: 0 0.75rem; font-size:var(--fs-85);" class="text-secondary">
      Page ${currentPage + 1} of ${totalPages}
    </span>
  `;
  html += `
    <button class="btn btn-sm btn-secondary" id="storage-page-next" ${currentPage >= totalPages - 1 ? 'disabled' : ''}>
      Next &raquo;
    </button>
  `;

  container.innerHTML = html;

  const prevBtn = $('storage-page-prev');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (currentPage > 0) {
        currentPage--;
        loadFiles();
      }
    });
  }

  const nextBtn = $('storage-page-next');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      if (currentPage < totalPages - 1) {
        currentPage++;
        loadFiles();
      }
    });
  }
}

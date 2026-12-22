import { api, toast } from './context.js';
import { wikiEscape, wikiAttachOverlay, wikiCloseOverlay } from './helpers.js';
import { delegate } from '../js/delegated.js';
import { confirmAction } from '../js/ui-kit.js';

delegate('click', {
  'wiki.media.close-overlay': function (el) {
    wikiCloseOverlay(el.dataset.overlayId);
  }
});

var mediaState = { items: [], total: 0, page: 0, loading: false, search: '' };

export function openMediaLibrary(onSelect) {
  if (document.getElementById('wiki-media-overlay')) wikiCloseOverlay('wiki-media-overlay');
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-media-overlay';
  overlay.innerHTML = '<div class="wiki-media-modal">' +
    '<div class="wiki-media-header"><h3 class="ds-overlay-title">Media Library</h3><div class="wiki-media-actions">' +
    '<label class="wiki-media-upload-btn btn btn-primary btn-sm">Upload File<input type="file" id="wiki-media-file-input" style="display:none"></label>' +
    '<button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.media.close-overlay" data-overlay-id="wiki-media-overlay" aria-label="Close">Close</button></div></div>' +
    '<div class="wiki-media-search"><input type="text" id="wiki-media-search-input" placeholder="Search media..." aria-label="Search media" class="wiki-input"></div>' +
    '<div class="wiki-media-grid" id="wiki-media-grid"><div class="wiki-skeleton wiki-skeleton-card" style="height:120px"></div></div>' +
    '<div class="wiki-media-pagination" id="wiki-media-pagination"></div>' +
    '</div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);

  var grid = overlay.querySelector('#wiki-media-grid');
  var searchInput = overlay.querySelector('#wiki-media-search-input');
  var fileInput = overlay.querySelector('#wiki-media-file-input');

  loadMediaItems(grid, 0, '');

  searchInput.addEventListener('input', function() {
    clearTimeout(searchInput._timer);
    searchInput._timer = setTimeout(function() {
      loadMediaItems(grid, 0, searchInput.value);
    }, 300);
  });

  fileInput.addEventListener('change', function(e) {
    var file = e.target.files[0];
    if (!file) return;
    uploadFile(file, grid, onSelect);
  });

  grid.addEventListener('click', function(e) {
    var item = e.target.closest('.wiki-media-item');
    if (!item) return;
    var url = item.dataset.url;
    var id = item.dataset.id;
    if (onSelect) {
      onSelect({ url: url, id: id, filename: item.dataset.filename });
      wikiCloseOverlay(overlay);
    }
  });

  grid.addEventListener('click', async function(e) {
    var delBtn = e.target.closest('.wiki-media-delete');
    if (!delBtn) return;
    e.stopPropagation();
    var id = delBtn.closest('.wiki-media-item').dataset.id;
    var confirmed = await confirmAction({
      title: 'Delete media item?',
      body: 'Delete this media item permanently? Pages that already use it will lose the image.',
      confirmLabel: 'Delete',
      danger: true
    });
    if (confirmed) {
      api('/api/wiki/media/' + id, { method: 'DELETE' }).then(function() {
        loadMediaItems(grid, mediaState.page, mediaState.search);
      });
    }
  });
}

function loadMediaItems(grid, page, search) {
  mediaState.page = page;
  mediaState.search = search;
  mediaState.loading = true;
  grid.innerHTML = '<div class="wiki-skeleton wiki-skeleton-card" style="height:120px"></div>';

  api('/api/wiki/media?page=' + page + '&limit=20&search=' + encodeURIComponent(search)).then(function(data) {
    mediaState.items = data.items || [];
    mediaState.total = data.total || 0;
    renderMediaGrid(grid);
  }).catch(function() {
    grid.innerHTML = '<div class="wiki-empty-state"><p class="wiki-muted">Failed to load media.</p><button type="button" class="btn btn-secondary btn-sm" id="wiki-media-retry">Try again</button></div>';
    var retry = grid.querySelector('#wiki-media-retry');
    if (retry) retry.addEventListener('click', function() { loadMediaItems(grid, page, search); });
  });
}

function renderMediaGrid(grid) {
  if (!mediaState.items.length) {
    grid.innerHTML = '<div class="wiki-empty-state"><p>No media uploaded yet.</p><p class="wiki-text-small">Drag & drop images or click Upload.</p></div>';
    return;
  }
  grid.innerHTML = mediaState.items.map(function(item) {



    var isImage = /\.(png|jpe?g|gif|webp|avif|heic|heif|bmp|tiff?|ico)$/i.test(item.filename);
    var isVideo = /\.(mp4|webm|ogg|mov)$/i.test(item.filename);
    var isAudio = /\.(mp3|wav|ogg)$/i.test(item.filename);

    var thumb;
    if (isImage) {
      thumb = '<img src="' + wikiEscape(item.url) + '" alt="' + wikiEscape(item.alt_text || item.filename) + '" loading="lazy">';
    } else if (isVideo) {
      thumb = '<div class="wiki-media-video-thumb"><svg width="24" height="24" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg></div>';
    } else if (isAudio) {
      thumb = '<div class="wiki-media-audio-thumb"><svg width="32" height="32" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3"/></svg></div>';
    } else {
      thumb = '<div class="wiki-media-doc-thumb"><svg width="32" height="32" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"/></svg></div>';
    }
    var size = item.size_bytes > 1024 * 1024
      ? (item.size_bytes / (1024 * 1024)).toFixed(1) + ' MB'
      : (item.size_bytes / 1024).toFixed(0) + ' KB';
    return '<div class="wiki-media-item" data-url="' + wikiEscape(item.url) + '" data-id="' + wikiEscape(item.id) + '" data-filename="' + wikiEscape(item.filename) + '">' +
      thumb +
      '<div class="wiki-media-item-info"><span class="wiki-media-item-name">' + wikiEscape(item.filename) + '</span><span class="wiki-media-item-size">' + size + '</span></div>' +
      '<button class="wiki-media-delete" title="Delete media item" aria-label="Delete media item"><svg width="12" height="12" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg></button>' +
      '</div>';
  }).join('');

  var totalPages = Math.ceil(mediaState.total / 20);
  var pagination = document.getElementById('wiki-media-pagination');
  if (pagination) {
    if (totalPages <= 1) { pagination.innerHTML = ''; return; }
    pagination.innerHTML = '';
    var addPageBtn = function(label, targetPage, disabled, active) {
      var btn = document.createElement('button');
      btn.className = 'btn btn-sm' + (active ? ' btn-primary' : ' btn-secondary');
      btn.textContent = label;
      btn.disabled = !!disabled;
      btn.onclick = function() { loadMediaItems(grid, targetPage, mediaState.search); };
      pagination.appendChild(btn);
    };
    addPageBtn('Prev', mediaState.page - 1, mediaState.page <= 0, false);
    for (var i = 0; i < totalPages; i++) {
      addPageBtn(String(i + 1), i, false, i === mediaState.page);
    }
    addPageBtn('Next', mediaState.page + 1, mediaState.page >= totalPages - 1, false);
  }
}

function uploadFile(file, grid, onSelect) {
  var formData = new FormData();
  formData.append('file', file);

  api('/api/wiki/media/upload', {
    method: 'POST',
    body: formData
  }).then(function(res) {
    if (res?.success) {
      toast('Uploaded successfully', 'success');
      loadMediaItems(grid, 0, mediaState.search);
      if (onSelect) {
        onSelect({ url: res.url, id: res.id, filename: res.filename });
      }
    } else {
      toast(res?.error || 'Upload failed', 'error');
    }
  }).catch(function() {
    toast('Upload failed', 'error');
  });
}

export function wikiInitDragDropUpload(container) {
  if (!container) return;
  container.addEventListener('dragover', function(e) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    container.classList.add('wiki-drag-over');
  });
  container.addEventListener('dragleave', function() {
    container.classList.remove('wiki-drag-over');
  });
  container.addEventListener('drop', function(e) {
    e.preventDefault();
    container.classList.remove('wiki-drag-over');
    var files = e.dataTransfer.files;
    if (!files || !files.length) return;
    for (var i = 0; i < files.length; i++) {
      var file = files[i];
      if (file.type.startsWith('image/') || file.type.startsWith('video/')) {
        uploadDroppedFile(file);
      }
    }
  });
}

function uploadDroppedFile(file) {
  var formData = new FormData();
  formData.append('file', file);

  api('/api/wiki/media/upload', {
    method: 'POST',
    body: formData
  }).then(function(res) {
    if (res?.success) {
      toast('Uploaded: ' + file.name, 'success');
      document.dispatchEvent(new CustomEvent('wiki-media-uploaded', { detail: res }));
    } else {
      toast(res?.error || 'Upload failed: ' + file.name, 'error');
    }
  });
}

export function wikiPasteImageHandler(e) {
  var items = e.clipboardData?.items;
  if (!items) return;
  for (var i = 0; i < items.length; i++) {
    if (items[i].type.startsWith('image/')) {
      e.preventDefault();
      var file = items[i].getAsFile();
      if (file) uploadDroppedFile(file);
      return;
    }
  }
}

window.wikiOpenMediaLibrary = openMediaLibrary;

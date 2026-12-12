import { registry } from './blocks/registry.js';
import { getBlockSchema } from './blocks/schema.js';
import './blocks/text.js';
import './blocks/heading.js';
import './blocks/image.js';
import './blocks/table.js';
import './blocks/quote.js';
import './blocks/code-block.js';
import './blocks/checklist.js';
import './blocks/divider.js';
import './blocks/callout.js';
import './blocks/warning.js';
import './blocks/progress.js';
import './blocks/stat-card.js';
import './blocks/skill-card.js';
import './blocks/build-card.js';
import './blocks/gear-card.js';
import './blocks/patch-note.js';
import './blocks/gallery.js';
import './blocks/video.js';
import './blocks/embed.js';
import './blocks/columns.js';
import './blocks/tabs.js';
import './blocks/accordion.js';
import './blocks/container.js';
import './blocks/card.js';
import './blocks/hero.js';
import './blocks/spacer.js';
import './blocks/button.js';
import './blocks/pros-cons.js';
import './blocks/timeline.js';

import './blocks/markdown.js';
import './blocks/spoiler.js';
import { validateJsonContent as sharedValidate, generateDiff, getMediaField } from './json-editor-shared.js';
import { escapeHtml } from '../js/render-safe.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.mobile.upload-media': function (el, event) {
    window.mobileUploadMedia(event, el.dataset.field);
  }
});

delegate('change', {
  'wiki.mobile.json-media-upload': function (el, event) {
    window.handleJsonMediaUpload(event, el.dataset.blockId, el.dataset.parentId, parseInt(el.dataset.mediaIndex, 10));
  }
});

const $ = s => document.querySelector(s);

let currentSlug = '';
let currentPageId = '';
let currentPageVersion = 1;
let blocks = [];
let editMode = false;
let history = [];
let historyIdx = -1;
let searchQuery = '';
let allPages = [];
let toastTimer = null;


let jsonMode = false;
let aceEditor = null;
let originalJsonBlocks = [];

function toast(msg, type) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'visible ' + (type || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function() { el.className = ''; }, 2500);
}

async function api(method, url, body) {
  const isGet = method.toUpperCase() === 'GET';
  let targetUrl = url;
  if (isGet) {
    const sep = targetUrl.includes('?') ? '&' : '?';
    targetUrl += `${sep}_t=${Date.now()}`;
  }
  const opts = {
    method: method,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache'
    }
  };
  if (body) opts.body = JSON.stringify(body);
  const r = await fetch(targetUrl, opts);
  const contentType = (r.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html')) throw new Error('Server is restarting or unavailable');
  const data = await r.json().catch(function() { return {}; });
  if (!r.ok || data.error) throw new Error(data.error || r.status);
  return data;
}

function pushHistory() {
  history = history.slice(0, historyIdx + 1);
  history.push(JSON.parse(JSON.stringify(blocks)));
  historyIdx = history.length - 1;
  updateUndoRedo();
}
function undo() {
  if (historyIdx <= 0) return;
  historyIdx--;
  blocks = JSON.parse(JSON.stringify(history[historyIdx]));
  renderBlocks();
  updateUndoRedo();
}
function redo() {
  if (historyIdx >= history.length - 1) return;
  historyIdx++;
  blocks = JSON.parse(JSON.stringify(history[historyIdx]));
  renderBlocks();
  updateUndoRedo();
}
function updateUndoRedo() {
  $('#btn-undo').disabled = historyIdx <= 0;
  $('#btn-redo').disabled = historyIdx >= history.length - 1;
}

const esc = escapeHtml;

var ICON_MAP = {
  heading: '#', type: 'T', 'file-text': '\uD83D\uDCC4', quote: '\uD83D\uDCAC', minus: '\u2014',
  'thumbs-up': '\uD83D\uDC4D', code: '</>', 'check-square': '\u2705', 'eye-off': '\uD83D\uDC41',
  'git-branch': '\u2447', image: '\uD83D\uDDBC', video: '\uD83C\uDFAC', grid: '\u229E',
  monitor: '\uD83D\uDDA5', table: '\u23B6', 'bar-chart-2': '\uD83D\uDCCA', columns: '\u2630',
  activity: '\uD83D\uDCC8', hash: '#', zap: '\u26A1', shield: '\uD83D\uDEE1',
  'alert-triangle': '\u26A0', info: '\u2139', layers: '\uD83D\uDCD1', 'chevrons-down': '\u2304',
  square: '\u25A2', 'credit-card': '\uD83D\uDCB3', 'move-vertical': '\u2195', layout: '\u25A3',
  'external-link': '\u2197', spacer: '\u2B1C', hero: '\uD83C\uDFC6', button: '\uD83D\uDD18',
  progress: '\uD83D\uDCCA', 'stat-card': '\uD83D\uDCCB', 'skill-card': '\u2694\uFE0F',
  'build-card': '\uD83D\uDD27', 'gear-card': '\u2699\uFE0F', 'patch-note': '\uD83D\uDCDD',
  callout: '\uD83D\uDCA1', warning: '\u26A0\uFE0F', 'pros-cons': '\u2696\uFE0F',
  timeline: '\uD83D\uDCC5', spoiler: '\uD83D\uDD0D', markdown: 'M\u2193',
  embed: '\uD83D\uDD17', accordion: '\u2261', tabs: '\uD83D\uDCD1',
  container: '\u25A3', card: '\uD83C\uDCCF', 'code-block': '</>', 'stat_table': '\uD83D\uDCCA',
  'comparison_table': '\uD83D\uDD2D'
};

function blockIcon(type) {
  var def = registry.meta(type);
  var icon = def ? (def.icon || '') : '';
  return ICON_MAP[icon] || icon || '?';
}
window.wikiMobileIcon = blockIcon;
function blockLabel(type) {
  var def = registry.meta(type);
  return def ? (def.label || type) : type;
}
function blockPreview(blk) {
  var d = blk.data || {};
  if (blk.type === 'heading') return d.text || '';
  if (blk.type === 'text') return (d.html || '').replace(/<[^>]+>/g, '').slice(0, 80);
  if (blk.type === 'divider') return '---';
  if (blk.type === 'image') return d.alt || (d.url || '').slice(0, 40);
  if (blk.type === 'quote') return d.text || '';
  if (blk.type === 'code_block') return (d.lang || 'code');
  if (blk.type === 'checklist') return (d.items || []).length + ' items';
  if (blk.type === 'table') return (d.headers || []).length + ' cols';
  if (blk.type === 'stat_card') return (d.label || '') + ': ' + (d.value || '');
  if (blk.type === 'skill_card') return d.name || '';
  if (blk.type === 'build_card') return d.name || '';
  if (blk.type === 'gallery') return (d.images || []).length + ' images';
  if (blk.type === 'tabs') return (d.tabs || []).length + ' tabs';
  if (blk.type === 'accordion') return (d.items || []).length + ' items';
  if (blk.type === 'columns') return (d.columns || []).length + ' cols';
  if (blk.type === 'timeline') return (d.events || []).length + ' events';
  if (blk.type === 'hero') return d.title || '';
  if (blk.type === 'card') return d.title || '';
  if (blk.type === 'spoiler') return d.label || '';
  if (blk.type === 'markdown') return (d.markdown || '').slice(0, 60);
  return blk.type;
}

function renderBlocks() {
  var el = $('#block-list');
  var h = '';
  for (var i = 0; i < blocks.length; i++) {
    var blk = blocks[i];
    var label = blockLabel(blk.type);
    var icon = blockIcon(blk.type);
    var preview = blockPreview(blk);
    var cls = editMode ? 'block-card editing' : 'block-card';
    h += '<div class="' + cls + '">';

    var headerAction = editMode ? 'data-action="block-menu" data-idx="' + i + '"' : '';
    h += '<div class="block-card-header" ' + headerAction + '>';
    h += '<div class="block-card-icon">' + icon + '</div>';
    h += '<div class="block-card-info">';
    h += '<div class="block-card-type">' + esc(label) + '</div>';
    h += '<div class="block-card-preview">' + esc(preview) + '</div>';
    h += '</div>';
    if (editMode) {
      h += '<div class="block-card-chevron">&#8942;</div>';
    }
    h += '</div>';
    h += '</div>';
  }
  el.innerHTML = h;
}

function populateEditToolbar() {
  if (window._editToolbarPopulated) return;
  var cat = registry.categorized();
  var h = '';
  var catNames = Object.keys(cat);
  for (var c = 0; c < catNames.length; c++) {
    var catName = catNames[c];
    if (catName === 'System') continue;
    h += '<div class="sheet-category" style="font-size:0.7rem;padding:4px 4px 2px;flex-shrink:0;border-bottom:none;">' + esc(catName) + '</div>';
    var items = cat[catName];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      h += '<button class="edit-block-btn" data-action="pick-type" data-type="' + esc(item.type) + '">';
      h += '<span class="icon">' + blockIcon(item.type) + '</span>';
      h += '<span>' + esc(item.label) + '</span>';
      h += '</button>';
    }
  }
  $('#edit-toolbar').innerHTML = h;
  window._editToolbarPopulated = true;
}

function openOverlay(id) {
  var el = document.getElementById(id);
  if (!el) return;
  el.style.visibility = 'hidden';
  el.style.pointerEvents = 'none';
  el.style.display = 'flex';
  el.offsetHeight;
  requestAnimationFrame(function() {
    requestAnimationFrame(function() {
      el.classList.add('open');
      el.style.visibility = '';
      el.style.pointerEvents = '';
    });
  });
}

function closeOverlay(id) {
  var el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('open');
}

async function loadPages() {
  $('#page-list').innerHTML = '<div class="loading"><div class="spinner"></div>Loading pages\u2026</div>';
  try {
    var data = await api('GET', '/api/wiki/pages');
    allPages = data.pages || data;
    renderPages();
  } catch (e) {
    $('#page-list').innerHTML = '<div class="empty-state"><div class="icon">\uD83D\uDCC4</div><p>Failed to load pages.<br><small>' + esc(e.message) + '</small></p></div>';
  }
}

function renderPages() {
  var q = searchQuery.toLowerCase();
  var pages = q ? allPages.filter(function(p) {
    return (p.slug || '').toLowerCase().indexOf(q) >= 0 ||
           (p.title || '').toLowerCase().indexOf(q) >= 0 ||
           (p.category || '').toLowerCase().indexOf(q) >= 0;
  }) : allPages;

  if (!pages.length) {
    $('#page-list').innerHTML = '<div class="empty-state"><div class="icon">\uD83D\uDD0D</div><p>No pages found</p></div>';
    return;
  }





  var h = '';
  if (!document.getElementById('search-input')) {
    h += '<div class="search-wrap">';
    h += '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
    h += '<input class="search-input" id="search-input" placeholder="Search pages\u2026" value="" autocomplete="off">';
    h += '</div>';
  }

  var grouped = {};
  for (var i = 0; i < pages.length; i++) {
    var p = pages[i];
    var cat = p.category || 'Uncategorized';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(p);
  }

  var cats = Object.keys(grouped).sort();
  for (var c = 0; c < cats.length; c++) {
    const cat = cats[c];
    var items = grouped[cat];
    h += '<div class="sheet-category">' + esc(cat) + '</div>';
    for (var j = 0; j < items.length; j++) {
      var pg = items[j];
      var title = pg.title || pg.slug.replace(/-/g, ' ');
      var meta = '';
      if (pg.updatedAt) meta = new Date(pg.updatedAt).toLocaleDateString();
      if (pg.blocks) meta += (meta ? ' \u00B7 ' : '') + pg.blocks.length + ' blocks';
      h += '<div class="page-card" data-action="open-page" data-slug="' + esc(pg.slug) + '">';
      h += '<div class="page-card-title">' + esc(title) + '</div>';
      if (meta) h += '<div class="page-card-meta">' + esc(meta) + '</div>';
      if (cat !== 'Uncategorized') h += '<div class="page-card-category">' + esc(cat) + '</div>';
      h += '</div>';
    }
  }
  $('#page-list').innerHTML = h;
}

async function openPage(slug) {
  currentSlug = slug;
  $('#page-list').style.display = 'none';
  $('#block-list').style.display = 'block';
  $('#block-list').innerHTML = '<div class="loading"><div class="spinner"></div>Loading\u2026</div>';
  $('#btn-back').style.display = '';
  $('#btn-edit').style.display = '';
  $('#btn-add').style.display = 'none';
  $('#btn-save').style.display = 'none';
  $('#btn-undo').style.display = 'none';
  $('#btn-redo').style.display = 'none';
  $('#edit-toolbar').style.display = 'none';
  $('#main').style.paddingTop = 'calc(60px + var(--safe-top))';
  $('#toolbar-subtitle').textContent = '';
  editMode = false;

  try {
    var data = await api('GET', '/api/wiki/pages/' + slug);
    blocks = data.content_blocks || data.blocks || [];
    currentPageId = data.id || '';
    currentPageVersion = data.version || 1;
    $('#toolbar-title').textContent = data.title || slug.replace(/-/g, ' ');
    $('#toolbar-subtitle').textContent = data.category || '';
    history = [JSON.parse(JSON.stringify(blocks))];
    historyIdx = 0;
    renderBlocks();
  } catch (e) {
    $('#block-list').innerHTML = '<div class="empty-state"><div class="icon">\u274C</div><p>Failed to load page.<br><small>' + esc(e.message) + '</small></p></div>';
  }
}

function toggleEdit() {
  editMode = !editMode;
  if (editMode) {
    history = [JSON.parse(JSON.stringify(blocks))];
    historyIdx = 0;
    $('#btn-edit').textContent = 'Done';
    $('#btn-add').style.display = '';
    $('#btn-save').style.display = '';
    $('#btn-undo').style.display = '';
    $('#btn-redo').style.display = '';
    $('#btn-edit-json').style.display = '';
    $('#edit-toolbar').style.display = 'flex';
    $('#main').style.paddingTop = 'calc(110px + var(--safe-top))';
    populateEditToolbar();
    updateUndoRedo();
  } else {
    $('#btn-edit').textContent = 'Edit';
    $('#btn-add').style.display = 'none';
    $('#btn-save').style.display = 'none';
    $('#btn-undo').style.display = 'none';
    $('#btn-redo').style.display = 'none';
    $('#btn-edit-json').style.display = 'none';
    $('#edit-toolbar').style.display = 'none';
    $('#main').style.paddingTop = 'calc(60px + var(--safe-top))';
  }
  renderBlocks();
}

var insertIdx = -1;
function showBlockActions(idx) {
  var blk = blocks[idx];
  var label = blockLabel(blk.type);
  var icon = blockIcon(blk.type);
  var overlay = document.getElementById('block-actions-overlay');
  document.getElementById('block-actions-title').textContent = icon + '  ' + label;
  overlay._idx = idx;

  var body = document.getElementById('block-actions-body');
  body.innerHTML =
    '<button class="bam-btn bam-insert-above" data-action="insert-above" data-idx="' + idx + '">' +
      '<span class="bam-icon">&#8613;</span><span class="bam-label">Insert Above</span>' +
    '</button>' +
    '<button class="bam-btn bam-insert-below" data-action="insert-below" data-idx="' + idx + '">' +
      '<span class="bam-icon">&#8615;</span><span class="bam-label">Insert Below</span>' +
    '</button>' +
    '<div class="bam-divider"></div>' +
    '<button class="bam-btn" data-action="edit-block" data-idx="' + idx + '">' +
      '<span class="bam-icon">&#9998;</span><span class="bam-label">Edit Block</span>' +
    '</button>' +
    '<button class="bam-btn" data-action="up" data-idx="' + idx + '"' + (idx === 0 ? ' disabled' : '') + '>' +
      '<span class="bam-icon">&#8679;</span><span class="bam-label">Move Up</span>' +
    '</button>' +
    '<button class="bam-btn" data-action="down" data-idx="' + idx + '"' + (idx === blocks.length - 1 ? ' disabled' : '') + '>' +
      '<span class="bam-icon">&#8681;</span><span class="bam-label">Move Down</span>' +
    '</button>' +
    '<div class="bam-divider"></div>' +
    '<button class="bam-btn bam-danger" data-action="del" data-idx="' + idx + '">' +
      '<span class="bam-icon">&#128465;</span><span class="bam-label">Delete Block</span>' +
    '</button>';
  openOverlay('block-actions-overlay');
}

function showPicker(afterIdx) {
  insertIdx = afterIdx;
  var cat = registry.categorized();
  var h = '';
  var catNames = Object.keys(cat);
  for (var c = 0; c < catNames.length; c++) {
    var catName = catNames[c];
    if (catName === 'System') continue;
    h += '<div class="sheet-category">' + esc(catName) + '</div>';
    var items = cat[catName];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      h += '<div class="picker-block-item" data-action="pick-type" data-type="' + esc(item.type) + '">';
      h += '<span class="picker-icon">' + blockIcon(item.type) + '</span>';
      h += '<span class="picker-label">' + esc(item.label) + '</span>';
      h += '</div>';
    }
  }
  $('#picker-body').innerHTML = h;
  openOverlay('picker-overlay');
}

function pickType(type) {
  var block = registry.createBlock(type);
  var isAppend = insertIdx < 0;
  var newIdx;
  if (insertIdx >= 0) {
    blocks.splice(insertIdx + 1, 0, block);
    newIdx = insertIdx + 1;
  } else {
    blocks.push(block);
    newIdx = blocks.length - 1;
  }
  insertIdx = -1;
  pushHistory();
  renderBlocks();
  closeOverlay('picker-overlay');
  toast('Added ' + blockLabel(type), 'success');
  setTimeout(function() { openEditor(newIdx); }, 300);
}

var editIdx = -1;

function renderField(fKey, fSchema, val, blkType) {
  var label = fKey.charAt(0).toUpperCase() + fKey.slice(1).replace(/([A-Z])/g, ' $1');
  var isMultiline = fKey === 'content' || fKey === 'code' || fKey === 'description' || fKey === 'explanation' || fKey === 'rotation' || fKey === 'text';
  var isMediaField = (fKey === 'src' || fKey === 'url') && (blkType === 'image' || blkType === 'video');
  var html = '<div class="form-group"><label class="form-label">' + esc(label) + '</label>';

  if (fSchema.type === 'number') {
    html += '<input type="number" data-field="' + esc(fKey) + '" value="' + esc(val != null ? val : '') + '">';
  } else if (fSchema.type === 'boolean') {
    html += '<div style="display:flex;align-items:center;gap:10px">';
    html += '<input type="checkbox" data-field="' + esc(fKey) + '"' + (val ? ' checked' : '') + ' style="width:auto;min-height:auto">';
    html += '</div>';
  } else if (fSchema.type === 'array' || fSchema.type === 'object') {
    var strVal = val ? (typeof val === 'string' ? val : JSON.stringify(val, null, 2)) : '';
    html += '<textarea data-field="' + esc(fKey) + '" rows="4" placeholder="JSON array/object">' + esc(strVal) + '</textarea>';
  } else if (fSchema.enum) {
    html += '<select data-field="' + esc(fKey) + '">';
    for (var oi = 0; oi < fSchema.enum.length; oi++) {
      var opt = fSchema.enum[oi];
      html += '<option value="' + esc(opt) + '"' + (String(val) === opt ? ' selected' : '') + '>' + esc(opt) + '</option>';
    }
    html += '</select>';
  } else if (isMultiline) {
    html += '<textarea data-field="' + esc(fKey) + '" rows="4" placeholder="' + esc(fSchema.default || '') + '">' + esc(val != null ? val : '') + '</textarea>';
  } else {
    html += '<div style="display:flex;gap:6px">';
    html += '<input type="text" data-field="' + esc(fKey) + '" value="' + esc(val != null ? val : '') + '" placeholder="' + esc(fSchema.default || '') + '" style="flex:1">';
    if (isMediaField) {
      html += '<button class="btn btn-secondary btn-sm" style="flex-shrink:0;min-height:44px;padding:8px 12px;font-size:0.8rem" data-click="wiki.mobile.upload-media" data-field="' + esc(fKey) + '">Upload</button>';
    }
    html += '</div>';
  }

  html += '</div>';
  return html;
}

function openEditor(idx) {
  var blk = blocks[idx];
  editIdx = idx;
  var meta = registry.meta(blk.type);
  $('#editor-title').textContent = 'Edit ' + (meta ? meta.label : blk.type);

  var schema = getBlockSchema(blk.type);
  var fieldDefs = (schema && schema.fields) ? schema.fields : {};
  var keys = Object.keys(fieldDefs);
  var h = '';
  for (var fi = 0; fi < keys.length; fi++) {
    var key = keys[fi];
    var fSchema = fieldDefs[key];
    var val = (blk.data && blk.data[key] != null) ? blk.data[key] : fSchema.default;
    h += renderField(key, fSchema, val, blk.type);
  }
  if (!keys.length) {
    h = '<div class="empty-state"><p>No editable fields for this block type.</p></div>';
  }
  $('#editor-body').innerHTML = h;
  openOverlay('editor-overlay');
}

window.mobileUploadMedia = async function(e, fieldKey) {
  e.preventDefault();
  var input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*,video/mp4,video/webm';
  input.style.display = 'none';
  document.body.appendChild(input);
  input.addEventListener('change', async function() {
    var file = input.files[0];
    if (!file) { document.body.removeChild(input); return; }
    var formData = new FormData();
    formData.append('file', file);
    try {
      var res = await fetch('/api/wiki/media/upload', { method: 'POST', body: formData, credentials: 'include' });
      var data = await res.json().catch(() => ({ error: 'Invalid response from server' }));
      if (!data || data.error) throw new Error(data ? data.error : 'Upload failed');
      var fieldEl = document.querySelector('#editor-body [data-field="' + fieldKey + '"]');
      if (fieldEl) {
        fieldEl.value = data.url;
        fieldEl.dispatchEvent(new Event('input', { bubbles: true }));
        fieldEl.dispatchEvent(new Event('change', { bubbles: true }));
      }
      toast('Uploaded', 'success');
    } catch (err) {
      toast('Upload failed: ' + err.message, 'error');
    }
    document.body.removeChild(input);
  });
  input.click();
};

function saveEditor() {
  if (editIdx < 0) return;
  var schema = getBlockSchema(blocks[editIdx].type);
  var fieldDefs = (schema && schema.fields) ? schema.fields : {};
  var data = Object.assign({}, blocks[editIdx].data || {});
  var fieldEls = document.querySelectorAll('#editor-body [data-field]');
  for (var i = 0; i < fieldEls.length; i++) {
    var el = fieldEls[i];
    var key = el.getAttribute('data-field');
    var fSchema = fieldDefs[key];
    if (el.type === 'checkbox') data[key] = el.checked;
    else if (el.type === 'number') data[key] = parseFloat(el.value) || 0;
    else if (fSchema && (fSchema.type === 'array' || fSchema.type === 'object')) {




      try {
        data[key] = JSON.parse(el.value || '[]');
      } catch (e) {
        toast('Invalid JSON in "' + key + '": ' + e.message, 'error');
        return;
      }
    }
    else data[key] = el.value;
  }
  blocks[editIdx].data = data;
  pushHistory();
  renderBlocks();
  closeOverlay('editor-overlay');
  editIdx = -1;
  toast('Block updated', 'success');
}

function deleteBlock(idx) {
  var overlay = document.getElementById('confirm-overlay');
  var type = blockLabel(blocks[idx].type);
  document.getElementById('confirm-title').textContent = 'Delete Block';
  document.getElementById('confirm-msg').textContent = 'Remove this ' + type + ' block?';
  document.getElementById('confirm-yes').textContent = 'Delete block';
  overlay._callback = function(yes) {
    closeOverlay('confirm-overlay');
    if (yes) {
      blocks.splice(idx, 1);
      pushHistory();
      renderBlocks();
      toast('Block deleted', 'success');
    }
  };
  openOverlay('confirm-overlay');
}

function moveBlock(idx, dir) {
  var ni = idx + dir;
  if (ni < 0 || ni >= blocks.length) return;
  var tmp = blocks[idx];
  blocks[idx] = blocks[ni];
  blocks[ni] = tmp;
  pushHistory();
  renderBlocks();
}

function goBack() {
  currentSlug = '';
  currentPageId = '';
  blocks = [];
  editMode = false;
  $('#page-list').style.display = '';
  $('#block-list').style.display = 'none';
  $('#btn-back').style.display = 'none';
  $('#btn-edit').style.display = 'none';
  $('#btn-edit').textContent = 'Edit';
  $('#btn-add').style.display = 'none';
  $('#btn-save').style.display = 'none';
  $('#btn-undo').style.display = 'none';
  $('#btn-redo').style.display = 'none';
  $('#btn-edit-json').style.display = 'none';
  $('#btn-edit-json').textContent = '{}';
  jsonMode = false;
  $('#json-editor-view').style.display = 'none';
  $('#toolbar-title').textContent = 'Wiki';
  $('#toolbar-subtitle').textContent = '';
  loadPages();
}

async function doSave() {
  if (!currentSlug) return;
  if (jsonMode) {
    if (!validateJsonContent(true)) return;
    showDiffOverlay();
    return;
  }
  var overlay = document.getElementById('save-overlay');
  document.getElementById('save-reason').value = '';
  overlay._callback = function(reason) {
    closeOverlay('save-overlay');
    if (reason === null) return;
    finishSave(reason);
  };
  openOverlay('save-overlay');
  setTimeout(function() { document.getElementById('save-reason').focus(); }, 400);
}




function confirmDialog(title, message, confirmLabel) {
  return new Promise(function(resolve) {
    var overlay = document.getElementById('confirm-overlay');
    if (!overlay) { resolve(false); return; }
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').innerHTML = message;
    document.getElementById('confirm-yes').textContent = confirmLabel || 'Continue';
    overlay._callback = function(yes) {
      closeOverlay('confirm-overlay');
      resolve(!!yes);
    };
    openOverlay('confirm-overlay');
  });
}

async function finishSave(reason) {
  try {
    $('#btn-save').textContent = 'Saving\u2026';
    $('#btn-save').disabled = true;
    var pageRef = currentPageId || currentSlug;




    try {
      var latest = await api('GET', '/api/wiki/pages/' + (currentSlug || pageRef));
      if (latest && latest.version && currentPageVersion && latest.version !== currentPageVersion) {
        var proceed = await confirmDialog(
          'Page updated',
          'This page has been updated by someone else since you started editing.' +
          '<br><br>Their version: v' + latest.version +
          '<br>Your base version: v' + currentPageVersion +
          '<br><br>Continue submitting your changes?',
          'Submit my edit'
        );
        if (!proceed) return;
      }
    } catch (e) {

    }

    await api('POST', '/api/wiki/pages/' + pageRef + '/edit-request', {
      blocks: blocks, new_content_blocks: blocks, reason: reason || ''
    });
    toast('Saved', 'success');
    editMode = false;
    $('#btn-edit').textContent = 'Edit';
    $('#btn-add').style.display = 'none';
    $('#btn-save').style.display = 'none';
    $('#btn-undo').style.display = 'none';
    $('#btn-redo').style.display = 'none';
    renderBlocks();
  } catch (e) {
    toast('Save failed: ' + e.message, 'error');
  } finally {
    $('#btn-save').textContent = 'Save';
    $('#btn-save').disabled = false;
  }
}

$('#btn-back').addEventListener('click', goBack);
$('#btn-undo').addEventListener('click', undo);
$('#btn-redo').addEventListener('click', redo);
$('#btn-save').addEventListener('click', doSave);
$('#btn-edit').addEventListener('click', toggleEdit);
$('#btn-edit-json').addEventListener('click', toggleJsonMode);
$('#btn-add').addEventListener('click', function() { showPicker(blocks.length - 1); });
$('#btn-logout').addEventListener('click', function() { window.location.href = '/auth/logout'; });

$('#block-list').addEventListener('click', function(e) {
  var t = e.target.closest('[data-action]');
  if (!t) return;
  var action = t.getAttribute('data-action');
  var idx = parseInt(t.getAttribute('data-idx'));
  e.preventDefault();
  e.stopPropagation();

  if (action === 'block-menu' && editMode && !isNaN(idx)) showBlockActions(idx);
  else if (action === 'edit-block' && !isNaN(idx)) openEditor(idx);
  else if (action === 'del' && !isNaN(idx)) deleteBlock(idx);
  else if (action === 'up' && !isNaN(idx)) moveBlock(idx, -1);
  else if (action === 'down' && !isNaN(idx)) moveBlock(idx, 1);
  else if (action === 'insert-above' && !isNaN(idx)) { closeOverlay('block-actions-overlay'); showPicker(idx - 1); }
  else if (action === 'insert-below' && !isNaN(idx)) { closeOverlay('block-actions-overlay'); showPicker(idx); }
  else if (action === 'add-block') showPicker(!isNaN(idx) ? idx : blocks.length - 1);
});

$('#page-list').addEventListener('click', function(e) {
  var t = e.target.closest('[data-action="open-page"]');
  if (t) openPage(t.getAttribute('data-slug'));
});

$('#page-list').addEventListener('input', function(e) {
  if (e.target.id === 'search-input') {
    searchQuery = e.target.value;
    renderPages();


    var input = document.getElementById('search-input');
    if (input) {
      input.focus();
      try { input.setSelectionRange(e.target.value.length, e.target.value.length); } catch (err) {}
    }
  }
});

$('#picker-overlay').addEventListener('click', function(e) {
  if (e.target.id === 'picker-overlay' || e.target.id === 'picker-close') {
    closeOverlay('picker-overlay');
  }
});
$('#picker-body').addEventListener('click', function(e) {
  var t = e.target.closest('[data-action="pick-type"]');
  if (t) pickType(t.getAttribute('data-type'));
});

$('#edit-toolbar').addEventListener('click', function(e) {
  var t = e.target.closest('[data-action="pick-type"]');
  if (t) { insertIdx = -1; pickType(t.getAttribute('data-type')); }
});

$('#block-actions-overlay').addEventListener('click', function(e) {
  if (e.target.id === 'block-actions-overlay' || e.target.id === 'block-actions-close') {
    closeOverlay('block-actions-overlay');
    return;
  }
  var btn = e.target.closest('[data-action]');
  if (!btn) return;
  var action = btn.getAttribute('data-action');
  var idx = parseInt(btn.getAttribute('data-idx'));
  e.preventDefault();
  if (action === 'edit-block' && !isNaN(idx)) { closeOverlay('block-actions-overlay'); openEditor(idx); }
  else if (action === 'del' && !isNaN(idx)) { closeOverlay('block-actions-overlay'); deleteBlock(idx); }
  else if (action === 'up' && !isNaN(idx)) { moveBlock(idx, -1); showBlockActions(idx - 1); }
  else if (action === 'down' && !isNaN(idx)) { moveBlock(idx, 1); showBlockActions(idx + 1); }
  else if (action === 'insert-above' && !isNaN(idx)) { closeOverlay('block-actions-overlay'); showPicker(idx - 1); }
  else if (action === 'insert-below' && !isNaN(idx)) { closeOverlay('block-actions-overlay'); showPicker(idx); }
});

$('#editor-overlay').addEventListener('click', function(e) {
  if (e.target.id === 'editor-overlay' || e.target.id === 'editor-close' || e.target.id === 'editor-cancel') {
    closeOverlay('editor-overlay');
  }
});
$('#editor-save').addEventListener('click', saveEditor);

$('#confirm-no').addEventListener('click', function() {
  var cb = document.getElementById('confirm-overlay')._callback;
  if (cb) cb(false);
});
$('#confirm-yes').addEventListener('click', function() {
  var cb = document.getElementById('confirm-overlay')._callback;
  if (cb) cb(true);
});
$('#confirm-overlay').addEventListener('click', function(e) {
  if (e.target.id === 'confirm-overlay') {
    var cb = e.target._callback;
    if (cb) cb(false);
  }
});

$('#save-cancel').addEventListener('click', function() {
  var cb = document.getElementById('save-overlay')._callback;
  if (cb) cb(null);
});
$('#save-confirm').addEventListener('click', function() {
  var cb = document.getElementById('save-overlay')._callback;
  if (cb) cb(document.getElementById('save-reason').value.trim());
});
$('#save-overlay').addEventListener('click', function(e) {
  if (e.target.id === 'save-overlay') {
    var cb = e.target._callback;
    if (cb) cb(null);
  }
});



function initAceEditor() {
  if (aceEditor || !window.ace) return;


  ace.config.set('basePath', '/vendor/ace/');
  aceEditor = ace.edit("json-editor-container");
  aceEditor.setTheme("ace/theme/tomorrow_night_eighties");
  aceEditor.session.setMode("ace/mode/json");
  aceEditor.setOptions({
    fontSize: "13px",
    showPrintMargin: false,
    showGutter: true,
    highlightActiveLine: true,
    wrap: true,
    tabSize: 2
  });
  aceEditor.on('change', function() {
    localStorage.setItem('wiki_json_draft_' + currentSlug, aceEditor.getValue());
  });
}

function toggleJsonMode() {
  if (!jsonMode) {

    if (editMode) toggleEdit();
    jsonMode = true;
    $('#block-list').style.display = 'none';
    $('#json-editor-view').style.display = 'flex';
    $('#btn-edit').style.display = 'none';
    $('#btn-edit-json').textContent = 'Visual';
    $('#btn-edit-json').style.color = 'var(--color-white)';
    $('#btn-add').style.display = 'none';
    $('#btn-save').style.display = '';

    initAceEditor();
    if (aceEditor) {
      originalJsonBlocks = JSON.parse(JSON.stringify(blocks));
      var draft = localStorage.getItem('wiki_json_draft_' + currentSlug);
      if (draft) {
        aceEditor.setValue(draft, -1);
        toast('Restored unsaved draft', 'success');
      } else {
        aceEditor.setValue(JSON.stringify(blocks, null, 2), -1);
      }
      setTimeout(() => aceEditor.resize(), 100);
    }
  } else {

    jsonMode = false;
    $('#json-editor-view').style.display = 'none';
    $('#block-list').style.display = 'block';
    $('#btn-edit-json').textContent = '{}';
    $('#btn-edit-json').style.color = 'var(--accent)';
    $('#btn-edit').style.display = '';
    $('#btn-save').style.display = 'none';
    renderBlocks();
  }
}

function getEditorJson() {
  try {
    return JSON.parse(aceEditor.getValue());
  } catch(e) {
    return null;
  }
}

function validateJsonContent(showToast) {
  var data = getEditorJson();
  var callbacks = {
    onError: function(msg) { if (showToast) toast(msg, 'error'); },
    onSuccess: function(msg) { if (showToast) toast(msg, 'success'); }
  };

  var result = sharedValidate(data, callbacks);
  var mediaSec = document.getElementById('json-media-section');
  if (!result.valid) {
    var mediaList = document.getElementById('json-media-list');
    if (result.mediaMissing.length > 0) {
      mediaSec.style.display = 'block';
      var h = '';
      result.mediaMissing.forEach(function(m) {
        var title = m.parentId ? 'Gallery Image ' + (m.index + 1) + ' (Block ' + m.parentId + ')' : (m.type === 'video' ? 'Video' : 'Image') + ' Block ' + m.id;
        h += '<div class="media-upload-item">';
        h += '<div class="media-upload-info"><div class="media-upload-title">' + esc(title) + '</div><div class="media-upload-status">Missing media URL</div></div>';
        h += '<label class="btn btn-primary btn-sm" style="margin:0;cursor:pointer;">Upload<input type="file" style="display:none;" accept="image/*,video/*" data-change="wiki.mobile.json-media-upload" data-block-id="' + esc(m.id) + '" data-parent-id="' + esc(m.parentId || '') + '" data-media-index="' + (m.index !== undefined ? m.index : -1) + '"></label>';
        h += '</div>';
      });
      mediaList.innerHTML = h;
      if (showToast) toast('Missing media assets found', 'error');
    }
    return false;
  }

  mediaSec.style.display = 'none';
  if (showToast) toast('JSON is valid', 'success');
  return true;
}

window.handleJsonMediaUpload = async function(e, blockId, parentId, index) {
  var file = e.target.files[0];
  if (!file) return;
  var btn = e.target.parentElement;
  btn.textContent = 'Uploading...';

  var formData = new FormData();
  formData.append('file', file);

  try {
    var res = await fetch('/api/wiki/media/upload', { method: 'POST', body: formData, credentials: 'include' });
    var result = await res.json().catch(() => ({ error: 'Invalid response from server' }));
    if (!result || result.error) throw new Error(result ? result.error : 'Upload failed');

    var editorData = getEditorJson();
    if (!editorData) throw new Error('JSON became invalid during upload');

    if (parentId) {
      var p = editorData.find(function(b) { return b.id === parentId; });
      if (p && p.data && p.data.images && p.data.images[index]) p.data.images[index].src = result.url;
    } else {
      var b = editorData.find(function(b) { return b.id === blockId; });
      if (b) {
        if (!b.data) b.data = {};
        b.data[getMediaField(b.type)] = result.url;
      }
    }

    aceEditor.setValue(JSON.stringify(editorData, null, 2), -1);
    toast('Media uploaded and linked', 'success');
    validateJsonContent(false);
  } catch(err) {
    toast('Upload failed: ' + err.message, 'error');
    btn.textContent = 'Upload';
  }
};

$('#json-btn-format').addEventListener('click', function() {
  var data = getEditorJson();
  if (data) {
    aceEditor.setValue(JSON.stringify(data, null, 2), -1);
    toast('Formatted successfully', 'success');
  } else {
    toast('Cannot format invalid JSON', 'error');
  }
});

$('#json-btn-validate').addEventListener('click', function() {
  validateJsonContent(true);
});

$('#json-btn-reset').addEventListener('click', function() {
  var overlay = document.getElementById('confirm-overlay');
  document.getElementById('confirm-title').textContent = 'Reset';
  document.getElementById('confirm-msg').textContent = 'Discard all changes and reset to original page?';
  overlay._callback = function(yes) {
    closeOverlay('confirm-overlay');
    if (!yes) return;
    aceEditor.setValue(JSON.stringify(originalJsonBlocks, null, 2), -1);
    localStorage.removeItem('wiki_json_draft_' + currentSlug);
    toast('Reset to original', 'success');
  };
  openOverlay('confirm-overlay');
});

$('#json-btn-download').addEventListener('click', function() {
  var val = aceEditor.getValue();
  var blob = new Blob([val], {type: "application/json"});
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = currentSlug + "-blocks.json";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
});

$('#json-upload').addEventListener('change', function(e) {
  var file = e.target.files[0];
  if (!file) return;
  var reader = new FileReader();
  reader.onload = function(evt) {
    try {
      var d = JSON.parse(evt.target.result);
      if (!Array.isArray(d)) throw new Error('Must be a block array');
      aceEditor.setValue(JSON.stringify(d, null, 2), -1);
      toast('File uploaded', 'success');
    } catch(err) {
      toast('Upload failed: ' + err.message, 'error');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

function showDiffOverlay() {
  var newBlocks = getEditorJson();
  if (!newBlocks) return;

  var diff = generateDiff(originalJsonBlocks, newBlocks);

  if (diff.unchanged) {
    toast('No changes detected', 'success');
    return;
  }

  var h = '';
  diff.items.forEach(function(item) {
    var badgeClass = item.type === 'add' ? 'add' : item.type === 'mod' ? 'mod' : 'del';
    h += '<div class="diff-item"><div class="diff-badge ' + badgeClass + '">' + badgeClass.toUpperCase() + '</div><div class="diff-details"><strong>' + esc(item.blockType) + '</strong>' + item.label + '</div></div>';
  });

  var sum = '<div style="display:flex;gap:15px;">';
  sum += '<div class="diff-stat added">+ ' + diff.add + ' Added</div>';
  sum += '<div class="diff-stat modified">~ ' + diff.mod + ' Modified</div>';
  sum += '<div class="diff-stat deleted">- ' + diff.del + ' Deleted</div>';
  sum += '</div>';

  $('#json-diff-summary').innerHTML = sum;
  $('#json-diff-list').innerHTML = h;

  openOverlay('json-diff-overlay');
}

$('#json-diff-cancel').addEventListener('click', function() { closeOverlay('json-diff-overlay'); });
$('#json-diff-close').addEventListener('click', function() { closeOverlay('json-diff-overlay'); });

$('#json-diff-submit').addEventListener('click', function() {
  var newBlocks = getEditorJson();
  if (!newBlocks) return;
  blocks = newBlocks;
  closeOverlay('json-diff-overlay');
  finishSave('Bulk JSON edit applied');
  localStorage.removeItem('wiki_json_draft_' + currentSlug);
});

loadPages();

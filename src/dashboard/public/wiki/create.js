import { api, toast } from './context.js';
import { wikiEscape, isWikiRouteActive, wikiParseTags, wikiAttachOverlay, wikiCloseOverlay } from './helpers.js';
import { uploadedFileRowHtml } from '../js/render-safe.js';
import { renderWiki } from './index.js';
import { migrateBlocks, validateBlock } from './blocks/schema.js';
import { getCachedCategories, setCachedCategories } from './state.js';
import { getTemplates } from './templates.js';
import { delegate } from '../js/delegated.js';

delegate('click', {
  'wiki.create.close-overlay': function (el) {
    wikiCloseOverlay(el.dataset.overlayId);
  },
  'wiki.create.show-json-help': function () { window.wikiShowJsonStructureHelp(); },
  'wiki.create.submit': function () { window.wikiSubmitCreate(); }
});

async function wikiShowCreateForm() {
  var cachedCategories = getCachedCategories();
  const categories = cachedCategories || await api('/api/wiki/categories') || [];
  if (!cachedCategories) setCachedCategories(categories);
  const catOptions = categories.map(function(c) { return '<option value="' + wikiEscape(c.name) + '">' + wikiEscape(c.name) + '</option>'; }).join('');

  const templates = getTemplates();
  const templateOptions = templates.map(function(t) {
    return '<option value="' + wikiEscape(t.name) + '"' + (t.name === 'guide' ? ' selected' : '') + '>' + wikiEscape(t.label) + '</option>';
  }).join('');

  if (document.getElementById('wiki-create-overlay')) wikiCloseOverlay('wiki-create-overlay');
  const overlay = document.createElement('div');
  overlay.id = 'wiki-create-overlay';
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.innerHTML = '<div class="wiki-create-modal"><div class="wiki-create-header"><h2 class="ds-overlay-title">Create Wiki Page</h2><button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.create.close-overlay" data-overlay-id="wiki-create-overlay" aria-label="Close">\u2715</button></div><div class="wiki-create-body"><div class="wiki-json-import-section" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding-bottom:10px;border-bottom:1px solid var(--ds-border);"><label class="btn btn-sm btn-secondary" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;margin:0;"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3"/></svg>Import from JSON<input type="file" id="wiki-json-import" accept=".json,image/*" multiple style="display:none;"></label><button type="button" class="btn btn-sm btn-secondary" data-click="wiki.create.show-json-help" style="margin:0;">How JSON structure works</button><span class="wiki-muted" style="font-size:12px;">Or start from a blank template below</span></div><label>Title *<input id="wiki-create-title" class="wiki-input" placeholder="Page title"></label><label>Category *<select id="wiki-create-category" class="wiki-input"><option value="">Select category...</option>' + catOptions + '<option value="__new__">+ New Category</option></select></label><div id="wiki-new-category-wrap" style="display:none"><label>New Category Name<input id="wiki-create-new-cat" class="wiki-input" placeholder="Enter new category name"></label></div><label>Page Type<select id="wiki-create-type" class="wiki-input">' + templateOptions + '</select></label><label>Tags <input id="wiki-create-tags" class="wiki-input" placeholder="Comma separated (PvE, Beginner, etc)"></label><label>Game Version <input id="wiki-create-version" class="wiki-input" placeholder="e.g. 1.3"></label><label>Summary <textarea id="wiki-create-summary" class="wiki-input wiki-textarea" placeholder="Brief description of this page" rows="3"></textarea></label></div><div class="wiki-create-footer"><button type="button" class="btn btn-secondary" data-click="wiki.create.close-overlay" data-overlay-id="wiki-create-overlay">Cancel</button><button type="button" class="btn btn-primary" data-click="wiki.create.submit">Create Page</button></div></div>';
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);

  overlay.querySelector('#wiki-create-category').addEventListener('change', function(e) {
    document.getElementById('wiki-new-category-wrap').style.display = e.target.value === '__new__' ? 'block' : 'none';
  });

  setupJsonImport();
}

function isLocalImagePath(src) {
  return src && typeof src === 'string' &&
    !src.startsWith('http://') &&
    !src.startsWith('https://') &&
    !src.startsWith('/') &&
    !src.startsWith('data:image/');
}

function setupJsonImport() {
  var input = document.getElementById('wiki-json-import');
  if (!input) return;
  input.addEventListener('change', function(e) {
    var allFiles = Array.from(e.target.files);
    if (!allFiles.length) return;

    var jsonFile = allFiles.find(function(f) { return f.name.endsWith('.json'); });
    if (!jsonFile) { toast('No .json file found in selection.', 'error'); return; }

    var reader = new FileReader();
    reader.onload = function(ev) {
      try {
        var data = JSON.parse(ev.target.result);
        if (data.title) document.getElementById('wiki-create-title').value = data.title;
        if (data.category) {
          var catSelect = document.getElementById('wiki-create-category');
          var opt = Array.from(catSelect.options).find(function(o) { return o.value === data.category; });
          if (opt) { catSelect.value = data.category; }
        }
        if (data.page_type) {
          var typeSelect = document.getElementById('wiki-create-type');
          if (typeSelect) {
            var alias = data.page_type === 'standard' ? 'guide' : (data.page_type === 'build' ? 'build-guide' : data.page_type);
            var hasOption = Array.from(typeSelect.options).some(function(o) { return o.value === alias; });
            if (!hasOption) {
              var typeOpt = document.createElement('option');
              typeOpt.value = data.page_type;
              typeOpt.textContent = data.page_type;
              typeSelect.appendChild(typeOpt);
              alias = data.page_type;
            }
            typeSelect.value = alias;
          }
        }
        if (data.tags) document.getElementById('wiki-create-tags').value = wikiParseTags(data.tags).join(', ');
        if (data.game_version) document.getElementById('wiki-create-version').value = data.game_version;
        if (data.summary) document.getElementById('wiki-create-summary').value = data.summary;
        if (data.content_blocks) {
          window._wikiJsonImportBlocks = data.content_blocks;

          var pendingBlocks = [];
          data.content_blocks.forEach(function(b) {
            if (b.type === 'image' && isLocalImagePath(b.data && b.data.src)) {
              pendingBlocks.push({ block: b, type: 'image', urlKey: 'src' });
            } else if (b.type === 'video' && isLocalImagePath(b.data && b.data.url)) {
              pendingBlocks.push({ block: b, type: 'video', urlKey: 'url' });
            } else if (b.type === 'hero' && isLocalImagePath(b.data && b.data.background)) {
              pendingBlocks.push({ block: b, type: 'hero', urlKey: 'background' });
            } else if (b.type === 'gallery' && b.data && Array.isArray(b.data.images)) {
              b.data.images.forEach(function(img, i) {
                if (isLocalImagePath(img.src)) {
                  pendingBlocks.push({ block: b, type: 'gallery', urlKey: 'src', index: i, imgObj: img });
                }
              });
            }
          });

          if (pendingBlocks.length > 0) {
            uploadJsonImages(pendingBlocks, allFiles);
          }


          var errors = [];
          data.content_blocks.forEach(function(b, i) {
            var result = validateBlock(b);
            if (!result.valid) {
              errors.push('Block ' + (i + 1) + ' (' + (b.type || 'unknown') + '): ' + result.errors.join(', '));
            }
          });

          if (errors.length > 0) {
            toast('Imported blocks have validation issues: ' + errors.slice(0, 3).join('; ') + (errors.length > 3 ? '...' : ''), 'warning');
          } else {
            toast('Imported ' + data.content_blocks.length + ' block(s) from JSON', 'success');
          }
        } else {
          toast('JSON loaded (no content_blocks found)', 'info');
        }
      } catch (err) {
        toast('Invalid JSON file: ' + err.message, 'error');
      }
    };
    reader.readAsText(jsonFile);
  });
}

function uploadJsonImages(pendingBlocks, allFiles) {
  var total = pendingBlocks.length;
  var uploaded = 0;
  var section = document.getElementById('wiki-json-image-upload-section');

  if (!section) {
    var importSection = document.querySelector('.wiki-json-import-section');
    if (!importSection) return;
    section = document.createElement('div');
    section.id = 'wiki-json-image-upload-section';
    section.style.cssText = 'margin-top:12px;padding:12px;border:1px dashed var(--border);border-radius:6px;background:var(--bg-raised);';
    section.innerHTML =
      '<div class="wiki-upload-heading">Uploading images...</div>' +
      '<div id="wiki-json-image-upload-status" class="wiki-upload-status"></div>';
    importSection.parentNode.insertBefore(section, importSection.nextSibling);
  }

  var statusEl = document.getElementById('wiki-json-image-upload-status');
  var queue = pendingBlocks.slice();
  var unresolvedBlocks = [];

  function uploadNext() {
    var submitBtn = document.querySelector('.wiki-create-footer .btn-primary');
    if (submitBtn) submitBtn.disabled = true;

    if (queue.length === 0) {
      if (unresolvedBlocks.length > 0) {
        statusEl.innerHTML = '<span style="color:var(--yellow);">Uploaded ' + uploaded + ' file(s). Missing ' + unresolvedBlocks.length + ' file(s).</span>';
        renderMissingFilesUI(unresolvedBlocks, section);
      } else {
        statusEl.innerHTML = '<span style="color:var(--green);">All ' + total + ' image(s) uploaded.</span>';
      }
      if (submitBtn) submitBtn.disabled = false;
      return;
    }

    var item = queue[0];
    var currentUrl = item.type === 'gallery' ? item.imgObj[item.urlKey] : item.block.data[item.urlKey];
    var expectedName = currentUrl.split('/').pop().split('\\').pop().toLowerCase();
    var match = allFiles.find(function(f) { return f.name.toLowerCase() === expectedName; });

    if (!match) {
      unresolvedBlocks.push({ expectedName: expectedName, item: item });
      queue.shift();
      uploadNext();
      return;
    }

    var formData = new FormData();
    formData.append('file', match);
    api('/api/wiki/media/upload', {
      method: 'POST',
      body: formData
    }).then(function(res) {
      if (res && res.success) {
        if (item.type === 'gallery') {
          item.imgObj[item.urlKey] = res.url;
        } else {
          item.block.data[item.urlKey] = res.url;
        }
        uploaded++;
        statusEl.innerHTML = '<span style="color:var(--green);">Uploaded ' + uploaded + '/' + total + '</span>';
      }
      queue.shift();
      uploadNext();
    }).catch(function() {
      queue.shift();
      uploadNext();
    });
  }

  function renderMissingFilesUI(unresolved, parentSection) {
    var container = document.getElementById('wiki-json-missing-files');
    if (!container) {
      container = document.createElement('div');
      container.id = 'wiki-json-missing-files';
      container.style.cssText = 'margin-top:12px;display:flex;flex-direction:column;gap:8px;border-top:1px solid var(--border);padding-top:12px;';
      parentSection.appendChild(container);
    }
    container.innerHTML = '<div class="wiki-upload-status" style="margin-bottom:4px;">Please upload the missing files to link them:</div>';

    unresolved.forEach(function(u) {
      var row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;background:var(--bg-lighter);padding:8px 12px;border-radius:4px;font-size:var(--fs-80);';

      var nameSpan = document.createElement('span');
      nameSpan.textContent = u.expectedName;
      nameSpan.style.color = 'var(--text-primary)';
      nameSpan.style.fontWeight = '500';
      nameSpan.style.wordBreak = 'break-all';
      nameSpan.style.paddingRight = '12px';

      var btnWrap = document.createElement('div');
      btnWrap.style.flexShrink = '0';

      var fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*,video/*';
      fileInput.style.display = 'none';

      var uploadBtn = document.createElement('button');
      uploadBtn.className = 'btn btn-secondary btn-sm';
      uploadBtn.textContent = 'Upload';
      uploadBtn.type = 'button';
      uploadBtn.onclick = function() { fileInput.click(); };

      fileInput.onchange = function(e) {
        var file = e.target.files[0];
        if (!file) return;
        uploadBtn.textContent = 'Uploading...';
        uploadBtn.disabled = true;

        var fr = new FileReader();
        fr.onload = function() {
          api('/api/wiki/media/upload', {
            method: 'POST',
            body: JSON.stringify({ filename: file.name, data: fr.result, mimeType: file.type })
          }).then(function(res) {
            if (res && res.success) {
              if (u.item.type === 'gallery') {
                u.item.imgObj[u.item.urlKey] = res.url;
              } else {
                u.item.block.data[u.item.urlKey] = res.url;
              }
              row.innerHTML = uploadedFileRowHtml(u.expectedName);
            } else {
              uploadBtn.textContent = 'Failed';
              uploadBtn.disabled = false;
            }
          }).catch(function() {
            uploadBtn.textContent = 'Error';
            uploadBtn.disabled = false;
          });
        };
        fr.readAsDataURL(file);
      };

      btnWrap.appendChild(fileInput);
      btnWrap.appendChild(uploadBtn);
      row.appendChild(nameSpan);
      row.appendChild(btnWrap);
      container.appendChild(row);
    });
  }

  uploadNext();
}

window.wikiShowJsonStructureHelp = function() {
  var overlay = document.createElement('div');
  overlay.className = 'modal-overlay wiki-overlay';
  overlay.id = 'wiki-json-help-overlay';
  var helpContent = '<div class="wiki-edit-block-modal" style="max-width:600px;">' +
    '<div class="wiki-edit-modal-header"><h3 class="ds-overlay-title">JSON Structure Guide</h3>' +
    '<button type="button" class="btn btn-secondary btn-sm ds-overlay-close" data-click="wiki.create.close-overlay" data-overlay-id="wiki-json-help-overlay" aria-label="Close">&#10005;</button></div>' +
    '<div class="wiki-edit-modal-body" style="padding:16px;">' +
    '<div class="wiki-json-help-content" style="font-size:14px;line-height:1.6;color:var(--ds-text-muted);">' +
    '<pre style="background:var(--ds-surface-raised);padding:12px;border-radius:8px;overflow-x:auto;font-size:12px;color:var(--ds-text);border:1px solid var(--ds-border);margin-bottom:12px;max-height:320px;overflow-y:auto;">' +
    '{\n' +
    '  "title": "Page Title",\n' +
    '  "category": "CategoryName",\n' +
    '  "page_type": "standard",\n' +
    '  "tags": "PvE, Guide",\n' +
    '  "game_version": "1.3",\n' +
    '  "summary": "Brief description",\n' +
    '  "content_blocks": [\n' +
    '    { "id": "blk_abc123", "type": "text", "data": { "content": "Hello world" } },\n' +
    '    { "id": "blk_abc124", "type": "heading", "data": { "text": "Section", "level": 2 } },\n' +
    '    { "id": "blk_abc125", "type": "image", "data": { "src": "https://...", "alt": "desc" } },\n' +
    '    { "id": "blk_abc126", "type": "callout", "data": { "title": "Tip", "content": "Useful info", "variant": "info" } },\n' +
    '    { "id": "blk_abc127", "type": "warning", "data": { "title": "Warning", "content": "Important", "variant": "warning" } },\n' +
    '    { "id": "blk_abc128", "type": "quote", "data": { "text": "Quoted text", "attribution": "Name" } },\n' +
    '    { "id": "blk_abc129", "type": "code_block", "data": { "code": "console.log(1)", "language": "js" } },\n' +
    '    { "id": "blk_abc130", "type": "columns", "data": { "columns": [\n' +
    '      { "width": "50%", "blocks": [{ "id": "blk_abc131", "type": "text", "data": { "content": "Left" } }] },\n' +
    '      { "width": "50%", "blocks": [{ "id": "blk_abc132", "type": "text", "data": { "content": "Right" } }] }\n' +
    '    ]}},\n' +
    '    { "id": "blk_abc133", "type": "table", "data": { "headers": ["A","B"], "rows": [["1","2"]] } },\n' +
    '    { "id": "blk_abc134", "type": "button", "data": { "text": "Click", "url": "https://...", "variant": "primary" } },\n' +
    '    { "id": "blk_abc135", "type": "divider", "data": { "style": "line" } },\n' +
    '    { "id": "blk_abc136", "type": "spoiler", "data": { "label": "Click to reveal", "content": "Hidden" } },\n' +
    '    { "id": "blk_abc137", "type": "checklist", "data": { "items": [{ "text": "Item 1", "checked": false }] } },\n' +
    '    { "id": "blk_abc138", "type": "progress", "data": { "label": "Progress", "value": 75, "max": 100 } },\n' +
    '    { "id": "blk_abc139", "type": "stat_card", "data": { "label": "HP", "value": "5000" } },\n' +
    '    { "id": "blk_abc140", "type": "skill_card", "data": { "name": "Fireball", "skillType": "Active" } },\n' +
    '    { "id": "blk_abc141", "type": "build_card", "data": { "name": "DPS Build", "explanation": "How it works", "patch": "1.3" } },\n' +
    '    { "id": "blk_abc142", "type": "tabs", "data": { "tabs": [\n' +
    '      { "label": "Tab 1", "blocks": [{ "id": "blk_abc143", "type": "text", "data": { "content": "Tab content" } }] }\n' +
    '    ]}},\n' +
    '    { "id": "blk_abc144", "type": "accordion", "data": { "sections": [\n' +
    '      { "title": "Section 1", "blocks": [], "open": false }\n' +
    '    ]}},\n' +
    '    { "id": "blk_abc145", "type": "container", "data": { "blocks": [], "padding": "16px" } },\n' +
    '    { "id": "blk_abc146", "type": "hero", "data": { "title": "Hero", "subtitle": "Banner", "height": "200px" } },\n' +
    '    { "id": "blk_abc147", "type": "spacer", "data": { "height": "24px" } }\n' +
    '  ]\n' +
    '}</pre>' +
    '<p style="margin-bottom:8px;"><strong>Key fields:</strong></p>' +
    '<ul style="margin-left:16px;">' +
    '<li><code>id</code> - Unique block identifier (auto-generated if missing)</li>' +
    '<li><code>type</code> - Block type (text, heading, image, etc.)</li>' +
    '<li><code>data</code> - Type-specific fields (see schema below)</li>' +
    '</ul>' +
    '<p style="margin-top:12px;margin-bottom:8px;"><strong>Supported block types:</strong></p>' +
    '<ul style="margin-left:16px;">' +
    '<li><strong>Content:</strong> text, heading, markdown, code_block, quote, checklist, divider, spoiler, pros_cons, timeline</li>' +
    '<li><strong>Callouts:</strong> callout, warning (use <code>variant</code> not <code>type</code>)</li>' +
    '<li><strong>Media:</strong> image, video, gallery, embed</li>' +
    '<li><strong>Data:</strong> table, stat_table, comparison_table, progress, stat_card</li>' +
    '<li><strong>Game:</strong> skill_card (use <code>skillType</code>), build_card, gear_card, patch_note</li>' +
    '<li><strong>Layout:</strong> columns, tabs, accordion, container, card, hero, spacer</li>' +
    '<li><strong>Interactive:</strong> button</li>' +
    '</ul>' +
    '<p style="margin-top:12px;"><strong>Nesting:</strong> Layout blocks (columns, tabs, accordion, container, card) use <code>blocks: []</code> for children.</p>' +
    '</div></div></div>';
  overlay.innerHTML = helpContent;
  document.body.appendChild(overlay);
  wikiAttachOverlay(overlay, overlay.firstElementChild);
};

window.wikiSubmitCreate = async function() {
  var blocks = window._wikiJsonImportBlocks;
  const title = document.getElementById('wiki-create-title')?.value?.trim();
  if (!title) { toast('Title is required.', 'error'); return; }

  let category = document.getElementById('wiki-create-category')?.value;
  if (category === '__new__') {
    const newCat = document.getElementById('wiki-create-new-cat')?.value?.trim();
    if (!newCat) { toast('Enter a category name.', 'error'); return; }
    await api('/api/wiki/categories', { method: 'POST', body: JSON.stringify({ name: newCat }) });
    category = newCat;
  }
  if (!category) { toast('Category is required.', 'error'); return; }

  var importedBlocks = window._wikiJsonImportBlocks;

  if (importedBlocks && importedBlocks.length > 0) {
    importedBlocks = migrateBlocks(importedBlocks);
  }
  const data = {
    title: title,
    category: category,
    page_type: document.getElementById('wiki-create-type')?.value || 'guide',
    tags: document.getElementById('wiki-create-tags')?.value || '',
    game_version: document.getElementById('wiki-create-version')?.value || '',
    summary: document.getElementById('wiki-create-summary')?.value || '',
    content_blocks: importedBlocks || [{ id: 'blk_default_1', type: 'text', data: { content: 'Start writing your content here...' } }]
  };

  const res = await api('/api/wiki/pages', { method: 'POST', body: JSON.stringify(data) });
  if (res?.success) {
    // Kept until now so that a failed save can be tried again.
    delete window._wikiJsonImportBlocks;
    wikiCloseOverlay('wiki-create-overlay');
    toast('Draft saved successfully', 'success');
    if (isWikiRouteActive()) renderWiki();
  } else {
    toast(res?.error || 'Failed to create page', 'error');
  }
};

window.wikiShowCreateForm = wikiShowCreateForm;

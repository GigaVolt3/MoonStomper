import { registry } from './registry.js';
import { api, toast } from '../context.js';
import { wikiEscape } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.image.choose-file': function () { window.wikiImageChooseFile(); },
  'wiki.blocks.image.paste': function () { window.wikiImagePasteClick(); },
  'wiki.blocks.image.browse-media': function () {
    if (typeof window.wikiOpenMediaLibrary !== 'function') return;
    window.wikiOpenMediaLibrary(function(media) {
      var src = document.getElementById('wiki-ed-src');
      if (!src) return;
      src.value = media.url;
      src.dispatchEvent(new Event('input', { bubbles: true }));
      src.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
});

delegate('change', {
  'wiki.blocks.image.file-changed': function (el, event) { window.wikiImageFileChanged(event); }
});

window.wikiImageChooseFile = function() {
  var input = document.getElementById('wiki-ed-file-upload');
  if (input) input.click();
};

window.wikiImageUploadToSrc = function(file) {
  var src = document.getElementById('wiki-ed-src');
  if (!src) { console.error('[ImageUpload] src input not found'); return; }
  var formData = new FormData();
  formData.append('file', file);
  api('/api/wiki/media/upload', {
    method: 'POST',
    body: formData,
    timeout: 60000
  }).then(function(res) {
    if (res && res.success) {
      src.value = res.url;
      src.dispatchEvent(new Event('input', { bubbles: true }));
      src.dispatchEvent(new Event('change', { bubbles: true }));
      toast('Image uploaded', 'success');
    } else {
      toast(res && res.error || 'Upload failed', 'error');
    }
  }).catch(function() {
    toast('Upload failed', 'error');
  });
};

window.wikiImagePasteClick = function() {
  var src = document.getElementById('wiki-ed-src');
  if (!src) return;
  if (navigator.clipboard && navigator.clipboard.read) {
    navigator.clipboard.read().then(function(items) {
      for (var i = 0; i < items.length; i++) {
        var types = items[i].types || [];
        for (var j = 0; j < types.length; j++) {
          if (types[j].indexOf('image/') === 0) {
            items[i].getType(types[j]).then(function(blob) {
              var file = new File([blob], 'clipboard-' + Date.now() + '.png', { type: blob.type });
              window.wikiImageUploadToSrc(file);
            });
            return;
          }
        }
      }
      toast('No image found in clipboard', 'info');
    }).catch(function() {
      toast('Copy an image first, then press Ctrl+V', 'info');
    });
  } else {
    toast('Copy an image first, then press Ctrl+V', 'info');
  }
};

window.wikiImageFileChanged = function(e) {
  var file = e.target && e.target.files && e.target.files[0];
  if (!file) return;
  window.wikiImageUploadToSrc(file);
};

registry.register('image', {
  label: 'Image',
  icon: 'image',
  category: 'Media',
  defaults: { src: '', alt: '', width: '', align: 'center', fit: 'contain' },
  render(d) {
    if (!d.src) return '<p class="wiki-muted">No image URL set.</p>';
    var style = '';
    if (d.width) style += 'max-width:' + wikiEscape(d.width) + ';';
    var align = d.align || 'center';
    if (align === 'left') style += 'margin-right:auto;margin-left:0;';
    else if (align === 'right') style += 'margin-left:auto;margin-right:0;';
    else style += 'margin-left:auto;margin-right:auto;';
    var fit = d.fit || 'contain';
    var fitStyle = fit === 'cover' ? 'object-fit:cover;' : fit === 'fill' ? 'object-fit:fill;' : 'object-fit:contain;';
    return '<div class="wiki-image-block" style="text-align:' + wikiEscape(align) + ';">' +
      '<img src="' + wikiEscape(d.src) + '" alt="' + wikiEscape(d.alt || '') + '" loading="lazy" style="' + style + fitStyle + '">' +
      (d.alt ? '<p class="wiki-image-caption">' + wikiEscape(d.alt) + '</p>' : '') +
      '</div>';
  },
  editFields(d) {
    return '<label>Image URL<input id="wiki-ed-src" class="wiki-input" value="' + wikiEscape(d.src||'') + '" placeholder="https://..."></label>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.image.choose-file" style="flex:1;">Upload from PC</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.image.paste" style="flex:1;">Paste from Clipboard</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.image.browse-media" style="flex:1 1 100%;">Browse media</button>' +
      '</div>' +
      '<input type="file" id="wiki-ed-file-upload" accept="image/*" style="display:none;" data-change="wiki.blocks.image.file-changed">' +
      '<p class="wiki-text-small wiki-muted" style="margin:4px 0 0;">Copy an image (Ctrl+C), then Ctrl+V here or click the button.</p>' +
      '<label>Alt Text<input id="wiki-ed-alt" class="wiki-input" value="' + wikiEscape(d.alt||'') + '"></label>' +
      '<label>Max Width<input id="wiki-ed-width" class="wiki-input" value="' + wikiEscape(d.width||'') + '" placeholder="e.g. 400px, 50%"></label>' +
      '<label>Alignment<select id="wiki-ed-align"><option value="left"' + (d.align==='left'?' selected':'') + '>Left</option><option value="center"' + (!d.align||d.align==='center'?' selected':'') + '>Center</option><option value="right"' + (d.align==='right'?' selected':'') + '>Right</option></select></label>' +
      '<label>Fit<select id="wiki-ed-fit"><option value="contain"' + (!d.fit||d.fit==='contain'?' selected':'') + '>Contain</option><option value="cover"' + (d.fit==='cover'?' selected':'') + '>Cover</option><option value="fill"' + (d.fit==='fill'?' selected':'') + '>Fill</option></select></label>';
  },
  save(d, h) {
    return {
      src: h.gl('wiki-ed-src'),
      alt: h.gl('wiki-ed-alt'),
      width: h.gl('wiki-ed-width'),
      align: h.gl('wiki-ed-align') || 'center',
      fit: h.gl('wiki-ed-fit') || 'contain'
    };
  }
});

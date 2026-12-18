import { registry } from './registry.js';
import { api, toast } from '../context.js';
import { wikiEscape } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.gallery.choose-file': function (el) {
    window.wikiGalleryChooseFile(parseInt(el.dataset.galleryIndex, 10));
  },
  'wiki.blocks.gallery.browse-media': function (el) {
    if (typeof window.wikiOpenMediaLibrary !== 'function') return;
    var idx = parseInt(el.dataset.galleryIndex, 10);
    window.wikiOpenMediaLibrary(function(media) {
      var src = document.getElementById('wiki-ed-gallery-src-' + idx);
      if (!src) return;
      src.value = media.url;
      src.dispatchEvent(new Event('input', { bubbles: true }));
      src.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
});

delegate('change', {
  'wiki.blocks.gallery.file-changed': function (el, event) {
    window.wikiGalleryFileChanged(event, parseInt(el.dataset.galleryIndex, 10));
  }
});

window.wikiGalleryChooseFile = function(idx) {
  var input = document.getElementById('wiki-ed-gallery-upload-' + idx);
  if (input) input.click();
};

window.wikiGalleryUploadToSrc = function(file, idx) {
  var src = document.getElementById('wiki-ed-gallery-src-' + idx);
  if (!src) return;
  var formData = new FormData();
  formData.append('file', file);
  api('/api/wiki/media/upload', {
    method: 'POST',
    body: formData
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

window.wikiGalleryFileChanged = function(e, idx) {
  var file = e.target.files[0];
  if (!file) return;
  window.wikiGalleryUploadToSrc(file, idx);
};

registry.register('gallery', {
  label: 'Gallery',
  icon: 'grid',
  category: 'Media',
  defaults: { images: [], columns: 3 },
  render(d) {
    var images = d.images || [];
    if (!images.length) return '<p class="wiki-muted">No images in gallery.</p>';
    var cols = d.columns || 3;
    var html = '<div class="wiki-gallery" style="grid-template-columns: repeat(' + cols + ', 1fr);">';
    images.forEach(function(img) {
      html += '<div class="wiki-gallery-item"><img src="' + wikiEscape(img.src || '') + '" alt="' + wikiEscape(img.alt || '') + '" loading="lazy">' + (img.caption ? '<p class="wiki-gallery-caption">' + wikiEscape(img.caption) + '</p>' : '') + '</div>';
    });
    return html + '</div>';
  },
  editFields(d) {
    var images = d.images || [];
    var imgFields = images.map(function(img, i) {
      return '<label>Image ' + (i + 1) + ' URL<input id="wiki-ed-gallery-src-' + i + '" class="wiki-input" value="' + wikiEscape(img.src||'') + '"></label>' +
             '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.gallery.choose-file" data-gallery-index="' + i + '" style="width:100%;margin-bottom:6px;">Upload Image ' + (i + 1) + ' from PC</button>' +
             '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.gallery.browse-media" data-gallery-index="' + i + '" style="width:100%;margin-bottom:8px;">Browse media</button>' +
             '<input type="file" id="wiki-ed-gallery-upload-' + i + '" accept="image/*" style="display:none;" data-change="wiki.blocks.gallery.file-changed" data-gallery-index="' + i + '">' +
             '<label>Image ' + (i + 1) + ' Alt Text<input id="wiki-ed-gallery-alt-' + i + '" class="wiki-input" value="' + wikiEscape(img.alt||'') + '"></label>' +
             '<label>Image ' + (i + 1) + ' Caption<input id="wiki-ed-gallery-caption-' + i + '" class="wiki-input" value="' + wikiEscape(img.caption||'') + '"></label>';
    }).join('');
    return '<label>Columns<input id="wiki-ed-columns" class="wiki-input" type="number" value="' + (d.columns || 3) + '" min="1" max="6"></label>' + imgFields;
  },
  save(d, h) {
    var images = d.images || [];
    return {
      columns: parseInt(h.g('wiki-ed-columns')) || 3,
      images: images.map(function(img, i) {
        return { src: h.gl('wiki-ed-gallery-src-' + i), alt: h.gl('wiki-ed-gallery-alt-' + i), caption: h.gl('wiki-ed-gallery-caption-' + i) };
      })
    };
  }
});

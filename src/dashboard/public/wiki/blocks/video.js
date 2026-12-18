import { registry } from './registry.js';
import { api, toast } from '../context.js';
import { wikiEscape } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.video.choose-file': function () { window.wikiVideoChooseFile(); },
  'wiki.blocks.video.browse-media': function () {
    if (typeof window.wikiOpenMediaLibrary !== 'function') return;
    window.wikiOpenMediaLibrary(function(media) {
      var urlEl = document.getElementById('wiki-ed-url');
      if (!urlEl) return;
      urlEl.value = media.url;
      urlEl.dispatchEvent(new Event('input', { bubbles: true }));
      urlEl.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
});

delegate('change', {
  'wiki.blocks.video.file-changed': function (el, event) { window.wikiVideoFileChanged(event); }
});

window.wikiVideoChooseFile = function() {
  document.getElementById('wiki-ed-video-upload').click();
};

window.wikiVideoUploadToSrc = function(file) {
  var urlEl = document.getElementById('wiki-ed-url');
  if (!urlEl) return;
  var formData = new FormData();
  formData.append('file', file);
  api('/api/wiki/media/upload', {
    method: 'POST',
    body: formData
  }).then(function(res) {
    if (res && res.success) {
      urlEl.value = res.url;
      urlEl.dispatchEvent(new Event('input', { bubbles: true }));
      urlEl.dispatchEvent(new Event('change', { bubbles: true }));
      toast('Video uploaded', 'success');
    } else {
      toast(res && res.error || 'Upload failed', 'error');
    }
  }).catch(function() {
    toast('Upload failed', 'error');
  });
};

window.wikiVideoFileChanged = function(e) {
  var file = e.target.files[0];
  if (!file) return;
  window.wikiVideoUploadToSrc(file);
};

registry.register('video', {
  label: 'Video',
  icon: 'video',
  category: 'Media',
  defaults: { url: '', caption: '' },
  render(d) {
    if (!d.url) return '<p class="wiki-muted">No video URL set.</p>';
    var isHtml5 = d.url.endsWith('.mp4') || d.url.endsWith('.webm') || d.url.startsWith('/uploads/') || d.url.startsWith('/api/wiki/media/');
    var mediaHtml = isHtml5 
      ? '<video src="' + wikiEscape(d.url) + '" controls style="max-width:100%;height:auto;border-radius:6px;"></video>'
      : '<div class="wiki-video-wrap"><iframe src="' + wikiEscape(d.url) + '" frameborder="0" allowfullscreen></iframe></div>';
    
    return '<div class="wiki-video-block">' + mediaHtml + (d.caption ? '<p class="wiki-image-caption">' + wikiEscape(d.caption) + '</p>' : '') + '</div>';
  },
  editFields(d) {
    return '<label>Embed or File URL<input id="wiki-ed-url" class="wiki-input" value="' + wikiEscape(d.url||'') + '" placeholder="https://www.youtube.com/embed/... or /uploads/..."></label>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.video.choose-file" style="width:100%;">Upload from PC</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.video.browse-media" style="width:100%;margin-top:6px;">Browse media</button>' +
      '<input type="file" id="wiki-ed-video-upload" accept="video/mp4,video/webm" style="display:none;" data-change="wiki.blocks.video.file-changed">' +
      '<label>Caption<input id="wiki-ed-caption" class="wiki-input" value="' + wikiEscape(d.caption||'') + '"></label>';
  },
  save(d, h) {
    return { url: h.gl('wiki-ed-url'), caption: h.gl('wiki-ed-caption') };
  }
});

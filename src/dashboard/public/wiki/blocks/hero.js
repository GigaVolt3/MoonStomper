import { registry } from './registry.js';
import { api, toast } from '../context.js';
import { wikiEscape, wikiInlineText } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.hero.choose-file': function () { window.wikiHeroChooseFile(); }
});

delegate('change', {
  'wiki.blocks.hero.file-changed': function (el, event) { window.wikiHeroFileChanged(event); }
});

window.wikiHeroChooseFile = function() {
  var input = document.getElementById('wiki-ed-hero-upload');
  if (input) input.click();
};

window.wikiHeroUploadToBg = function(file) {
  var bg = document.getElementById('wiki-ed-background');
  if (!bg) return;
  var formData = new FormData();
  formData.append('file', file);
  api('/api/wiki/media/upload', {
    method: 'POST',
    body: formData
  }).then(function(res) {
    if (res && res.success) {
      bg.value = res.url;
      bg.dispatchEvent(new Event('input', { bubbles: true }));
      bg.dispatchEvent(new Event('change', { bubbles: true }));
      toast('Background uploaded!', 'success');
    } else {
      toast(res && res.error || 'Upload failed', 'error');
    }
  }).catch(function() {
    toast('Upload failed', 'error');
  });
};

window.wikiHeroFileChanged = function(e) {
  var file = e.target.files[0];
  if (!file) return;
  window.wikiHeroUploadToBg(file);
};

registry.register('hero', {
  label: 'Hero Banner',
  icon: 'layout',
  category: 'Layout',
  defaults: { title: '', subtitle: '', background: '', height: '200px', align: 'center' },
  render(d) {
    var style = 'min-height:' + wikiEscape(d.height || '200px') + ';';
    if (d.background) {
      if (d.background.startsWith('http') || d.background.startsWith('/')) {
        style += 'background-image:url(' + wikiEscape(d.background) + ');background-size:cover;background-position:center;';
      } else {
        style += 'background:' + wikiEscape(d.background) + ';';
      }
    }
    style += 'display:flex;flex-direction:column;align-items:' + wikiEscape(d.align || 'center') + ';justify-content:center;text-align:' + wikiEscape(d.align || 'center') + ';';
    var html = '<div class="wiki-hero-banner" style="' + style + '">';
    if (d.title) html += '<h2 class="wiki-hero-banner-title">' + wikiInlineText(d.title) + '</h2>';
    if (d.subtitle) html += '<p class="wiki-hero-banner-subtitle">' + wikiInlineText(d.subtitle) + '</p>';
    return html + '</div>';
  },
  editFields(d) {
    return '<label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title || '') + '"></label>' +
           '<label>Subtitle<input id="wiki-ed-subtitle" class="wiki-input" value="' + wikiEscape(d.subtitle || '') + '"></label>' +
           '<label>Background<input id="wiki-ed-background" class="wiki-input" value="' + wikiEscape(d.background || '') + '" placeholder="URL or color"></label>' +
           '<button type="button" class="btn btn-secondary btn-sm" data-click="wiki.blocks.hero.choose-file" style="width:100%;margin-bottom:8px;">Upload Background from PC</button>' +
           '<input type="file" id="wiki-ed-hero-upload" accept="image/*" style="display:none;" data-change="wiki.blocks.hero.file-changed">' +
           '<label>Height<input id="wiki-ed-height" class="wiki-input" value="' + wikiEscape(d.height || '200px') + '"></label>' +
           '<label>Align<select id="wiki-ed-align"><option value="center"' + (d.align==='center'||!d.align?' selected':'') + '>Center</option><option value="left"' + (d.align==='left'?' selected':'') + '>Left</option><option value="right"' + (d.align==='right'?' selected':'') + '>Right</option></select></label>';
  },
  save(d, h) {
    return { title: h.gl('wiki-ed-title'), subtitle: h.gl('wiki-ed-subtitle'), background: h.gl('wiki-ed-background'), height: h.gl('wiki-ed-height') || '200px', align: h.gl('wiki-ed-align') || 'center' };
  }
});

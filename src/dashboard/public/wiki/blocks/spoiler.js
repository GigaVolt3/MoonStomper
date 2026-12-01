import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';
import { wikiSmartRender } from '../smart-render.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.spoiler.toggle': function (el) {
    var body = document.getElementById(el.dataset.targetId);
    if (!body) return;
    body.classList.toggle('revealed');
    el.setAttribute('aria-expanded', body.classList.contains('revealed') ? 'true' : 'false');
  }
});

registry.register('spoiler', {
  label: 'Spoiler',
  icon: 'eye-off',
  category: 'Content',
  defaults: { label: 'Spoiler', content: '' },
  render(d) {
    var id = 'wiki-spoiler-' + Math.random().toString(36).substring(2, 8);
    var body = d.content ? wikiSmartRender(d.content) : '<p class="wiki-muted">No content</p>';
    return '<div class="wiki-spoiler"><button class="wiki-spoiler-toggle" data-click="wiki.blocks.spoiler.toggle" data-target-id="' + id + '" aria-expanded="false"><svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/></svg> ' + wikiEscape(d.label || 'Spoiler') + '</button><div class="wiki-spoiler-content" id="' + id + '">' + body + '</div></div>';
  },
  editFields(d) {
    return '<label>Label<input id="wiki-ed-label" class="wiki-input" value="' + wikiEscape(d.label || 'Spoiler') + '"></label><label>Content<textarea id="wiki-ed-content" class="wiki-input wiki-textarea" rows="4">' + wikiEscape(d.content || '') + '</textarea></label>';
  },
  save(d, h) {
    return { label: h.gl('wiki-ed-label') || 'Spoiler', content: h.gl('wiki-ed-content') };
  }
});

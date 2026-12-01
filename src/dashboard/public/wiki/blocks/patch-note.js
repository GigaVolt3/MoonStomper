import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('patch_note', {
  label: 'Patch Note',
  icon: 'file-text',
  category: 'Game',
  defaults: { title: 'Patch Notes', version: '', date: '', changes: ['Change 1', 'Change 2'] },
  render(d) {
    var changes = (d.changes || []).map(function(c) { return '<li>' + wikiEscape(c) + '</li>'; }).join('');
    return '<div class="wiki-patch-block"><div class="wiki-patch-header"><span class="wiki-patch-version">' + wikiEscape(d.version || '') + '</span>' + (d.date ? '<span class="wiki-patch-date">' + wikiEscape(d.date) + '</span>' : '') + '</div><h4>' + wikiEscape(d.title || '') + '</h4>' + (changes ? '<ul class="wiki-patch-changes">' + changes + '</ul>' : '') + '</div>';
  },
  editFields(d) {
    return '<label>Title<input id="wiki-ed-title" class="wiki-input" value="' + wikiEscape(d.title||'') + '"></label><label>Version<input id="wiki-ed-version" class="wiki-input" value="' + wikiEscape(d.version||'') + '"></label><label>Date<input id="wiki-ed-date" class="wiki-input" value="' + wikiEscape(d.date||'') + '"></label><label>Changes (one per line)<textarea id="wiki-ed-changes" class="wiki-input wiki-textarea" rows="6">' + wikiEscape((d.changes||[]).join('\n')) + '</textarea></label>';
  },
  save(d, h) {
    return { title: h.gl('wiki-ed-title'), version: h.gl('wiki-ed-version'), date: h.gl('wiki-ed-date'), changes: h.gLines('wiki-ed-changes') };
  }
});

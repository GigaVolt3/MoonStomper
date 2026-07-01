import { registry } from './registry.js';
import { wikiEscape, wikiInlineText } from '../helpers.js';

registry.register('timeline', {
  label: 'Timeline',
  icon: 'git-branch',
  category: 'Content',
  defaults: { events: [{ date: '', title: '', description: '' }, { date: '', title: '', description: '' }] },
  render(d) {
    var events = d.events || [];
    if (!events.length) return '<p class="wiki-muted">No events.</p>';
    var html = '<div class="wiki-timeline">';
    events.forEach(function(ev, i) {
      html += '<div class="wiki-timeline-item">';
      html += '<div class="wiki-timeline-marker">' + (i + 1) + '</div>';
      html += '<div class="wiki-timeline-content">';
      if (ev.date) html += '<div class="wiki-timeline-date">' + wikiEscape(ev.date) + '</div>';
      if (ev.title) html += '<div class="wiki-timeline-title">' + wikiInlineText(ev.title) + '</div>';
      if (ev.description) html += '<div class="wiki-timeline-desc">' + wikiInlineText(ev.description) + '</div>';
      html += '</div></div>';
    });
    return html + '</div>';
  },
  editFields(d) {
    var events = d.events || [];
    return events.map(function(ev, i) {
      return '<label>Event ' + (i + 1) + ' Date<input id="wiki-ed-ev-date-' + i + '" class="wiki-input" value="' + wikiEscape(ev.date || '') + '" placeholder="e.g. Patch 1.0"></label><label>Event ' + (i + 1) + ' Title<input id="wiki-ed-ev-title-' + i + '" class="wiki-input" value="' + wikiEscape(ev.title || '') + '"></label><label>Event ' + (i + 1) + ' Description<textarea id="wiki-ed-ev-desc-' + i + '" class="wiki-input wiki-textarea" rows="2">' + wikiEscape(ev.description || '') + '</textarea></label>';
    }).join('');
  },
  save(d, h) {
    var events = d.events || [];
    return { events: events.map(function(ev, i) {
      return { date: h.gl('wiki-ed-ev-date-' + i), title: h.gl('wiki-ed-ev-title-' + i), description: h.gl('wiki-ed-ev-desc-' + i) };
    }) };
  }
});

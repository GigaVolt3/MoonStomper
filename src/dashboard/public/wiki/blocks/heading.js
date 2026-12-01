import { registry } from './registry.js';
import { wikiSlug, wikiInlineText, wikiEscape } from '../helpers.js';
import { delegate } from '../../js/delegated.js';

delegate('click', {
  'wiki.blocks.heading.anchor': function (el, event) {
    event.preventDefault();
    document.getElementById(el.dataset.slug)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    history.replaceState(null, null, ' ');
  }
});

registry.register('heading', {
  label: 'Heading',
  icon: 'heading',
  category: 'Content',
  defaults: { level: 2, text: 'New Section' },
  render(d) {
    var level = parseInt(d.level) || 2;
    var text = d.text || '';
    var slug = wikiSlug(text);
    return '<h' + level + ' id="' + slug + '">' + wikiInlineText(text) + ' <a class="wiki-anchor" title="Link to this section" data-click="wiki.blocks.heading.anchor" data-slug="' + wikiEscape(slug) + '">\u00a7</a></h' + level + '>';
  },
  editFields(d) {
    var level = parseInt(d.level) || 2;
    return '<label>Level <select id="wiki-ed-level"><option value="1"' + (level===1?' selected':'') + '>H1</option><option value="2"' + (level===2?' selected':'') + '>H2</option><option value="3"' + (level===3?' selected':'') + '>H3</option></select></label><label>Text<input id="wiki-ed-text" class="wiki-input" value="' + wikiEscape(d.text||'') + '"></label>';
  },
  save(d, h) {
    return { level: parseInt(h.g('wiki-ed-level')) || 2, text: h.gl('wiki-ed-text') };
  }
});

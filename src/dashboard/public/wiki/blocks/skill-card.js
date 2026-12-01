import { registry } from './registry.js';
import { wikiEscape } from '../helpers.js';

registry.register('skill_card', {
  label: 'Skill Card',
  icon: 'zap',
  category: 'Game',
  defaults: { name: 'Skill Name', skillType: 'Active', description: '', cooldown: '', cost: '', scaling: '' },
  render(d) {
    return '<div class="wiki-skill-block"><div class="wiki-skill-header"><span class="wiki-skill-name">' + wikiEscape(d.name || '') + '</span><span class="wiki-skill-type">' + wikiEscape(d.skillType || '') + '</span></div>' +
      (d.description ? '<p class="wiki-skill-desc">' + wikiEscape(d.description) + '</p>' : '') +
      '<div class="wiki-skill-meta">' +
      (d.cooldown ? '<span>Cooldown: ' + wikiEscape(d.cooldown) + '</span>' : '') +
      (d.cost ? '<span>Cost: ' + wikiEscape(d.cost) + '</span>' : '') +
      (d.scaling ? '<span>Scaling: ' + wikiEscape(d.scaling) + '</span>' : '') +
      '</div></div>';
  },
  editFields(d) {
    return '<label>Skill Name<input id="wiki-ed-name" class="wiki-input" value="' + wikiEscape(d.name||'') + '"></label><label>Type<input id="wiki-ed-skilltype" class="wiki-input" value="' + wikiEscape(d.skillType||'') + '"></label><label>Description<textarea id="wiki-ed-description" class="wiki-input wiki-textarea" rows="3">' + wikiEscape(d.description||'') + '</textarea></label><label>Cooldown<input id="wiki-ed-cooldown" class="wiki-input" value="' + wikiEscape(d.cooldown||'') + '"></label><label>Cost<input id="wiki-ed-cost" class="wiki-input" value="' + wikiEscape(d.cost||'') + '"></label><label>Scaling<input id="wiki-ed-scaling" class="wiki-input" value="' + wikiEscape(d.scaling||'') + '"></label>';
  },
  save(d, h) {
    return { name: h.gl('wiki-ed-name'), skillType: h.gl('wiki-ed-skilltype'), description: h.gl('wiki-ed-description'), cooldown: h.gl('wiki-ed-cooldown'), cost: h.gl('wiki-ed-cost'), scaling: h.gl('wiki-ed-scaling') };
  }
});
